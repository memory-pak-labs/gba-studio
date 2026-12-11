import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import publish_release as gate


class PublicationTests(unittest.TestCase):
    tag = "v0.1.0-rc.12"
    sha = "a" * 40
    source = "0.1.0-rc.11"

    def release(self):
        checksum = hashlib.sha256(b"installer").hexdigest()
        names = gate.required_installers(self.tag[1:]) | set(gate.CHANNELS.values()) | {"SHA256SUMS.txt"}
        assets = [
            {"id": index, "name": name, "state": "uploaded", "size": 9, "digest": "sha256:" + checksum}
            for index, name in enumerate(sorted(names), 1)
        ]
        return {
            "id": 1, "draft": True, "prerelease": True, "tag_name": self.tag,
            "target_commitish": self.sha, "assets": assets,
        }

    def write_results(self, evidence, verified):
        packages = gate.update_packages(self.tag[1:])
        for name, (group, platform, arch, index) in gate.UPDATERS.items():
            file = packages[group][index]
            asset = verified["assets"][file]
            path = evidence / f"release-updater-evidence-{name}"
            path.mkdir()
            (path / "result.json").write_text(json.dumps({
                "ok": True, "platform": platform, "architecture": arch,
                "sourceVersion": self.source, "targetVersion": self.tag[1:],
                "targetPackage": {"url": file, "size": asset["size"], "sha256": asset["digest"][7:]},
            }), encoding="utf-8")

    def test_snapshot_requires_all_platforms(self):
        release = self.release()
        for platform, channel in gate.CHANNELS.items():
            with self.subTest(platform=platform):
                broken = dict(release, assets=[
                    asset for asset in release["assets"] if asset["name"] != channel
                ])
                with self.assertRaisesRegex(ValueError, "Missing release assets"):
                    gate.snapshot(broken, self.tag)

    def test_rejects_duplicate_or_incomplete_assets(self):
        release = self.release()
        release["assets"].append(release["assets"][0])
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            gate.snapshot(release, self.tag)
        release["assets"].pop()
        release["assets"][0]["state"] = "starter"
        with self.assertRaisesRegex(ValueError, "not ready"):
            gate.snapshot(release, self.tag)

    def test_changed_installer_keeps_release_in_draft(self):
        release = self.release()
        verified = gate.snapshot(release, self.tag)
        release["assets"][0]["digest"] = "sha256:" + "e" * 64
        with patch.object(gate, "read_draft", return_value=release), patch.object(gate, "gh") as gh:
            with self.assertRaisesRegex(ValueError, "changed"):
                gate.publish("example/repo", self.tag, verified, self.source, Path())
            gh.assert_not_called()

    def test_each_desktop_target_must_pass_with_the_tested_bytes(self):
        release = self.release()
        verified = gate.snapshot(release, self.tag)
        with TemporaryDirectory() as temporary:
            evidence = Path(temporary)
            self.write_results(evidence, verified)
            for name in gate.UPDATERS:
                with self.subTest(name=name), patch.object(gate, "read_draft", return_value=release), \
                     patch.object(gate, "gh") as gh:
                    path = evidence / f"release-updater-evidence-{name}" / "result.json"
                    result = path.read_text(encoding="utf-8")
                    path.unlink()
                    with self.assertRaisesRegex(ValueError, "Missing updater result"):
                        gate.publish("example/repo", self.tag, verified, self.source, evidence)
                    path.write_text(result.replace('"ok": true', '"ok": false'), encoding="utf-8")
                    with self.assertRaisesRegex(ValueError, "Invalid updater result"):
                        gate.publish("example/repo", self.tag, verified, self.source, evidence)
                    stale = json.loads(result)
                    stale["targetPackage"]["sha256"] = "e" * 64
                    path.write_text(json.dumps(stale), encoding="utf-8")
                    with self.assertRaisesRegex(ValueError, "different package bytes"):
                        gate.publish("example/repo", self.tag, verified, self.source, evidence)
                    gh.assert_not_called()
                    path.write_text(result, encoding="utf-8")

    def test_rejects_published_release_and_leftover_upload_parts(self):
        release = self.release()
        with self.assertRaisesRegex(ValueError, "Expected a draft"):
            gate.snapshot(dict(release, draft=False), self.tag)
        with self.assertRaisesRegex(ValueError, "channel does not match"):
            gate.snapshot(dict(release, prerelease=False), self.tag)

        verified = gate.snapshot(release, self.tag)
        with TemporaryDirectory() as temporary:
            manifest = Path(temporary) / "SHA256SUMS.txt"
            manifest.write_text("".join(
                f'{asset["digest"][7:]}  {name}\n'
                for name, asset in verified["assets"].items()
                if name not in ("SHA256SUMS.txt", *gate.CHANNELS.values())
            ), encoding="utf-8")
            gate.check_manifest(manifest, verified["assets"])
            verified["assets"]["upload-chunk-mac-arm64-zip-001.part"] = verified["assets"]["SHA256SUMS.txt"]
            with self.assertRaisesRegex(ValueError, "Draft assets differ"):
                gate.check_manifest(manifest, verified["assets"])

    def test_rejects_a_feed_for_different_bytes(self):
        package = {"url": "test.exe", "size": 9, "sha512": "serialized test digest"}
        feed = {"version": self.tag[1:], "files": [package], "path": "test.exe", "sha512": package["sha512"]}
        gate.check_feed(feed, self.tag[1:], [package])
        with self.assertRaisesRegex(ValueError, "different packages"):
            gate.check_feed(feed, self.tag[1:], [{**package, "sha512": "other"}])

    def test_publish_uses_verified_release(self):
        release = self.release()
        verified = gate.snapshot(release, self.tag)
        with TemporaryDirectory() as temporary, patch.object(gate, "read_draft", return_value=release), \
             patch.object(gate, "verify_existing_tag"), patch.object(gate, "gh", return_value="") as gh:
            evidence = Path(temporary)
            self.write_results(evidence, verified)
            gate.publish("example/repo", self.tag, verified, self.source, evidence)
            gh.assert_called_once_with(
                "release", "edit", self.tag, "--repo", "example/repo", "--draft=false", "--latest=false"
            )


if __name__ == "__main__":
    unittest.main()
