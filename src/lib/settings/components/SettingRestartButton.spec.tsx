import { useApp } from '@src/lib/boot'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { SettingRestartButton } from '@src/lib/settings/components/SettingRestartButton'
import { Setting } from '@src/lib/settings/Setting'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

vi.mock('@src/lib/boot', () => ({ useApp: vi.fn() }))

afterEach(() => {
  vi.restoreAllMocks()
})

function setup({ connected = true } = {}) {
  const setting = new Setting<boolean>({
    defaultValue: true,
    validate: (v) => typeof v === 'boolean',
    restartRequired: (value, engineCommandManager) =>
      engineCommandManager.connection !== undefined &&
      engineCommandManager.geometryOnly !== value,
  })
  const events: string[] = []
  const saved = Promise.withResolvers<undefined>()
  const router = createNavigationService()
  void router.navigate('/local/some-project?settings=user')
  router.connect(async (to) => {
    events.push(`navigate ${to}`)
  })
  vi.mocked(useApp).mockReturnValue({
    settings: { store: { whenSaved: () => saved.promise } },
    registry: { required: () => router },
    engineCommandManager: {
      connection: connected ? {} : undefined,
      geometryOnly: connected,
    },
  } as unknown as ReturnType<typeof useApp>)
  const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {
    events.push('reload')
  })
  render(<SettingRestartButton setting={setting as Setting<unknown>} />)
  return { setting, saved, reload, events }
}

test('is hidden while the live session already uses the saved value', () => {
  const { setting } = setup()
  expect(screen.queryByRole('button')).toBeNull()

  act(() => {
    setting.user = false
  })
  expect(screen.getByRole('button').textContent).toContain('Restart to apply')
})

test('is hidden when there is no engine session to restart', () => {
  const { setting } = setup({ connected: false })
  act(() => {
    setting.user = false
  })
  expect(screen.queryByRole('button')).toBeNull()
})

test('saves the change and closes settings before restarting', async () => {
  const { setting, saved, reload, events } = setup()
  act(() => {
    setting.user = false
  })
  fireEvent.click(screen.getByRole('button'))
  await Promise.resolve()
  expect(events).toEqual([])

  saved.resolve(undefined)
  await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  expect(events).toEqual(['navigate /local/some-project', 'reload'])
})
