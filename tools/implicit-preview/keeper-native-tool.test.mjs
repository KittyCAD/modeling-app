import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { startLocalEngineKeeper } from './keeper-native-tool.mjs'

test('local helper sets the Engine asset directory and starts field rendering lazily', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeper-tool-test-'))
  const executable = join(directory, 'worker.mjs')
  // Protocol doubles check setup and socket cleanup without starting Engine or GPU.
  await writeFile(
    executable,
    `#!${process.execPath}
import { connect } from 'node:net'
const render = process.argv[2] === '--worker'
const native = process.argv[2] === '--native-screenshot-worker'
const socket = connect(process.argv[3])
const send = (header, bytes = Buffer.alloc(0)) => {
  socket.write(Buffer.concat([Buffer.from(JSON.stringify(header) + '\\n'), bytes]))
}
socket.on('connect', () => send({ready: 1}))
let input = Buffer.alloc(0)
socket.on('data', (chunk) => {
  input = Buffer.concat([input, chunk])
  for (;;) {
    const end = input.indexOf(10)
    if (end < 0) return
    const request = JSON.parse(input.subarray(0, end))
    const consumed = end + 1 + (request.bytes ?? 0)
    if (input.length < consumed) return
    input = input.subarray(consumed)
    const {id, revision, mode} = request
    if (render) {
      const jpegTag = Buffer.from([255, 216, 255])
      send({id, revision, bytes: jpegTag.length,
        images: [{view: request.views[0], bytes: jpegTag.length}]}, jpegTag)
    } else if (native) {
      send({id, revision, mode, nativeSolids: 1, bytes: 0, images: [], workDir: process.cwd()})
    } else {
      const payload = request.snapshot !== false && request.source !== 'bad'
        ? Buffer.from('{}')
        : Buffer.alloc(0)
      const error = request.source === 'bad' ? {kind: 'execution', message: 'bad KCL'} : undefined
      send({id, revision, mode, nativeSolids: 0, bytes: payload.length, error, workDir: process.cwd()}, payload)
    }
  }
})
`,
    { mode: 0o700 }
  )
  let keeper, nativeKeeper
  try {
    keeper = await startLocalEngineKeeper({
      engine: executable,
      renderer: executable,
      shader: '/unused.wgsl',
      mode: 'field',
    })
    nativeKeeper = await startLocalEngineKeeper({
      engine: executable,
      engineCwd: directory,
    })
    for (const session of [nativeKeeper, keeper]) {
      for (const snapshotViews of [['left'], ['top', 'top']]) {
        await assert.rejects(
          session.execute({ source: 'good', snapshotViews }),
          /distinct supported named views/
        )
      }
    }
    const noViews = await keeper.execute({ source: 'good' })
    assert.equal(noViews.ok, true)
    assert.equal(noViews.engine.bytes, 0)
    assert.equal(
      noViews.engine.workDir,
      fileURLToPath(new URL('../../../engine', import.meta.url))
    )
    assert.equal(keeper.startup.renderer, undefined)

    const failure = await keeper.execute({
      source: 'bad',
      snapshotViews: ['top'],
    })
    assert.equal(failure.ok, false)
    assert.deepEqual(failure.images, [])
    assert.equal(keeper.startup.renderer, undefined)

    const result = await keeper.execute({
      source: 'good',
      snapshotViews: ['top'],
    })
    assert.equal(result.revision, 3)
    assert.equal(result.images[0].view, 'top')
    assert.equal(keeper.startup.renderer.ready, 1)
    const closing = keeper.close()
    assert.equal(keeper.close(), closing)
    await closing
    assert.throws(() => keeper.execute({ source: 'good' }), /closed/)

    const nativeResult = await nativeKeeper.execute({ source: 'good' })
    assert.equal(nativeResult.revision, 1)
    assert.equal(nativeResult.engine.mode, 'native')
    assert.equal(nativeResult.engine.workDir, directory)
  } finally {
    await keeper?.close()
    await nativeKeeper?.close()
    await rm(directory, { recursive: true, force: true })
  }
})
