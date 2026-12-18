import { projectSessionService } from '@src/lib/projectSession/next/contract'
import projectSessionNextExtension from '@src/lib/projectSession/registry'
import { projectSession } from '@src/registry/contracts/projectSession'
import projectSessionRegistryItem from '@src/lib/projectSession/registry/legacy'
import { Registry } from 'plankton'
import { describe, expect, it, vi } from 'vitest'

// These tests need no filesystem backing or editor runtime.
describe('project session isolation', () => {
  it('does not register the next session through the legacy extension', async () => {
    const registry = new Registry()
    try {
      await registry.configure([projectSessionRegistryItem])
      expect(registry.optional(projectSession)).toBeDefined()
      expect(registry.optional(projectSessionService)).toBeUndefined()
    } finally {
      await registry.dispose()
    }
  })
  it('leaves the legacy session and library selection untouched', async () => {
    const registry = new Registry()
    try {
      await registry.configure([
        projectSessionRegistryItem,
        projectSessionNextExtension,
      ])
      const legacy = registry.required(projectSession)
      const next = registry.required(projectSessionService)
      legacy.setCurrentProjectLibraryId('legacy-library')
      const observed = vi.fn()
      const stop = legacy.project.subscribe(observed)
      observed.mockClear()
      const owner = next.openProject({
        contents: {
          name: 'new',
          path: '/new',
          children: [],
        },
        metadata: {
          title: 'New',
          readWriteAccess: true,
        },
      })
      expect(legacy.currentProjectLibraryId.value).toBe('legacy-library')
      expect(observed).not.toHaveBeenCalled()
      legacy.clearProject()
      expect(next.currentSession.value).toBe(owner)
      next.closeProject()
      expect(legacy.currentProjectLibraryId.value).toBe('legacy-library')
      stop()
    } finally {
      await registry.dispose()
    }
  })
  it('clears the next session selection when its registry is disposed', async () => {
    const registry = new Registry()
    await registry.configure([projectSessionNextExtension])
    const next = registry.required(projectSessionService)
    const owner = next.openProject({
      contents: {
        name: 'new',
        path: '/new',
        children: [],
      },
      metadata: {
        title: 'New',
        readWriteAccess: true,
      },
    })
    await registry.dispose()
    expect(owner.project.value.contents.path).toBe('/new')
    expect(next.currentSession.value).toBeUndefined()
    expect(owner.signal.aborted).toBe(true)
  })
})
