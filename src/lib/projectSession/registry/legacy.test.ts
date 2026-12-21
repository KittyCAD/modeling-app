import type { ZDSProject } from '@src/lib/projectSession'
import { projectSession } from '@src/registry/contracts/projectSession'
import projectSessionRegistryItem from '@src/lib/projectSession/registry/legacy'
import { appHeaderStartItemsFacet } from '@src/lib/appHeader/registry/contract'
import { statusBarLocalItemsFacet } from '@src/lib/statusBar/registry/contract'
import { Registry } from 'plankton'
import { afterEach, describe, expect, it } from 'vitest'

describe('project session extension', () => {
  let registry: Registry | undefined
  afterEach(async () => {
    await registry?.dispose()
    registry = undefined
  })
  it('contributes save status beside the project title instead of the status bar', async () => {
    registry = new Registry()
    await registry.configure([projectSessionRegistryItem])
    expect(
      registry.get(appHeaderStartItemsFacet).map((item) => item.id)
    ).toContain('file-save-status')
    expect(
      registry.get(statusBarLocalItemsFacet).map((item) => item.id)
    ).not.toContain('file-save-status')
  })
  it('provides the opened project session through registry signals', async () => {
    registry = new Registry()
    await registry.configure([projectSessionRegistryItem])
    const session = registry.required(projectSession)
    const project = { name: 'bracket' } as ZDSProject

    expect(session.getProject()).toBeUndefined()
    expect(session.project.value).toBeUndefined()

    session.setProject(project)

    expect(session.getProject()).toBe(project)
    expect(session.project.value).toBe(project)

    session.clearProject()

    expect(session.getProject()).toBeUndefined()
    expect(session.project.value).toBeUndefined()
  })
  it('tracks the current project library id', async () => {
    registry = new Registry()
    await registry.configure([projectSessionRegistryItem])
    const session = registry.required(projectSession)
    expect(session.getCurrentProjectLibraryId()).toBeUndefined()
    expect(session.currentProjectLibraryId.value).toBeUndefined()

    session.setCurrentProjectLibraryId('directory:projects')

    expect(session.getCurrentProjectLibraryId()).toBe('directory:projects')
    expect(session.currentProjectLibraryId.value).toBe('directory:projects')

    session.setCurrentProjectLibraryId(undefined)

    expect(session.getCurrentProjectLibraryId()).toBeUndefined()
    expect(session.currentProjectLibraryId.value).toBeUndefined()
  })
})
