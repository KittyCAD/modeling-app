// Opt-in live check for a local field scene served by serve-gallery.mjs.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { chromium } from '@playwright/test'

const [project, output] = process.argv.slice(2)
assert(project && output, 'Usage: node tools/implicit-preview/g4-scene.mjs PROJECT_DIR OUTPUT_DIR')
const origin = process.env.G4_ORIGIN ?? 'http://127.0.0.1:15498'
const mode = process.env.G4_MODE ?? 'implicit'
const expectVisible = Number(process.env.G4_VISIBLE ?? 0)
const expectSelectable = Number(process.env.G4_SELECTABLE ?? 0)
const files = await Promise.all(
  (await readdir(project))
    .filter((file) => file.endsWith('.kcl'))
    .sort()
    .map(async (file) => [file, await readFile(join(project, file), 'utf8')])
)
assert(files.some(([file]) => file === 'main.kcl'), 'PROJECT_DIR needs main.kcl')
await mkdir(output, { recursive: true })
const result = { project: basename(resolve(project)), origin, mode, files: files.length, errors: [], wire: [], states: [] }
const args = ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist']
if (process.env.G4_UNPACED === '1') args.push('--disable-frame-rate-limit', '--disable-gpu-vsync')
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || undefined,
  headless: false,
  args,
})
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
const devtools = await page.context().newCDPSession(page)
page.on('pageerror', error => result.errors.push(error.message))
page.on('websocket', socket => {
  if (!socket.url().includes('/ws/modeling/commands')) return
  socket.on('framereceived', ({ payload }) => {
    if (typeof payload !== 'string' || !/^\{"type":"implicit_/.test(payload)) return
    const msg = JSON.parse(payload)
    result.wire.push({
      stage: msg.type, token: msg.execution_token, bytes: msg.bytes,
      envelopeBytes: Buffer.byteLength(payload), nativeSolids: msg.native_solids,
      omitted: msg.omitted_body_ids?.length ?? 0, reason: msg.reason,
      buildMs: msg.build_ms,
    })
  })
})
await page.addInitScript(({mode, holdSelector}) => {
  localStorage.setItem('playwright', 'true')
  sessionStorage.setItem('zoo.localGeometryMode', mode)
  if (!holdSelector) return
  window.WebSocket = class extends WebSocket {
    constructor(...args) {
      super(...args)
      this.addEventListener('message', event => {
        if (
          window.g4HeldSelector ||
          typeof event.data !== 'string' ||
          !/^\{"type":"implicit_selection_glb_/.test(event.data)
        ) return
        event.stopImmediatePropagation()
        const {execution_token: token} = JSON.parse(event.data)
        window.g4HeldSelector = {
          token,
          release: () => this.dispatchEvent(new MessageEvent('message', {data: event.data})),
        }
      }, {capture: true})
    }
  }
}, {mode, holdSelector: process.env.G4_HOLD_SELECTOR === '1'})
await page.route('**/demo', async route => {
  const response = await route.fetch()
  const template = await response.text()
  const body = template.replace(/const files=.*\n/, () =>
    'const files=' + JSON.stringify(files).replaceAll('<', '\\u003c') + '\n')
  assert(body !== template)
  await route.fulfill({ response, body })
})
await page.route(/\/@vite\/client(\?|$)/, async route => {
  const response = await route.fetch()
  const body = (await response.text()).replace('setupForwardConsoleHandler(transport, forwardConsole);', '')
  await route.fulfill({ response, body })
})

const viewport = '[data-modeling-viewport]'
function readScene(viewport) {
  const view = document.querySelector(viewport)
  const scene = view?.playwrightScene
  const renderer = scene?.sceneInfra?.localRenderer
  const execution = view?.playwrightModeling?.viewExecution.state.peek()
  const field = scene?.runtime.implicitField.peek()
  const model = renderer?.implicitModel
  const visibleIds = new Set()
  const pickerOwners = new Set()
  const filter = renderer?.host.selectionFilter.peek()
  model?.root.traverse(mesh => {
    if (mesh.userData.implicitBodyId) visibleIds.add(mesh.userData.implicitBodyId)
  })
  if (
    !visibleIds.size &&
    renderer?.selectionGlbToken === field?.token &&
    (renderer?.currentModel?.visible || renderer?.drawnModel?.visible)
  ) {
    renderer.currentModel?.traverse(mesh => {
      if (mesh.userData.selectionBodyUuid) visibleIds.add(mesh.userData.selectionBodyUuid)
    })
  }
  for (const targets of renderer?.targetsByEntityId.values() ?? []) {
    for (const mesh of targets) {
      if (!renderer.isSelectable(mesh, filter)) continue
      const owner = mesh.userData.selectionBodyUuid ?? mesh.userData.implicitBodyId
      if (visibleIds.has(owner)) pickerOwners.add(owner)
    }
  }
  const fieldOwners = field?.kind === 'ready' ? field.field.bodies.length : null
  const fieldHeights = field?.kind === 'ready'
    ? [...new Set(field.field.bodies.map(body => {
      const [low, high] = 'prototype' in body ? body.bounds : [body.low, body.high]
      return Math.round((high[2] - low[2]) * 1000) / 1000
    }))].sort((a, b) => a - b)
    : null
  return {
    executing: execution?.running,
    error: execution?.error?.message,
    token: field?.kind === 'ready' ? field.token : null,
    visible: visibleIds.size,
    fieldOwners,
    fieldHeights,
    selectable: pickerOwners.size,
    pickerToken: renderer?.implicitSelectionToken ?? renderer?.implicitBodySelectionToken,
    pickerStage: renderer?.implicitSelectionAttempt?.stage,
    activeGeometry: scene?.machineInput.manager.implicitFieldEnabled() ? 'implicit' : 'native',
    generation: scene?.runtime.executionRevision.peek(),
    refinement: model?.progressive ?? null,
    refinementFailure: renderer?.container.dataset.implicitMeshRefinement,
    detail: renderer?.container.dataset.implicitMeshDetail,
    frames: renderer?.container.dataset.implicitMeshFrames,
    meshGeometryBytes: Number(renderer?.container.dataset.implicitMeshGeometryBytes) || null,
    drawnTriangles: Number(renderer?.container.dataset.implicitDrawnTriangles) || null,
    nativeStatus: renderer?.container.dataset.backgroundNativePreview,
    nativeFinal: !!renderer?.currentModel?.visible &&
      renderer.nativeFinalModelVersion === renderer.executionVersion &&
      renderer.currentModel.children.length > 0,
    timer: renderer?.host.firstFrame?.peek(),
    selectionGlb: renderer?.selectionGlbTiming,
  }
}
function readOwnership(viewport) {
  const scene = document.querySelector(viewport)?.playwrightScene
  const renderer = scene?.sceneInfra?.localRenderer
  const current = scene?.runtime.implicitField.peek()
  const fieldOwners = current?.kind === 'ready' ? current.field.bodies.map(body => body.body) : []
  const meshOwners = new Set()
  const pickerOwners = new Set()
  const faceOwners = new Set()
  const availableFaceIds = new Set()
  const nativeOwners = new Set()
  renderer?.implicitModel?.root.traverse(mesh => {
    if (mesh.userData.implicitSurfaceMesh && mesh.userData.implicitBodyId)
      meshOwners.add(mesh.userData.implicitBodyId)
  })
  const filter = renderer?.host.selectionFilter.peek()
  for (const targets of renderer?.targetsByEntityId.values() ?? []) {
    for (const target of targets) {
      const owner = target.userData.selectionBodyUuid ?? target.userData.implicitBodyId
      if (owner && filter && renderer.isSelectable(target, filter)) pickerOwners.add(owner)
      if (owner && target.userData.faceUuid) {
        faceOwners.add(owner)
        availableFaceIds.add(target.userData.faceUuid)
      }
    }
  }
  if (renderer?.currentModel?.visible && renderer.nativeFinalModelVersion === renderer.executionVersion)
    renderer.currentModel.traverse(mesh => {
      if (mesh.userData.selectionBodyUuid) nativeOwners.add(mesh.userData.selectionBodyUuid)
    })
  return {
    fieldOwners: fieldOwners.sort(),
    meshOwners: [...meshOwners].sort(),
    pickerOwners: [...pickerOwners].sort(),
    faceOwners: [...faceOwners].sort(),
    availableFaces: availableFaceIds.size,
    nativeOwners: [...nativeOwners].sort(),
  }
}
async function observe(until, timeout = Number(process.env.G4_TIMEOUT_MS ?? 100_000)) {
  const deadline = Date.now() + timeout
  let previous
  while (Date.now() < deadline) {
    const state = await page.evaluate(readScene, viewport)
    const signature = JSON.stringify(state)
    if (signature !== previous) {
      const row = { ...state, timeMs: Date.now(), heap: await devtools.send('Runtime.getHeapUsage') }
      result.states.push(row)
      console.log(JSON.stringify(row))
      previous = signature
    }
    if (until(state) || state.error) return state
    await page.waitForTimeout(250)
  }
  throw Error('Timed out waiting for scene')
}
const settled = (state) => !state.executing && state.visible > 0 && state.timer?.elapsedMs != null &&
  (!state.refinement || state.refinement === 'complete' || !!state.refinementFailure) &&
  ['installed', 'field-bodies', 'failed', 'unavailable'].includes(state.pickerStage)
const open = () => page.goto(origin + '/demo', { waitUntil: 'commit' })
const selectBodies = async () => {
  await page.getByTestId('selection-filter-status').click({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Bodies', exact: true }).click()
}
try {
  await open()
  await page.waitForURL('**/local/**', { waitUntil: 'commit' })
  if (process.env.G4_EDIT_MATCH) {
    const initial = await observe(state => state.visible > 0 && !!state.token && !!state.detail)
    assert(initial.token && !initial.error)
    if (process.env.G4_HOLD_SELECTOR === '1') {
      await page.waitForFunction(token => window.g4HeldSelector?.token === token, initial.token)
    }
    // Change an authored dimension after the initial field appeared, while
    // preview refinement and picker delivery may still be active.
    await page.evaluate(({ viewport, match, replacement }) => {
      const editor = document.querySelector(viewport).playwrightModeling.executor.editor
      const source = editor.contents.peek()
      const start = source.indexOf(match)
      if (start < 0) throw Error('Missing edit input')
      editor.dispatch({ changes: { from: start, to: start + match.length, insert: replacement } })
    }, { viewport, match: process.env.G4_EDIT_MATCH, replacement: process.env.G4_EDIT_REPLACEMENT })
    result.abandoned = initial
    result.final = await observe(state => state.token !== initial.token && settled(state))
    assert.notEqual(result.final.token, initial.token)
    assert.notEqual(result.final.pickerToken, initial.token)
    if (process.env.G4_HOLD_SELECTOR === '1') {
      await page.evaluate(() => window.g4HeldSelector.release())
      await page.waitForTimeout(400)
      result.afterLateSelector = await page.evaluate(readScene, viewport)
      assert.equal(result.afterLateSelector.token, result.final.token)
      assert.equal(result.afterLateSelector.pickerToken, result.final.pickerToken)
    }
  } else {
    result.final = await observe(mode === 'implicit' ? settled : state => state.nativeFinal)
  }
  assert(!result.final.error, result.final.error)
  if (mode === 'implicit' && (expectSelectable || process.env.G4_PICK_WITNESSES)) {
    await selectBodies()
    result.final = await observe(state => settled(state) &&
      (!expectSelectable || state.selectable === expectSelectable))
  }
  if (expectVisible) {
    assert.equal(result.final.fieldOwners, expectVisible)
    assert.equal(result.final.visible, expectVisible)
  }
  if (expectSelectable) assert.equal(result.final.selectable, expectSelectable)
  if (process.env.G4_RECORD_OWNERS === '1')
    result.ownership = await page.evaluate(readOwnership, viewport)
  if (process.env.G4_HEIGHT_MM) {
    assert(result.final.fieldHeights.includes(Number(process.env.G4_HEIGHT_MM)))
  }
  if (process.env.G4_PICK_WITNESSES) {
    await page.evaluate(async focus => {
      const helper = await import('/tools/implicit-preview/select-editor-browser.mjs')
      if (!await helper.attachSelectionObservations(false)) throw Error('Viewport unavailable')
      if (focus) await window.selectionEvidence.focusTop(focus.center, focus.distance)
    }, process.env.G4_PICK_TOP ? JSON.parse(process.env.G4_PICK_TOP) : null)
    result.picks = []
    for (const point of JSON.parse(process.env.G4_PICK_WITNESSES)) {
      const { pixel, expected } = await page.evaluate(({viewport, point}) => {
        const view = document.querySelector(viewport)
        const field = view.playwrightScene.runtime.implicitField.peek().field
        const owners = field.bodies.filter(body => {
          const [lo, hi] = 'prototype' in body ? body.bounds : [body.low, body.high]
          return point.every((v, i) => v >= lo[i] - 1e-5 && v <= hi[i] + 1e-5)
        })
        if (owners.length !== 1) throw Error('Witness has no unique field owner')
        return { pixel: window.selectionEvidence.project(point), expected: owners[0].body }
      }, { viewport, point })
      await page.mouse.move(pixel.x, pixel.y)
      await page.mouse.click(pixel.x, pixel.y)
      await page.waitForFunction(({viewport, expected}) => {
        const scene = document.querySelector(viewport)?.playwrightScene
        const graph = scene?.runtime.state.peek()?.artifactGraph
        return scene?.selection.displayed.peek().some(({reference}) => {
          if (reference.type !== 'solid3d') return false
          const {solid3d_id: id} = reference
          const body = graph?.get(expected)
          return id === expected || (body?.type === 'path' && body.sweepId === id &&
            graph?.get(id)?.pathId === expected)
        })
      }, {viewport, expected}, {timeout: 5000}
      )
      result.picks.push({point, owner: expected})
    }
    assert.equal(new Set(result.picks.map(pick => pick.owner)).size, result.picks.length)
  }
  if (process.env.G4_HANDOFF === '1') {
    result.handoff = await observe(state => state.activeGeometry === 'native' && state.nativeFinal)
    assert(result.handoff.nativeFinal)
    if (process.env.G4_RECORD_OWNERS === '1')
      result.nativeOwnership = await page.evaluate(readOwnership, viewport)
  }
  if (process.env.G4_SECTION_Y_MM) {
    const segments = await page.evaluate(({viewport, y}) => {
      const renderer = document.querySelector(viewport).playwrightScene.sceneInfra.localRenderer
      const level = -y / 1000
      const sections = []
      const Vector = renderer.camera.position.constructor
      renderer.implicitModel?.root.traverse(mesh => {
        if (!mesh.userData.implicitSurfaceMesh) return
        const geometry = mesh.geometry
        const {position} = geometry.attributes
        const index = geometry.index
        const corners = [new Vector(), new Vector(), new Vector()]
        for (let i = 0; i < (index?.count ?? position.count); i += 3) {
          corners.forEach((p, j) => {
            p.fromBufferAttribute(position, index?.getX(i + j) ?? i + j)
              .applyMatrix4(mesh.matrixWorld)
          })
          const crossings = corners.flatMap((a, j) => {
            const b = corners[(j + 1) % 3]
            if ((a.z < level) === (b.z < level)) return []
            const t = (level - a.z) / (b.z - a.z)
            return [[1000 * (a.x + (b.x - a.x) * t), 1000 * (a.y + (b.y - a.y) * t)]]
          })
          if (crossings.length === 2) sections.push(crossings)
        }
      })
      return sections
    }, {viewport, y: Number(process.env.G4_SECTION_Y_MM)})
    assert(segments.length > 0, 'No progressive mesh crosses the witness section')
    await writeFile(join(output, 'section-mm.json'), JSON.stringify(segments))
  }
  await page.locator(viewport).screenshot({ path: join(output, 'viewport.png') })
} catch (error) {
  result.failure = String(error)
  process.exitCode = 1
} finally {
  if (process.platform === 'linux') {
    // RSS is for the browser process tree at the end, not GPU allocation.
    const { stdout } = spawnSync('ps', ['-eo', 'pid=,ppid=,rss='], { encoding: 'utf8' })
    const processes = stdout?.trim().split('\n').map(line => line.trim().split(/\s+/).map(Number)) ?? []
    const browserDevtools = await browser.newBrowserCDPSession()
    const browserPid = (await browserDevtools.send('SystemInfo.getProcessInfo').catch(() => null))
      ?.processInfo.find(info => info.type === 'browser')?.id
    if (browserPid) {
      const root = new Set([browserPid])
      let added
      do {
        added = false
        for (const [pid, parent] of processes) {
          if (!root.has(pid) && root.has(parent)) { root.add(pid); added = true }
        }
      } while (added)
      result.browserTreeRSSKiB = processes.filter(([pid]) => root.has(pid))
        .reduce((total, [, , rss]) => total + rss, 0)
    }
  }
  await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2) + '\n')
  await browser.close()
}
