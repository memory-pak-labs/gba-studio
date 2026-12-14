"""Copy the exact tested Windows and Linux packages into a private release draft."""
import json
import os
import re
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory

from bootstrap_checksums import digest, expected_packages, gh, normalized


def main():
    repo, tag, run_id, sha = (os.environ[name] for name in
        ("GITHUB_REPOSITORY", "RELEASE_TAG", "PACKAGE_RUN_ID", "SOURCE_SHA"))
    assert re.fullmatch(r"v[0-9][A-Za-z0-9._-]*", tag)
    assert run_id.isdigit() and re.fullmatch(r"[0-9a-f]{40}", sha)
    version = tag.removeprefix("v")

    def draft():
        value = json.loads(gh("release", "view", tag, "--repo", repo,
            "--json", "isDraft,tagName,targetCommitish,assets"))
        assert value["isDraft"] and value["tagName"] == tag and value["targetCommitish"] == sha
        return {file["name"]: file for file in value["assets"]}

    draft()
    run = json.loads(gh("api", f"repos/{repo}/actions/runs/{run_id}"))
    assert run["conclusion"] == "success" and run["head_sha"] == sha
    assert run["path"] == ".github/workflows/desktop-packages.yml"
    with TemporaryDirectory(prefix="release-desktop-") as directory:
        received = Path(directory) / "artifacts"
        output = Path(directory) / "draft"
        output.mkdir()
        for platform in ("windows", "linux"):
            gh("run", "download", run_id, "--repo", repo, "--name",
               f"GBA-Studio-{platform}-x64", "--dir", str(received / platform))
        files = {}
        for artifact in received.rglob("*"):
            if not artifact.is_file():
                continue
            name = normalized(artifact.name, version)
            assert name in expected_packages(version) and name not in files, name
            file = output / name
            shutil.move(artifact, file)
            files[name] = (file, file.stat().st_size, "sha256:" + digest(file))
        assert set(files) == expected_packages(version)

        recorded = draft()
        for name, (file, size, sha256) in files.items():
            if name in recorded:
                asset = recorded[name]
                assert asset["state"] == "uploaded" and asset["size"] == size and asset["digest"] == sha256
            else:
                gh("release", "upload", tag, str(file), "--repo", repo)
        uploaded = draft()
        for name, (_, size, sha256) in files.items():
            asset = uploaded[name]
            assert asset["state"] == "uploaded" and asset["size"] == size and asset["digest"] == sha256
        print(f"{len(files)} tested packages verified in the private draft.")


if __name__ == "__main__":
    main()
