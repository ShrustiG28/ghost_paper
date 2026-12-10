import base64
import hashlib
import hmac
import os
import struct
from typing import Sequence

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF


FIELD_POLYNOMIAL = 0x11B
RELEASE_HEADER = struct.Struct(">IQ32s")


def _gf_multiply(left: int, right: int) -> int:
    result = 0
    while right:
        if right & 1:
            result ^= left
        left <<= 1
        if left & 0x100:
            left ^= FIELD_POLYNOMIAL
        right >>= 1
    return result


def _gf_power(value: int, exponent: int) -> int:
    result = 1
    while exponent:
        if exponent & 1:
            result = _gf_multiply(result, value)
        value = _gf_multiply(value, value)
        exponent >>= 1
    return result


def split_secret(secret: bytes, shares: int = 5, threshold: int = 3) -> list[bytes]:
    if not secret or not 1 <= threshold <= shares <= 255:
        raise ValueError("Invalid secret-sharing parameters")
    output = [bytearray([index]) for index in range(1, shares + 1)]
    for secret_byte in secret:
        coefficients = [secret_byte] + list(os.urandom(threshold - 1))
        for index, share in enumerate(output, start=1):
            value = coefficients[-1]
            for coefficient in reversed(coefficients[:-1]):
                value = _gf_multiply(value, index) ^ coefficient
            share.append(value)
    return [bytes(share) for share in output]


def combine_shares(shares: Sequence[bytes], threshold: int = 3) -> bytes:
    if len(shares) < threshold:
        raise ValueError(f"At least {threshold} shares are required")
    selected = list(shares[:threshold])
    if any(len(share) != len(selected[0]) for share in selected):
        raise ValueError("Share lengths do not match")
    xs = [share[0] for share in selected]
    if len(set(xs)) != len(xs) or any(x == 0 for x in xs):
        raise ValueError("Share coordinates must be unique and nonzero")
    secret = bytearray()
    for offset in range(1, len(selected[0])):
        value = 0
        for index, share in enumerate(selected):
            numerator = 1
            denominator = 1
            for other_index, x_value in enumerate(xs):
                if index == other_index:
                    continue
                numerator = _gf_multiply(numerator, x_value)
                denominator = _gf_multiply(denominator, xs[index] ^ x_value)
            lagrange = _gf_multiply(
                numerator, _gf_power(denominator, 254)
            )
            value ^= _gf_multiply(share[offset], lagrange)
        secret.append(value)
    return bytes(secret)


def derive_center_key(master_seed: bytes, center_id: str) -> bytes:
    return HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=center_id.encode("utf-8"),
        info=b"ghost-paper-center-v1",
    ).derive(master_seed)


def encrypt_bundle(key: bytes, center_id: str, plaintext: bytes) -> dict[str, str]:
    nonce = os.urandom(12)
    ciphertext = AESGCM(key).encrypt(nonce, plaintext, center_id.encode("utf-8"))
    return {
        "nonce": base64.b64encode(nonce).decode("ascii"),
        "ciphertext": base64.b64encode(ciphertext).decode("ascii"),
    }


def decrypt_bundle(
    key: bytes, center_id: str, nonce: bytes, ciphertext: bytes
) -> bytes:
    return AESGCM(key).decrypt(nonce, ciphertext, center_id.encode("utf-8"))


def raw_public_key(key: Ed25519PublicKey) -> bytes:
    return key.public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )


def pack_release_token(
    exam_id: int,
    timestamp: int,
    master_seed: bytes,
    signing_key: Ed25519PrivateKey,
) -> str:
    if len(master_seed) != 32:
        raise ValueError("Master release seed must be exactly 32 bytes")
    header = RELEASE_HEADER.pack(exam_id, timestamp, master_seed)
    signature = signing_key.sign(header)
    token = base64.b85encode(header + signature).decode("ascii")
    if len(token) != 135:
        raise ValueError("Release token has an unexpected encoded length")
    return token


def verify_release_token(token: str, public_key: bytes) -> dict[str, object]:
    try:
        raw = base64.b85decode(token.encode("ascii"))
    except (ValueError, UnicodeEncodeError) as error:
        raise ValueError("Release token is not valid Base85") from error
    if len(raw) != 108:
        raise ValueError("Release token must decode to exactly 108 bytes")
    header, signature = raw[: RELEASE_HEADER.size], raw[RELEASE_HEADER.size :]
    try:
        Ed25519PublicKey.from_public_bytes(public_key).verify(signature, header)
    except (InvalidSignature, ValueError) as error:
        raise ValueError("Release token signature verification failed") from error
    exam_id, timestamp, master_seed = RELEASE_HEADER.unpack(header)
    return {
        "examId": exam_id,
        "timestamp": timestamp,
        "masterSeed": master_seed,
    }


def constant_time_equal(left: bytes, right: bytes) -> bool:
    return hmac.compare_digest(left, right)


def sha256_hex(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()
