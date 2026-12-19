"""Portable package checks; no compiler or network required."""
import importlib.util
from pathlib import Path
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location('quiz_build', Path(__file__).with_name('build.py'))
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


class PackageTests(unittest.TestCase):
    def test_release_version_matches_github_tag(self):
        self.assertEqual(build.release_version({'GITHUB_RUN_NUMBER': '10', 'GITHUB_RUN_ATTEMPT': '2'}), 'build-10-2')
        self.assertEqual(build.release_version({}), 'local')
        self.assertEqual(build.release_version({'GITHUB_RUN_NUMBER': '10/../', 'GITHUB_RUN_ATTEMPT': '1'}), 'local')
        self.assertEqual(build.release_version({'GITHUB_RUN_NUMBER': '01', 'GITHUB_RUN_ATTEMPT': '1'}), 'local')

    def test_project_root_does_not_depend_on_working_directory(self):
        self.assertEqual(build.ROOT, Path(__file__).resolve().parents[1])

    def test_payload_is_complete_and_excludes_sessions_and_build_tools(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / 'project'
            files = {
                'server.mjs': 'server', 'public/app.js': 'app', 'public/auto-media.js': 'auto',
                'public/media/test.wav': 'sound', 'quizzes/test/quiz.json': '{}',
                'tools/editor.mjs': 'editor', 'tools/qr_svg.mjs': 'qr', 'tools/vendor/qrcode-generator.cjs': 'vendor',
                'tools/vendor/qrcode-generator.source.json': '{}',
                'data/test/config.json': 'private-pin', 'data/test/state.json': 'private-token',
                'launcher/vendor/package.py': 'dependency', 'release/old.exe': 'old',
                'public/.env': 'private-env', 'public/__pycache__/test.pyc': 'cache',
            }
            for name, content in files.items():
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content)
            node = Path(temp) / 'node.exe'
            node.write_bytes(b'node-runtime')
            first, second = Path(temp) / 'one.zip', Path(temp) / 'two.zip'
            build.create_payload(root, node, first)
            build.create_payload(root, node, second)
            self.assertEqual(first.read_bytes(), second.read_bytes())
            with zipfile.ZipFile(first) as archive:
                self.assertEqual(set(archive.namelist()), {
                    'node.exe', 'server.mjs', 'public/app.js', 'public/auto-media.js', 'public/media/test.wav',
                    'quizzes/test/quiz.json', 'tools/editor.mjs', 'tools/qr_svg.mjs',
                    'tools/vendor/qrcode-generator.cjs', 'tools/vendor/qrcode-generator.source.json',
                })
                self.assertEqual(archive.read('node.exe'), b'node-runtime')
                self.assertIsNone(archive.testzip())

    def test_invalid_node_is_rejected_before_packaging(self):
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaises(FileNotFoundError):
                build.resolve_node(str(Path(temp) / 'missing.exe'))


if __name__ == '__main__':
    unittest.main()
