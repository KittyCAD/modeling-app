import { runCommand } from '@src/lib/commands/operation'
import * as settingsUtils from '@src/lib/settings/settingsUtils'
import settingsExtension from '@src/lib/settings/registry'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { waitFor } from 'xstate'
import { libraryResource } from '@src/lib/projectLibraries/navigation'
import { selectionEntry } from '@src/lib/navigation/selection'
import { act, render, screen, cleanup, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSignals } from '@preact/signals-react/runtime'
import { Registry, contribute, provide, slot } from 'plankton'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import {
  GlobalWorkspace,
  globalWorkspaceFor,
} from '@src/test-setup/globalWorkspace'
import { createSettings } from '@src/lib/settings/initialSettings'
import {
  settingsFacet,
  settingsService,
} from '@src/registry/contracts/settings'
import { routerService } from '@src/lib/navigation/registry/contract'
import { commandsFacet } from '@src/registry/contracts/commands'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import workspaces from '@src/lib/workspaces/registry'
import {
  navigationFacet,
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { area, homePreview } from '@src/lib/workspaces/presets'
import { createArrangement } from '@src/lib/workspaces/layout'
import { homeComposerArea } from '@src/lib/zookeeper/registry/area'

import { testNavigation } from '@src/test-setup/navigation'
import { redirect } from '@src/lib/navigation/navigation'
import { launchFacet } from '@src/lib/navigation/registry/launch'
import { commandLaunch } from '@src/lib/commandBar/registry/launch'
import { promptLaunch } from '@src/lib/zookeeper/registry/launch'

afterEach(cleanup)

it('returns to Home after a sample import without replaying the command or prompt', async () => {
  await using registry = new Registry()
  const service = createNavigationService()
  await registry.configure([
    workspaces,
    provide(routerService, service),
    contribute(launchFacet, () => commandLaunch),
    contribute(launchFacet, () => promptLaunch),
  ])
  const search =
    '?cmd=add-kcl-file-to-project&groupId=application&source=kcl-samples&sample=cube&projectName=browser&ttc-prompt=hello&sort_by=name'
  service.commit({
    ...selectionEntry(service.selection.peek()),
    pathname: '/home',
    search,
  })
  const stop = globalWorkspaceFor(registry).connect()
  try {
    const tabs = registry.required(workspaceTabsService)
    const home = tabs.items.peek()[0]
    expect(selectionEntry(service.selection.peek()).search).toBe(search)
    tabs.visitHome('/home', 'home:other')
    await tabs.selectTab(home)
    expect(selectionEntry(service.selection.peek()).search).toBe(
      '?sort_by=name'
    )
  } finally {
    stop()
  }
})

it.each([true, false])(
  'closes the outgoing tab only if its neighbor commits (redirect: %s)',
  async (redirected) => {
    await using registry = new Registry()
    const service = createNavigationService()
    await registry.configure([workspaces, provide(routerService, service)])
    const router = testNavigation(
      [
        {
          path: '/neighbor',
          loader: () => (redirected ? redirect('/home') : undefined),
        },
        { path: '/home' },
      ],
      { initialEntries: ['/home'] }
    )
    onTestFinished(() => router.dispose())
    onTestFinished(service.connect(router.navigate))
    const tabs = registry.required(workspaceTabsService)
    tabs.visitHome('/neighbor', 'home:neighbor')
    tabs.visitHome('/home', 'home:outgoing')
    await tabs.closeTab('home:outgoing')
    expect(router.entry.pathname).toBe(redirected ? '/home' : '/neighbor')
    expect(tabs.items.peek().some((tab) => tab.id === 'home:outgoing')).toBe(
      redirected
    )
  }
)

it('falls back to Libraries when the Home composer is unavailable', async () => {
  await using registry = new Registry()
  const router = createNavigationService()
  router.commit({
    ...selectionEntry(router.selection.peek()),
    pathname: '/home',
  })
  const composer = slot([])
  await registry.configure([
    workspaces,
    composer,
    provide(routerService, router),
  ])
  const disconnect = globalWorkspaceFor(registry).connect()
  const { selection } = registry.required(workspaceTabsService)
  const libraries = selection.value
  expect(libraries?.workspace.id).toBe('home.library')

  await registry.replace(composer, [
    contribute(workspaceAreasFacet, () => homeComposerArea),
  ])
  expect(selection.value?.workspace.id).toBe('home.dashboard')
  await registry.replace(composer, [])
  expect(selection.value?.arrangement).toBe(libraries?.arrangement)
  disconnect()
})

it('edits the active Home layout through Settings without mounting a header or an Area', async () => {
  const registry = new Registry()
  const settings = createTestSettings()
  const router = createNavigationService()
  const id = 'user.global.reading'
  router.commit({
    ...selectionEntry(router.selection.peek()),
    pathname: '/home',
    search: '?workspace=' + id,
  })
  await registry.configure([
    workspaces,
    provide(settingsService, settings),
    provide(routerService, router),
  ])
  onTestFinished(() => registry.dispose())
  const context = createSettings(registry.get(settingsFacet))
  settings.current.value = context
  const field = context.layout.workspaces
  field.user = [
    {
      id,
      label: 'Reading',
      defaultVersion: 1,
      defaultScope: 'global',
      layout: area('home.libraries', 'global'),
    },
  ]
  const disconnect = globalWorkspaceFor(registry).connect()
  const tabs = registry.required(workspaceTabsService)
  const current = tabs.selection.value
  if (!current) throw new Error('Home did not select a Workspace')
  expect(current.workspace.label).toBe('Reading')
  const revised = area('home.welcome', 'global')
  current.arrangement.set(revised)
  function Editor() {
    useSignals()
    const Component = field.Component
    if (!Component) throw new Error('Missing editor')
    return (
      <Component
        registry={registry}
        value={field.currentSignal.value}
        updateValue={(value) => {
          field.user = value
        }}
        settingsContext={context}
        settingsLevel="user"
        category="layout"
        settingName="workspaces"
      />
    )
  }
  const user = userEvent.setup()
  render(<Editor />)
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  const input = screen.getByLabelText('Edit Workspace')
  await user.clear(input)
  await user.type(input, 'Browsing')
  const follow = screen.getByRole('checkbox', {
    name: 'Keep this Workspace when selecting projects and files',
  })
  expect(follow).not.toBeChecked()
  await user.click(follow)
  await user.click(screen.getByRole('button', { name: 'Update default' }))
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(field.user).toMatchObject([
    {
      id,
      label: 'Browsing',
      layout: revised,
      scopes: ['global', 'project'],
    },
  ])
  expect(tabs.selection.value?.arrangement).toBe(current.arrangement)
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  expect(
    screen.getByRole('checkbox', {
      name: 'Keep this Workspace when selecting projects and files',
    })
  ).toBeChecked()
  cleanup()
  disconnect()
  expect(tabs.selection.value).toBeUndefined()
})

it('offers Arrange immediately after returning Home, before any Area reads the selection', async () => {
  await using registry = new Registry()
  const router = createNavigationService()
  router.commit({
    ...selectionEntry(router.selection.peek()),
    pathname: '/home',
  })
  await registry.configure([workspaces, provide(routerService, router)])
  const disconnect = globalWorkspaceFor(registry).connect()
  const arrange = () =>
    registry
      .get(commandsFacet)
      .find((command) => command.id === 'workspaces.arrange')
  const command = arrange()
  if (!command) throw new Error('No Arrange command on Home')
  await runCommand(command, {})
  expect(
    registry
      .required(workspaceTabsService)
      .selection.peek()
      ?.arrangement.arranging.peek()
  ).toBe(true)
  router.commit({
    ...selectionEntry(router.selection.peek()),
    key: 'api',
    search: '?workspace=api',
  })
  expect(arrange()?.disabled).toBe(false)
  disconnect()
  expect(arrange()).toBeUndefined()
})

it('only carries an Area to the selected destination once, even if the URL gains a file', async () => {
  await using registry = new Registry()
  const router = createNavigationService()
  await registry.configure([workspaces, provide(routerService, router)])
  const tabs = registry.required(workspaceTabsService)
  const target = tabs.requestArea(
    '/project/one?workspace=home.preview',
    'zookeeper.recent',
    { keepVisibleIn: 'home.preview' }
  )
  const route = {
    ...selectionEntry(router.selection.peek()),
    pathname: '/project/one',
    search: '?workspace=home.preview&file=main.kcl',
    state: { workspaceTabId: 'home', revealArea: target },
  }
  const arrangement = createArrangement(homePreview)
  tabs.visitHome('/home')
  tabs.connectSelection(() => ({
    tabId: 'home',
    workspace: homePreview,
    arrangement,
    select: () => {},
    options: [homePreview],
  }))
  router.commit({ ...route, pathname: '/project/two' })
  expect(tabs.areaRequest(arrangement)).toBeUndefined()
  router.commit(route)
  const stale = tabs.areaRequest(arrangement)
  router.commit({
    ...route,
    state: { ...route.state, workspaceTabId: 'other' },
  })
  expect(stale?.consume()).toBe(false)
  expect(tabs.areaRequest(arrangement)).toBeUndefined()
  router.commit(route)
  expect(tabs.areaRequest(arrangement)?.consume()).toBe(true)
  expect(tabs.areaRequest(arrangement)).toBeUndefined()
})

it('waits for a compatible contribution on the destination tab and consumes its request once', async () => {
  await using registry = new Registry()
  const router = createNavigationService()
  const extra = slot([])
  const welcome = contribute(workspaceAreasFacet, () => ({
    id: 'home.libraries',
    label: 'Libraries',
    icon: 'folder' as const,
    scope: 'global' as const,
    Component: () => null,
  }))
  await registry.configure([
    workspaces,
    welcome,
    extra,
    provide(routerService, router),
  ])
  const tabs = registry.required(workspaceTabsService)
  onTestFinished(() => localStorage.removeItem('zds.workspace.home'))
  const href = '/home?workspace=home'
  const request = tabs.requestArea(href, 'late')
  const state = { workspaceTabId: 'home:requested', revealArea: request }
  router.commit({
    ...selectionEntry(router.selection.peek()),
    pathname: '/home',
    search: '?workspace=home',
    state,
  })
  const controller = globalWorkspaceFor(registry)
  const view = render(<GlobalWorkspace controller={controller} />)
  const late = contribute(workspaceAreasFacet, () => ({
    scope: 'project' as const,
    id: 'late',
    icon: 'folder' as const,
    label: 'Late',
    Unbound: () => <p>Choose a source</p>,
    Component: () => null,
  }))
  expect(screen.queryByText('Choose a source')).toBeNull()
  await act(async () => {
    await registry.replace(extra, [late])
  })
  expect(await screen.findByText('Choose a source')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Collapse Late' }))
  await act(async () => {
    await registry.replace(extra, [])
  })
  await act(async () => {
    await registry.replace(extra, [late])
  })
  expect(
    await screen.findByRole('button', { name: 'Expand Late' })
  ).toBeVisible()
  view.unmount()
})

it('offers compatible contributed workspaces and clears the ID for Automatic', async () => {
  await using registry = new Registry()
  const settings = createTestSettings()
  await registry.configure([workspaces, provide(settingsService, settings)])
  const context = createSettings(registry.get(settingsFacet))
  settings.current.value = context
  const field = context.layout.startupWorkspace
  expect(field.hideOnLevel).toBe('project')
  expect(field.current).toBeUndefined()
  function Editor() {
    useSignals()
    const Component = field.Component!
    return (
      <Component
        registry={registry}
        category="layout"
        settingName="startupWorkspace"
        settingsContext={context}
        settingsLevel="user"
        value={field.currentSignal.value}
        updateValue={(value) => {
          field.user = value
        }}
      />
    )
  }
  render(<Editor />)
  const picker = screen.getByRole('combobox', { name: 'Startup workspace' })
  expect(picker).toHaveDisplayValue('Automatic')
  const reading = {
    id: 'user.global.reading',
    label: 'Reading',
    defaultScope: 'global' as const,
    defaultVersion: 1,
    layout: area('home.libraries', 'global'),
  }
  act(() => {
    context.layout.workspaces.user = [
      reading,
      {
        ...reading,
        id: 'user.project.parts',
        label: 'Parts',
        defaultScope: 'project',
      },
    ]
  })
  expect(screen.queryByRole('option', { name: 'Parts' })).toBeNull()
  await userEvent.selectOptions(picker, 'Reading')
  expect(field.user).toBe(reading.id)
  act(() => {
    context.layout.workspaces.user = []
  })
  expect(picker).toHaveDisplayValue(/Unavailable/)
  expect(field.user).toBe(reading.id)
  await userEvent.selectOptions(picker, 'Automatic')
  expect(field.user).toBeUndefined()
})

async function startWithPendingSettings(registry: Registry) {
  const pending = Promise.withResolvers<settingsUtils.AppSettings>()
  const read = vi
    .spyOn(settingsUtils, 'readAndValidateSettings')
    .mockReturnValueOnce(pending.promise)
  const router = createNavigationService()
  try {
    await registry.configure([
      workspaces,
      contribute(navigationFacet, () => libraryResource),
      settingsExtension,
      provideWasmPromise(() => new Promise<ModuleType>(() => {})),
      provide(routerService, router),
    ])
    const settings = registry.required(settingsService)
    const context = createSettings(registry.get(settingsFacet))
    return {
      router,
      context,
      finish: async (id?: string) => {
        context.layout.startupWorkspace.user = id
        pending.resolve({ settings: context, configuration: {} })
        await waitFor(settings.actor, (state) => state.matches('idle'), {
          timeout: 1000,
        })
      },
    }
  } finally {
    read.mockRestore()
  }
}

it('captures startup before a direct visit and applies edits on the next launch', async () => {
  await using registry = new Registry()
  const { router, context, finish } = await startWithPendingSettings(registry)
  const reading = {
    id: 'user.global.reading',
    label: 'Reading',
    defaultScope: 'global' as const,
    defaultVersion: 1,
    layout: area('home.libraries', 'global'),
  }
  context.layout.workspaces.user = [reading]
  const { selection } = registry.required(workspaceTabsService)
  const controller = globalWorkspaceFor(registry)
  router.commit({
    ...selectionEntry(router.selection.peek()),
    pathname: '/home',
    search: '?workspace=design',
  })
  const disconnect = controller.connect()
  expect(selection.value?.workspace.id).toBe('design')
  await finish(reading.id)
  context.layout.startupWorkspace.user = 'account'
  await router.navigate('/home')
  expect(selection.value?.workspace.id).toBe(reading.id)
  context.layout.workspaces.user = []
  expect(selection.value?.workspace.id).toBe('home.library')
  disconnect()
  await using next = new Registry()
  const launch = await startWithPendingSettings(next)
  await launch.finish(context.layout.startupWorkspace.user)
  // An edit before the first global controller mounts still belongs to the next launch.
  launch.context.layout.startupWorkspace.user = 'design'
  await launch.router.navigate('/home')
  const stop = globalWorkspaceFor(next).connect()
  expect(
    next.required(workspaceTabsService).selection.value?.workspace.id
  ).toBe('account')
  stop()
})

it.each(['pending', 'resolved', 'restored'])(
  'keeps Home when opening Account during startup (%s)',
  async (startup) => {
    await using registry = new Registry()
    const { router, finish } = await startWithPendingSettings(registry)
    const tabs = registry.required(workspaceTabsService)
    const id = startup === 'restored' ? 'home:restored' : 'home'
    await router.navigate('/home', {
      state: startup === 'restored' ? { workspaceTabId: id } : undefined,
    })
    const home = selectionEntry(router.selection.peek())
    const stop = globalWorkspaceFor(registry).connect()
    try {
      if (startup === 'resolved') await finish()
      await tabs.openGlobal('account', 'account.profile')
      const account = selectionEntry(router.selection.peek())
      if (startup !== 'resolved') await finish()
      const second = tabs.activeId.peek()
      expect(tabs.selection.value?.workspace.id).toBe('account')
      expect(tabs.items.peek().map((tab) => tab.id)).toEqual([id, second])
      router.commit(home)
      expect(tabs.activeId.peek()).toBe(id)
      router.commit(account)
      expect(tabs.activeId.peek()).toBe(second)
      expect(tabs.items.peek()).toHaveLength(2)
    } finally {
      stop()
    }
  }
)

it('waits for a default without delaying explicit workspaces or library visits', async () => {
  await using registry = new Registry()
  const { router, finish } = await startWithPendingSettings(registry)
  const tabs = registry.required(workspaceTabsService)
  const controller = globalWorkspaceFor(registry)
  const initialTabs = tabs.items.value
  await router.navigate('/home')
  const stop = controller.connect()
  const view = render(controller.read().content)
  expect(screen.getByRole('status')).toHaveTextContent('Loading workspace')
  expect(tabs.selection.value).toBeUndefined()
  expect(tabs.items.value).toBe(initialTabs)
  view.unmount()
  await router.navigate('/home?workspace=design')
  expect(tabs.selection.value?.workspace.id).toBe('design')
  await router.navigate('/home?library=team')
  expect(tabs.selection.value?.workspace.id).toBe('home.library')
  const library = tabs.selection.value?.arrangement
  await finish('account')
  expect(tabs.selection.value?.arrangement).toBe(library)
  await router.navigate('/home')
  expect(tabs.selection.value?.workspace.id).toBe('account')
  stop()
})

it.each([
  ['account', 'account'],
  [undefined, 'home.library'],
])(
  'opens the initial default once settings resolve to %s',
  async (startupWorkspace, expected) => {
    await using registry = new Registry()
    const { router, finish } = await startWithPendingSettings(registry)
    await router.navigate('/home')
    const tabs = registry.required(workspaceTabsService)
    const stop = globalWorkspaceFor(registry).connect()
    expect(tabs.selection.value).toBeUndefined()
    await finish(startupWorkspace)
    expect(tabs.selection.value?.workspace.id).toBe(expected)
    expect(tabs.items.value).toHaveLength(1)
    stop()
  }
)

it('ignores a late user read after replacing the Settings provider', async () => {
  await using first = new Registry()
  const pending = await startWithPendingSettings(first)
  await using second = new Registry()
  const ready = await startWithPendingSettings(second)
  await ready.finish('design')
  await using registry = new Registry()
  const router = createNavigationService()
  const provider = slot([
    provide(settingsService, first.required(settingsService)),
  ])
  await registry.configure([
    workspaces,
    provider,
    provide(routerService, router),
  ])
  await router.navigate('/home')
  const controller = globalWorkspaceFor(registry)
  const stop = controller.connect()
  try {
    const view = render(controller.read().content)
    expect(screen.getByRole('status')).toHaveTextContent('Loading workspace')
    view.unmount()
    await registry.replace(provider, [
      provide(settingsService, second.required(settingsService)),
    ])
    const tabs = registry.required(workspaceTabsService)
    expect(tabs.selection.value?.workspace.id).toBe('design')
    await pending.finish('account')
    expect(tabs.selection.value?.workspace.id).toBe('design')
  } finally {
    stop()
  }
})
