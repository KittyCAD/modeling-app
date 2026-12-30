import { useOnWebsocketClose } from '@src/hooks/network/useOnWebsocketClose'
import { Connection } from '@src/lib/engineConnection/connection'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import { signal } from '@preact/signals-core'
import { renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock(import('@src/lib/clientErrors'), async (importOriginal) => ({
  ...(await importOriginal()),
  reportClientError: vi.fn(),
}))

afterEach(() => {
  vi.restoreAllMocks()
  zookeeperPromptRunningSignal.value = false
})

function setup(geometryOnly = true) {
  const visibility = vi
    .spyOn(document, 'visibilityState', 'get')
    .mockReturnValue('hidden')
  const manager = new ConnectionManager({
    settingsActor: {} as SettingsActorType,
  })
  const connection = new Connection({
    url: 'ws://localhost',
    token: '',
    geometryOnly,
    handleOnDataChannelMessage: vi.fn(),
    recordShutdownTrigger: vi.fn(),
    tearDownManager: vi.fn(),
    rejectPendingCommand: vi.fn(),
    handleMessage: vi.fn(),
    getCloudProjectId: () => undefined,
  })
  vi.spyOn(connection, 'disconnectAll').mockImplementation(() => {})
  connection.connected = true
  manager.connection = connection
  manager.started = true
  const callback = vi.fn()
  const onUnexpectedClose = vi.fn()
  const options = {
    callback,
    onUnexpectedClose,
    infiniteDetectionLoopCallback: vi.fn(),
    engineCommandManager: manager,
    hasPendingEditorExecution: signal(false),
    abnormalCloseRetries: { current: 0 },
  }
  const hook = renderHook((props) => useOnWebsocketClose(props), {
    initialProps: options,
  })
  const close = (reconnectRequested = false) =>
    manager.tearDown({
      route: 'websocket-closed',
      code: '1005',
      initiatedBy: 'unknown',
      reconnectRequested,
    })
  const show = () => {
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
  }
  return {
    ...hook,
    options,
    manager,
    connection,
    callback,
    onUnexpectedClose,
    close,
    show,
  }
}

it('reports a hidden local close immediately but only reconnects once when visible', () => {
  const { callback, onUnexpectedClose, close, show, rerender, options } =
    setup()
  close()
  document.dispatchEvent(new Event('visibilitychange'))
  expect(callback).not.toHaveBeenCalled()
  expect(onUnexpectedClose).toHaveBeenCalledExactlyOnceWith('1005')
  const latest = vi.fn()
  rerender({ ...options, callback: latest })
  show()
  show()
  expect(latest).toHaveBeenCalledExactlyOnceWith('1005', false)
  expect(callback).not.toHaveBeenCalled()
})

it('leaves a replacement connection alone', () => {
  const { callback, manager, close, show, options } = setup()
  close()
  manager.started = true
  options.hasPendingEditorExecution.value = true
  show()
  expect(callback).not.toHaveBeenCalled()
})

it('reconnects while hidden if the prompt ends before the edit executes', () => {
  const { callback, close, options } = setup()
  zookeeperPromptRunningSignal.value = true
  options.hasPendingEditorExecution.value = true
  zookeeperPromptRunningSignal.value = false
  close()
  expect(callback).toHaveBeenCalledExactlyOnceWith('1005', false)
})

it('resumes a deferred reconnect once when an edit arrives while hidden', () => {
  const { callback, close, options, show } = setup()
  close()
  expect(callback).not.toHaveBeenCalled()
  options.hasPendingEditorExecution.value = true
  expect(callback).toHaveBeenCalledExactlyOnceWith('1005', false)
  options.hasPendingEditorExecution.value = false
  options.hasPendingEditorExecution.value = true
  show()
  expect(callback).toHaveBeenCalledOnce()
})

it('drops a pending reconnect on unmount', () => {
  const { callback, close, show, unmount, options } = setup()
  close()
  unmount()
  options.hasPendingEditorExecution.value = true
  show()
  expect(callback).not.toHaveBeenCalled()
})

it('honors a requested reconnect even when hidden', () => {
  const { callback, close, onUnexpectedClose } = setup()
  close(true)
  expect(callback).toHaveBeenCalledExactlyOnceWith('1005', true)
  expect(onUnexpectedClose).not.toHaveBeenCalled()
})

it('does not reconnect a replacement manager', () => {
  const { callback, close, show, rerender, options } = setup()
  close()
  const replacement = new ConnectionManager({
    settingsActor: {} as SettingsActorType,
  })
  rerender({ ...options, engineCommandManager: replacement })
  show()
  expect(callback).not.toHaveBeenCalled()
})

it('lets the online handler recover if the page becomes visible offline', () => {
  const { callback, close, show } = setup()
  close()
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  show()
  expect(callback).not.toHaveBeenCalled()
})

it('retries immediately for a streaming session', () => {
  const { callback, close } = setup(false)
  close()
  expect(callback).toHaveBeenCalledExactlyOnceWith('1005', false)
})

it.each<[string, (test: ReturnType<typeof setup>) => void]>([
  ['a visible tab', ({ show }) => show()],
  [
    'startup',
    ({ connection }) => {
      connection.connected = false
    },
  ],
  ['KCL execution', ({ manager }) => manager.trackExecution()],
  ['recovery', ({ manager }) => manager.captureFailedExecutionCleanup()],
  [
    'a Zookeeper prompt',
    () => {
      zookeeperPromptRunningSignal.value = true
    },
  ],
])('retries immediately during %s', (_, arrange) => {
  const test = setup()
  arrange(test)
  test.close()
  expect(test.callback).toHaveBeenCalledExactlyOnceWith('1005', false)
})
