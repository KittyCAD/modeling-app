import io
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import cache

wrapper = runpy.run_path(str(Path(__file__).with_name('wasm-opt')))
key = wrapper['key']
restore = wrapper['restore']
main = wrapper['main']


@patch.dict(os.environ, GITHUB_REPOSITORY='owner/app')
class OptimizerTest(unittest.TestCase):
    def test_binaryen_download_has_a_total_deadline_and_fails_closed(self):
        with (
            patch(
                'subprocess.check_output',
                side_effect=subprocess.TimeoutExpired('curl', 90),
            ) as curl,
            patch('subprocess.run') as install,
            self.assertRaises(subprocess.TimeoutExpired),
        ):
            wrapper['optimize'](['--version'])
        self.assertEqual(curl.call_args.kwargs.get('timeout'), 90)
        install.assert_not_called()

    def test_other_commands_reach_binaryen_unchanged(self):
        for args in (
            [],
            ['--version'],
            ['--help'],
            ['in', '-o', 'out', '-O'],
            ['kcl_wasm_lib_bg.wasm', '-o', 'out', '-Oz'],
        ):
            calls = []
            with (
                self.subTest(args=args),
                patch.dict(main.__globals__, optimize=calls.append),
            ):
                main(args)
                self.assertEqual(calls, [args])

    def test_exact_inputs(self):
        expected = key(b'one', ['-O'])
        self.assertNotEqual(expected, key(b'two', ['-O']))
        self.assertNotEqual(expected, key(b'one', ['-Oz']))
        with patch.dict(os.environ, BINARYEN_CORES='17'):
            self.assertNotEqual(expected, key(b'one', ['-O']))
        with patch.dict(key.__globals__, SHA256='another release'):
            self.assertNotEqual(expected, key(b'one', ['-O']))

    def lookup(
        self,
        *,
        producer=None,
        artifact=None,
        payload=b'\0asm\x01\0\0\0',
        member='optimized-17-1.wasm',
        newer=None,
        timeouts=None,
    ):
        data = io.BytesIO()
        with zipfile.ZipFile(data, 'w') as z:
            z.writestr(member, payload)
        run = dict(
            id=17,
            run_attempt=1,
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
        items = [item]
        if newer:
            items.insert(0, dict(item, id=24, workflow_run=dict(run, id=18)))
        responses = {
            'runs/18': json.dumps(dict(run, id=18, **(newer or {}))),
            'artifacts?name=key&per_page=10': json.dumps({'artifacts': items}),
            'runs/17': json.dumps(run),
            'artifacts/23/zip': data.getvalue(),
        }

        def respond(cmd, timeout):
            self.assertGreater(timeout, 0)
            if timeouts is not None:
                timeouts.append(timeout)
            return responses[cmd[-1].split('/actions/')[1]]

        with patch('subprocess.check_output', respond):
            return restore('key')

    def test_exact_attempt_only(self):
        for member in ('optimized-17-2.wasm', 'optimized-16-1.wasm', 'optimized.wasm'):
            with (
                self.subTest(member=member),
                self.assertRaisesRegex(ValueError, 'attempt'),
            ):
                self.lookup(member=member)

    def test_skip_unfinished_and_rerun_producers_before_download(self):
        # The newer ZIP has no download fixture. Selecting it fails this test.
        for newer in (dict(conclusion=None), dict(run_attempt=2)):
            self.assertEqual(self.lookup(newer=newer), self.lookup())
        # A green rerun with only an attempt-one artifact is a miss.
        self.assertIsNone(self.lookup(producer=dict(run_attempt=2)))

    def test_discovery_outage_warns_and_runs_the_real_build_path(self):
        for error in [
            subprocess.TimeoutExpired('gh', 20),
            subprocess.CalledProcessError(1, 'gh'),
        ]:
            with (
                self.subTest(error=error),
                patch('subprocess.check_output', side_effect=error),
                patch('builtins.print') as log,
                patch.dict(os.environ, KCL_OPT_MODE='read'),
                patch.object(Path, 'read_bytes', return_value=b'input'),
                patch.dict(main.__globals__, optimize=self.fail_optimizer),
                self.assertRaisesRegex(subprocess.CalledProcessError, 'exit status 7'),
            ):
                try:
                    main(['kcl_wasm_lib_bg.wasm', '-o', 'out', '-O'])
                finally:
                    self.assertIn('::warning::', log.call_args_list[0].args[0])

    def fail_optimizer(self, args):
        raise subprocess.CalledProcessError(7, args)

    def test_download_has_reserved_time_within_total_budget(self):
        timeouts = []
        with patch.object(cache.time, 'monotonic', side_effect=[0, 1, 9, 10]):
            self.lookup(timeouts=timeouts)
        self.assertEqual(timeouts, [9, 1, 10])
        with patch.object(cache.time, 'monotonic', side_effect=[0, 1, 11]):
            self.assertIsNone(self.lookup())

    def test_selected_download_deadline_is_fatal(self):
        with patch.object(cache.time, 'monotonic', side_effect=[0, 1, 9, 21]):
            with self.assertRaises(TimeoutError):
                self.lookup()

    def test_only_a_list_can_report_no_artifacts(self):
        for value in ({}, '', None, False, [None]):
            with (
                self.subTest(value=value),
                self.assertRaisesRegex(ValueError, 'artifact list'),
            ):
                cache.discover(
                    'key', 'owner/app', lambda _: json.dumps({'artifacts': value})
                )
        self.assertIsNone(
            cache.discover('key', 'owner/app', lambda _: '{"artifacts": []}')
        )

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

    def test_publish_only_valid_output_then_reuse_it_without_optimizing(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / 'kcl_wasm_lib_bg.wasm'
            source.write_bytes(b'input')
            target = Path(tmp) / 'out'
            args = [str(source), '-o', str(target), '-O']
            output = Path(tmp) / 'outputs'
            with (
                patch.dict(
                    os.environ,
                    KCL_OPT_MODE='publish',
                    RUNNER_TEMP=tmp,
                    GITHUB_RUN_ID='17',
                    GITHUB_RUN_ATTEMPT='1',
                    GITHUB_OUTPUT=str(output),
                ),
                patch.dict(
                    main.__globals__, optimize=lambda _: target.write_bytes(result)
                ),
            ):
                result = b'bad'
                with self.assertRaisesRegex(ValueError, 'Invalid optimized Wasm'):
                    main(args)
                self.assertFalse(output.exists())
                self.assertFalse((Path(tmp) / 'optimized-17-1.wasm').exists())
                result = b'\0asm\x01\0\0\0'
                main(args)
            name = key(b'input', ['-O'])
            self.assertEqual(output.read_text(), f'optimized={name}\n')
            result = (Path(tmp) / 'optimized-17-1.wasm').read_bytes()
            self.assertEqual(result, b'\0asm\x01\0\0\0')
            target.unlink()
            with (
                patch.dict(os.environ, KCL_OPT_MODE='read'),
                patch.dict(
                    main.__globals__,
                    restore={name: result}.__getitem__,
                    optimize=lambda _: self.fail('unexpected optimizer call'),
                ),
            ):
                main(args)
            self.assertEqual(target.read_bytes(), result)

    def test_cold_optimizer_failure_propagates(self):
        with (
            patch.dict(os.environ, KCL_OPT_MODE='read'),
            patch.dict(
                main.__globals__, restore=lambda _: None, optimize=self.fail_optimizer
            ),
            patch.object(Path, 'read_bytes', return_value=b'input'),
        ):
            with self.assertRaises(subprocess.CalledProcessError):
                main(['kcl_wasm_lib_bg.wasm', '-o', 'out', '-O'])


if __name__ == '__main__':
    unittest.main()
