import { expect, it, vi, onTestFinished } from 'vitest'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { testNavigation } from '@src/test-setup/navigation'
import { createTabActions } from '@src/lib/workspaces/tabActions'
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
        file: workspace === 'project' ? undefined : file,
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
  expect(returning.href).toBe(
    '/local/%2Fa?file=last.kcl&workspace=home.preview'
  )
  expect(returning.state).toMatchObject({
    workspaceTabId: 'home',
    resumeTabFile: true,
  })
  expect(open('/a', 'home.preview', 'home')).toBe(first)
})

it.each(['project', 'code', 'modeling', 'interface', 'manufacture'])(
  'cancels the saved chat when its loading Design tab closes (%s)',
  async (workspace) => {
    const { tabs, open } = fixture()
    onTestFinished(() => tabs.dispose())
    open('/b', workspace, 'tab:b')
    open('/a', 'modeling', 'tab:a')
    const loading = Promise.withResolvers<undefined>()
    const route = testNavigation(
      [{ path: '/local/*', loader: () => loading.promise }],
      { initialEntries: ['/home'] }
    )
    onTestFinished(() => route.dispose())
    const router = createNavigationService()
    onTestFinished(
      router.connect(route.navigate, route.navigation.cancelPending)
    )
    const actions = createTabActions(
      tabs,
      () => router,
      () => undefined,
      () => undefined
    )
    const { href, state } = chatDestination(
      tabs,
      { kind: 'local', path: '/b' },
      false
    )
    const select = vi.fn()
    const opening = router.navigate(href, { state, onCommit: select })
    await actions.closeTab('tab:b')
    loading.resolve(undefined)
    await opening
    expect(select).not.toHaveBeenCalled()
    expect(route.entry.pathname).toBe('/home')
    expect(tabs.activeId.peek()).toBe('tab:a')
  }
)

it.each(['modeling', 'code', 'interface', 'manufacture'])(
  'returns to the originating %s tab when two tabs show different files',
  (workspace) => {
    const { tabs, open } = fixture()
    onTestFinished(() => tabs.dispose())
    open(
      '/a',
      workspace === 'modeling' ? 'code' : 'modeling',
      'tab:a',
      'main.kcl'
    )
    open('/a', workspace, 'independent-tab:part', 'part.kcl')
    open('/b', 'modeling', 'tab:b')
    const destination = chatDestination(
      tabs,
      { kind: 'local', path: '/a' },
      false,
      {
        preservePreview: false,
        originTabId: 'independent-tab:part',
      }
    )
    expect(destination).toMatchObject({
      href: '/local/%2Fa?file=part.kcl&workspace=design',
      state: { workspaceTabId: 'independent-tab:part', resumeTabFile: true },
    })
  }
)

it('opens Design in the reusable project tab when a different workspace is selected', () => {
  const { tabs, open } = fixture()
  onTestFinished(() => tabs.dispose())
  open('/a', 'interface', 'independent-tab:other')
  open('/a', 'manufacture', 'tab:a')
  open('/b', 'modeling', 'tab:b')
  expect(chatDestination(tabs, { kind: 'local', path: '/a' }, false)).toEqual({
    href: '/local/%2Fa?workspace=design',
    state: { workspaceTabId: 'tab:a' },
  })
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
    href: '/local/%2Fa?file=main.kcl&workspace=design',
    state: { workspaceTabId: 'independent-tab:model' },
  })

  source.value = '/a/renamed.kcl'
  expect(destination().href).toBe(
    '/local/%2Fa?file=renamed.kcl&workspace=design'
  )
  tabs.reorder('independent-tab:model', 0)
  open('/a', 'modeling', 'project-tab:a', 'pin.kcl')
  open('/a', 'docs', 'independent-tab:docs')
  open('/b', 'modeling', 'project-tab:b')
  expect(destination().href).toBe('/local/%2Fa?file=pin.kcl&workspace=design')
  tabs.close('project-tab:a')
  expect(destination().href).toBe(
    '/local/%2Fa?file=renamed.kcl&workspace=design'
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
    href: '/local/%2Fa?file=last.kcl&workspace=design',
    state: { workspaceTabId: 'independent-tab:a' },
  })
  expect(chatDestination(tabs, { kind: 'local', path: '/b' }, false)).toEqual({
    href: '/local/%2Fb?workspace=design',
    state: { newWorkspaceTab: true },
  })
})
