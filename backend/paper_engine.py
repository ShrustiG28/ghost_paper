import hashlib
import json
import random
from collections import Counter, defaultdict
from dataclasses import dataclass
from itertools import combinations
from typing import Any


@dataclass(frozen=True)
class Question:
    question_id: str
    topic: int
    difficulty: int
    setter_id: str
    prompt: str
    options: tuple[str, str, str, str]
    answer: str

    def public_dict(self) -> dict[str, Any]:
        return {
            "id": self.question_id,
            "topic": self.topic,
            "difficulty": self.difficulty,
            "setterId": self.setter_id,
            "prompt": self.prompt,
            "options": list(self.options),
            "answer": self.answer,
        }


def _make_question(
    question_id: str, setter_id: str, topic: int, difficulty: int
) -> Question:
    return Question(
        question_id=question_id,
        topic=topic,
        difficulty=difficulty,
        setter_id=setter_id,
        prompt=f"Topic {topic} · {['Easy', 'Medium', 'Hard'][difficulty - 1]} · Item {question_id}",
        options=(
            f"Option A — {question_id}",
            f"Option B — {question_id}",
            f"Option C — {question_id}",
            f"Option D — {question_id}",
        ),
        answer="A",
    )


def seed_questions() -> list[Question]:
    questions: list[Question] = []
    for setter_number in range(1, 41):
        setter_id = f"SETTER_{setter_number:02d}"
        quota = 70 if setter_number == 40 else 75
        topic = (setter_number - 1) // 4 + 1
        for item_number in range(quota):
            question_number = len(questions) + 1
            questions.append(
                _make_question(
                    f"Q{question_number:04d}",
                    setter_id,
                    topic,
                    item_number % 3 + 1,
                )
            )
    return questions


def make_submitted_question(
    question_id: str,
    setter_id: str,
    topic: int,
    difficulty: int,
    prompt: str,
    options: list[str],
    answer: str,
) -> Question:
    return Question(
        question_id=question_id,
        topic=topic,
        difficulty=difficulty,
        setter_id=setter_id,
        prompt=prompt,
        options=(options[0], options[1], options[2], options[3]),
        answer=answer,
    )


def _fingerprint(question_ids: list[str]) -> str:
    return hashlib.sha256("|".join(sorted(question_ids)).encode("utf-8")).hexdigest()


def _build_one_paper(
    pools: dict[tuple[int, int], list[Question]], rng: random.Random
) -> list[Question]:
    for _attempt in range(60):
        paper: list[Question] = []
        setter_counts: Counter[str] = Counter()
        feasible = True
        for topic in range(1, 11):
            for difficulty in range(1, 4):
                candidates = pools[(topic, difficulty)]
                rng.shuffle(candidates)
                selected: list[Question] = []
                selected_ids: set[str] = set()
                for question in candidates:
                    if (
                        setter_counts[question.setter_id] < 6
                        and question.question_id not in selected_ids
                    ):
                        selected.append(question)
                        selected_ids.add(question.question_id)
                        setter_counts[question.setter_id] += 1
                        if len(selected) == 3:
                            break
                if len(selected) != 3:
                    feasible = False
                    break
                paper.extend(selected)
            if not feasible:
                break
        if feasible:
            return paper
    raise RuntimeError("Unable to satisfy setter caps while generating a paper")


