import { expect, it, vi } from 'vitest'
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
  function open(path: string, workspace: string, tab: string) {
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
        file: 'last.kcl',
      },
      session,
      projects.retain,
      workspace,
      tab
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

it('retains the Home opening that owns the older saved chat after a background reply finishes', () => {
  const { tabs, open, projects } = fixture()
  const first = open('/a', 'home.preview', 'home')
  const finish = projects.retain(first)
  if (finish instanceof Error) throw finish
  const { state } = chatDestination(tabs, { kind: 'local', path: '/b' }, true, {
    preservePreview: true,
  })
  if (!('workspaceTabId' in state)) throw new Error('Missing Home tab')
  open('/b', 'home.preview', state.workspaceTabId)
  finish()
  expect(first.signal.aborted).toBe(false)
  const returning = chatDestination(tabs, { kind: 'local', path: '/a' }, true)
  expect(returning.state).toMatchObject({ workspaceTabId: 'home' })
  expect(open('/a', 'home.preview', 'home')).toBe(first)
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
