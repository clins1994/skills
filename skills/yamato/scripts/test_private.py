"""Run with an available local GPG key. All test data is fictitious."""
import argparse
import contextlib
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import private


class Profiles(unittest.TestCase):
    def test_private_roundtrip(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(private, "ROOT", Path(temp)):
            parser = argparse.ArgumentParser()
            private.register(parser.add_subparsers(dest="command"))
            out = io.StringIO()

            def call(*args):
                with contextlib.redirect_stdout(out):
                    return private.run(parser.parse_args(args))

            def fields(**data):
                args = []
                for key, val in data.items():
                    path = Path(temp) / key
                    path.write_text(val)
                    args.extend(["--" + key + "-file", str(path)])
                return args

            inputs = fields(name="Example Private", address="Fictional Address", postal="000-0000")
            call("profile", "save", "home", *inputs, *fields(phone="+81 90-0000-0000"))
            call("profile", "update", "home", *fields(kana="エグザンプル プライベート", email="example@example.com"))
            self.assertEqual(call("profile", "update", "home", *fields(kana="example")), 1)
            self.assertEqual(call("profile", "update", "home", *fields(email="not-an-email")), 1)
            self.assertIn("kana", private.read(private.location("home")))
            call("profile", "save", "trip", *inputs)
            with self.assertRaises(FileExistsError):
                call("profile", "save", "home", *inputs)
            with self.assertRaises(ValueError):
                call("profile", "status", "../escape")
            call("waybill", "home", "trip", "2027-01-05", "--item", "board", "--sender-contact")
            draft = Path(temp) / "draft.json.gpg"
            self.assertIn("09000000000", private.read(draft)["お届け先"])
            self.assertNotIn("phone", private.read(private.location("trip")))
            self.assertEqual(call("profile", "update", "trip", *fields(phone="bad")), 1)
            call("profile", "update", "trip", *fields(phone="08000000000"))
            call("waybill", "home", "trip", "2027-01-05", "--item", "board")
            self.assertIn("08000000000", private.read(draft)["お届け先"])
            for file in Path(temp).glob("*.gpg"):
                self.assertEqual(file.stat().st_mode & 0o777, 0o600)
                for secret in ("Example Private", "Fictional Address", "09000000000", "08000000000",
                               "エグザンプル", "example@example.com"):
                    self.assertNotIn(secret.encode(), file.read_bytes())
                    self.assertNotIn(secret, out.getvalue())
            call("profile", "forget", "trip")
            self.assertFalse(private.location("trip").exists())
            call("forget-draft")
            self.assertFalse(draft.exists())


if __name__ == "__main__":
    unittest.main()
