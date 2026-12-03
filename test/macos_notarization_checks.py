"""Check distribution ZIP handling with a synthetic notary response."""
import json
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tool"))
import notarize_macos as package


@unittest.skipUnless(sys.platform == "darwin", "ditto preserves macOS bundle metadata")
class NotarizationChecks(unittest.TestCase):
    def package_fixture(self, root, status):
        app = root / "LoongPass.app"
        app.mkdir()
        (app / "Contents").mkdir()
        (app / "Contents/Info.plist").write_bytes(plistlib.dumps({"CFBundleIdentifier": "com.sailingloong.loongpass"}))
        (app / "payload").write_bytes(b"original")
        output = root / "release.zip"
        output.write_bytes(b"previous distribution")
        real_run = subprocess.run

        def run(command, **kwargs):
            if command[:3] == ["xcrun", "stapler", "staple"]:
                (Path(command[-1]) / "ticket").write_bytes(b"stapled")
                return
            return real_run(command, **kwargs)

        with patch("build_macos_release.verify_app"), patch.object(package, "sign_app"), \
                patch.object(package.subprocess, "run", side_effect=run), \
                patch.object(package.subprocess, "check_output", side_effect=[
                    b'{"id":"example"}', json.dumps({"id": "example", "status": status}).encode()
                ]), patch.object(package, "verify_notarized_archive") as verify:
            if status == "Accepted":
                package.notarize(app, output, "EXAMPLETEA", "-", "fixture", None)
                verify.assert_called_once()
            else:
                with self.assertRaisesRegex(SystemExit, "Invalid"):
                    package.notarize(app, output, "EXAMPLETEA", "-", "fixture", None)
                verify.assert_not_called()
        self.assertFalse((app / "ticket").exists())
        self.assertEqual(list(root.glob(".loongpass-notary-*")), [])
        return output

    def test_rejected_submission_preserves_previous_distribution(self):
        with tempfile.TemporaryDirectory() as scratch:
            output = self.package_fixture(Path(scratch), "Invalid")
            self.assertEqual(output.read_bytes(), b"previous distribution")

    def test_final_archive_contains_the_stapled_bundle(self):
        with tempfile.TemporaryDirectory() as scratch:
            output = self.package_fixture(Path(scratch), "Accepted")
            with zipfile.ZipFile(output) as archive:
                self.assertEqual(archive.read("LoongPass.app/ticket"), b"stapled")
                self.assertEqual(archive.read("LoongPass.app/payload"), b"original")


if __name__ == "__main__":
    unittest.main()
