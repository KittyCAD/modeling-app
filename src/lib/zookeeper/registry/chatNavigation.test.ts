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
    href: '/local/%2Fmotor?workspace=modeling',
    state: { workspaceTabId: 'home:draft' },
  })
})

it('reuses the current Modeling file from Home and opens other projects at their entrypoint', () => {
  const { tabs, open } = fixture()
  open('/a', 'modeling', 'file-tab:a')
  expect(chatDestination(tabs, { kind: 'local', path: '/b' }).state).toEqual({
    newWorkspaceTab: true,
  })
  tabs.visitHome('/home')
  expect(tabs.items.peek()).toHaveLength(2)
  expect(chatDestination(tabs, { kind: 'local', path: '/a' })).toMatchObject({
    href: '/local/%2Fa?file=last.kcl&workspace=modeling',
    state: { workspaceTabId: 'file-tab:a' },
  })
  expect(chatDestination(tabs, { kind: 'local', path: '/b' })).toEqual({
    href: '/local/%2Fb?workspace=modeling',
    state: { workspaceTabId: 'home' },
  })
})
