import hashlib
import json
import os
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.exceptions import InvalidSignature

from crypto_engine import raw_public_key


class ReplicatedLedger:
    def __init__(self, data_dir: Path):
        self.data_dir = data_dir
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.admin_keys = self._load_admin_keys()
        self._initialize_nodes()
        self.repair_if_needed()

    def _load_admin_keys(self) -> dict[str, Ed25519PrivateKey]:
        key_path = self.data_dir / "admin_keys.json"
        if key_path.exists():
            saved = json.loads(key_path.read_text(encoding="utf-8"))
            return {
                admin_id: Ed25519PrivateKey.from_private_bytes(
                    bytes.fromhex(private_key)
                )
                for admin_id, private_key in saved.items()
            }
        keys = {
            f"ADMIN_{index:02d}": Ed25519PrivateKey.generate()
            for index in range(1, 6)
        }
        key_path.write_text(
            json.dumps(
                {
                    admin_id: key.private_bytes(
                        encoding=serialization.Encoding.Raw,
                        format=serialization.PrivateFormat.Raw,
                        encryption_algorithm=serialization.NoEncryption(),
                    ).hex()
                    for admin_id, key in keys.items()
                },
                indent=2,
            ),
            encoding="utf-8",
        )
        return keys

    def _connect(self, node: int) -> sqlite3.Connection:
        connection = sqlite3.connect(self.data_dir / f"node_{node}.db")
        connection.row_factory = sqlite3.Row
        return connection

    @contextmanager
    def _database(self, node: int) -> Iterator[sqlite3.Connection]:
        connection = self._connect(node)
        try:
            yield connection
            connection.commit()
        except BaseException:
            try:
                connection.rollback()
            except sqlite3.DatabaseError:
                pass
            raise
        finally:
            connection.close()

    def _initialize_nodes(self) -> None:
        for node in range(1, 6):
            try:
                with self._database(node) as connection:
                    connection.execute(self._schema())
            except sqlite3.DatabaseError:
                self._replace_node(node, [])

    @staticmethod
    def _schema() -> str:
        return """CREATE TABLE IF NOT EXISTS ledger (
            seq INTEGER PRIMARY KEY,
            prev_hash TEXT NOT NULL,
            entry_hash TEXT NOT NULL,
            payload TEXT NOT NULL,
            signer TEXT NOT NULL,
            signature TEXT NOT NULL,
            created_at TEXT NOT NULL
        )"""

    def _replace_node(self, node: int, entries: list[dict[str, Any]]) -> None:
        replacement = self.data_dir / f"node_{node}.repair.db"
        if replacement.exists():
            replacement.unlink()
        connection = sqlite3.connect(replacement)
        try:
            connection.execute(self._schema())
            connection.executemany(
                "INSERT INTO ledger VALUES (?, ?, ?, ?, ?, ?, ?)",
                [
                    (
                        entry["seq"],
                        entry["prev_hash"],
                        entry["entry_hash"],
                        entry["payload"],
                        entry["signer"],
                        entry["signature"],
                        entry["created_at"],
                    )
                    for entry in entries
                ],
            )
            connection.commit()
        finally:
            connection.close()
        os.replace(replacement, self.data_dir / f"node_{node}.db")

    def _entries(self, node: int) -> list[dict[str, Any]]:
        with self._database(node) as connection:
            rows = connection.execute(
                "SELECT seq, prev_hash, entry_hash, payload, signer, signature, created_at "
                "FROM ledger ORDER BY seq"
            ).fetchall()
        return [dict(row) for row in rows]

    @staticmethod
    def _entry_hash(
        seq: int, previous_hash: str, payload: str, signer: str, signature: str
    ) -> str:
        canonical = json.dumps(
            [seq, previous_hash, payload, signer, signature],
            separators=(",", ":"),
        ).encode("utf-8")
        return hashlib.sha256(canonical).hexdigest()

    def append(self, actor: str, action: str, details: dict[str, Any]) -> dict[str, Any]:
        import datetime

        with self.lock:
            self.repair_if_needed()
            signer = actor if actor in self.admin_keys else "ADMIN_01"
            created_at = datetime.datetime.now(datetime.timezone.utc).isoformat()
            payload = json.dumps(
                {
                    "timestamp": created_at,
                    "actor": actor,
                    "action": action,
                    "details": details,
                },
                sort_keys=True,
                separators=(",", ":"),
            )
            entries = self._entries(1)
            seq = len(entries) + 1
            previous_hash = entries[-1]["entry_hash"] if entries else "0" * 64
            private_key = self.admin_keys[signer]
            signature = private_key.sign(payload.encode("utf-8")).hex()
            entry_hash = self._entry_hash(
                seq, previous_hash, payload, signer, signature
            )
            entry = {
                "seq": seq,
                "prev_hash": previous_hash,
                "entry_hash": entry_hash,
                "payload": payload,
                "signer": signer,
                "signature": signature,
                "created_at": created_at,
            }
            for node in range(1, 6):
                with self._database(node) as connection:
                    connection.execute(
                        "INSERT INTO ledger VALUES (?, ?, ?, ?, ?, ?, ?)",
                        tuple(entry.values()),
                    )
            return self._present(entry)

    def _is_valid(self, entries: list[dict[str, Any]]) -> bool:
        previous_hash = "0" * 64
        for expected_seq, entry in enumerate(entries, start=1):
            if entry["seq"] != expected_seq or entry["prev_hash"] != previous_hash:
                return False
            expected_hash = self._entry_hash(
                entry["seq"],
                entry["prev_hash"],
                entry["payload"],
                entry["signer"],
                entry["signature"],
            )
            if expected_hash != entry["entry_hash"]:
                return False
            key = self.admin_keys.get(entry["signer"])
            if key is None:
                return False
            try:
                key.public_key().verify(
                    bytes.fromhex(entry["signature"]),
                    entry["payload"].encode("utf-8"),
                )
            except (InvalidSignature, ValueError):
                return False
            previous_hash = entry["entry_hash"]
        return True

    def _valid_nodes(self) -> list[tuple[int, list[dict[str, Any]]]]:
        valid = []
        for node in range(1, 6):
            try:
                entries = self._entries(node)
            except sqlite3.DatabaseError:
                continue
            if self._is_valid(entries):
                valid.append((node, entries))
        return valid

    def repair_if_needed(self) -> None:
        valid = self._valid_nodes()
        groups: dict[str, list[tuple[int, list[dict[str, Any]]]]] = {}
        for node, entries in valid:
            head = entries[-1]["entry_hash"] if entries else "0" * 64
            groups.setdefault(head, []).append((node, entries))
        quorum = max(groups.values(), key=len, default=[])
        if len(quorum) < 3:
            if all(not self._entries(node) for node in range(1, 6)):
                return
            raise RuntimeError("Ledger has no valid 3-of-5 quorum; refusing to auto-heal")
        authoritative = quorum[0][1]
        for node in range(1, 6):
            try:
                current = self._entries(node)
                is_valid = self._is_valid(current)
            except sqlite3.DatabaseError:
                is_valid = False
            if is_valid and current == authoritative:
                continue
            self._replace_node(node, authoritative)

    @staticmethod
    def _present(entry: dict[str, Any]) -> dict[str, Any]:
        payload = json.loads(entry["payload"])
        return {
            "sequence": entry["seq"],
            "timestamp": payload["timestamp"],
            "actor": payload["actor"],
            "action": payload["action"],
            "details": payload["details"],
            "signatureHash": hashlib.sha256(
                bytes.fromhex(entry["signature"])
            ).hexdigest(),
            "hash": entry["entry_hash"],
            "nodesVerified": "5/5",
        }

    def entries(self, limit: int = 200) -> list[dict[str, Any]]:
        with self.lock:
            self.repair_if_needed()
            rows = self._entries(1)[-limit:]
            return [self._present(entry) for entry in reversed(rows)]

    def node_status(self) -> list[dict[str, Any]]:
        with self.lock:
            valid = self._valid_nodes()
            valid_groups: dict[str, int] = {}
            for _node, entries in valid:
                head = entries[-1]["entry_hash"] if entries else "0" * 64
                valid_groups[head] = valid_groups.get(head, 0) + 1
            quorum_head = max(valid_groups, key=valid_groups.get) if valid_groups else None
            statuses = []
            for node in range(1, 6):
                try:
                    entries = self._entries(node)
                    valid_chain = self._is_valid(entries)
                except sqlite3.DatabaseError:
                    entries = []
                    valid_chain = False
                head = entries[-1]["entry_hash"] if entries else "0" * 64
                synced = valid_chain and head == quorum_head
                statuses.append(
                    {
                        "nodeId": f"NODE_{node:02d}",
                        "head": head,
                        "valid": valid_chain,
                        "synced": synced,
                        "status": "SYNCED & IMMUTABLE" if synced else "HASH MISMATCH",
                        "consensus": f"{valid_groups.get(quorum_head, 0)}/5"
                        if quorum_head
                        else "0/5",
                    }
                )
            return statuses

    def tamper_node(self, node: int = 3) -> None:
        with self.lock:
            with self._database(node) as connection:
                row = connection.execute(
                    "SELECT seq, entry_hash FROM ledger ORDER BY seq DESC LIMIT 1"
                ).fetchone()
                if row:
                    connection.execute(
                        "UPDATE ledger SET entry_hash = ? WHERE seq = ?",
                        ("f" * 64 if row["entry_hash"] != "f" * 64 else "e" * 64, row["seq"]),
                    )

    def restore_node(self, node: int = 3) -> None:
        with self.lock:
            valid = self._valid_nodes()
            groups: dict[str, list[dict[str, Any]]] = {}
            for _node, entries in valid:
                head = entries[-1]["entry_hash"] if entries else "0" * 64
                groups.setdefault(head, []).append(entries)
            quorum = max(groups.values(), key=len, default=[])
            if len(quorum) < 3:
                raise RuntimeError("Cannot restore node without a 3-of-5 valid quorum")
            self._replace_node(node, quorum[0])

    def admin_public_key(self, admin_id: str) -> bytes:
        return raw_public_key(self.admin_keys[admin_id].public_key())
