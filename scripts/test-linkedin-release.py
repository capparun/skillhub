"""Check the actual archives, independently of the packager's exclusion rules."""
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
REQUIRED = {
    'package/doctor.mjs',
    'package/skills/cskh-linkedin-verify/scripts/smoke.mjs',
    'package/skills/cskh-linkedin/scripts/opencli.mjs',
    'package/runtime/packages/hunter-linkedin/profile-read-batch.js',
    'package/runtime/packages/linkedin-workflow/src/linkedin-cli.mjs',
}


class ReleaseContents(unittest.TestCase):
    def test_runtime_only(self):
        for flags in ([], ['--candidate']):
            with self.subTest(flags=flags), tempfile.TemporaryDirectory() as out:
                subprocess.run([sys.executable, 'scripts/build-linkedin-release.py',
                                '--output-dir', out, '--version', '99.0.0', *flags],
                               cwd=ROOT, check=True)
                with tarfile.open(next(Path(out).glob('*.tar.gz'))) as package:
                    names = set(package.getnames())
                    self.assertFalse(REQUIRED - names)
                    for name in names:
                        self.assertNotRegex(name.lower(), r'/(dev|tests?|__tests__|fixtures|__fixtures__|__mocks__|coverage)/|/(test-|darwin-|run-tests\.|e2e_test_plan\.)|\.(test|spec)\.')
                        if name.endswith('/package.json'):
                            manifest = json.load(package.extractfile(name))
                            for key in manifest.get('scripts', {}):
                                self.assertNotRegex(key, r'^(pre|post)?test(:|$)|^package:candidate$')
                            self.assertNotIn('test-prompts.json', manifest.get('files', []))


if __name__ == '__main__':
    unittest.main()
