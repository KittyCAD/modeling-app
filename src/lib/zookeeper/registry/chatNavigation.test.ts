import { expect, it, vi } from 'vitest'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createWorkspaceTabs, historyForTab } from '@src/lib/workspaces/tabs'
import {
  chatDestination,
  homeTabId,
  newProjectDestination,
} from '@src/lib/zookeeper/registry/chatNavigation'
import { resolveNavigation } from '@src/lib/workspaces/navigation'
import { projectRouteFile } from '@src/lib/projectSession/next/routeEditor'

vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))

function fixture() {
  const projects = createProjectSessionService({
    readFile: vi.fn(),
    writeFile: vi.fn(),
  })
  const tabs = createWorkspaceTabs()
  function open(
    path: string,
    workspace: string,
    tab: string,
    file = 'last.kcl',
    source?: ReadonlySignal<string>
  ) {
    const session = projects.openProject(
      {
        contents: {
          path,
          name: path,
          children: [
            { name: 'start.kcl', path: path + '/start.kcl', children: null },
          ],
        },
        metadata: {
          title: path,
          readWriteAccess: true,
          defaultFile: 'start.kcl',
        },
      },
      { reuse: true }
    )
    tabs.visitProject(
      {
        scope: 'project',
        project: { kind: 'local', path },
        file,
      },
      session,
      projects.retain,
      workspace,
      tab,
      undefined,
      undefined,
      { source }
    )
    return session
  }
  return { tabs, open, projects }
}

it('reuses one Home tab while changing previews and returning to New project', () => {
  const { tabs, open, projects } = fixture()
  tabs.visitHome('/home')
  const first = open('/a', 'home.preview', 'home')
  const second = open('/b', 'home.preview', 'home')
  expect(tabs.items.peek()).toMatchObject([{ id: 'home', opening: second }])
  expect(first.signal.aborted).toBe(true)
  projects.suspend()
  tabs.visitHome('/home', 'home')
  expect(tabs.items.peek()).toMatchObject([{ id: 'home', scope: 'global' }])
  expect(second.signal.aborted).toBe(true)
})

it('keeps one draft through repeated navigation and distinguishes an ordinary Design tab at the same URL', () => {
  const { tabs } = fixture()
  const href = '/home?workspace=design'
  const project = { kind: 'local', path: '/motor' } as const
  tabs.visitHome('/home')
  tabs.visitHome(href, 'home:draft', 'draft', 'Design', true)
  tabs.visitHome(href, 'home:other', 'other', 'Design', true)
  expect(tabs.items.peek()).toHaveLength(2)
  expect(homeTabId(tabs)).toBe('home')
  expect(
    historyForTab(tabs.items.peek().find((tab) => tab.id === 'home:draft')!)
  ).toMatchObject({
    designDraft: true,
    workspaceTabId: 'home:draft',
  })
  expect(newProjectDestination(tabs, project).href).toBe(
    '/local/%2Fmotor?workspace=modeling'
  )
  tabs.visitHome(href, 'home:draft', 'ordinary', 'Design')
  expect(newProjectDestination(tabs, project)).toMatchObject({
    href: '/local/%2Fmotor?workspace=home.preview',
    state: { newHomeProject: true },
  })
})

it('returns to the last Design file after switching projects, regardless of strip order', () => {
  const { tabs, open } = fixture()
  const project = { kind: 'local', path: '/a' } as const
  const destination = () => chatDestination(tabs, project, false)
  open('/a', 'modeling', 'project-tab:a', 'pin.kcl')
  const source = signal('/a/main.kcl')
  open('/a', 'modeling', 'independent-tab:model', 'main.kcl', source)
  open('/b', 'modeling', 'project-tab:b')
  expect(destination()).toMatchObject({
    href: '/local/%2Fa?file=main.kcl&workspace=modeling',
    state: { workspaceTabId: 'independent-tab:model' },
  })

  source.value = '/a/renamed.kcl'
  expect(destination().href).toBe(
    '/local/%2Fa?file=renamed.kcl&workspace=modeling'
  )
  tabs.reorder('independent-tab:model', 0)
  open('/a', 'modeling', 'project-tab:a', 'pin.kcl')
  open('/a', 'docs', 'independent-tab:docs')
  open('/b', 'modeling', 'project-tab:b')
  expect(destination().href).toBe('/local/%2Fa?file=pin.kcl&workspace=modeling')
  tabs.close('project-tab:a')
  expect(destination().href).toBe(
    '/local/%2Fa?file=renamed.kcl&workspace=modeling'
  )
})

it('keeps a Design text file when choosing its chat or returning from another project', () => {
  const { tabs, open } = fixture()
  const project = { kind: 'local', path: '/a' } as const
  const destination = () => chatDestination(tabs, project, false)
  const notes = {
    href: '/local/%2Fa?file=notes.txt&workspace=code',
    state: { workspaceTabId: 'independent-tab:notes' },
  }
  open('/a', 'code', 'independent-tab:notes', 'notes.txt')
  expect(destination()).toMatchObject(notes)

  open('/a', 'modeling', 'project-tab:a', 'main.kcl')
  expect(destination().href).toBe(
    '/local/%2Fa?file=main.kcl&workspace=modeling'
  )
  const source = signal('/a/notes.txt')
  open('/a', 'code', 'independent-tab:notes', 'notes.txt', source)
  open('/b', 'modeling', 'project-tab:b')
  expect(destination()).toMatchObject(notes)
  source.value = '/a/renamed.txt'
  expect(destination()).toMatchObject({
    ...notes,
    href: '/local/%2Fa?file=renamed.txt&workspace=code',
  })
  expect(chatDestination(tabs, project, true).href).toBe(
    '/local/%2Fa?workspace=home.preview'
  )
})

it('opens Home previews at the entrypoint while leaving a Design tab on its file', () => {
  const { tabs, open } = fixture()
  const session = open('/a', 'modeling', 'independent-tab:a')
  tabs.visitHome('/home')
  const destination = chatDestination(tabs, { kind: 'local', path: '/a' }, true)
  expect(destination).toEqual({
    href: '/local/%2Fa?workspace=home.preview',
    state: { workspaceTabId: 'home' },
  })
  const url = new URL(destination.href, 'http://localhost')
  expect(
    projectRouteFile(resolveNavigation(url).target, session.project.peek())
  ).toMatchObject({ relative: 'start.kcl' })
  open('/a', 'home.preview', 'home')
  expect(tabs.items.peek()).toHaveLength(2)
  expect(
    chatDestination(tabs, { kind: 'local', path: '/a' }, false)
  ).toMatchObject({
    href: '/local/%2Fa?file=last.kcl&workspace=modeling',
    state: { workspaceTabId: 'independent-tab:a' },
  })
  expect(chatDestination(tabs, { kind: 'local', path: '/b' }, false)).toEqual({
    href: '/local/%2Fb?workspace=modeling',
    state: { newWorkspaceTab: true },
  })
})
