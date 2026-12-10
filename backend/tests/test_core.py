import tempfile
import unittest
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from crypto_engine import (
    combine_shares,
    pack_release_token,
    raw_public_key,
    split_secret,
    verify_release_token,
)
from ledger import ReplicatedLedger
from paper_engine import (
    Question,
    build_merkle_tree,
    generate_papers,
    question_bank_summary,
    seed_questions,
    verify_merkle_proof,
)
from state_store import ApplicationStateStore


class CryptoTests(unittest.TestCase):
    def test_three_of_five_reconstructs_seed_and_release_token(self):
        seed = bytes(range(32))
        shares = split_secret(seed)
        self.assertEqual(combine_shares([shares[0], shares[2], shares[4]]), seed)

        signing_key = Ed25519PrivateKey.generate()
        token = pack_release_token(7, 1_800_000_000, seed, signing_key)
        self.assertEqual(len(token), 135)
        verified = verify_release_token(token, raw_public_key(signing_key.public_key()))
        self.assertEqual(verified["examId"], 7)
        self.assertEqual(verified["masterSeed"], seed)
        with self.assertRaises(ValueError):
            verify_release_token(token[:-1] + ("0" if token[-1] != "0" else "1"), raw_public_key(signing_key.public_key()))


class PaperGenerationTests(unittest.TestCase):
    def test_seed_and_all_center_constraints(self):
        bank = seed_questions()
        summary = question_bank_summary(bank)
        self.assertEqual(summary["total"], 2995)
        self.assertEqual(summary["setters"], 40)
        self.assertEqual(summary["topics"]["10"], 295)
        self.assertEqual(summary["setterCounts"]["SETTER_40"], 70)

        for index, difficulty in enumerate((2, 3, 1, 2, 3), start=2996):
            bank.append(
                Question(
                    question_id=f"Q{index:04d}",
                    topic=10,
                    difficulty=difficulty,
                    setter_id="SETTER_40",
                    prompt=f"Demo question {index}",
                    options=("A", "B", "C", "D"),
                    answer="A",
                )
            )
        result = generate_papers(bank, count=500, seed=613)
        verification = result["verification"]
        self.assertEqual(verification["paperCount"], 500)
        self.assertEqual(verification["uniqueFingerprints"], 500)
        self.assertEqual(verification["uniqueBitmasks"], 500)
        self.assertEqual(len(result["centers"]), 500)
        self.assertEqual(sum(center["offline"] for center in result["centers"]), 100)
        self.assertTrue(all(center["difficultyScore"] == 180 for center in result["centers"]))
        self.assertTrue(all(center["setterMax"] <= 6 for center in result["centers"]))
        for center in result["centers"]:
            counts_by_topic = {}
            for question in center["questions"]:
                counts_by_topic[question["topic"]] = counts_by_topic.get(question["topic"], 0) + 1
            self.assertEqual(set(counts_by_topic.values()), {9})
            counts_by_stratum = {}
            for question in center["questions"]:
                stratum = (question["topic"], question["difficulty"])
                counts_by_stratum[stratum] = counts_by_stratum.get(stratum, 0) + 1
            self.assertEqual(set(counts_by_stratum.values()), {3})

        merkle_root, proofs = build_merkle_tree(
            [center["fingerprint"] for center in result["centers"]]
        )
        self.assertEqual(len(proofs), 500)
        self.assertTrue(all(verify_merkle_proof(proof, merkle_root) for proof in proofs))


class LedgerTests(unittest.TestCase):
    def test_tamper_detection_and_quorum_restore(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            ledger = ReplicatedLedger(Path(temporary_directory))
            ledger.append("ADMIN_02", "TEST_ENTRY", {"value": "original"})
            ledger.tamper_node(3)
            status = ledger.node_status()
            self.assertEqual(sum(node["synced"] for node in status), 4)
            self.assertEqual(next(node for node in status if node["nodeId"] == "NODE_03")["consensus"], "4/5")
            ledger.restore_node(3)
            self.assertTrue(all(node["synced"] for node in ledger.node_status()))
            self.assertEqual(len(ledger.entries()), 1)

    def test_corrupt_database_is_rebuilt_from_quorum(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            data_dir = Path(temporary_directory)
            ledger = ReplicatedLedger(data_dir)
            ledger.append("ADMIN_01", "TEST_ENTRY", {"value": "quorum"})
            (data_dir / "node_3.db").write_bytes(b"damaged sqlite file")
            recovered = ReplicatedLedger(data_dir)
            self.assertTrue(all(node["synced"] for node in recovered.node_status()))
            self.assertEqual(len(recovered.entries()), 1)


class StateStoreTests(unittest.TestCase):
    def test_snapshot_survives_store_reopen(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            path = Path(temporary_directory) / "application_state.db"
            first = ApplicationStateStore(path)
            first.save({"questionCount": 3000, "approvals": {"applicant": 3}})
            reopened = ApplicationStateStore(path)
            self.assertEqual(
                reopened.load(),
                {"questionCount": 3000, "approvals": {"applicant": 3}},
            )


if __name__ == "__main__":
    unittest.main()
