#!/usr/bin/env python3
"""Stage an official draft for installed updater QA and publish its verified assets."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

from bootstrap_checksums import digest, expected_packages, gh


TAG = re.compile(r"v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?")
SHA256 = re.compile(r"[a-f0-9]{64}")
CHANNELS = {
    "windows": "latest.yml",
    "linux": "latest-linux.yml",
    "macos": "latest-mac.yml",
}
UPDATERS = {
    "windows": ("windows", "win32", "x64", 0),
    "linux-appimage": ("linux", "linux", "x64", 0),
    "macos-arm64": ("macos", "darwin", "arm64", 0),
    "macos-intel": ("macos", "darwin", "x64", 1),
}


def update_packages(version):
    return {
        "windows": [f"GBA.Studio.Setup.{version}.exe"],
        "linux": [f"GBA-Studio-{version}-linux-x86_64.AppImage"],
        "macos": [f"GBA-Studio-{version}-macOS-{arch}.zip" for arch in ("arm64", "x64")],
    }


def required_installers(version):
    macos = {f"GBA-Studio-{version}-macOS-{arch}.{extension}"
             for arch in ("arm64", "x64") for extension in ("zip", "dmg")}
    return expected_packages(version) | macos


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_draft(repo, tag):
    require(TAG.fullmatch(tag), "Invalid release tag")
    release = json.loads(gh(
        "release", "view", tag, "--repo", repo,
        "--json", "databaseId,isDraft,isPrerelease,tagName,targetCommitish,assets",
    ))
    return {
        "id": release["databaseId"], "draft": release["isDraft"],
        "prerelease": release["isPrerelease"], "tag_name": release["tagName"],
        "target_commitish": release["targetCommitish"], "assets": release["assets"],
    }


def snapshot(release, tag):
    require(TAG.fullmatch(tag) and release["draft"] and release["tag_name"] == tag,
            "Expected a draft for the requested release tag")
    require(release["prerelease"] == ("-" in tag),
            "Draft release channel does not match its version tag")
    require(re.fullmatch(r"[a-f0-9]{40}", release["target_commitish"]),
            "Draft must target a full candidate commit SHA")
    assets = {}
    for asset in release["assets"]:
        name = asset["name"]
        require(name not in assets, f"Duplicate release asset: {name}")
        require(asset["state"] == "uploaded" and asset["size"] > 0
                and re.fullmatch(r"sha256:[a-f0-9]{64}", asset["digest"] or ""),
                f"Release asset is not ready: {name}")
        assets[name] = {key: asset[key] for key in ("id", "size", "digest")}
    required = required_installers(tag[1:]) | set(CHANNELS.values()) | {"SHA256SUMS.txt"}
    missing = required - assets.keys()
    require(not missing, f"Missing release assets: {', '.join(sorted(missing))}")
    return {**release, "assets": assets}


def download(repo, tag, destination, names, assets):
    destination.mkdir(parents=True, exist_ok=True)
    for name in names:
        gh("release", "download", tag, "--repo", repo, "--pattern", name, "--dir", str(destination))
        path = destination / name
        require(path.stat().st_size == assets[name]["size"]
                and "sha256:" + digest(path) == assets[name]["digest"],
                f"Downloaded asset differs from draft: {name}")


def check_manifest(path, assets):
    checksums = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        checksum, name = line.split("  ", 1)
        require(SHA256.fullmatch(checksum) and name not in checksums, f"Invalid checksum for {name}")
        checksums[name] = "sha256:" + checksum
    non_manifest = set(CHANNELS.values()) | {"SHA256SUMS.txt"}
    require(checksums == {name: asset["digest"] for name, asset in assets.items() if name not in non_manifest},
            "Draft assets differ from the assembled SHA256SUMS.txt")


def feed_entry(path):
    sha512 = hashlib.sha512()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            sha512.update(block)
    return {"url": path.name, "size": path.stat().st_size, "sha512": base64.b64encode(sha512.digest()).decode()}


def check_feed(feed, version, packages):
    require(feed["version"] == version and feed["files"] == packages,
            f"Update feed for {version} contains different packages")
    require(feed["path"] == packages[0]["url"] and feed["sha512"] == packages[0]["sha512"],
            "Legacy update feed entry differs from the primary file")


def verify_existing_tag(tag, sha):
    refs = subprocess.check_output(["git", "ls-remote", "origin", f"refs/tags/{tag}", f"refs/tags/{tag}^{{}}"], text=True)
    commits = {name: commit for commit, name in (line.split() for line in refs.splitlines())}
    target = commits.get(f"refs/tags/{tag}^{{}}", commits.get(f"refs/tags/{tag}"))
    require(target is None or target == sha, f"Existing tag {tag} points to a different commit")


def stage(repo, tag, root):
    draft = snapshot(read_draft(repo, tag), tag)
    assets = draft["assets"]
    version = tag[1:]
    verify_existing_tag(tag, draft["target_commitish"])
    package_file = subprocess.check_output(
        ["git", "show", f'{draft["target_commitish"]}:apps/desktop-electron/package.json'], text=True,
    )
    require(json.loads(package_file)["version"] == version, "Draft tag differs from the candidate version")
    metadata = root / "snapshot"
    download(repo, tag, metadata, ["SHA256SUMS.txt"], assets)
    check_manifest(metadata / "SHA256SUMS.txt", assets)
    for platform, packages in update_packages(version).items():
        destination = root / platform
        channel = CHANNELS[platform]
        download(repo, tag, destination, [channel, *packages], assets)
        feed = json.loads((destination / channel).read_text(encoding="utf-8"))
        check_feed(feed, version, [feed_entry(destination / name) for name in packages])
    (metadata / "draft.json").write_text(json.dumps(draft, indent=2) + "\n", encoding="utf-8")


def verify_updaters(tag, source_version, verified, evidence):
    version = tag[1:]
    packages = update_packages(version)
    for name, (group, platform, arch, index) in UPDATERS.items():
        path = evidence / f"release-updater-evidence-{name}" / "result.json"
        require(path.is_file(), f"Missing updater result: {name}")
        result = json.loads(path.read_text(encoding="utf-8"))
        require(result.get("ok") is True and result.get("platform") == platform
                and result.get("architecture") == arch and result.get("sourceVersion") == source_version
                and result.get("targetVersion") == version, f"Invalid updater result: {name}")
        package = packages[group][index]
        asset = verified["assets"][package]
        tested = result["targetPackage"]
        require(tested["url"] == package and tested["size"] == asset["size"]
                and "sha256:" + tested["sha256"] == asset["digest"],
                f"Updater tested different package bytes: {name}")


def publish(repo, tag, verified, source_version, evidence):
    require(snapshot(read_draft(repo, tag), tag) == verified, "The draft or its assets changed after updater QA")
    verify_updaters(tag, source_version, verified, evidence)
    verify_existing_tag(tag, verified["target_commitish"])
    latest = ["--latest=false"] if verified["prerelease"] else []
    print(gh("release", "edit", tag, "--repo", repo, "--draft=false", *latest).strip())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["stage", "publish"])
    parser.add_argument("path", type=Path)
    args = parser.parse_args()
    repo, tag = os.environ["GITHUB_REPOSITORY"], os.environ["RELEASE_TAG"]
    if args.action == "stage":
        stage(repo, tag, args.path)
    else:
        publish(repo, tag, json.loads(args.path.read_text(encoding="utf-8")),
                os.environ["SOURCE_VERSION"], args.path.parent / "evidence")


if __name__ == "__main__":
    main()
