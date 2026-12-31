import path from '@chainner/node-path'
import { javascriptLanguage } from '@codemirror/lang-javascript'
import { type Transform, transform } from 'sucrase'
import type { WorldPatch } from '@src/lib/playground/agentProtocol'

const libraries = new Set([
  'three',
  '@zoo/humanoid',
  '@zoo/keeper',
  'three/examples/jsm/utils/SkeletonUtils.js',
  'three/examples/jsm/geometries/RoundedBoxGeometry.js',
  'three/examples/jsm/utils/BufferGeometryUtils.js',
  'react',
  'react-dom/client',
])
const worldAlias = '@src/lib/playground/'
const extensions = ['.ts', '.tsx', '.js', '.jsx', '.json', '.css']

function fail(message: string): never {
  // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- Match Sucrase's synchronous compilation errors.
  throw new Error(message)
}

function resolveFile(
  files: Record<string, string>,
  from: string,
  request: string
) {
  const paths = path.posix
  let name: string
  if (request.startsWith(worldAlias)) {
    name = paths.normalize(request.slice(worldAlias.length))
  } else if (request === '@src/lib/utils') {
    name = 'utils.ts'
  } else if (/^\.{1,2}(?:\/|$)/.test(request)) {
    name = paths.join(paths.dirname(from), request)
  } else {
    return fail(
      `${from}: Unsupported import "${request}". Use a local world module or a built-in library.`
    )
  }
  if (
    name === '..' ||
    name.startsWith('../') ||
    paths.isAbsolute(name) ||
    name.includes('\\')
  ) {
    return fail(`${from}: Import "${request}" points outside the world.`)
  }

  const candidates = [name]
  if (name.endsWith('.js') || name.endsWith('.jsx')) {
    const stem = name.slice(0, -paths.extname(name).length)
    candidates.push(`${stem}.ts`, `${stem}.tsx`)
  }
  for (const suffix of extensions) {
    candidates.push(`${name}${suffix}`)
  }
  for (const suffix of extensions) {
    candidates.push(paths.join(name, `index${suffix}`))
  }
  return (
    candidates.find(
      (file) =>
        Object.hasOwn(files, file) && extensions.includes(paths.extname(file))
    ) ?? fail(`${from}: Cannot find world module "${request}".`)
  )
}

function source(file: string, text: string) {
  try {
    if (file.endsWith('.json')) {
      JSON.parse(text)
      return `const text = ${JSON.stringify(text)};
module.exports = JSON.parse(text);
if (__layerData && text.length <= 4096) __layerData.set(${JSON.stringify(file)}, text);`
    }
    if (file.endsWith('.css')) {
      return `module.exports = ${JSON.stringify(text)};
if (__layerStyles) __layerStyles.set(${JSON.stringify(file)}, module.exports);
else {
  const style = document.createElement("style");
  style.setAttribute?.("data-world-file",${JSON.stringify(file)});
  style.textContent = module.exports;
  document.head.appendChild(style);
}`
    }
    const transforms: Transform[] = ['imports']
    if (/\.tsx?$/.test(file)) {
      transforms.push('typescript')
    }
    if (file.endsWith('x')) {
      transforms.push('jsx')
    }
    return transform(text, {
      transforms,
      filePath: file,
      jsxRuntime: 'classic',
      jsxPragma: '__worldReact.createElement',
      jsxFragmentPragma: '__worldReact.Fragment',
      production: true,
      keepUnusedImports: true,
      disableESTransforms: true,
    }).code
  } catch (cause) {
    return fail(
      `${file}: ${cause instanceof Error ? cause.message : String(cause)}`
    )
  }
}

// Resolve literal dependencies after Sucrase removes types and lowers imports.
// Parsing calls keeps comments, regular expressions and string contents intact.
function link(
  file: string,
  code: string,
  resolve: (request: string) => string
) {
  let start = 0
  let linked = ''
  javascriptLanguage.parser.parse(code).iterate({
    enter(node) {
      if (node.type.isError) {
        const line = code.slice(0, node.from).split('\n').length
        fail(`${file}: Syntax error near line ${line}.`)
      }
      if (node.name !== 'CallExpression') {
        return
      }
      const callee = node.node.firstChild
      if (
        callee?.name !== 'VariableName' ||
        code.slice(callee.from, callee.to) !== 'require'
      ) {
        return
      }
      const arg = node.node.getChild('ArgList')?.getChild('String')
      if (!arg) {
        fail(`${file}: Use a quoted module path for imports.`)
      }
      const request = code.slice(arg.from + 1, arg.to - 1)
      linked += code.slice(start, arg.from) + JSON.stringify(resolve(request))
      start = arg.to
    },
  })
  return linked + code.slice(start)
}

export type ModuleCache = Map<
  string,
  {
    source: string
    code: string
    imports: Map<string, string>
  }
>

// A file can be unchanged while an added file shadows one of its imports.
// Re-resolve each import even when reusing the transformed module.
function compileModule(
  files: Record<string, string>,
  file: string,
  cache: ModuleCache
) {
  const hit = cache.get(file)
  if (
    hit &&
    hit.source === files[file] &&
    [...hit.imports].every(
      ([request, path]) => resolveFile(files, file, request) === path
    )
  )
    return hit
  const imports = new Map<string, string>()
  const code = link(file, source(file, files[file]), (request) => {
    if (libraries.has(request)) return request
    const target = resolveFile(files, file, request)
    imports.set(request, target)
    return `./${target}`
  })
  const result = { source: files[file], code, imports }
  cache.set(file, result)
  return result
}

/** Also review edits to helpers imported by the character (face, hair, poses).
 * Reuse the compiler's resolution rules, including aliases and cyclic imports. */
