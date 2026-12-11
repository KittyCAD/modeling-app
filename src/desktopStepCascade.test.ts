import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import { connect } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { runDesktopStepCascade } from '@src/desktopStepCascade'

const python = ['python3', 'python'].find(
  (command) =>
    spawnSync(
      command,
      ['-c', 'import sys; sys.exit(sys.version_info.major != 3)'],
      { windowsHide: true }
    ).status === 0
)

// The same child-process boundary as a live job, with a deterministic router
// that records whether the desktop gave it permission to spend.
const fixture = `
import argparse, hashlib, json, subprocess, sys
from pathlib import Path
p = argparse.ArgumentParser()
for key in ('config', 'source', 'output'):
    p.add_argument('--' + key, type=Path)
p.add_argument('--local-only', action='store_true')
p.add_argument('--verify-existing-native', action='store_true')
p.add_argument('--desktop-preview', action='store_true')
p.add_argument('--check-native-repair', action='store_true')
p.add_argument('--repair-native', action='store_true')
a = p.parse_args()
root = a.output
decisions = root / 'decisions'
decisions.mkdir(parents=True, exist_ok=True)
config = json.loads(a.config.read_text())
if config.get('wait_for_cancel'):
    subprocess.run([sys.executable, '-c', """
import socket, sys
from pathlib import Path
with socket.socket() as server:
    server.bind(('127.0.0.1', 0))
    server.listen()
    server.settimeout(15)
    Path(sys.argv[1]).write_text(str(server.getsockname()[1]))
    while True:
        server.accept()[0].close()
""", str(root / 'worker-port')], check=True)
if a.check_native_repair:
    saved = json.loads((decisions / 'input.json').read_text())
    print(json.dumps({'can_repair': saved['status'] == 'export_error'}))
    raise SystemExit
assert a.desktop_preview or a.verify_existing_native or a.repair_native
with (root / 'calls.txt').open('a') as log:
    print('repair' if a.repair_native else 'verify' if a.verify_existing_native else 'local' if a.local_only else 'paid', file=log)
out = {'source_sha256': hashlib.sha256(a.source.read_bytes()).hexdigest()}
if config.get('export_error') and not a.local_only and not a.repair_native:
    out.update(status='export_error', validation_reason='KCL execution failed: BooleanSubtract', native_verification={'export_engine': 'zoo_native'})
elif 'reason' in config and not a.local_only:
    out.update(status='unresolved', validation_reason=config['reason'])
elif config['partial'] and a.local_only:
    out.update(status='needs_zookeeper')
    if 'fallback_input' in config:
        out['fallback_input'] = config['fallback_input']
else:
    program = root / 'candidate.kcl'
    program.write_bytes(bytes([255]) if config.get('invalid_utf8') else b'width = 5mm')
    digest = hashlib.sha256(program.read_bytes()).hexdigest()
    out.update(status='pass', model_dispatched=not a.local_only, winner='native' if a.local_only else 'zookeeper',
               model={'kcl_path': str(program), 'kcl_sha256': digest if not config.get('stale') else '0'*64})
    if a.verify_existing_native or a.repair_native:
        out['model']['export_engine'] = 'zoo_native'
        if a.repair_native:
            out['native_repair'] = {'status':'pass'}
        out['model']['step_sha256'] = 'a'*64
        out['native_verification'] = {'status':'pass', 'source_sha256':out['source_sha256'], 'kcl_sha256':digest, 'step_sha256':out['model']['step_sha256']}
(decisions / 'input.json').write_text(json.dumps(out))
`

