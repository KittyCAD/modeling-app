import { runInNewContext } from 'node:vm'
import {
  characterChanged,
  compileWorld,
  worldPatch,
} from '@src/lib/playground/worldCompiler'
import { expect, it } from 'vitest'

it('reuses only unchanged world modules and follows additions that shadow imports', () => {
  const cache = new Map()
  const files = {
    'game.ts': 'globalThis.name = require("./data")',
    'data.json': '"old"',
  }
  expect(run(compileWorld(files, cache)).name).toBe('old')
  const first = cache.get('game.ts')
  expect(
    run(compileWorld({ ...files, 'data.json': '"new"' }, cache)).name
  ).toBe('new')
  expect(cache.get('game.ts')).toBe(first)
  expect(
    run(compileWorld({ ...files, 'data.ts': 'module.exports="winner"' }, cache))
      .name
  ).toBe('winner')
  expect(cache.has('data.json')).toBe(false)
  expect(() => compileWorld({ ...files, 'data.json': 'bad' }, cache)).toThrow()
  expect(run(compileWorld(files, cache)).name).toBe('old')
})

it('keeps shared avatar imports in the sandbox and reviews outfit edits and removals', () => {
  const files = {
    'game.ts':
      "import {createKeeper} from '@zoo/keeper';globalThis.costume=createKeeper('workwear')",
  }
  const libraries = {
    '@zoo/keeper': { createKeeper: (costume: string) => costume },
  }
  expect(run(compileWorld(files), { __libraries: libraries }).costume).toBe(
    'workwear'
  )
  expect(
    characterChanged(files, {
      'game.ts': files['game.ts'].replace('workwear', 'ranger'),
    })
  ).toBe(true)
  expect(characterChanged(files, { 'game.ts': '' })).toBe(true)
  expect(() =>
    compileWorld({ 'game.ts': "import '@zoo/keeper/host'" })
  ).toThrow()
})

it('sends changes to imported face geometry for review without reviewing unrelated scenery', () => {
  const files = {
    'keeper.ts': "import './character/face'",
    'character/face.ts': "import './lips.js'",
    'character/lips.ts': "import './face'",
    'lake.ts': 'export const waves = true',
  }
  expect(characterChanged(files, { ...files, 'lake.ts': '' })).toBe(false)
  expect(characterChanged(files, { ...files, 'character/lips.ts': '' })).toBe(
    true
  )
})

// Only the literal fixtures in this test run in Node. Real worlds run inside
// the sandboxed frame. Disabling code generation also exercises direct factories.
function run(script: string, context: Record<string, unknown> = {}) {
  runInNewContext(script, context, {
    contextCodeGeneration: { strings: false, wasm: false },
    timeout: 1000,
  })
  return context
}

// Cold scripts call installLayers. Hot patches export the same factory map.
// Keep construction and invocation of both forms inside the fixture VM.
function layers(script?: string) {
  expect(script).toBeTruthy()
  return run(`
    globalThis.playground = {
      installLayers(entries) { globalThis.pending = entries }
    }
    ${script?.replace(/^export default /, 'globalThis.pending = ')}
    globalThis.layers = Object.fromEntries([...pending].map(([name, create]) => {
      if (create === null) return [name, null]
      const styles = new Map(), data = new Map()
      const value = create(styles, data)
      return [name, {value, styles: Object.fromEntries(styles), data: Object.fromEntries(data)}]
    }))
  `).layers
}

it('collects scoped styles and raw JSON on cold start and hot replacement', () => {
  const config = 'live/parts/labels.json'
  const style = 'live/parts/hud.css'
  const files = {
    'game.ts': 'globalThis.running = true',
    'live/hud.ts': `
      import './parts/hud.css'
      module.exports = require('./parts/labels.json').title
    `,
    [config]: '{ "title": "Lap" }\n',
    [style]: 'b { color: red }',
    'live/types.d.ts': 'declare const typeOnly: string',
  }
  const cache = new Map()
  expect(worldPatch(undefined, files, cache)).toBeUndefined()
  expect(layers(compileWorld(files, cache))).toEqual({
    'live/hud.ts': {
      value: 'Lap',
      styles: { [style]: files[style] },
      data: { [config]: files[config] },
    },
  })
  const next = { ...files, [config]: '{"title":"Time"}\n' }
  const patch = worldPatch({ files, version: 4 }, next, cache)
  expect(patch).toMatchObject({ base: 4, json: {} })
  expect(layers(patch?.layers)).toEqual({
    'live/hud.ts': {
      value: 'Time',
      styles: { [style]: files[style] },
      data: { [config]: next[config] },
    },
  })
  const restyled = { ...next, [style]: 'b { color: purple }' }
  const css = worldPatch({ files: next, version: 5 }, restyled, cache)
  expect(css?.styles).toBeUndefined()
  expect(layers(css?.layers)).toEqual({
    'live/hud.ts': {
      value: 'Time',
      styles: { [style]: restyled[style] },
      data: { [config]: next[config] },
    },
  })
})