def generate_papers(
    questions: list[Question], count: int = 500, seed: int | None = None
) -> dict[str, Any]:
    if len(questions) != 3000:
        raise ValueError(f"Expected 3,000 questions; received {len(questions)}")
    pools: dict[tuple[int, int], list[Question]] = defaultdict(list)
    for question in questions:
        pools[(question.topic, question.difficulty)].append(question)
    if len(pools) != 30 or any(len(pool) < 3 for pool in pools.values()):
        raise ValueError("Question bank is missing one or more topic/difficulty strata")

    rng = random.Random(seed)
    center_records: list[dict[str, Any]] = []
    seen_fingerprints: set[str] = set()
    seen_masks: set[int] = set()
    id_to_index = {question.question_id: index for index, question in enumerate(questions)}
    question_map = {question.question_id: question for question in questions}
    for center_number in range(1, count + 1):
        for _attempt in range(50):
            paper = _build_one_paper(pools, rng)
            ids = [question.question_id for question in paper]
            fingerprint = _fingerprint(ids)
            mask = sum(1 << id_to_index[question_id] for question_id in ids)
            if fingerprint not in seen_fingerprints and mask not in seen_masks:
                seen_fingerprints.add(fingerprint)
                seen_masks.add(mask)
                break
        else:
            raise RuntimeError(f"Could not create a unique paper for center {center_number}")

        topic_counts = Counter(question.topic for question in paper)
        difficulty_counts = Counter(question.difficulty for question in paper)
        setter_counts = Counter(question.setter_id for question in paper)
        difficulty_score = sum(question.difficulty for question in paper)
        if (
            len(paper) != 90
            or any(topic_counts[topic] != 9 for topic in range(1, 11))
            or any(difficulty_counts[level] != 30 for level in range(1, 4))
            or max(setter_counts.values()) > 6
            or difficulty_score != 180
        ):
            raise RuntimeError(f"Constraint verification failed for center {center_number}")
        center_records.append(
            {
                "centerId": f"CENTER_{center_number:03d}",
                "offline": center_number % 5 == 0,
                "fingerprint": fingerprint,
                "questionIds": ids,
                "questions": [question_map[question_id].public_dict() for question_id in ids],
                "difficultyScore": difficulty_score,
                "setterMax": max(setter_counts.values()),
            }
        )

    overlaps = [(left & right).bit_count() for left, right in combinations(seen_masks, 2)]
    return {
        "centers": center_records,
        "verification": {
            "paperCount": len(center_records),
            "uniqueFingerprints": len(seen_fingerprints),
            "uniqueBitmasks": len(seen_masks),
            "minOverlap": min(overlaps, default=0),
            "maxOverlap": max(overlaps, default=0),
            "constraints": {
                "questionsPerPaper": 90,
                "questionsPerTopic": 9,
                "difficultyPerTier": 30,
                "difficultyScore": 180,
                "maximumPerSetter": 6,
            },
        },
    }


def build_merkle_tree(fingerprints: list[str]) -> tuple[str, list[dict[str, Any]]]:
    if not fingerprints:
        raise ValueError("Cannot build a Merkle tree without leaves")
    level = [hashlib.sha256(bytes.fromhex(value)).digest() for value in fingerprints]
    proofs: list[list[dict[str, str]]] = [[] for _ in fingerprints]
    members = [[index] for index in range(len(fingerprints))]
    while len(level) > 1:
        next_level = []
        next_members = []
        for offset in range(0, len(level), 2):
            left = level[offset]
            left_members = members[offset]
            if offset + 1 < len(level):
                right = level[offset + 1]
                right_members = members[offset + 1]
                for leaf_index in left_members:
                    proofs[leaf_index].append({"side": "right", "hash": right.hex()})
                for leaf_index in right_members:
                    proofs[leaf_index].append({"side": "left", "hash": left.hex()})
                next_members.append(left_members + right_members)
            else:
                right = left
                right_members = left_members
                for leaf_index in left_members:
                    proofs[leaf_index].append({"side": "right", "hash": right.hex()})
                next_members.append(left_members)
            next_level.append(hashlib.sha256(left + right).digest())
        level = next_level
        members = next_members
    return level[0].hex(), [
        {"index": index, "leaf": fingerprint, "siblings": proofs[index]}
        for index, fingerprint in enumerate(fingerprints)
    ]


def build_merkle_root(fingerprints: list[str]) -> str:
    return build_merkle_tree(fingerprints)[0]


def verify_merkle_proof(proof: dict[str, Any], expected_root: str) -> bool:
    try:
        current = hashlib.sha256(bytes.fromhex(proof["leaf"])).digest()
        for sibling in proof["siblings"]:
            sibling_hash = bytes.fromhex(sibling["hash"])
            if sibling["side"] == "left":
                current = hashlib.sha256(sibling_hash + current).digest()
            elif sibling["side"] == "right":
                current = hashlib.sha256(current + sibling_hash).digest()
            else:
                return False
        return current.hex() == expected_root
    except (KeyError, TypeError, ValueError):
        return False


def question_bank_summary(questions: list[Question]) -> dict[str, Any]:
    topics = Counter(question.topic for question in questions)
    setters = Counter(question.setter_id for question in questions)
    difficulty = Counter(question.difficulty for question in questions)
    return {
        "total": len(questions),
        "topics": {str(topic): topics[topic] for topic in range(1, 11)},
        "setters": len(setters),
        "setterCounts": dict(sorted(setters.items())),
        "difficulty": {str(level): difficulty[level] for level in range(1, 4)},
    }


def serialize_question(question: Question) -> bytes:
    return json.dumps(question.public_dict(), separators=(",", ":")).encode("utf-8")