describe.skipIf(!python)('desktop STEP cascade process boundary', () => {
  let root: string
  let config: string
  let id: string
  const bytes = new Uint8Array([1, 2, 3])
  const run = (allowFallback: boolean, source = bytes) =>
    runDesktopStepCascade(
      id,
      1,
      allowFallback,
      source,
      root,
      new AbortController().signal
    )
  const calls = () =>
    fs.readFile(path.join(root, `${id}-1`, 'run', 'calls.txt'), 'utf8')
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'desktop-cascade-'))
    id = randomUUID()
    config = path.join(root, 'config.json')
    const worker = path.join(root, 'router.py')
    await fs.writeFile(worker, fixture)
    vi.stubEnv('ZDS_STEP_CASCADE_PYTHON', python)
    vi.stubEnv('ZDS_STEP_CASCADE_CONFIG', config)
    vi.stubEnv('ZDS_STEP_CASCADE_OUTPUT', root)
    vi.stubEnv('ZDS_STEP_CASCADE_RUNNER', worker)
  })
  afterEach(async () => {
    vi.unstubAllEnvs()
    await fs.rm(root, { recursive: true, force: true })
  })
  test('returns the sealed local project and refuses any subsequent fallback', async () => {
    await fs.writeFile(config, '{"partial":false}')
    expect(await run(false)).toMatchObject({
      files: { 'main.kcl': 'width = 5mm' },
    })
    await expect(run(true)).rejects.toThrow('not awaiting ZooKeeper')
    expect((await calls()).trim()).toBe('local')
  })
  test('canceling stops the router and its running child before releasing the conversion', async () => {
    await fs.writeFile(config, '{"wait_for_cancel":true}')
    const controller = new AbortController()
    const pending = runDesktopStepCascade(
      id,
      1,
      false,
      bytes,
      root,
      controller.signal
    )
    const rejected = expect(pending).rejects.toThrow('interrupted')
    const portFile = path.join(root, `${id}-1`, 'run', 'worker-port')
    const port = await vi.waitFor(
      async () => {
        const port = Number(await fs.readFile(portFile, 'utf8'))
        expect(port).toBeGreaterThan(0)
        return port
      },
      { timeout: 5000 }
    )
    const connectToWorker = () =>
      new Promise<void>((resolve, reject) => {
        const socket = connect(port, '127.0.0.1', () => {
          socket.destroy()
          resolve()
        })
        socket.once('error', reject)
      })
    try {
      await connectToWorker()
    } finally {
      controller.abort()
    }
    await rejected
    await expect(connectToWorker()).rejects.toMatchObject({
      code: 'ECONNREFUSED',
    })
  })
  test('resumes only the same pending source and permits one paid dispatch', async () => {
    await fs.writeFile(config, '{"partial":true}')
    expect(await run(false)).toEqual({ needsCredits: true })
    await expect(run(true, new Uint8Array([4]))).rejects.toThrow(
      'not awaiting ZooKeeper'
    )
    expect((await calls()).trim()).toBe('local')
    expect(await run(true)).toMatchObject({
      files: { 'main.kcl': 'width = 5mm' },
    })
    await expect(run(true)).rejects.toThrow('not awaiting ZooKeeper')
    expect((await calls()).trim().split(/\r?\n/)).toEqual(['local', 'paid'])
  })
  test('blocks paid dispatch when cancellation arrives while opening its log', async () => {
    await fs.writeFile(config, '{"partial":true}')
    await run(false)
    const controller = new AbortController()
    const open = fs.open.bind(fs)
    const logOpen = vi
      .spyOn(fs, 'open')
      .mockImplementationOnce(async (file, flags, mode) => {
        const handle = await open(file, flags, mode)
        controller.abort()
        return handle
      })
    try {
      await expect(
        runDesktopStepCascade(id, 1, true, bytes, root, controller.signal)
      ).rejects.toMatchObject({ name: 'AbortError' })
      expect((await calls()).trim()).toBe('local')
    } finally {
      logOpen.mockRestore()
    }
  })
  test.each(['blank', 'kangaroo_partial', 'search_pending'])(
    'reports %s at the credit prompt without dispatching',
    async (fallbackInput) => {
      await fs.writeFile(
        config,
        JSON.stringify({ partial: true, fallback_input: fallbackInput })
      )
      expect(await run(false)).toEqual({ needsCredits: true, fallbackInput })
      expect((await calls()).trim()).toBe('local')
    }
  )
  test('rejects output whose hash disagrees with the verified project', async () => {
    await fs.writeFile(config, '{"partial":false,"stale":true}')
    await expect(run(false)).rejects.toThrow('verified KCL project changed')
  })
  test('offers repair for the saved native error and opens the verified revision', async () => {
    await fs.writeFile(
      config,
      JSON.stringify({ partial: true, export_error: true })
    )
    const repair = (source = bytes) =>
      runDesktopStepCascade(
        id,
        1,
        'repair-native',
        source,
        root,
        new AbortController().signal
      )
    await run(false)
    expect(await run(true)).toMatchObject({
      repairState: 'available',
      error: expect.stringContaining('BooleanSubtract'),
    })
    await expect(repair(new Uint8Array([9]))).rejects.toThrow(
      'Saved source differs'
    )
    expect(await repair()).toMatchObject({ nativeVerified: true })
    expect((await calls()).trim().split(/\r?\n/)).toEqual([
      'local',
      'paid',
      'repair',
    ])
  })
  test('shows the measured reason for an unresolved fallback', async () => {
    await fs.writeFile(
      config,
      JSON.stringify({
        partial: true,
        reason: 'Expected one solid; measured two.',
      })
    )
    await run(false)
    await expect(run(true)).rejects.toThrow('Expected one solid; measured two.')
  })
  test('rejects a file that would change bytes when saved by Open KCL', async () => {
    await fs.writeFile(config, '{"partial":false,"invalid_utf8":true}')
    await expect(run(false)).rejects.toThrow()
  })
  test('rechecks the exact saved fallback without a second paid dispatch', async () => {
    await fs.writeFile(config, '{"partial":true}')
    await run(false)
    await run(true)
    const replay = (digest: string) =>
      runDesktopStepCascade(
        id,
        1,
        'verify-native',
        bytes,
        root,
        new AbortController().signal,
        { 'main.kcl': digest }
      )
    await expect(replay('changed')).rejects.toThrow(
      'Saved project or source differs'
    )
    const digest = createHash('sha256').update('width = 5mm').digest('hex')
    expect(await replay(digest)).toMatchObject({ nativeVerified: true })
    expect((await calls()).trim().split(/\r?\n/)).toEqual([
      'local',
      'paid',
      'verify',
    ])
  })
})
