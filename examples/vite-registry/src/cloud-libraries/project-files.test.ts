import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import type { AuthService } from '../auth/contract.ts'
import { FileTooLarge } from '../file-system/contract.ts'
import { openCloudProject } from './project-files.ts'

test('project folders come from inventory and only the selected versioned file is downloaded', async () => {
  const zip = new JSZip().file('parts/main.kcl', '// Bracket')
  const requests: string[] = []
  const request: AuthService['request'] = async (_, path) => {
    requests.push(path)
    if (path === '/user/projects/bracket') return Response.json({ revision: 'revision-1' })
    if (path === '/user/projects/bracket/versions/revision-1') return Response.json({ files: [
      { id: 'main', relative_path: 'parts/main.kcl', byte_size: 10 },
      { id: 'model', relative_path: 'model.step', byte_size: 1_000_000 },
    ] })
    if (path === '/user/projects/bracket/versions/revision-1/download?format=zip&file_ids=main') {
      return new Response(await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' }))
    }
    throw new Error(`Unexpected request ${path}`)
  }
  const signal = AbortSignal.timeout(2000)
  const project = await openCloudProject({ request } as AuthService, { id: 'bracket', name: 'Bracket', description: '' }, signal)
  assert.deepEqual(await project.fs.list([], signal), [
    { kind: 'file', name: 'model.step' }, { kind: 'folder', name: 'parts' },
  ])
  assert.deepEqual(await project.fs.list(['parts'], signal), [{ kind: 'file', name: 'main.kcl' }])
  await assert.rejects(project.fs.read(['model.step'], 1024, signal), FileTooLarge)
  assert.equal(requests.length, 2)
  const source = await project.fs.read(['parts', 'main.kcl'], 1024, signal)
  assert.equal(new TextDecoder().decode(source), '// Bracket')
  assert.equal(requests.length, 3)
})

test('a downloaded archive cannot substitute a different project file', async () => {
  const zip = await new JSZip().file('other.kcl', 'unexpected').generateAsync({ type: 'arraybuffer' })
  const request: AuthService['request'] = async (_, path) => path.includes('/download?')
    ? new Response(zip)
    : Response.json({ revision: 'version', files: [{ id: 'main', relative_path: 'main.kcl', byte_size: 10 }] })
  const signal = AbortSignal.timeout(2000)
  const project = await openCloudProject({ request } as AuthService, { id: 'bracket', name: 'Bracket', description: '' }, signal)
  await assert.rejects(project.fs.read(['main.kcl'], 1024, signal), /did not return the requested/)
})
