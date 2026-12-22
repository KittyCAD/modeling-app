import { expect, it, vi } from 'vitest'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import {
  createWorkspaceTabs,
  settingsReturnDestination,
} from '@src/lib/workspaces/tabs'
import {
  chatDestination,
  homeTabId,
  newProjectDestination,
} from '@src/lib/zookeeper/registry/chatNavigation'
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
        scope: 'file',
        file: { project: { kind: 'local', path }, path: 'last.kcl' },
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
    settingsReturnDestination(tabs, { pathname: '/home/settings', search: '' })
  ).toMatchObject({
    href,
    state: { designDraft: true, workspaceTabId: 'home:draft' },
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
  const session = open('/a', 'modeling', 'file-tab:a')
  tabs.visitHome('/home')
  const destination = chatDestination(tabs, { kind: 'local', path: '/a' }, true)
  expect(destination).toEqual({
    href: '/local/%2Fa?workspace=home.preview',
    state: { workspaceTabId: 'home' },
  })
  const url = new URL(destination.href, 'http://localhost')
  expect(
    projectRouteFile(
      {
        file: url.searchParams.get('file'),
        workspace: url.searchParams.get('workspace'),
      },
      session.project.peek()
    )
  ).toMatchObject({ relative: 'start.kcl' })
  open('/a', 'home.preview', 'home')
  expect(tabs.items.peek()).toHaveLength(2)
  expect(
    chatDestination(tabs, { kind: 'local', path: '/a' }, false)
  ).toMatchObject({
    href: '/local/%2Fa?file=last.kcl&workspace=modeling',
    state: { workspaceTabId: 'file-tab:a' },
  })
  expect(chatDestination(tabs, { kind: 'local', path: '/b' }, false)).toEqual({
    href: '/local/%2Fb?workspace=modeling',
    state: { newWorkspaceTab: true },
  })
})
