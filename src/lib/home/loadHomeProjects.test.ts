import { loadHomeProjects } from '@src/lib/home/loadHomeProjects'
import { describe, expect, it, vi } from 'vitest'

describe('Home projects', () => {
  it('loads Home project state without touching the demo-project flow', () => {
    const closeProject = vi.fn()
    const app = {
      projectLibraries: { refreshProjects: vi.fn(async () => undefined) },
      closeProject,
      settings: {
        actor: {
          send: vi.fn(),
        },
      },
    }

    loadHomeProjects(app)

    expect(app.projectLibraries.refreshProjects).toHaveBeenCalledOnce()
    expect(closeProject).toHaveBeenCalled()
    expect(app.settings.actor.send).toHaveBeenCalledWith({
      type: 'clear.project',
    })
  })
})
