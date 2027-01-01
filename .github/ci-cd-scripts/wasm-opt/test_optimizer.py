import io
import json
import os
from pathlib import Path
import runpy
import subprocess
import unittest
from unittest.mock import patch
import zipfile

wrapper = runpy.run_path(str(Path(__file__).with_name('wasm-opt')))
key = wrapper['key']
restore = wrapper['restore']
main = wrapper['main']


@patch.dict(os.environ, GITHUB_REPOSITORY='owner/app')
class OptimizerTest(unittest.TestCase):
    def test_exact_inputs(self):
        expected = key(b'one', ['-O'])
        self.assertNotEqual(expected, key(b'two', ['-O']))
        self.assertNotEqual(expected, key(b'one', ['-Oz']))
        with patch.dict(os.environ, BINARYEN_CORES='17'):
            self.assertNotEqual(expected, key(b'one', ['-O']))
        with patch.dict(key.__globals__, SHA256='another release'):
            self.assertNotEqual(expected, key(b'one', ['-O']))

    def lookup(self, *, producer=None, artifact=None, payload=b'\0asm\x01\0\0\0'):
        data = io.BytesIO()
        with zipfile.ZipFile(data, 'w') as z:
            z.writestr('optimized.wasm', payload)
        run = dict(
            id=17,
            path='.github/workflows/unit-tests.yml',
            event='push',
            head_branch='main',
            head_sha='abc',
            conclusion='success',
            head_repository={'full_name': 'owner/app'},
        )
        item = dict(
            id=23,
            name='key',
            expired=False,
            workflow_run=run.copy(),
            digest='sha256:' + wrapper['digest'](data.getvalue()),
        )
        run.update(producer or {})
        item.update(artifact or {})
        responses = {
            'artifacts?name=key&per_page=10': json.dumps({'artifacts': [item]}),
            'runs/17': json.dumps(run),
            'artifacts/23/zip': data.getvalue(),
        }
        with patch.dict(restore.__globals__, api=responses.__getitem__):
            return restore('key')

    def test_exact_main_hit(self):
        self.assertEqual(self.lookup(), b'\0asm\x01\0\0\0')

    def test_reject_untrusted_and_incomplete_producers(self):
        for change in (
            dict(event='pull_request'),
            dict(head_branch='topic'),
            dict(head_repository={'full_name': 'fork/app'}),
            dict(path='other.yml'),
            dict(head_sha='different'),
            dict(conclusion='failure'),
            dict(conclusion=None),
        ):
            with self.subTest(change=change):
                self.assertIsNone(self.lookup(producer=change))
        for change in (
            dict(expired=True),
            dict(name='different'),
            dict(workflow_run=None),
        ):
            self.assertIsNone(self.lookup(artifact=change))

    def test_invalid_artifact_is_a_failure(self):
        with self.assertRaisesRegex(ValueError, 'digest mismatch'):
            self.lookup(artifact={'digest': 'sha256:invalid'})
        with self.assertRaisesRegex(ValueError, 'Invalid optimized Wasm'):
            self.lookup(payload=b'bad')
        with self.assertRaises(subprocess.CalledProcessError):
            self.lookup(payload=b'\0asm\x01\0\0\0\x01\x04')

    def test_cold_optimizer_failure_propagates(self):
        def fail(args):
            raise subprocess.CalledProcessError(1, args)

        with (
            patch.dict(os.environ, KCL_OPT_MODE='read'),
            patch.dict(main.__globals__, restore=lambda _: None, optimize=fail),
            patch.object(Path, 'read_bytes', return_value=b'input'),
        ):
            with self.assertRaises(subprocess.CalledProcessError):
                main(['kcl_wasm_lib_bg.wasm', '-o', 'out', '-O'])


if __name__ == '__main__':
    unittest.main()
