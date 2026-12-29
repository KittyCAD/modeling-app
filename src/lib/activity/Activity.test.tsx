import {
  runtimeService,
  type RuntimeInfo,
} from '@src/registry/contracts/runtime'
import { signal } from '@preact/signals-core'
import { Registry, provide, slot } from 'plankton'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { it, expect, vi } from 'vitest'
import toast from 'react-hot-toast'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { activityItems } from '@src/lib/activity/registry'
import { Activity } from '@src/lib/activity/Activity'
import { createHistory } from '@src/lib/notifications/history'
import { notificationPresenter } from '@src/lib/notifications/notificationPresenter'
import {
  notificationHistory,
  notificationPublisher,
} from '@src/lib/notifications/registry'
import {
  notificationsService,
  notificationHistoryService,
} from '@src/lib/notifications/registry/contract'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { Launcher } from '@src/lib/workspaces/Launcher'
import { companionsFacet } from '@src/lib/workspaces/registry/companions'

it('records completed notifications while the Activity Area is absent and shares read state with the companion', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(async () => {
    cleanup()
    toast.remove()
    await registry.dispose()
  })
  await registry.configure([
    notificationHistory,
    notificationPublisher,
    activityItems,
  ])
  const history = registry.required(notificationHistoryService).value
  const [area] = registry.get(workspaceAreasFacet)
  const [companion] = registry.get(companionsFacet)
  if (area.scope !== 'global' || companion.scope !== 'global')
    throw new Error('Expected global Activity contributions')
  const notifications = registry.required(notificationsService)
  const progress = notifications.loading('Exporting')
  progress.update('Writing archive')
  expect(history.entries.value).toEqual([])
  progress.success('Model exported')
  expect(companion.present().badge).toBe(1)
  const [tray] = registry.get(appHeaderEndItemsFacet)
  render(<tray.Component className="" />)
  const button = screen.getByRole('button', { name: 'Activity 1' })
  act(() => button.click())
  expect(screen.getByRole('dialog', { name: 'Activity' })).toBeVisible()
  expect(screen.getByText('Model exported')).toBeVisible()
  act(() => {
    screen.getByRole('button', { name: 'Mark all read' }).click()
  })
  expect(companion.present().badge).toBe(0)
  expect(button).toHaveAccessibleName('Activity')
  expect(history.entries.value).toHaveLength(1)
})

it('enables browser alerts from Activity and only shows them in the background', async ({
  onTestFinished,
}) => {
  onTestFinished(() => {
    cleanup()
    vi.unstubAllGlobals()
  })
  const browserAlerts = Object.assign(vi.fn(), {
    permission: 'default',
    requestPermission: vi.fn(),
  })
  browserAlerts.requestPermission.mockImplementation(async () => {
    browserAlerts.permission = 'granted'
  })
  vi.stubGlobal('Notification', browserAlerts)
  vi.stubGlobal('isSecureContext', true)
  using focused = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  const history = createHistory()
  render(<Activity history={history} />)
  render(
    <Launcher top side="end" value={{ label: 'Activity', icon: 'logs' }}>
      <Activity history={history} />
    </Launcher>
  )
  const browser = { title: 'Zookeeper', body: 'Which edge?' }
  const notify = () =>
    notificationPresenter.show('id', 'info', 'Question', {
      toast: false,
      push: { browser },
    })
  notify()
  expect(browserAlerts).not.toHaveBeenCalled()
  const menu = { name: 'Activity menu' }
  const enable = { name: 'Enable browser notifications' }
  act(() => screen.getByRole('button', { name: 'Activity' }).click())
  const tray = within(screen.getByRole('dialog', { name: 'Activity' }))
  expect(screen.queryByText(enable.name)).toBeNull()
  await act(async () => tray.getByRole('button', menu).click())
  expect(browserAlerts.requestPermission).not.toHaveBeenCalled()
  await act(async () => tray.getByRole('menuitem', enable).click())
  expect(browserAlerts.requestPermission).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', menu)).toBeNull()
  focused.mockReturnValueOnce(true)
  notify()
  expect(browserAlerts).not.toHaveBeenCalled()
  notify()
  browserAlerts.permission = 'denied'
  notify()
  expect(browserAlerts).toHaveBeenCalledExactlyOnceWith('Zookeeper', {
    body: 'Which edge?',
  })
})

it('keeps the current feed on runtime refresh and switches feeds when the app environment changes', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(async () => {
    toast.remove()
    await registry.dispose()
  })
  const current = signal<RuntimeInfo>({
    target: 'web',
    hasWindow: true,
    isWeb: true,
    isServer: false,
    isDesktop: false,
    isPlaywright: false,
    environmentName: 'zoo.dev',
    apiBaseUrl: 'https://api.zoo.dev',
  })
  await registry.configure([
    notificationHistory,
    notificationPublisher,
    activityItems,
    provide(runtimeService, {
      current,
      get: () => current.value,
      refresh: () => current.value,
    }),
  ])
  const publisher = registry.required(notificationsService)
  const [companion] = registry.get(companionsFacet)
  if (companion.scope !== 'global') throw new Error('Expected global Activity')
  publisher.success('Exported')
  const progress = publisher.loading('Pending export')
  current.value = { ...current.value }
  expect(companion.present().badge).toBe(1)
  current.value = { ...current.value, environmentName: 'dev.zoo.dev' }
  expect(companion.present().badge).toBe(0)
  progress.success('Late result')
  expect(companion.present().badge).toBe(0)
  publisher.success('Exported')
  current.value = {
    ...current.value,
    apiBaseUrl: 'https://preview.dev.zoo.dev',
  }
  expect(companion.present().badge).toBe(0)
})

it('keeps the publisher and Activity mounted when the history provider changes', async ({
  onTestFinished,
}) => {
  const registry = new Registry()
  onTestFinished(async () => {
    cleanup()
    toast.remove()
    await registry.dispose()
  })
  const history = slot([notificationHistory])
  await registry.configure([notificationPublisher, activityItems, history])
  const notifications = registry.required(notificationsService)
  const [area] = registry.get(workspaceAreasFacet)
  if (area.scope !== 'global') throw new Error('Expected global Activity')
  render(<area.Component />)
  act(() => notifications.info('Before replacement'))
  expect(screen.getByText('Before replacement')).toBeVisible()
  const old = notifications.loading('Exporting')
  await act(async () => {
    await registry.replace(history, [])
  })
  expect(screen.queryByText('Before replacement')).toBeNull()
  await act(async () => {
    await registry.replace(history, [notificationHistory])
  })
  act(() => {
    old.success('Old export completed')
    notifications.info('After replacement')
  })
  expect(screen.queryByText('Old export completed')).toBeNull()
  expect(screen.getByText('After replacement')).toBeVisible()
})
