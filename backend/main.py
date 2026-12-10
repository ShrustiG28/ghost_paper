import base64
import hashlib
import json
import os
import secrets
import time
from collections import Counter
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, EmailStr, Field, field_validator

from crypto_engine import (
    combine_shares,
    derive_center_key,
    encrypt_bundle,
    pack_release_token,
    raw_public_key,
    split_secret,
)
from email_service import dispatch_setter_credentials
from ledger import ReplicatedLedger
from paper_engine import (
    Question,
    build_merkle_tree,
    generate_papers,
    make_submitted_question,
    question_bank_summary,
    seed_questions,
)
from state_store import ApplicationStateStore


DATA_DIR = Path(__file__).resolve().parent / "data"
ledger = ReplicatedLedger(DATA_DIR)
state_store = ApplicationStateStore(DATA_DIR / "application_state.db")
saved_state = state_store.load()
questions = (
    [
        Question(
            question_id=item["id"],
            topic=item["topic"],
            difficulty=item["difficulty"],
            setter_id=item["setterId"],
            prompt=item["prompt"],
            options=tuple(item["options"]),
            answer=item["answer"],
        )
        for item in saved_state["questions"]
    ]
    if saved_state
    else seed_questions()
)
question_encryption_key = (
    bytes.fromhex(saved_state["questionEncryptionKey"])
    if saved_state
    else AESGCM.generate_key(bit_length=256)
)
setter_password_hashes: dict[str, bytes] = (
    {key: bytes.fromhex(value) for key, value in saved_state["setterPasswordHashes"].items()}
    if saved_state
    else {
        f"SETTER_{index:02d}": hashlib.sha256(b"setter123").digest()
        for index in range(1, 41)
    }
)
setter_topics: dict[str, int] = (
    saved_state["setterTopics"]
    if saved_state
    else {
        f"SETTER_{index:02d}": (index - 1) // 4 + 1
        for index in range(1, 41)
    }
)
setter_emails: dict[str, str] = saved_state["setterEmails"] if saved_state else {}
setter_questions: dict[str, list[dict[str, str]]] = (
    saved_state["setterQuestions"]
    if saved_state
    else {f"SETTER_{index:02d}": [] for index in range(1, 41)}
)
setter_sessions: dict[str, str] = {}
admin_sessions: dict[str, str] = {}
applicants: dict[str, dict[str, Any]] = saved_state["applicants"] if saved_state else {}
email_inbox: list[dict[str, Any]] = saved_state["emailInbox"] if saved_state else []
paper_state: dict[str, Any] | None = saved_state["paperState"] if saved_state else None
release_state: dict[str, Any] | None = saved_state["releaseState"] if saved_state else None
release_private_key = (
    Ed25519PrivateKey.from_private_bytes(bytes.fromhex(saved_state["releasePrivateKey"]))
    if saved_state
    else Ed25519PrivateKey.generate()
)
master_seed: bytes | None = bytes.fromhex(saved_state["masterSeed"]) if saved_state and saved_state["masterSeed"] else None
trustee_shares: list[bytes] = (
    [bytes.fromhex(share) for share in saved_state["trusteeShares"]]
    if saved_state
    else []
)
trustee_signatures: dict[str, str] = saved_state["trusteeSignatures"] if saved_state else {}


def _save_state() -> None:
    state_store.save(
        {
            "questions": [question.public_dict() for question in questions],
            "questionEncryptionKey": question_encryption_key.hex(),
            "setterPasswordHashes": {
                key: value.hex() for key, value in setter_password_hashes.items()
            },
            "setterTopics": setter_topics,
            "setterEmails": setter_emails,
            "setterQuestions": setter_questions,
            "applicants": applicants,
            "emailInbox": email_inbox,
            "paperState": paper_state,
            "releaseState": release_state,
            "releasePrivateKey": release_private_key.private_bytes(
                encoding=serialization.Encoding.Raw,
                format=serialization.PrivateFormat.Raw,
                encryption_algorithm=serialization.NoEncryption(),
            ).hex(),
            "masterSeed": master_seed.hex() if master_seed else None,
            "trusteeShares": [share.hex() for share in trustee_shares],
            "trusteeSignatures": trustee_signatures,
        }
    )


if saved_state is None:
    _save_state()
