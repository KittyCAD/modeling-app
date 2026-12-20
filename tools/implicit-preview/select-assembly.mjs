// Pick foreground and occluded faces in the real local editor.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import { attachSelectionObservations } from './select-editor-browser.mjs'

const [output, fixturePath] = process.argv.slice(2)
assert.ok(output && fixturePath, 'Usage: select-assembly.mjs OUTPUT FIXTURE')
const fixture = await readFile(fixturePath, 'utf8')
const app = new URL(process.env.ZDS_URL ?? 'http://127.0.0.1:15199')
const engine = new URL(
  process.env.EDITOR_ENGINE_WS ?? 'ws://127.0.0.1:18108/ws/modeling/commands'
)
const native = process.env.EDITOR_MODE === 'native'
const expectUnsupported = process.env.EDITOR_EXPECT_UNSUPPORTED === '1'
assert.ok(!(native && expectUnsupported), 'The refusal control needs implicit mode')
for (const [url, protocol] of [[app, 'http:'], [engine, 'ws:']]) {
  assert.equal(url.protocol, protocol)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  assert.ok(!url.username && !url.password && !url.search && !url.hash)
}
await mkdir(output, { recursive: true })
const project = 'selection-assembly'
const seed = new URL('/__selection_assembly__', app)
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN,
  headless: false,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
})
const evidence = { mode: native ? 'native' : 'implicit', revisions: [], sockets: [] }
const glbs = new Map()
const refusals = new Map()
const fields = new Map()
let page
try {
  const context = await browser.newContext({
    viewport: { width: 1300, height: 900 },
    serviceWorkers: 'block',
  })
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === app.origin
      ? route.continue()
      : route.abort()
  )
  const engineSocket = (url) =>
    url.origin === engine.origin && url.pathname === engine.pathname
  await context.routeWebSocket(
    (url) => !engineSocket(url) && url.host !== app.host,
    (socket) => socket.close()
  )
  await context.route(seed.href, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Assembly</title>' })
  )
  page = await context.newPage()
  page.on('websocket', (socket) => {
    const url = new URL(socket.url())
    if (!engineSocket(url)) return
    evidence.sockets.push(url.searchParams.has('implicit_field') ? 'implicit' : 'native')
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string') return
      let message
      try {
        message = JSON.parse(payload)
      } catch {
        return
      }
      if (message.type === 'implicit_selection_glb_result')
        glbs.set(message.execution_token, message)
      if (message.type === 'implicit_selection_glb_error')
        refusals.set(message.execution_token, message.reason)
      if (message.type === 'implicit_snapshot_result')
        fields.set(message.execution_token, message.native_solids)
    })
  })
  await page.goto(seed.href)
  await page.evaluate(async ({ project, fixture }) => {
    const root = await navigator.storage.getDirectory()
    const documents = await root.getDirectoryHandle('documents', { create: true })
    const folder = await documents.getDirectoryHandle(project, { create: true })
    async function write(dir, name, data) {
      const handle = await dir.getFileHandle(name, { create: true })
      const stream = await handle.createWritable()
      await stream.write(data)
      await stream.close()
    }
    await write(folder, 'main.kcl', fixture)
    await write(root, 'settings.toml', [
      '[settings.modeling]',
      'use_local_renderer = true',
      'enable_ssao = false',
      'camera_projection = "orthographic"',
      '[settings.plugins]',
      'zookeeper = false',
      'cloud-sync = false',
    ].join('\n'))
  }, { project, fixture })
  const editor = new URL('/local/' + encodeURIComponent('/documents/' + project), app)
  await page.goto(editor.href)
  await page.bringToFront()
  await page.waitForFunction(
    () => window.app?.settings.actor.getSnapshot().matches('idle'),
    null,
    { timeout: 90000 }
  )
  const deadline = Date.now() + 90000
  while (!(await page.evaluate(attachSelectionObservations))) {
    assert.ok(Date.now() < deadline, 'No connected local editor')
    await page.waitForTimeout(200)
  }
  async function ready(previous) {
    await page.waitForFunction(
      ({ previous, native }) => {
        const s = window.selectionEvidence.state()
        if (s?.failure) throw new Error('KCL execution failed')
        return (
          s?.revision > previous &&
          !s.running &&
          s.pickingEnabled &&
          s.currentLocalPicker &&
          (native || (s.implicitToken && s.selectionToken === s.implicitToken))
        )
      },
      { previous, native },
      { timeout: 90000 }
    )
    await page.evaluate(() => window.selectionEvidence.topCamera())
    return page.evaluate(() => window.selectionEvidence.state())
  }
  async function click(world, caseName, previous, expectHit = true) {
    evidence.pendingWitness = { caseName, world, expectHit }
    const pixel = await page.evaluate(
      (point) => window.selectionEvidence.project(point),
      world
    )
    await page.mouse.click(pixel.x, pixel.y)
    const selected = await page.waitForFunction(
      ({ previous, expectHit }) => {
        const references = window.selectionEvidence.state()?.references ?? []
        if (!expectHit) return references.length === 0
        return references.find(
          ({ reference }) => reference.type === 'face' && reference.face_id !== previous
        )
      },
      { previous, expectHit },
      { timeout: 6000 }
    )
    const hit = expectHit ? await selected.jsonValue() : null
    await selected.dispose()
    if (hit) assert.equal(hit.artifact?.type, 'cap')
    await page.screenshot({ path: output + '/' + caseName + '.png' })
    delete evidence.pendingWitness
    return { caseName, world, pixel, hit }
  }
  const face = (witness) => witness.hit.reference.face_id
  async function verify(name, before, isWide) {
    const model = await ready(before)
    const rear = await click([38, 0, 6], name + '-rear', null)
    const front = await click([20, 0, 6], name + '-occluded', face(rear))
    const bore = await click([2, 0, 6], name + '-bore', face(front))
    assert.equal(face(rear), face(bore))
    const aperture = await click([-8, 0, 6], name + '-aperture', face(bore), !isWide)
    if (!isWide) assert.equal(face(aperture), face(front))
    const revision = { name, model, witnesses: [rear, front, bore, aperture] }
    if (!native) {
      const message = glbs.get(model.selectionToken)
      assert.equal(fields.get(model.implicitToken), 0)
      assert.equal(message?.native_solids, 0)
      const glb = Buffer.from(message.glb, 'base64')
      assert.equal(glb.length, message.bytes)
      assert.equal(glb.toString('ascii', 0, 4), 'glTF')
      const count = glb.readUInt32LE(12)
      const ir = JSON.parse(glb.toString('utf8', 20, 20 + count))
        .extensions.KITTYCAD_boundary_representation
      assert.equal(ir.solids.length, 2)
      const owners = ir.solids.map(({ shells, extras }) => ({
        body: extras.KITTYCAD.uuid,
        faces: shells.flatMap(([i]) =>
          ir.shells[i].faces.map(([index]) => ir.faces[index].extras.KITTYCAD.uuid)
        ),
      }))
      const ownerOf = (witness) =>
        owners.find(({ faces }) => faces.includes(face(witness)))?.body
      assert.ok(ownerOf(front) && ownerOf(rear))
      assert.notEqual(ownerOf(front), ownerOf(rear))
      revision.selection = {
        bytes: message.bytes,
        buildMs: message.build_ms,
        nativeSolids: message.native_solids,
        owners,
      }
      await writeFile(output + '/' + name + '.glb', glb)
    }
    evidence.revisions.push(revision)
    return model
  }
  if (expectUnsupported) {
    while (!refusals.size) {
      assert.ok(Date.now() < deadline, 'No explicit selection refusal')
      await page.waitForTimeout(200)
    }
    const model = await page.evaluate(() => window.selectionEvidence.state())
    const reason = refusals.get(model.implicitToken)
    assert.equal(reason, 'unsupported')
    assert.equal(fields.get(model.implicitToken), 0)
    assert.equal(model.pickingEnabled, false)
    assert.equal(model.selectionToken, null)
    evidence.refusal = { model, reason, nativeSolids: 0 }
    await page.screenshot({ path: output + '/unsupported.png' })
  } else {
    const before = await verify('wide', -1, true)
    const codeButton = page.getByTestId('code-pane-button')
    if ((await codeButton.getAttribute('aria-expanded')) !== 'true')
      await codeButton.click()
    const code = page.getByTestId('area-editors.code').locator('.cm-content')
    await code.focus()
    const marker = 'circle(start = [12,'
    const markerOffset = fixture.indexOf(marker)
    assert.ok(markerOffset >= 0)
    await code.evaluate((element, offset) => {
      const editor = window.EditorView.findFromDOM(element)
      if (!editor) throw new Error('The Code pane has no mounted editor')
      editor.focus()
      editor.dispatch({
        selection: { anchor: offset, head: offset + 2 },
        scrollIntoView: true,
      })
    }, markerOffset + marker.indexOf('12'))
    await page.keyboard.insertText('6')
    assert.equal(
      await page.evaluate(() => window.selectionEvidence.source()),
      fixture.replace(marker, 'circle(start = [6,')
    )
    const after = await verify('narrow', before.revision, false)
    if (!native) assert.notEqual(before.selectionToken, after.selectionToken)
  }
  assert.deepEqual([...new Set(evidence.sockets)], [evidence.mode])
} catch (failure) {
  evidence.failure = { message: failure.message }
  if (page) {
    evidence.failure.model = await page
      .evaluate(() => window.selectionEvidence?.state())
      .catch(() => null)
    await page.screenshot({ path: output + '/blocked.png' }).catch(() => {})
  }
  throw failure
} finally {
  await browser.close()
  await writeFile(output + '/evidence.json', JSON.stringify(evidence, null, 2) + '\n')
}
