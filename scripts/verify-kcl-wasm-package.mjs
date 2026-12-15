import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript-eslint-typescript'

const name = '@kittycad/kcl-wasm-lib'
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))
const kcl = '@settings(kclVersion = 3.0)\nwidth = 10mm\n'

// Resolve bare imports from the consumer. Changing the process directory would
// still allow this script to import the SDK's transitive copy of the package.
async function withConsumer(archive, check) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'kcl-consumer-'))
  try {
    writeFileSync(join(dir, 'package.json'), '{"private":true,"type":"module"}')
    execFileSync(
      'npm',
      [
        'install',
        '--offline',
        '--cache',
        join(dir, 'cache'),
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        archive,
      ],
      { cwd: dir, stdio: 'inherit' }
    )
    const location = `node_modules/${name}`
    const { packages } = readJson(join(dir, 'package-lock.json'))
    assert.deepEqual(Object.keys(packages).sort(), ['', location])
    const installed = join(dir, location)
    const manifest = readJson(join(installed, 'package.json'))
    assert.equal(manifest.name, name)
    for (const key of [
      'dependencies',
      'optionalDependencies',
      'peerDependencies',
      'bundledDependencies',
      'bundleDependencies',
    ]) {
      assert.equal(manifest[key], undefined, `Unexpected ${key}`)
    }
    const module = join(dir, 'consumer.mjs')
    writeFileSync(
      module,
      `export const locate = spec => import.meta.resolve(spec)
export const load = spec => import(spec)
`
    )
    const consumer = await import(pathToFileURL(module))
    function load(file) {
      const spec = file ? `${name}/${file}` : name
      const path = fileURLToPath(consumer.locate(spec))
      assert.equal(realpathSync(path), join(installed, file ?? manifest.main))
      return consumer.load(spec)
    }
    await check({
      dir,
      installed,
      manifest,
      load,
      integrity: packages[location].integrity,
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// The compiler can resolve a .js specifier to the adjacent .ts source even
// when the JavaScript file or one of its exports is missing.
function runtimeExports(bindings, files) {
  const program = ts.createProgram(
    files.map((file) => join(bindings, file)),
    {
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      types: [],
      noEmit: true,
    }
  )
  const checker = program.getTypeChecker()
  const modules = new Map()
  for (const file of files) {
    const source = program.getSourceFile(join(bindings, file))
    const symbol = checker.getSymbolAtLocation(source)
    if (!symbol) {
      continue
    }
    const names = checker
      .getExportsOfModule(symbol)
      .filter((entry) => {
        if (entry.flags & ts.SymbolFlags.Alias) {
          if (checker.getTypeOnlyAliasDeclaration(entry)) {
            return false
          }
          entry = checker.getAliasedSymbol(entry)
        }
        return entry.flags & ts.SymbolFlags.Value
      })
      .map((entry) => entry.name)
      .sort()
    if (names.length) {
      modules.set(`ts-rs/${file.replace(/\.ts$/, '.js')}`, names)
    }
  }
  return modules
}

const api = `
import init, * as wasm from '@kittycad/kcl-wasm-lib'
import type { ExecOutcome } from '@kittycad/kcl-wasm-lib/ts-rs/ExecOutcome'
import type { KclValueView } from '@kittycad/kcl-wasm-lib/ts-rs/KclValueView'
import type { JsonValue } from '@kittycad/kcl-wasm-lib/ts-rs/serde_json/JsonValue'
import type { Program } from '@kittycad/kcl-wasm-lib/ts-rs/Program'
import commands, { STD_LIB_ENUMS } from '@kittycad/kcl-wasm-lib/ts-rs/StdLibCommands.js'
import type { StdLibCommandArgShape, StdLibCommandShape } from '@kittycad/kcl-wasm-lib/ts-rs/StdLibCommandTypes'

export const filename: string = wasm.wasmFilename
export const initialize = (buf: ArrayBuffer): Promise<wasm.InitOutput> => init({ module_or_path: buf })
export const context = (engine: unknown, fs: unknown): wasm.Context => new wasm.Context(engine, fs)
export const parse = (code: string): Program | null => wasm.parse_wasm(code)[0]
export const value = (outcome: ExecOutcome, key: string): KclValueView => outcome.variables[key]
export const json = (v: Extract<KclValueView, { type: 'SketchConstraint' }>): JsonValue => v.value
type Command = Omit<StdLibCommandShape, 'args'> & { readonly args: readonly StdLibCommandArgShape[] }
export const table = commands satisfies Record<string, Command>
export const orientations: readonly string[] = STD_LIB_ENUMS['drawing::SheetOrientation']
`

function typeCheck(dir, installed, tsc, files) {
  writeFileSync(join(dir, 'api.ts'), api)
  writeFileSync(
    join(dir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        skipLibCheck: false,
        types: [],
        isolatedModules: true,
        module: 'ES2022',
        moduleResolution: 'bundler',
        resolvePackageJsonExports: false,
        target: 'ESNext',
        lib: ['es2024', 'dom', 'dom.iterable', 'esnext.disposable'],
      },
      files: ['api.ts', ...files.map((f) => join(installed, 'ts-rs', f))],
    })
  )
  execFileSync(process.execPath, [tsc, '--project', dir], {
    cwd: dir,
    stdio: 'inherit',
  })
}

export async function verifyPackage({
  archive,
  pkg,
  bindings,
  commit,
  version,
  tsc,
  integrity,
}) {
  const prefix = `kcl_wasm_lib_${commit.slice(0, 12)}`
  const main = `${prefix}.js`
  const types = `${prefix}.d.ts`
  const binary = `${prefix}_bg.wasm`
  const files = readdirSync(bindings, { recursive: true }).filter((f) =>
    f.endsWith('.ts')
  )
  const modules = runtimeExports(bindings, files)
  const expected = new Map()
  for (const file of [
    'package.json',
    'README.md',
    main,
    types,
    binary,
    ...modules.keys(),
  ]) {
    expected.set(file, join(pkg, file))
  }
  for (const file of files) {
    expected.set(`ts-rs/${file}`, join(bindings, file))
  }
  const entries = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' })
    .trimEnd()
    .split('\n')
  assert.deepEqual(
    entries.sort(),
    Array.from(expected.keys(), (f) => `package/${f}`).sort()
  )

  await withConsumer(archive, async (consumer) => {
    const { dir, installed, manifest, load } = consumer
    assert.equal(consumer.integrity, integrity)
    assert.equal(manifest.version, version)
    assert.equal(manifest.gitHead, commit)
    assert.equal(manifest.main, main)
    assert.equal(manifest.types, types)
    execFileSync('tar', ['-xzf', archive], { cwd: dir })
    for (const [file, original] of expected) {
      const bytes = readFileSync(original)
      assert.ok(
        bytes.equals(readFileSync(join(dir, 'package', file))),
        `Archive mismatch: ${file}`
      )
      assert.ok(
        bytes.equals(readFileSync(join(installed, file))),
        `Installation mismatch: ${file}`
      )
    }
    typeCheck(dir, installed, tsc, files)
    for (const [file, names] of modules) {
      const actual = await load(file)
      assert.deepEqual(
        Object.keys(actual).sort(),
        names,
        `Runtime exports of ${file}`
      )
    }
    const commands = await load('ts-rs/StdLibCommands.js')
    // The extracted TypeScript already matched the source byte for byte.
    // Node cannot load TypeScript directly from node_modules.
    const original = await import(
      pathToFileURL(join(dir, 'package/ts-rs/StdLibCommands.ts'))
    )
    assert.deepEqual(commands.default, original.default)
    assert.deepEqual(commands.STD_LIB_ENUMS, original.STD_LIB_ENUMS)

    const wasm = await load()
    assert.equal(wasm.wasmFilename, binary)
    assert.equal(typeof wasm.Context, 'function')
    assert.equal(typeof wasm.initSync, 'function')
    assert.ok(!('e2e_panic' in wasm), 'Test-only JavaScript export')
    assert.doesNotMatch(
      readFileSync(join(installed, types), 'utf8'),
      /\be2e_panic\b/
    )
    const bytes = readFileSync(join(installed, binary))
    await serve(
      new Map([[`/${binary}`, ['application/wasm', bytes]]]),
      async (origin) => {
        const buf = await (
          await fetch(new URL(`/${wasm.wasmFilename}`, origin))
        ).arrayBuffer()
        const exports = await wasm.default({ module_or_path: buf })
        assert.ok(!('e2e_panic' in exports), 'Test-only Wasm export')
        const [program, issues] = wasm.parse_wasm(kcl)
        assert.deepEqual(issues, [])
        assert.equal(program.type, 'Program')
        assert.equal(program.body.length, 1)
      }
    )
    console.log(`Checked ${files.length} bindings and initialized ${binary}`)
  })
}

async function serve(routes, check) {
  const server = createServer((req, res) => {
    const route = routes.get(req.url)
    if (!route) {
      return res.writeHead(404).end()
    }
    res
      .writeHead(200, { 'Content-Type': route[0], 'Cache-Control': 'no-store' })
      .end(route[1])
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    await check(`http://127.0.0.1:${server.address().port}`)
  } finally {
    server.close()
  }
}

// Use different URLs and fresh workers so an already initialized module
// cannot conceal an incorrect asset path.
async function checkBrowser({ installed, manifest, load }) {
  const { chromium } = await import('@playwright/test')
  const { wasmFilename } = await load()
  const binary = [
    'application/wasm',
    readFileSync(join(installed, wasmFilename)),
  ]
  const worker = `
    import init, * as kcl from '/lib/${manifest.main}'
    onmessage = async ({data}) => {
      try {
        if (data === 'sdk') {
          const res = await fetch(new URL('/' + kcl.wasmFilename, location.origin))
          await init({module_or_path: await res.arrayBuffer()})
        } else {
          await init()
        }
        const [program, issues] = kcl.parse_wasm(${JSON.stringify(kcl)})
        postMessage([program.type, program.body.length, issues])
      } catch (error) {
        postMessage(String(error))
      }
    }
  `
  const routes = new Map([
    ['/', ['text/html', '<!doctype html><title>KCL</title>']],
    ['/worker.js', ['text/javascript', worker]],
    [
      `/lib/${manifest.main}`,
      ['text/javascript', readFileSync(join(installed, manifest.main))],
    ],
  ])
  await serve(routes, async (origin) => {
    const browser = await chromium.launch({ channel: 'chrome' })
    try {
      const page = await browser.newPage()
      await page.goto(origin)
      for (const mode of ['default', 'sdk']) {
        const path = (mode === 'default' ? '/lib/' : '/') + wasmFilename
        routes.set(path, binary)
        const result = await page.evaluate(
          (mode) =>
            new Promise((resolve, reject) => {
              const worker = new Worker('/worker.js', { type: 'module' })
              const timeout = setTimeout(
                () => reject(new Error('Worker timed out')),
                30000
              )
              worker.onerror = (event) => reject(new Error(event.message))
              worker.onmessage = (event) => {
                clearTimeout(timeout)
                worker.terminate()
                resolve(event.data)
              }
              worker.postMessage(mode)
            }),
          mode
        )
        assert.deepEqual(result, ['Program', 1, []])
        routes.delete(path)
        console.log(`Verified ${mode} loading from ${path}`)
      }
    } finally {
      await browser.close()
    }
  })
}

if (import.meta.main) {
  assert.ok(
    process.argv[2] === '--browser' && process.argv[3],
    'Expected --browser <archive.tgz>'
  )
  await withConsumer(resolve(process.argv[3]), checkBrowser)
}
