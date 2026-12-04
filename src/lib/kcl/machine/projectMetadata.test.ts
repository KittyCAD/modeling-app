import { expect, it, vi } from 'vitest'
import { createMachineProjectMetadata } from '@src/lib/kcl/machine/projectMetadata'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import type { Project } from '@src/lib/projectSession/next/types'
vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))

function session() {
  return createProjectSessionService({
    readFile: vi.fn(async () => new Uint8Array()),
    writeFile: vi.fn(async () => {}),
  })
}
function project(path: string, title: string): Project {
  return {
    contents: { name: 'project-folder', path, children: [] },
    metadata: { title, readWriteAccess: true },
  }
}
it('supplies project identity and follows title and configured entrypoint edits', () => {
  const service = session()
  const opening = service.openProject(project('/work/bracket', 'Bracket'))
  const adapter = createMachineProjectMetadata(opening)
  expect(adapter.project.peek()).toEqual({
    path: '/work/bracket',
    name: 'project-folder',
    title: 'Bracket',
    default_file: '/work/bracket/main.kcl',
  })
  service.updateMetadata(opening, {
    title: 'Mounting bracket',
    defaultFile: 'parts/body.kcl',
  })
  expect(adapter.project.peek()).toEqual({
    path: '/work/bracket',
    name: 'project-folder',
    title: 'Mounting bracket',
    default_file: '/work/bracket/parts/body.kcl',
  })
  expect(adapter.projectPath.peek()).toBe('/work/bracket')
})
it('keeps an existing view bound to its opening when another project is selected', () => {
  const service = session()
  const original = service.openProject(project('/work/first', 'First project'))
  const first = createMachineProjectMetadata(original)
  const replacement = service.openProject(
    project('/work/second', 'Second project')
  )
  const second = createMachineProjectMetadata(replacement)
  service.updateMetadata(replacement, { title: 'Renamed second' })
  expect(first.project.peek()?.title).toBe('First project')
  expect(first.projectPath.peek()).toBe('/work/first')
  expect(second.project.peek()?.title).toBe('Renamed second')
  expect(second.projectPath.peek()).toBe('/work/second')
})
it('leaves project metadata absent for a view opened without a project', () => {
  const adapter = createMachineProjectMetadata(undefined)
  expect(adapter.project.peek()).toBeUndefined()
  expect(adapter.projectPath.peek()).toBe('')
})