it('patches a core stylesheet without replacing layers or restarting the core', () => {
  const files = {
    'game.ts': 'import "./main.css"',
    'main.css': 'a { color: blue }',
    'live/music.ts': 'module.exports = 1',
  }
  const styles = { 'main.css': 'a { color: green }' }
  expect(
    worldPatch({ files, version: 3 }, { ...files, ...styles }, new Map())
  ).toEqual({
    base: 3,
    json: {},
    styles,
  })
})

it('adds and removes entries in both directions when restoring a revision', () => {
  const shared = {
    'game.ts': 'throw new Error("core reran during a patch")',
    'live/untouched.ts': 'throw new Error("unrelated layer restarted")',
  }
  const files = { ...shared, 'live/before.ts': 'module.exports = 1' }
  const next = { ...shared, 'live/after.js': 'module.exports = 2' }
  const cache = new Map()
  // The host has compiled the target snapshot before calculating its patch.
  compileWorld(next, cache)
  const forward = worldPatch({ files, version: 7 }, next, cache)
  expect(forward?.base).toBe(7)
  expect(layers(forward?.layers)).toEqual({
    'live/before.ts': null,
    'live/after.js': { value: 2, styles: {}, data: {} },
  })
  compileWorld(files, cache)
  const restore = worldPatch({ files: next, version: 8 }, files, cache)
  expect(restore?.base).toBe(8)
  expect(layers(restore?.layers)).toEqual({
    'live/after.js': null,
    'live/before.ts': { value: 1, styles: {}, data: {} },
  })
})

it('replaces only consumers of a changed transitive helper, each with isolated state', () => {
  const files = {
    'game.ts': '',
    'live/first.ts': 'module.exports = require("./parts/counter")',
    'live/second.ts': 'module.exports = require("./parts/counter")',
    'live/unrelated.ts': 'module.exports = true',
    'live/parts/counter.ts': 'module.exports = ++require("../../seed").value',
    'seed.ts': 'exports.value = 2',
  }
  const next = { ...files, 'seed.ts': 'exports.value = 8' }
  const patch = worldPatch({ files, version: 1 }, next, new Map())
  expect(layers(patch?.layers)).toEqual({
    'live/first.ts': { value: 9, styles: {}, data: {} },
    'live/second.ts': { value: 9, styles: {}, data: {} },
  })
})

it('relinks an unchanged layer when a same-name file shadows its import', () => {
  const files = {
    'game.ts': '',
    'live/label.ts': 'module.exports = require("../theme")',
    'theme.json': '"original"',
  }
  const cache = new Map()
  compileWorld(files, cache)
  const next = { ...files, 'theme.ts': 'module.exports = "new"' }
  const patch = worldPatch({ files, version: 4 }, next, cache)
  expect(layers(patch?.layers)).toEqual({
    'live/label.ts': { value: 'new', styles: {}, data: {} },
  })
  expect(cache.has('theme.json')).toBe(false)
})

it('falls back to a full world when an edit also changes core code', () => {
  const files = {
    'game.ts': 'import "./helper"',
    'helper.ts': 'export const n = 1',
    'live/hud.ts': 'import "../helper"',
  }
  const before = { files, version: 2 }
  const cache = new Map()
  const broken = { files: { 'game.ts': 'import "./missing"' }, version: 1 }
  expect(worldPatch(broken, files, cache)).toBeUndefined()
  expect(
    worldPatch(before, { ...files, 'helper.ts': 'export const n = 2' }, cache)
  ).toBeUndefined()
  expect(
    worldPatch(before, { ...files, 'game.ts': '', 'live/hud.ts': '' }, cache)
  ).toBeUndefined()
})

