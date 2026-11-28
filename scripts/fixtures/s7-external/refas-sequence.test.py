"""Regression controls for persisted production revision counters."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "skills/refas/scripts"))
from production import project


class SequenceContractTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.state_file = self.root / project.STATE_DIR / "project.json"
        self.state_file.parent.mkdir()

    def write_state(self, sequence):
        self.state_file.write_text(json.dumps({"schema": project.SCHEMA,
            "sequence": sequence, "head": None, "revisionDigests": {}}), encoding="utf-8")
        return self.state_file.read_bytes()

    def test_boolean_counters_are_rejected_without_repairing_the_file(self):
        for sequence in (True, False):
            with self.subTest(sequence=sequence):
                before = self.write_state(sequence)
                with self.assertRaisesRegex(project.ProductionError, "revision sequence"):
                    project.load_project(self.root)
                self.assertEqual(self.state_file.read_bytes(), before)

    def test_existing_invalid_counter_types_remain_rejected(self):
        for sequence in (-1, 1.5, "1", None):
            with self.subTest(sequence=sequence):
                self.write_state(sequence)
                with self.assertRaisesRegex(project.ProductionError, "revision sequence"):
                    project.load_project(self.root)

    def test_nonnegative_integer_counters_remain_read_only(self):
        for sequence in (0, 1, 100):
            with self.subTest(sequence=sequence):
                before = self.write_state(sequence)
                self.assertEqual(project.load_project(self.root)["sequence"], sequence)
                self.assertEqual(self.state_file.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
