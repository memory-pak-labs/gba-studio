import hashlib
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile
from bootstrap_checksums import build_checksums, expected_packages, normalized, verify_packaging_run_source, verify_portable_archives


class BootstrapChecksumsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.version = '0.1.0-rc.5'; self.tag = 'v'+self.version; self.sha = 'a'*40
        (self.root/'GBA-Studio-windows-x64').mkdir(); (self.root/'GBA-Studio-linux-x64').mkdir(); (self.root/'extras').mkdir()
        for name in expected_packages(self.version):
            platform = 'windows' if name.endswith('.exe') or name.endswith('-win.zip') or '-windows-' in name else 'linux'
            (self.root/f'GBA-Studio-{platform}-x64'/name).write_bytes(name.encode())
        self.assets = {}; files=[]
        for arch in ['arm64','x64']:
            for ext in ['dmg','zip']:
                name=f'GBA-Studio-{self.version}-macOS-{arch}.{ext}'
                part=f'upload-chunk-mac-{arch}-{ext}-000.part'; data=name.encode(); h=hashlib.sha256(data).hexdigest()
                files.append({'name':name,'bytes':len(data),'sha256':h,'parts':[{'name':part,'bytes':len(data),'sha256':h}]})
                self.assets[part]={'state':'uploaded','size':len(data),'digest':'sha256:'+h}
        self.manifest={'tag':self.tag,'sourceTagTarget':self.sha,'files':files}
        for name in ['BUILD_INFO.json','VALIDATION.md','RELEASE_NOTES.md'] + [f'GBA-Studio-{self.version}-macos-{arch}-licenses-and-sources.zip' for arch in ['arm64','x64']]:
            data=name.encode();(self.root/'extras'/name).write_bytes(data)
            self.assets[name]={'state':'uploaded','size':len(data),'digest':'sha256:'+hashlib.sha256(data).hexdigest()}

    def tearDown(self): self.tmp.cleanup()
    def check(self): return build_checksums(self.root,self.manifest,self.version,self.tag,self.sha,self.assets)
    def test_builds_all_16_hashes(self):
        self.assertEqual(len(self.check()),16)
        self.assertEqual(normalized('GBA Studio Setup '+self.version+'.exe',self.version),'GBA.Studio.Setup.'+self.version+'.exe')
    def test_accepts_identified_draft_installers_without_chunks(self):
        for file in self.manifest['files']:
            self.assets[file['name']] = {'state': 'uploaded', 'size': file['bytes'], 'digest': 'sha256:' + file['sha256']}
        self.assertEqual(self.check(), build_checksums(self.root, None, self.version, self.tag, self.sha, self.assets))
        self.assets[self.manifest['files'][0]['name']]['digest'] = 'missing'
        with self.assertRaises(AssertionError):
            build_checksums(self.root, None, self.version, self.tag, self.sha, self.assets)

    def test_rejects_changed_chunk(self):
        self.assets[self.manifest['files'][0]['parts'][0]['name']]['digest']='sha256:'+'0'*64
        with self.assertRaises(AssertionError): self.check()
    def test_rejects_wrong_source_commit(self):
        self.manifest['sourceTagTarget']='b'*40
        with self.assertRaises(AssertionError): self.check()
    def test_rejects_unexpected_or_missing_package(self):
        (self.root/'GBA-Studio-linux-x64'/'unrelated.zip').write_bytes(b'x')
        with self.assertRaises(AssertionError): self.check()

    def test_verifies_portable_archive_layout_and_integrity(self):
        windows = self.root / 'GBA-Studio-windows-x64' / f'GBA Studio-{self.version}-win.zip'
        linux = self.root / 'GBA-Studio-linux-x64' / f'GBA-Studio-{self.version}-linux-x64.tar.gz'
        with zipfile.ZipFile(windows, 'w') as archive:
            archive.writestr('gba-studio.exe', b'executable')
            archive.writestr('resources/app.asar', b'application')
        with tarfile.open(linux, 'w:gz') as archive:
            for name in ('portable/gba-studio', 'portable/resources/app.asar'):
                member = tarfile.TarInfo(name)
                member.size = 4
                archive.addfile(member, io.BytesIO(b'test'))
        (self.root / 'GBA-Studio-windows-x64' / f'GBA.Studio-{self.version}-win.zip').unlink()
        verify_portable_archives(self.root, self.version)
        linux.write_bytes(linux.read_bytes()[:-4])
        with self.assertRaises(EOFError):
            verify_portable_archives(self.root, self.version)

    @patch('bootstrap_checksums.gh')
    def test_accepts_packaging_with_only_release_qa_changes(self, gh):
        gh.side_effect = [
            json.dumps({
                'head_sha': 'b' * 40, 'conclusion': 'success',
                'path': '.github/workflows/desktop-packages.yml',
            }),
            json.dumps({
                'status': 'ahead', 'merge_base_commit': {'sha': self.sha},
                'files': [{'filename': 'apps/desktop-electron/scripts/smoke-electron-welcome.mjs'}],
            }),
        ]
        verify_packaging_run_source('owner/repo', 123, self.sha)

    @patch('bootstrap_checksums.gh')
    def test_rejects_packaging_with_product_changes(self, gh):
        gh.side_effect = [
            json.dumps({
                'head_sha': 'b' * 40, 'conclusion': 'success',
                'path': '.github/workflows/desktop-packages.yml',
            }),
            json.dumps({
                'status': 'ahead', 'merge_base_commit': {'sha': self.sha},
                'files': [{'filename': 'apps/desktop-electron/package.json'}],
            }),
        ]
        with self.assertRaisesRegex(AssertionError, 'Unexpected packaged source changes'):
            verify_packaging_run_source('owner/repo', 123, self.sha)

if __name__ == '__main__': unittest.main()