elif paper_state is not None and "merkleProofs" not in paper_state:
    root, proof_list = build_merkle_tree(
        [center["fingerprint"] for center in paper_state["centers"]]
    )
    if root != paper_state["merkleRoot"]:
        raise ValueError("Stored paper assignments do not match their Merkle root")
    paper_state["merkleProofs"] = {
        center["centerId"]: proof
        for center, proof in zip(paper_state["centers"], proof_list)
    }
    _save_state()


class RegistrationRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    topic: int = Field(ge=1, le=10)
    email: EmailStr


class LoginRequest(BaseModel):
    identifier: str = Field(min_length=3, max_length=100)
    password: str = Field(min_length=1, max_length=200)


class AdminLoginRequest(BaseModel):
    admin_id: str
    password: str


class AdminSwitchRequest(BaseModel):
    admin_id: str


class VoteRequest(BaseModel):
    decision: str

    @field_validator("decision")
    @classmethod
    def valid_decision(cls, value: str) -> str:
        if value not in {"APPROVE", "DENY"}:
            raise ValueError("Decision must be APPROVE or DENY")
        return value


class QuestionRequest(BaseModel):
    topic: int = Field(ge=1, le=10)
    difficulty: int = Field(ge=1, le=3)
    prompt: str = Field(min_length=10, max_length=2000)
    options: list[str] = Field(min_length=4, max_length=4)
    answer: str

    @field_validator("answer")
    @classmethod
    def valid_answer(cls, value: str) -> str:
        if value not in {"A", "B", "C", "D"}:
            raise ValueError("Answer must be A, B, C, or D")
        return value

    @field_validator("options")
    @classmethod
    def valid_options(cls, value: list[str]) -> list[str]:
        if any(not option.strip() for option in value):
            raise ValueError("All four options must contain text")
        return value


class BulkQuestionRequest(BaseModel):
    questions: list[QuestionRequest] = Field(min_length=1, max_length=75)


app = FastAPI(
    title="GHOST PAPER",
    description="Cryptographically verifiable examination release prototype",
    version="1.0.0",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174",
    ).split(","),
    allow_origin_regex=os.getenv(
        "CORS_ORIGIN_REGEX", r"^http://(localhost|127\.0\.0\.1)(:\d+)?$"
    ),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _password_matches(password: str, expected_hash: bytes) -> bool:
    return secrets.compare_digest(hashlib.sha256(password.encode()).digest(), expected_hash)


def _get_admin(authorization: str | None = Header(default=None)) -> str:
    token = authorization.removeprefix("Bearer ").strip() if authorization else ""
    admin_id = admin_sessions.get(token)
    if not admin_id:
        raise HTTPException(status_code=401, detail="Admin authentication required")
    return admin_id


def _get_setter(authorization: str | None = Header(default=None)) -> str:
    token = authorization.removeprefix("Bearer ").strip() if authorization else ""
    setter_id = setter_sessions.get(token)
    if not setter_id:
        raise HTTPException(status_code=401, detail="Setter authentication required")
    return setter_id


def _setter_submission_count(setter_id: str) -> int:
    return sum(question.setter_id == setter_id for question in questions)


def _setter_quota(setter_id: str) -> int:
    return 75


def _append_question(setter_id: str, request: QuestionRequest) -> dict[str, str]:
    if request.topic != setter_topics[setter_id]:
        raise HTTPException(
            status_code=422,
            detail=f"This account is assigned to Topic {setter_topics[setter_id]}",
        )
    if _setter_submission_count(setter_id) >= _setter_quota(setter_id):
        raise HTTPException(status_code=409, detail="Setter submission quota is full")
    if len(questions) >= 3000:
        raise HTTPException(status_code=409, detail="Question bank is already at 3,000")
    question_id = f"Q{len(questions) + 1:04d}"
    question = make_submitted_question(
        question_id,
        setter_id,
        request.topic,
        request.difficulty,
        request.prompt.strip(),
        [option.strip() for option in request.options],
        request.answer,
    )
    serialized = json.dumps(question.public_dict(), separators=(",", ":")).encode()
    nonce = os.urandom(12)
    ciphertext = AESGCM(question_encryption_key).encrypt(
        nonce, serialized, setter_id.encode()
    )
    setter_questions[setter_id].append(
        {
            "questionId": question_id,
            "nonce": base64.b64encode(nonce).decode(),
            "ciphertext": base64.b64encode(ciphertext).decode(),
        }
    )
    questions.append(question)
    return {"questionId": question_id, "encrypted": "AES-256-GCM"}


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "service": "GHOST PAPER", "nodes": ledger.node_status()}


