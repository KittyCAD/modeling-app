import { signal } from '@preact/signals-core'
import { pluginProjectFiles } from '@src/lib/personalPlugins/projectFiles'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import type { Project } from '@src/lib/projectSession/next/types'
import { provide, Registry } from 'plankton'
import { expect, it, vi } from 'vitest'

vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))

it('reviews saved cloud files only in the opening that owns Settings', async () => {
  const readFile = vi.fn(async () => new TextEncoder().encode('saved'))
  const projects = createProjectSessionService({ readFile, writeFile: vi.fn() })
  const registry = new Registry()
  await registry.configure([provide(projectSessionService, projects)])
  try {
    const app = { registry, projectSignal: signal(undefined) }
    const project: Project = {
      storage: { type: 'cloud', projectId: 'cloud-id' },
      contents: {
        name: 'Tools',
        path: '/tools',
        children: ['z.zds.ts', 'main.kcl', 'a.zds.js', 'other.ts'].map(
          (name) => ({ name, path: '/tools/' + name, children: null })
        ),
      },
      metadata: { title: 'Tools', readWriteAccess: false },
    }
    projects.openProject(project)
    expect(pluginProjectFiles(app, undefined)).toBeUndefined()
    expect(pluginProjectFiles(app, '/other')).toBeUndefined()
    const files = pluginProjectFiles(app, '/tools')
    expect(files?.paths).toEqual(['a.zds.js', 'z.zds.ts'])
    expect(readFile).not.toHaveBeenCalled()
    expect(await files?.read('a.zds.js')).toBe('saved')
    expect(readFile).toHaveBeenCalledWith('/tools/a.zds.js')
    expect(files?.isCurrent()).toBe(true)
    projects.openProject(project)
    expect(files?.isCurrent()).toBe(false)
  } finally {
    await registry.dispose()
  }
})
