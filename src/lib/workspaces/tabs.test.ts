import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { expect, it, vi } from 'vitest'

it('shares the scene lifetime across Home and two openings until the last claim closes', () => {
  const tabs = createWorkspaceTabs()
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  function visit(path: string) {
    const opening = projects.openProject({
      contents: { name: path, path, children: [] },
      metadata: { title: path, readWriteAccess: true },
    })
    tabs.visitProject(
      {
        scope: 'file',
        file: { project: { kind: 'local', path }, path: 'main.kcl' },
      },
      opening,
      projects.retain
    )
    const id = tabs.activeId.peek()
    if (!id) throw new Error('No active Tab')
    return { opening, id }
  }
  const first = visit('/one')
  const policy = tabs.sceneLifetime
  projects.suspend()
  tabs.visitHome('/home')
  const second = visit('/two')
  expect(tabs.sceneLifetime).toBe(policy)
  expect(first.opening.signal.aborted).toBe(false)
  tabs.close(first.id)
  expect(first.opening.signal.aborted).toBe(true)
  expect(tabs.sceneLifetime).toBe(policy)
  projects.suspend()
  tabs.close(second.id)
  expect(second.opening.signal.aborted).toBe(true)
  visit('/three')
  expect(tabs.sceneLifetime).not.toBe(policy)
  tabs.dispose()
  projects.suspend()
})

it('rebinds the chosen Home in place and protects its project when Back revisits the library', () => {
  const tabs = createWorkspaceTabs()
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  tabs.visitHome('/library/first', 'home', 'entry')
  tabs.visitHome('/library/second', 'home:second')
  tabs.visitHome('/library/first', 'home', 'entry')
  const opening = projects.openProject({
    contents: { name: 'Part', path: '/part', children: [] },
    metadata: { title: 'Part', readWriteAccess: true },
  })
  const file = {
    scope: 'file' as const,
    file: {
      project: { kind: 'local' as const, path: '/part' },
      path: 'main.kcl',
    },
  }
  tabs.visitProject(
    file,
    opening,
    projects.retain,
    'modeling',
    tabs.activeId.peek()
  )
  expect(tabs.items.peek()).toMatchObject([
    { id: 'home', scope: 'file', file: 'main.kcl' },
    { id: 'home:second', href: '/library/second' },
  ])
  projects.suspend()
  tabs.visitHome('/library/first', 'home', 'entry')
  expect(opening.signal.aborted).toBe(false)
  expect(tabs.items.peek()).toMatchObject([
    { scope: 'file', opening },
    { scope: 'global', href: '/library/second' },
    { scope: 'global', href: '/library/first' },
  ])
  tabs.dispose()
  expect(opening.signal.aborted).toBe(true)
})