@app.post("/api/setters/register")
def register_setter(request: RegistrationRequest) -> dict[str, str]:
    email = str(request.email).lower()
    if any(item["email"] == email for item in applicants.values()):
        raise HTTPException(status_code=409, detail="An application already exists for this email")
    applicant_id = secrets.token_hex(8)
    applicants[applicant_id] = {
        "applicantId": applicant_id,
        "name": request.name.strip(),
        "email": email,
        "topic": request.topic,
        "votes": {},
        "status": "PENDING",
        "setterId": None,
        "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    ledger.append(
        "SYSTEM",
        "SETTER_REGISTRATION",
        {"applicantId": applicant_id, "email": email, "topic": request.topic},
    )
    _save_state()
    return {
        "applicantId": applicant_id,
        "message": "Registration request broadcast to all 5 Trustee Nodes. Awaiting 3-of-5 consensus approval.",
    }


@app.post("/api/setters/login")
def setter_login(request: LoginRequest) -> dict[str, Any]:
    setter_id = request.identifier.strip().upper()
    if "@" in setter_id:
        setter_id = next(
            (key for key, email in setter_emails.items() if email.lower() == request.identifier.lower()),
            "",
        )
    if not setter_id or setter_id not in setter_password_hashes:
        raise HTTPException(status_code=401, detail="Invalid setter ID or password")
    if not _password_matches(request.password, setter_password_hashes[setter_id]):
        raise HTTPException(status_code=401, detail="Invalid setter ID or password")
    token = secrets.token_urlsafe(32)
    setter_sessions[token] = setter_id
    return {"token": token, "setterId": setter_id}


@app.get("/api/setters/me")
def setter_me(setter_id: str = Depends(_get_setter)) -> dict[str, Any]:
    return {
        "setterId": setter_id,
        "topic": setter_topics[setter_id],
        "submitted": _setter_submission_count(setter_id),
        "quota": _setter_quota(setter_id),
        "encryptedLog": setter_questions.get(setter_id, []),
    }


@app.post("/api/setters/questions")
def submit_question(
    request: QuestionRequest, setter_id: str = Depends(_get_setter)
) -> dict[str, str]:
    result = _append_question(setter_id, request)
    ledger.append(
        setter_id,
        "QUESTION_SUBMITTED",
        {"questionId": result["questionId"], "topic": request.topic},
    )
    _save_state()
    return result


@app.post("/api/setters/questions/bulk")
def submit_bulk(
    request: BulkQuestionRequest, setter_id: str = Depends(_get_setter)
) -> dict[str, Any]:
    remaining = _setter_quota(setter_id) - _setter_submission_count(setter_id)
    if len(request.questions) > remaining:
        raise HTTPException(status_code=409, detail=f"Only {remaining} quota slots remain")
    if len(questions) + len(request.questions) > 3000:
        raise HTTPException(status_code=409, detail="Bulk upload exceeds the 3,000-question bank")
    if any(item.topic != setter_topics[setter_id] for item in request.questions):
        raise HTTPException(
            status_code=422,
            detail=f"This account is assigned to Topic {setter_topics[setter_id]}",
        )
    results = [_append_question(setter_id, item) for item in request.questions]
    ledger.append(
        setter_id,
        "BULK_QUESTIONS_SUBMITTED",
        {"count": len(results), "questionIds": [item["questionId"] for item in results]},
    )
    _save_state()
    return {"accepted": len(results), "questions": results}


