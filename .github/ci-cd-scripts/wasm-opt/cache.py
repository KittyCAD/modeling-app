"""Read exact optimizer results only from successful App Tests pushes to main."""

import hashlib
import io
import json
import os
import subprocess
import time
import zipfile


def digest(data):
    return hashlib.sha256(data).hexdigest()


def payload(run_id, attempt):
    # GitHub reuses a run ID across attempts. The ZIP digest binds this filename.
    return f'optimized-{run_id}-{attempt}.wasm'


def unpack(item, run, data):
    if item['digest'] != 'sha256:' + digest(data):
        raise ValueError('Optimized Wasm artifact digest mismatch')
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        expected = payload(run['id'], run['run_attempt'])
        if archive.namelist() != [expected]:
            raise ValueError('Unexpected optimized Wasm contents or producer attempt')
        return validate(archive.read(expected))


def validate(result):
    if not result.startswith(b'\0asm\x01\0\0\0'):
        raise ValueError('Invalid optimized Wasm')
    subprocess.run(
        [
            'node',
            '-e',
            'if (!WebAssembly.validate(require("node:fs").readFileSync(0))) process.exit(1)',
        ],
        input=result,
        check=True,
    )
    return result


def restore(name):
    repo = os.environ['GITHUB_REPOSITORY']
    # Reserve at least half of the 20-second API budget for the ZIP.
    deadline = time.monotonic() + 10

    def api(path):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError('Optimizer API deadline reached')
        return subprocess.check_output(
            ['gh', 'api', f'repos/{repo}/actions/{path}'], timeout=remaining
        )

    # Only discovery is optional. Once selected, downloading and validating
    # the exact producer's output must succeed or the build stays red.
    try:
        match = discover(name, repo, api)
    except (
        TimeoutError,
        subprocess.TimeoutExpired,
        subprocess.CalledProcessError,
    ) as error:
        print(
            f'::warning::Optimizer discovery failed ({type(error).__name__}). Running Binaryen.',
            flush=True,
        )
        return None
    if match is None:
        return None
    deadline += 10
    item, run = match
    return unpack(item, run, api(f'artifacts/{item["id"]}/zip'))


def discover(name, repo, api):
    items = json.loads(api(f'artifacts?name={name}&per_page=10'))['artifacts']
    if not isinstance(items, list) or not all(isinstance(i, dict) for i in items):
        raise ValueError('Invalid optimizer artifact list')
    for item in items:
        producer = item.get('workflow_run') or {}
        if (
            item['expired']
            or item['name'] != name
            or producer.get('head_branch') != 'main'
        ):
            continue
        run = json.loads(api(f'runs/{producer["id"]}'))
        if (
            run['id'] == producer['id']
            # Failed-job reruns can retain an older artifact with the same run ID.
            # Skip these before selecting any download, even on a green rerun.
            and run['run_attempt'] == 1
            and run['path'] == '.github/workflows/unit-tests.yml'
            and run['event'] == 'push'
            and run['head_branch'] == 'main'
            and run['head_repository']['full_name'] == repo
            and run['head_sha'] == producer['head_sha']
            and run['conclusion'] == 'success'
        ):
            return item, run
    return None
