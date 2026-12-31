import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from '@playwright/test'
import JSZip from 'jszip'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { compileWorld } from '../src/lib/playground/worldCompiler.ts'

const archive = resolve(
  'local-archive/Zookeeper trials/Pinewater Trials/.zoo/playground'
)
const renderer = resolve('.vite/renderer/main_window')
let browser
before(async () => {
  assert.ok(
    existsSync(join(archive, 'world.git')),
    'These replays require the private Pinewater Trials archive. See ZOO-PLAY.md.'
  )
  for (const name of ['draft.html', 'world.html']) {
    assert.ok(
      existsSync(join(renderer, name)),
      'Build the desktop renderer with npm run tronb:vite:prod first.'
    )
  }
  browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
})
after(() => browser?.close())

async function revision(version, portal) {
  const root = portal
    ? join(archive, 'portals', portal, '.zoo/playground')
    : archive
  const git = (...args) =>
    execFileSync('git', [`--git-dir=${join(root, 'world.git')}`, ...args], {
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    })
  const id = git('rev-list', '--first-parent', '--reverse', 'main')
    .toString()
    .trim()
    .split('\n')[version - 1]
  assert.ok(id, `Missing archived revision v${version}`)
  const zip = await JSZip.loadAsync(git('archive', '--format=zip', id))
  const files = {}
  for (const file of Object.values(zip.files)) {
    if (!file.dir) files[file.name] = await file.async('string')
  }
  return files
}

async function play(t, files, previousView) {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } })
  const faults = []
  t.after(async () => {
    await page.close()
    assert.deepEqual(faults, [])
  })
  page.on('pageerror', (error) => faults.push(error.message))
  await page.clock.install()
  await page.route('**/*', (route) => {
    const url = route.request().url()
    for (const name of ['draft.html', 'world.html']) {
      if (url === 'https://play.localhost/' + name)
        return route.fulfill({ path: join(renderer, name) })
    }
    return route.abort()
  })
  await page.goto('https://play.localhost/draft.html')
  await page.evaluate(
    (start) => {
      const { port1, port2 } = new MessageChannel()
      window.port = port1
      port1.onmessage = ({ data }) => {
        if (data.type === 'fault') {
          window.fault = data.value
          throw new Error(data.value)
        }
        if (data.type === 'ready') window.ready = true
        if (data.type === 'snapshot') window.view = data.value.view
      }
      document
        .querySelector('iframe')
        .contentWindow.postMessage(start, '*', [port2])
    },
    {
      type: 'start-world',
      script: compileWorld(files),
      boot: true,
      saved: '[]',
      previousView,
    }
  )
  await page.waitForFunction(() => window.ready || window.fault)
  assert.equal(await page.evaluate(() => window.fault), undefined)
  await page.frameLocator('iframe').locator('#world').focus()
  async function view() {
    return page.evaluate(
      () =>
        new Promise((resolve) => {
          function result({ data }) {
            if (data.type !== 'result' || data.id !== 'state') return
            window.port.removeEventListener('message', result)
            resolve(window.view)
          }
          window.port.addEventListener('message', result)
          window.port.postMessage({ type: 'snapshot', id: 'state' })
        })
    )
  }
  return { page, view }
}

test('lakehouse shelf changes visibly without changing the rest of the room', async (t) => {
  const before = await revision(38)
  const after = await revision(39)
  const paths = new Set([...Object.keys(before), ...Object.keys(after)])
  assert.deepEqual(
    [...paths].filter((path) => before[path] !== after[path]),
    ['buildings.ts']
  )
  async function room(files) {
    const { page } = await play(t, files, {
      x: -3.42,
      y: 1.716,
      z: -2.92,
      yaw: -0.319,
      pitch: -0.18,
      time: 5,
      keeper: { x: -5, z: -1.5, yaw: 0, following: false },
    })
    return PNG.sync.read(await page.screenshot())
  }
  const original = await room(before)
  const edited = await room(after)
  const { width, height } = original
  const mask = new PNG({ width, height })
  const changed = pixelmatch(
    original.data,
    edited.data,
    mask.data,
    width,
    height,
    { diffMask: true, threshold: 0.05 }
  )
  let shelf = 0
  for (let y = 0; y < height; y++) {
    for (let x = 270; x < 660; x++) {
      if (mask.data[(width * y + x) * 4 + 3]) shelf++
    }
  }
  assert.ok(
    shelf > 5000 && shelf > 0.85 * changed,
    `${shelf} of ${changed} changed pixels on shelf`
  )
})

test('Moonvale pickup gives exactly one midair boost', async (t) => {
  const { page, view } = await play(t, await revision(2, 'moonvale'), {
    moon: { x: 159, y: 211, collected: [], stars: 0 },
  })
  await page.clock.pauseAt(new Date(Date.now() + 2000))
  assert.equal((await view()).moon.moth, 'carried')
  await page.keyboard.press('Space')
  await page.clock.runFor(480)
  assert.ok((await view()).moon.vy > 0)
  await page.keyboard.press('e')
  await page.clock.runFor(48)
  const boosted = (await view()).moon
  assert.equal(boosted.moth, 'used')
  assert.ok(boosted.vy < -250)
  await page.clock.runFor(480)
  await page.keyboard.press('e')
  await page.clock.runFor(48)
  assert.ok((await view()).moon.vy > 0)
})

test('Pocket Rally eases lane changes, repeats held steering and ramps turbo', async (t) => {
  const { page, view } = await play(t, await revision(11, 'pocket-rally'), {
    course: Array(12).fill('.*.').join('/'),
    home: false,
    race: { phase: 'ready', passed: 0, distance: 0, coins: 0 },
  })
  await page.clock.pauseAt(new Date(Date.now() + 2000))
  async function advance(ms) {
    await page.clock.runFor(ms)
    return (await view()).race
  }
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowLeft')
  const tap = await advance(80)
  assert.equal(tap.lane, 0)
  assert.ok(tap.position > 0 && tap.position < 1)
  assert.ok((await advance(320)).position < 0.05)
  await page.keyboard.down('ArrowRight')
  assert.equal((await advance(160)).lane, 1)
  assert.equal((await advance(112)).lane, 2)
  await page.keyboard.up('ArrowRight')
  await page.keyboard.press('Shift')
  const ramp = await advance(80)
  assert.ok(ramp.speed > 1 && ramp.speed < 1.5)
  assert.ok((await advance(400)).speed > 1.55)
  await page.keyboard.press('Shift')
  const cruise = await advance(480)
  assert.ok(Math.abs(cruise.speed - 1) < 0.03)
  assert.equal(cruise.passed, 1)
})

test('Pinewater switches to Dockside by keyboard and back to Ranger by button', async (t) => {
  const { page, view } = await play(t, await revision(40))
  const frame = page.frameLocator('iframe')
  assert.equal((await view()).outfit, 'ranger')
  await page.keyboard.press('o')
  const button = frame.getByRole('button', { name: /Outfit: Dockside/ })
  await button.waitFor()
  assert.equal((await view()).outfit, 'dockside')
  await button.click()
  assert.equal((await view()).outfit, 'ranger')
})
