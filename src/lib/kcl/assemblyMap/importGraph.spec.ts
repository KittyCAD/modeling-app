import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { readImportGraph } from '@src/lib/kcl/assemblyMap/importGraph'
import { previewSources } from '@src/lib/kcl/assemblyMap/previews'
import { loadWasm } from '@src/unitTestUtils'
import { beforeAll, expect, it } from 'vitest'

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
  files.set('/project/nested/vertices.bin', new Uint8Array([0]))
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