export function characterChanged(
  before: Record<string, string>,
  files: Record<string, string>,
  cache: ModuleCache = new Map()
) {
  const dependencies = new Set<string>()
  for (const source of [before, files]) {
    for (const [file, contents] of Object.entries(source)) {
      if (
        file === 'keeper.ts' ||
        (/\.[jt]sx?$/.test(file) && /@zoo\/(humanoid|keeper)\b/.test(contents))
      )
        dependencies.add(file)
    }
  }
  try {
    for (const file of dependencies) {
      if (before[file] !== files[file]) return true
      for (const child of compileModule(files, file, cache).imports.values()) {
        dependencies.add(child)
      }
    }
  } catch {
    // A broken dependency should get the same repair pass as a bad draft.
    return true
  }
  return false
}

// Each live entry owns its transitive dependencies. Shared helpers are compiled
// once but evaluated separately so one entry can be disposed independently.
function graph(files: Record<string, string>, cache: ModuleCache) {
  if (!Object.hasOwn(files, 'game.ts')) {
    fail('Missing world entry point game.ts.')
  }
  const used = new Set<string>()
  function walk(entry: string) {
    const queue = new Set([entry])
    for (const file of queue) {
      const { imports } = compileModule(files, file, cache)
      used.add(file)
      for (const target of imports.values()) queue.add(target)
    }
    return queue
  }
  const core = walk('game.ts')
  const layers = new Map<string, Set<string>>()
  for (const name of Object.keys(files).sort()) {
    if (/^live\/[^/]+\.[jt]sx?$/.test(name) && !name.endsWith('.d.ts')) {
      layers.set(name, walk(name))
    }
  }
  for (const name of cache.keys()) if (!used.has(name)) cache.delete(name)
  return { core, layers }
}

function bundle(entry: string, queue: Set<string>, cache: ModuleCache) {
  const factories: string[] = []
  for (const file of queue) {
    const { code } = cache.get(file)!
    factories.push(`[${JSON.stringify(`./${file}`)}, function(module, exports, require, __worldReact, __layerStyles, __layerData) {
${code}
}]`)
  }
  return `(function(factories,styles,data) {
  "use strict";
  const libraries = new Set(${JSON.stringify([...libraries])});
  const cache = new Map();
  function require(id) {
    if (libraries.has(id) && Object.hasOwn(globalThis.__libraries ?? {}, id)) {
      return globalThis.__libraries[id];
    }
    if (cache.has(id)) return cache.get(id).exports;
    const factory = factories.get(id);
    if (!factory) throw new Error("Unavailable world module: " + id);
    const module = { exports: {} };
    cache.set(id, module);
    factory(module, module.exports, require, globalThis.__libraries?.react, styles, data);
    return module.exports;
  }
  return require(${JSON.stringify('./' + entry)});
})(new Map([
${factories.join(',\n')}
]),${entry === 'game.ts' ? 'null,null' : 'styles,data'})`
}

function factories(
  entries: Map<string, Set<string> | null>,
  cache: ModuleCache
) {
  return (
    'new Map([' +
    [...entries]
      .map(
        ([name, files]) =>
          `[${JSON.stringify(name)},${files ? '(styles,data)=>' + bundle(name, files, cache) : 'null'}]`
      )
      .join(',\n') +
    '])'
  )
}

/** Build the complete cold start for the opaque game frame, including live
 * entries. The host only builds source strings, it never runs game code. */
export function compileWorld(
  files: Record<string, string>,
  cache: ModuleCache = new Map()
): string {
  const { core, layers } = graph(files, cache)
  const main = ';' + bundle('game.ts', core, cache) + ';'
  return layers.size
    ? main +
        '\nglobalThis.playground.installLayers(' +
        factories(layers, cache) +
        ');'
    : main
}

// Compute the same delta for forward edits and history restores. Compare linked
// code as well as file names since adding a module can redirect existing imports.
export function worldPatch(
  before: { files: Record<string, string>; version: number } | undefined,
  files: Record<string, string>,
  cache: ModuleCache
): WorldPatch | undefined {
  if (!before) return
  const old = new Map(cache)
  let prev: ReturnType<typeof graph>
  try {
    prev = graph(before.files, old)
  } catch {
    // A new revision may repair a previously invalid import or entry.
    return
  }
  const next = graph(files, cache)
  if (prev.core.size !== next.core.size) return
  const changed = (file: string) =>
    old.get(file)?.code !== cache.get(file)?.code
  const json: Record<string, unknown> = {}
  const styles: Record<string, string> = {}
  for (const name of next.core) {
    if (!prev.core.has(name)) return
    if (!changed(name)) continue
    if (name.endsWith('.css')) styles[name] = files[name]
    else if (name.endsWith('.json') && files[name].length <= 128 * 1024)
      json[name] = JSON.parse(files[name])
    else return
  }
  const updates = new Map<string, Set<string> | null>()
  for (const [name, deps] of next.layers) {
    const earlier = prev.layers.get(name)
    if (
      !earlier ||
      earlier.size !== deps.size ||
      [...deps].some((f) => !earlier.has(f) || changed(f))
    )
      updates.set(name, deps)
  }
  for (const name of prev.layers.keys())
    if (!next.layers.has(name)) updates.set(name, null)
  if (!updates.size && !Object.keys(json).length && !Object.keys(styles).length)
    return
  const patch: WorldPatch = { base: before.version, json }
  if (Object.keys(styles).length) patch.styles = styles
  if (updates.size)
    patch.layers = 'export default ' + factories(updates, cache) + ';'
  return patch
}