@app.post("/api/setters/demo-fill")
def demo_fill(setter_id: str = Depends(_get_setter)) -> dict[str, Any]:
    if setter_id != "SETTER_40":
        raise HTTPException(status_code=403, detail="Demo fill is reserved for SETTER_40")
    if _setter_submission_count(setter_id) != 70:
        raise HTTPException(status_code=409, detail="SETTER_40 demo questions were already submitted")
    if len(questions) + 5 > 3000:
        raise HTTPException(
            status_code=409,
            detail="Five question slots are not available in the fixed-size question bank",
        )
    demo_questions = [
        QuestionRequest(
            topic=10,
            difficulty=((70 + index) % 3) + 1,
            prompt=f"Demo assessment item {index + 1}: select the most appropriate response.",
            options=[
                f"Correct response {index + 1}",
                f"Alternative response {index + 1}",
                f"Secondary response {index + 1}",
                f"Other response {index + 1}",
            ],
            answer="A",
        )
        for index in range(5)
    ]
    results = [_append_question(setter_id, item) for item in demo_questions]
    ledger.append(
        setter_id,
        "DEMO_QUESTIONS_SUBMITTED",
        {"count": len(results), "questionIds": [item["questionId"] for item in results]},
    )
    _save_state()
    return {
        "accepted": 5,
        "bankTotal": len(questions),
        "setterSubmitted": _setter_submission_count(setter_id),
    }


@app.post("/api/admin/login")
def admin_login(request: AdminLoginRequest) -> dict[str, str]:
    admin_id = request.admin_id.strip().upper()
    if admin_id not in ledger.admin_keys or not _password_matches(
        request.password, hashlib.sha256(b"admin123").digest()
    ):
        raise HTTPException(status_code=401, detail="Invalid admin ID or password")
    token = secrets.token_urlsafe(32)
    admin_sessions[token] = admin_id
    ledger.append(admin_id, "ADMIN_LOGIN", {"adminId": admin_id})
    return {"token": token, "adminId": admin_id}


@app.post("/api/admin/switch")
def switch_admin(
    request: AdminSwitchRequest, current_admin: str = Depends(_get_admin)
) -> dict[str, str]:
    admin_id = request.admin_id.strip().upper()
    if admin_id not in ledger.admin_keys:
        raise HTTPException(status_code=422, detail="Unknown trustee identity")
    token = secrets.token_urlsafe(32)
    admin_sessions[token] = admin_id
    ledger.append(
        admin_id,
        "ADMIN_SESSION_SWITCH",
        {"from": current_admin, "to": admin_id},
    )
    return {"token": token, "adminId": admin_id}


@app.get("/api/admin/state")
def admin_state(admin_id: str = Depends(_get_admin)) -> dict[str, Any]:
    return {
        "activeAdmin": admin_id,
        "nodes": ledger.node_status(),
        "applicants": list(applicants.values()),
        "bank": question_bank_summary(questions),
        "paperGenerated": paper_state is not None,
        "release": release_state,
    }


@app.get("/api/admin/applicants")
def list_applicants(_admin_id: str = Depends(_get_admin)) -> list[dict[str, Any]]:
    return list(applicants.values())


@app.post("/api/admin/applicants/{applicant_id}/vote")
def vote_on_applicant(
    applicant_id: str,
    request: VoteRequest,
    admin_id: str = Depends(_get_admin),
) -> dict[str, Any]:
    applicant = applicants.get(applicant_id)
    if not applicant:
        raise HTTPException(status_code=404, detail="Applicant not found")
    if applicant["status"] != "PENDING":
        raise HTTPException(status_code=409, detail="Applicant decision is already final")
    if admin_id in applicant["votes"]:
        raise HTTPException(status_code=409, detail="This trustee has already voted")
    vote_timestamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    vote = {
        "decision": request.decision,
        "timestamp": vote_timestamp,
    }
    applicant["votes"][admin_id] = vote
    tally = Counter(item["decision"] for item in applicant["votes"].values())
    if tally["APPROVE"] >= 3:
        applicant["status"] = "ACTIVE"
        setter_number = max(
            (int(key.split("_")[1]) for key in setter_password_hashes), default=40
        ) + 1
        setter_id = f"SETTER_{setter_number:02d}"
        password = secrets.token_urlsafe(12)
        setter_password_hashes[setter_id] = hashlib.sha256(password.encode()).digest()
        setter_topics[setter_id] = applicant["topic"]
        setter_emails[setter_id] = applicant["email"]
        setter_questions[setter_id] = []
        applicant["setterId"] = setter_id
        email_record = dispatch_setter_credentials(
            applicant["email"], setter_id, password
        )
        email_record.update(
            {
                "setterId": setter_id,
                "applicantId": applicant_id,
                "createdAt": vote_timestamp,
            }
        )
        email_inbox.insert(0, email_record)
        applicant["emailStatus"] = email_record["status"]
    elif tally["DENY"] >= 3:
        applicant["status"] = "REJECTED"

    entry = ledger.append(
        admin_id,
        "SETTER_VOTE",
        {
            "applicantId": applicant_id,
            "decision": request.decision,
            "voteTimestamp": vote_timestamp,
            "status": applicant["status"],
        },
    )
    vote["signatureHash"] = entry["signatureHash"]
    _save_state()
    return {"applicant": applicant, "email": email_inbox[0] if email_inbox and email_inbox[0].get("applicantId") == applicant_id else None}


