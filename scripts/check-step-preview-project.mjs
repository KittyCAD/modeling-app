import fs from 'node:fs/promises'
import path from 'node:path'

// Run in a fresh process. The WASM engine has a global execution cache.
async function projectFiles(root) {
  const files = new Map()
  const directories = new Map()
  let bytes = 0
  async function read(directory) {
    const visible = []
    for (const entry of await fs.readdir(path.join(root, directory), {
      withFileTypes: true,
    })) {
      const name = path.posix.join(directory, entry.name)
      if (entry.isDirectory()) {
        await read(name)
        visible.push(entry.name)
      } else if (entry.isFile() && entry.name.endsWith('.kcl')) {
        const file = path.join(root, name)
        bytes += (await fs.stat(file)).size
        if (files.size >= 128 || bytes > 16 * 1024 * 1024) {
          throw new Error('Project exceeds the desktop KCL size limit.')
        }
        files.set(name, await fs.readFile(file))
        visible.push(entry.name)
      }
    }
    directories.set(directory || '.', visible)
  }
  await read('')
  // Imports only see this snapshot. Absolute paths, symlinks and assets are
  // absent and WASM lookups never fall back to the host filesystem.
  const key = (p) => path.posix.normalize(p.replaceAll('\\', '/'))
  const manager = {
    readFile: async (p) => {
      const file = files.get(key(p))
      if (!file) {
        throw new Error('Module is outside the verified KCL project.')
      }
      return file
    },
    exists: async (p) => files.has(key(p)) || directories.has(key(p)),
    getAllFiles: async (p) => JSON.stringify(directories.get(key(p)) || []),
  }
  return { files, manager }
}

function diagnostic(version, message, bytes, range, fnName) {
  let location = ''
  let expression = ''
  if (range?.[2] === 0 && Number.isInteger(range[0]) && range[0] >= 0) {
    const line = bytes.subarray(0, range[0]).toString('utf8').split('\n').length
    location = `main.kcl line ${line}, `
    if (Number.isInteger(range[1]) && range[1] > range[0]) {
      const snippet = bytes
        .subarray(range[0], range[1])
        .toString('utf8')
        .replace(/\s+/g, ' ')
        .slice(0, 160)
      expression = ` Expression: ${snippet}`
    }
  }
  const detail = String(message).replace(/\s+/g, ' ').slice(0, 350)
  return `KCL execution failed: Desktop preview: ${location}KCL ${version}${fnName ? ` (${fnName})` : ''}: ${detail}${expression}`
}

function mockResult(error, version, bytes) {
  // A mock engine cannot resolve every face, measurement or topology query.
  // Report only language errors here. The separate native STEP export tests geometry.
  let kcl
  try {
    kcl = typeof error === 'string' ? JSON.parse(error).error : error?.error
  } catch {
    return {
      status: 'unavailable',
      reason: 'The embedded KCL runtime could not complete the offline check.',
    }
  }
  const message = kcl?.details?.msg || ''
  const languageError =
    ['lexical', 'syntax', 'import_cycle', 'value_already_defined'].includes(
      kcl?.kind
    ) ||
    (kcl?.kind === 'argument' &&
      /requires a value with type .*but found an array/.test(message)) ||
    (kcl?.kind === 'semantic' && /must be a sketch var\b/.test(message))
  if (!languageError) {
    return {
      status: 'unavailable',
      reason:
        'The offline preview check could not establish KCL compatibility.',
    }
  }
  return {
    status: 'error',
    reason: diagnostic(
      version,
      message,
      bytes,
      kcl.details.sourceRanges?.[0],
      kcl.details.backtrace?.[0]?.fnName
    ),
  }
}

async function check(root) {
  const { files, manager } = await projectFiles(root)
  const main = files.get('main.kcl')
  if (!main) {
    throw new Error('Missing main.kcl.')
  }
  const wasm = await import('../rust/kcl-wasm-lib/pkg/kcl_wasm_lib.js')
  const binary = new URL(
    '../.vite/renderer/main_window/kcl_wasm_lib_bg.wasm',
    import.meta.url
  )
  wasm.initSync({ module: await fs.readFile(binary) })
  const version = wasm.get_kcl_version()
  const [ast, issues] = wasm.parse_wasm(
    new TextDecoder('utf-8', { fatal: true }).decode(main)
  )
  const issue = issues.find((item) => item.severity !== 'Warning')
  if (issue || !ast) {
    return {
      status: 'error',
      reason: diagnostic(
        version,
        issue?.message || 'Invalid KCL syntax.',
        main,
        issue?.sourceRange
      ),
    }
  }
  const context = new wasm.Context({}, manager)
  try {
    await context.executeMock(
      JSON.stringify(ast),
      'main.kcl',
      JSON.stringify(wasm.default_app_settings()),
      false
    )
    return { status: 'pass' }
  } catch (error) {
    return mockResult(error, version, main)
  } finally {
    context.free()
  }
}

// Reserve stdout for the single structured result even if the WASM logs.
console.log = console.error
console.info = console.error
console.debug = console.error
let result
try {
  result = await check(process.argv[2])
} catch {
  result = {
    status: 'unavailable',
    reason: 'Could not load the verified project or the desktop KCL runtime.',
  }
}
process.stdout.write(`${JSON.stringify(result)}\n`)
