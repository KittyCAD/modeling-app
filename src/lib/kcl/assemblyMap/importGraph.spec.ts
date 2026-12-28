import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import {
  assemblyFileReader,
  readImportGraph,
} from '@src/lib/kcl/assemblyMap/importGraph'
import { previewSources } from '@src/lib/kcl/assemblyMap/previews'
import { sameAssemblyScene } from '@src/lib/kcl/assemblyMap/vertical'
import { loadWasm } from '@src/unitTestUtils'
import { beforeAll, expect, it, vi } from 'vitest'

let wasm: Awaited<ReturnType<typeof loadWasm>>
beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  wasm = await loadWasm()
})

it('roots the tree at the open file, resolving shared, missing, foreign and cyclic imports once', async () => {
  const sources = {
    '/project/main.kcl':
      'import "nested/main.kcl" as fan\nimport "shared.kcl" as shared\n// import "comment.kcl"',
    '/project/nested/main.kcl':
      'import "main.kcl" as selfRef\nimport "blade.gltf" as blade\nimport "missing.kcl" as missing',
    '/project/shared.kcl': 'import "nested/main.kcl" as fan',
    '/project/nested/blade.gltf': JSON.stringify({
      buffers: [
        { uri: 'vertices.bin' },
        { uri: 'data:application/octet-stream;base64,AA==' },
      ],
    }),
    '/project/unrelated.kcl': '',
  }
  const files = new Map(
    Object.entries(sources).map(([path, text]) => [
      path,
      new TextEncoder().encode(
        path.endsWith('.kcl') ? '@settings(kclVersion = 3.0)\n' + text : text
      ),
    ])
  )
  const read = (src: string) =>
    readImportGraph({ src, files }, wasm, new AbortController().signal)
  files.set('/project/nested/vertices.bin', new Uint8Array([0]))
  const graph = await read('/project/main.kcl')
  expect([...graph.modules.keys()]).toEqual([
    '/project/main.kcl',
    '/project/nested/main.kcl',
    '/project/shared.kcl',
    '/project/nested/blade.gltf',
    '/project/nested/missing.kcl',
  ])
  expect(graph.modules.get('/project/nested/missing.kcl')?.error).toMatch(
    /missing/
  )
  expect([...graph.buffers]).toEqual(['/project/nested/vertices.bin'])
  const nested = graph.modules.get('/project/nested/main.kcl')!
  expect(nested.imports).toEqual([
    '/project/nested/main.kcl',
    '/project/nested/blade.gltf',
    '/project/nested/missing.kcl',
  ])
  const preview = previewSources(graph, nested)
  expect([...preview.files.keys()]).toEqual([
    '/project/nested/main.kcl',
    '/project/nested/blade.gltf',
    '/project/nested/vertices.bin',
  ])
  const fan = await read('/project/nested/main.kcl')
  expect(fan.modules.size).toBe(3)
  expect(fan.modules.has('/project/main.kcl')).toBe(false)
})

it('loads only reachable files and keeps an unreadable glTF buffer out of the preview', async () => {
  const src = '/project/main.kcl'
  const contents = new TextEncoder()
  const files = new Map([
    [
      src,
      contents.encode(
        '@settings(kclVersion = 3.0)\nimport "body.gltf" as body\nimport "bolt.kcl" as bolt'
      ),
    ],
  ])
  const entries = ['body.gltf', 'bolt.kcl', 'data.bin', 'unrelated.step'].map(
    (name) => ({ name, path: '/project/' + name, children: null })
  )
  const read = vi.fn(async (path: string) =>
    contents.encode(
      path.endsWith('.gltf')
        ? '{"buffers":[{"uri":"data.bin"}]}'
        : '@settings(kclVersion = 3.0)'
    )
  )
  const signal = new AbortController().signal
  const reader = assemblyFileReader(
    {
      stat: async (path) => ({
        kind: path.endsWith('data.bin') ? 'symlink' : 'file',
        device: 1,
        inode: 1,
        size: 0,
        accessedAt: 0,
        modifiedAt: 0,
        changedAt: 0,
        createdAt: 0,
      }),
    },
    '/project',
    entries,
    signal,
    read
  )
  const graph = await readImportGraph({ src, files }, wasm, signal, reader)
  expect([...graph.snapshot.files.keys()]).toEqual([
    src,
    '/project/body.gltf',
    '/project/bolt.kcl',
  ])
  expect(graph.modules.get('/project/body.gltf')?.error).toMatch(/buffers/)
  expect(graph.modules.get('/project/bolt.kcl')?.error).toBeUndefined()
  expect(read.mock.calls.flat()).toEqual([
    '/project/body.gltf',
    '/project/bolt.kcl',
  ])
})

it('preserves the importing file’s units when previewing a standalone mesh', async () => {
  const src = '/project/main.kcl'
  const mesh = '/project/nested/model.stl'
  const files = new Map([
    [
      src,
      new TextEncoder().encode(
        '@settings(kclVersion = 3.0)\n// café\n@(lengthUnit = m)\nimport "nested/model.stl" as body'
      ),
    ],
    [mesh, new Uint8Array([0])],
  ])
  const graph = await readImportGraph(
    { src, files },
    wasm,
    new AbortController().signal
  )
  const attrs = graph.modules.get(src)?.annotations?.get(mesh)
  expect(attrs).toBe('@(lengthUnit = m)')
  expect(previewSources(graph, graph.modules.get(mesh)!, attrs).code).toContain(
    '@(lengthUnit = m)\nimport "model.stl" as part'
  )
})

it('retains the exploded view only while its reachable files and settings match', async () => {
  const src = '/project/main.kcl'
  const scene = async (part: string, unrelated: string, execution = 'mm') => {
    const encode = (code: string) =>
      new TextEncoder().encode('@settings(kclVersion = 3.0)\n' + code)
    const files = new Map([
      [src, encode('import "part.kcl" as part')],
      ['/project/part.kcl', encode(part)],
      ['/project/other.kcl', encode(unrelated)],
    ])
    const graph = await readImportGraph(
      { src, files },
      wasm,
      new AbortController().signal
    )
    return { graph, sceneInputs: { wasm, execution }, index: new Map() }
  }
  const first = await scene('r = 3', '')
  expect(sameAssemblyScene(first, await scene('r = 3', 'n = 8'))).toBe(true)
  expect(sameAssemblyScene(first, await scene('r = 4', ''))).toBe(false)
  expect(sameAssemblyScene(first, await scene('r = 3', '', 'in'))).toBe(false)
})