@app.get("/api/admin/email-inbox")
def simulated_inbox(_admin_id: str = Depends(_get_admin)) -> list[dict[str, Any]]:
    return email_inbox


@app.get("/api/admin/ledger")
def audit_ledger(_admin_id: str = Depends(_get_admin)) -> list[dict[str, Any]]:
    return ledger.entries()


@app.get("/api/admin/bank")
def bank_summary(admin_id: str = Depends(_get_admin)) -> dict[str, Any]:
    ledger.append(admin_id, "QUESTION_BANK_METADATA_VIEWED", {"total": len(questions)})
    summary = question_bank_summary(questions)
    summary["complete"] = len(questions) == 3000
    return summary


@app.post("/api/admin/generate")
def generate_center_papers(admin_id: str = Depends(_get_admin)) -> dict[str, Any]:
    global master_seed, trustee_shares, paper_state, release_state, trustee_signatures
    if len(questions) != 3000:
        raise HTTPException(
            status_code=409,
            detail=f"Paper generation requires 3,000 questions; current bank has {len(questions)}",
        )
    try:
        generated = generate_papers(questions, 500, seed=int.from_bytes(os.urandom(8), "big"))
    except (ValueError, RuntimeError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    master_seed = os.urandom(32)
    trustee_shares = split_secret(master_seed)
    trustee_signatures = {}
    release_state = None
    center_payloads: dict[str, dict[str, Any]] = {}
    for center in generated["centers"]:
        exam_questions = [
            {
                key: value
                for key, value in item.items()
                if key != "answer" and key != "setterId"
            }
            for item in center["questions"]
        ]
        plaintext = json.dumps(
            {
                "centerId": center["centerId"],
                "fingerprint": center["fingerprint"],
                "questions": exam_questions,
            },
            separators=(",", ":"),
        ).encode("utf-8")
        center_payloads[center["centerId"]] = encrypt_bundle(
            derive_center_key(master_seed, center["centerId"]),
            center["centerId"],
            plaintext,
        )
    merkle_root, proof_list = build_merkle_tree(
        [center["fingerprint"] for center in generated["centers"]]
    )
    merkle_proofs = {
        center["centerId"]: proof
        for center, proof in zip(generated["centers"], proof_list)
    }
    paper_state = {
        "centers": [
            {
                "centerId": center["centerId"],
                "offline": center["offline"],
                "fingerprint": center["fingerprint"],
                "difficultyScore": center["difficultyScore"],
                "setterMax": center["setterMax"],
            }
            for center in generated["centers"]
        ],
        "payloads": center_payloads,
        "merkleRoot": merkle_root,
        "merkleProofs": merkle_proofs,
        "verification": generated["verification"],
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    ledger.append(
        admin_id,
        "PAPERS_GENERATED",
        {
            "centers": len(generated["centers"]),
            "merkleRoot": merkle_root,
            "uniqueFingerprints": generated["verification"]["uniqueFingerprints"],
        },
    )
    _save_state()
    return {
        "centers": [
            {
                "centerId": center["centerId"],
                "offline": center["offline"],
                "fingerprint": center["fingerprint"],
                "difficultyScore": center["difficultyScore"],
                "setterMax": center["setterMax"],
            }
            for center in generated["centers"]
        ],
        "centerPayloads": center_payloads,
        "merkleProofs": merkle_proofs,
        "merkleRoot": merkle_root,
        "verification": generated["verification"],
        "generatedAt": paper_state["generatedAt"],
    }


@app.get("/api/admin/papers")
def get_papers(_admin_id: str = Depends(_get_admin)) -> dict[str, Any]:
    if paper_state is None:
        return {"generated": False}
    return {
        "generated": True,
        "centers": [
            {
                "centerId": center["centerId"],
                "offline": center["offline"],
                "fingerprint": center["fingerprint"],
                "difficultyScore": center["difficultyScore"],
                "setterMax": center["setterMax"],
            }
            for center in paper_state["centers"]
        ],
        "centerPayloads": paper_state["payloads"],
        "merkleProofs": paper_state["merkleProofs"],
        "merkleRoot": paper_state["merkleRoot"],
        "verification": paper_state["verification"],
        "generatedAt": paper_state["generatedAt"],
    }


@app.post("/api/admin/nodes/tamper")
def tamper_node(admin_id: str = Depends(_get_admin)) -> dict[str, Any]:
    ledger.append(
        admin_id,
        "NODE_TAMPER_SIMULATED",
        {"nodeId": "NODE_03", "method": "entry hash alteration"},
    )
    ledger.tamper_node(3)
    return {"nodes": ledger.node_status()}


@app.post("/api/admin/nodes/restore")
def restore_node(admin_id: str = Depends(_get_admin)) -> dict[str, Any]:
    try:
        ledger.restore_node(3)
    except RuntimeError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    ledger.append(admin_id, "NODE_RESTORED", {"nodeId": "NODE_03"})
    return {"nodes": ledger.node_status()}


@app.post("/api/admin/release/share")
def sign_release_share(admin_id: str = Depends(_get_admin)) -> dict[str, Any]:
    global release_state
    if paper_state is None or master_seed is None:
        raise HTTPException(status_code=409, detail="Generate and seal papers before release")
    if admin_id in trustee_signatures:
        raise HTTPException(status_code=409, detail="This trustee has already signed")
    share_index = int(admin_id.split("_")[1]) - 1
    share = trustee_shares[share_index]
    message = b"ghost-paper-release-share-v1" + (1).to_bytes(4, "big") + share
    signature = ledger.admin_keys[admin_id].sign(message)
    ledger.admin_keys[admin_id].public_key().verify(signature, message)
    trustee_signatures[admin_id] = signature.hex()
    entry = ledger.append(
        admin_id,
        "RELEASE_SHARE_SIGNED",
        {
            "examId": 1,
            "shareIndex": share_index + 1,
            "signatureHash": hashlib.sha256(signature).hexdigest(),
            "signerCount": len(trustee_signatures),
        },
    )
    token = None
    if len(trustee_signatures) >= 3:
        selected_admins = sorted(
            trustee_signatures, key=lambda value: int(value.split("_")[1])
        )[:3]
        selected_shares = [
            trustee_shares[int(value.split("_")[1]) - 1]
            for value in selected_admins
        ]
        combined_seed = combine_shares(selected_shares)
        if not secrets.compare_digest(combined_seed, master_seed):
            raise HTTPException(status_code=500, detail="Threshold share reconstruction failed")
        token = pack_release_token(
            1, int(time.time()), combined_seed, release_private_key
        )
        release_state = {
            "token": token,
            "byteLength": len(token),
            "signers": selected_admins,
            "timestamp": int(time.time()),
            "examId": 1,
            "publicKey": base64.b64encode(raw_public_key(release_private_key.public_key())).decode(),
        }
    _save_state()
    return {
        "signedBy": admin_id,
        "signatureHash": entry["signatureHash"],
        "signerCount": len(trustee_signatures),
        "required": 3,
        "release": release_state,
    }


@app.get("/api/admin/release")
def get_release(_admin_id: str = Depends(_get_admin)) -> dict[str, Any]:
    return {
        "signers": sorted(
            trustee_signatures, key=lambda value: int(value.split("_")[1])
        ),
        "required": 3,
        "release": release_state,
        "publicKey": base64.b64encode(
            raw_public_key(release_private_key.public_key())
        ).decode(),
    }


@app.get("/api/admin/nodes")
def nodes(_admin_id: str = Depends(_get_admin)) -> list[dict[str, Any]]:
    return ledger.node_status()


@app.get("/api")
def api_root() -> dict[str, str]:
    return {"name": "GHOST PAPER", "docs": "/docs"}