it('links relative files, aliases, directory indexes and cyclic CommonJS once', () => {
  const script = compileWorld({
    'game.ts': `
      import type { Config } from './types-only'
      import { total } from './gameplay'
      import { count } from '@src/lib/playground/counter'
      const result: Config = { total, count }
      globalThis.result = result
    `,
    'gameplay/index.ts': `
      import { count } from '../counter.js'
      import { scale } from '@src/lib/utils'
      export const total = count * scale
    `,
    'counter.ts': `
      exports.count = 3
      const value = require('./loop')
      globalThis.visits = (globalThis.visits ?? 0) + 1
      globalThis.message = value
    `,
    'loop.js': 'module.exports = require("./counter").count',
    'utils.ts': 'export const scale: number = 2',
    'notes.md': 'Not a game module.',
  })
  expect(run(script)).toMatchObject({
    visits: 1,
    message: 3,
    result: { total: 6, count: 3 },
  })
})

it('compiles classic TSX and JSX with and without React imports', () => {
  const script = compileWorld({
    'game.ts': `
      import { createRoot } from 'react-dom/client'
      import { hud } from './hud'
      createRoot().render(hud)
    `,
    'hud.tsx': `
      import React from 'react'
      import title from './title.jsx'
      import * as T from 'three'
      const score: number = T.score
      export const hud = <>{title}<b>{score}</b></>
    `,
    'title.jsx': 'export default <i>Lake</i>',
  })
  let rendered: unknown
  run(script, {
    __libraries: {
      react: {
        Fragment: 'fragment',
        createElement: (
          type: string,
          props: unknown,
          ...children: unknown[]
        ) => [type, props, ...children],
      },
      'react-dom/client': {
        createRoot: () => ({
          render: (v: unknown) => {
            rendered = v
          },
        }),
      },
      three: { score: 42 },
    },
  })
  expect(rendered).toEqual([
    'fragment',
    null,
    ['i', null, 'Lake'],
    ['b', null, 42],
  ])
})

it('keeps JSON and CSS as data and applies an imported style once', () => {
  const css = 'a::before { content: "</style> require(removed)"; }'
  const script = compileWorld({
    'game.ts': `
      import './main.css'
      import config from './config.json'
      require('./main.css')
      globalThis.label = config.label
    `,
    'config.json': '{"label":"require(removed)"}',
    'main.css': css,
  })
  const styles: { textContent: string }[] = []
  const context = run(script, {
    document: {
      createElement: (name: string) => ({ name }),
      head: {
        appendChild: (style: { textContent: string }) => styles.push(style),
      },
    },
  })
  expect(context.label).toBe('require(removed)')
  expect(styles).toEqual([{ name: 'style', textContent: css }])
})

it('never runs side effects during compilation or follows imports in text', () => {
  const script = compileWorld({
    'game.ts': `
      // require('missing')
      const message = "require('unavailable')"
      throw new Error(message)
    `,
  })
  expect(() => run(script)).toThrow("require('unavailable')")
})

it('identifies missing entry points, malformed modules and invalid JSON', () => {
  expect(() => compileWorld({})).toThrow('game.ts')
  expect(() =>
    compileWorld({
      'game.ts': "import './bad'",
      'bad.ts': 'const broken: string = ;',
    })
  ).toThrow('bad.ts')
  expect(() =>
    compileWorld({
      'game.ts': "import './bad.json'",
      'bad.json': '{"a":}',
    })
  ).toThrow('bad.json')
})

it.each([
  './missing',
  '../outside',
  'node:fs',
  'constructor',
  'https://example.org/x.js',
  'three/examples/jsm/extra.js',
])('rejects unavailable module %s', (request) => {
  expect(() =>
    compileWorld({
      'game.ts': `import '${request}'`,
      '../outside.ts': '',
    })
  ).toThrow(request)
})

it('accepts the registered Three helpers and reports missing runtime libraries', () => {
  const script = compileWorld({
    'game.ts': `
      import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
      import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
      globalThis.shape = mergeGeometries(RoundedBoxGeometry)
    `,
  })
  expect(() => run(script)).toThrow('RoundedBoxGeometry')
  expect(
    run(script, {
      __libraries: {
        'three/examples/jsm/geometries/RoundedBoxGeometry.js': {
          RoundedBoxGeometry: 2,
        },
        'three/examples/jsm/utils/BufferGeometryUtils.js': {
          mergeGeometries: (n: number) => n * 3,
        },
      },
    }).shape
  ).toBe(6)
})
