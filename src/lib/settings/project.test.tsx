import { editorPreferences } from '@src/lib/codeEditor/registry/settings'
import type { Setting } from '@src/lib/settings/Setting'
import { SettingsFieldInput } from '@src/lib/settings/components/SettingsFieldInput'
import {
  testNavigation,
  TestView,
  TestDialog,
} from '@src/test-setup/navigation'
import { act, fireEvent, render } from '@testing-library/react'
import { Themes } from '@src/lib/theme'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createSettings } from '@src/lib/settings/initialSettings'
import { prepareProjectSettings } from '@src/lib/settings/project'
import * as settingsUtils from '@src/lib/settings/settingsUtils'
import { SettingsStore } from '@src/lib/settings/store'
import { afterEach, expect, it, vi } from 'vitest'

const stop: (() => void)[] = []
afterEach(() => {
  stop.splice(0).forEach((dispose) => dispose())
  vi.restoreAllMocks()
})

async function setup() {
  const initial = createSettings()
  const store = new SettingsStore(initial, { files: testFileOperations })
  stop.push(() => store.dispose())
  await store.whenIdle()
  vi.spyOn(settingsUtils, 'saveSettings').mockResolvedValue(undefined)
  return store
}
const target = { name: 'Part', path: '/projects/part', readWriteAccess: true }

it('rejects a prepared project after a plugin installs new settings', async () => {
  const store = await setup()
  const read = vi.spyOn(store, 'read').mockResolvedValue(createSettings())
  store.configure({})
  await store.whenIdle()
  const signal = new AbortController().signal
  const prepared = await prepareProjectSettings(
    store,
    target,
    async () => createSettings(),
    signal
  )
  const catalog = { example: editorPreferences }
  read.mockResolvedValue(createSettings(catalog))
  store.configure(catalog)
  await store.whenIdle()
  expect(prepared.applyToSession(signal)).toBeInstanceOf(Error)
  expect(store.current.peek()).toHaveProperty('example.textWrapping')
})

it('logs a project load failure before replaying queued edits', async () => {
  const store = await setup()
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(settingsUtils, 'loadAndValidateSettings').mockRejectedValueOnce(
    'Invalid TOML with private project data'
  )
  store.open(target)
  store.edit('modeling.defaultUnit', 'user', 'in')
  await store.whenIdle()

  expect(log).toHaveBeenCalledExactlyOnceWith('Error loading project settings')
  expect(log).toHaveBeenCalledBefore(vi.mocked(settingsUtils.saveSettings))
  expect(store.current.peek().modeling.defaultUnit.user).toBe('in')
})

it('keeps cancelled project loads quiet', async () => {
  const store = await setup()
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const controller = new AbortController()
  controller.abort(new Error('Project closed'))
  vi.spyOn(settingsUtils, 'loadAndValidateSettings')
    .mockRejectedValueOnce(controller.signal.reason)
    .mockRejectedValueOnce(new DOMException('Superseded', 'AbortError'))

  store.open({ ...target, signal: controller.signal })
  await store.whenIdle()
  store.open(target)
  await store.whenIdle()
  expect(log).not.toHaveBeenCalled()
})

it('applies loaded settings to a project session while keeping newer user edits', async () => {
  const store = await setup()
  let finishRead!: (settings: ReturnType<typeof createSettings>) => void
  const reading = new Promise<ReturnType<typeof createSettings>>((resolve) => {
    finishRead = resolve
  })
  const prepared = prepareProjectSettings(
    store,
    target,
    () => reading,
    new AbortController().signal
  )
  store.edit('app.theme', 'user', 'dark')
  await store.whenIdle()
  const loaded = createSettings()
  loaded.modeling.defaultUnit.project = 'in'
  loaded.app.theme.user = Themes.Light
  finishRead(loaded)
  const pending = await prepared
  expect(store.current.peek().modeling.defaultUnit.project).toBeUndefined()
  const session = new AbortController()
  expect(pending.applyToSession(session.signal)).toBeUndefined()
  expect(store.current.peek().app.theme.user).toBe('dark')
  expect(store.current.peek().modeling.defaultUnit.current).toBe('in')
  session.abort()
  expect(store.current.peek().modeling.defaultUnit.project).toBeUndefined()
  expect(store.current.peek().app.theme.user).toBe('dark')
})

it('does not apply settings whose navigation was cancelled during the read', async () => {
  const store = await setup()
  const navigation = new AbortController()
  let finishRead!: (settings: ReturnType<typeof createSettings>) => void
  const reading = new Promise<ReturnType<typeof createSettings>>((resolve) => {
    finishRead = resolve
  })
  const pending = prepareProjectSettings(
    store,
    target,
    () => reading,
    navigation.signal
  )
  navigation.abort()
  finishRead(createSettings())
  await expect(pending).rejects.toBeInstanceOf(Error)
  expect(store.project.peek()).toBeUndefined()
})

it('keeps a replacement project when the previous project session closes', async () => {
  const store = await setup()
  const first = new AbortController()
  const second = new AbortController()
  const initial = await prepareProjectSettings(
    store,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  initial.applyToSession(first.signal)
  const loaded = createSettings()
  loaded.modeling.defaultUnit.project = 'ft'
  const replacement = await prepareProjectSettings(
    store,
    { ...target, path: '/projects/second' },
    async () => loaded,
    new AbortController().signal
  )
  replacement.applyToSession(second.signal)
  first.abort()
  expect(store.project.peek()?.path).toBe('/projects/second')
  expect(store.current.peek().modeling.defaultUnit.current).toBe('ft')
})

it('saves project edits using the captured path and project session lifetime', async () => {
  const store = await setup()
  const session = new AbortController()
  const prepared = await prepareProjectSettings(
    store,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  prepared.applyToSession(session.signal)
  store.edit('modeling.defaultUnit', 'project', 'in')
  await store.whenIdle()
  expect(settingsUtils.saveSettings).toHaveBeenLastCalledWith(
    testFileOperations,
    expect.objectContaining({
      modeling: expect.objectContaining({
        defaultUnit: expect.objectContaining({ project: 'in' }),
      }),
    }),
    undefined,
    '/projects/part',
    session.signal
  )
})

it('loads read-only project values without allowing project edits or resets', async () => {
  const store = await setup()
  const loaded = createSettings()
  loaded.modeling.defaultUnit.project = 'in'
  const prepared = await prepareProjectSettings(
    store,
    { ...target, readWriteAccess: false },
    async () => loaded,
    new AbortController().signal
  )
  prepared.applyToSession(new AbortController().signal)
  store.edit('modeling.defaultUnit', 'project', 'mm')
  await store.whenIdle()
  store.reset('project')
  await store.whenIdle()
  expect(store.current.peek().modeling.defaultUnit.current).toBe('in')
  expect(settingsUtils.saveSettings).not.toHaveBeenCalled()
})

it('rejects prepared settings after their settings store has been disposed', async () => {
  const store = await setup()
  const prepared = await prepareProjectSettings(
    store,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  store.dispose()
  expect(prepared.applyToSession(new AbortController().signal)).toBeInstanceOf(
    Error
  )
})

it('waits for a pending save before reading the same project again', async () => {
  const store = await setup()
  const session = new AbortController()
  const first = await prepareProjectSettings(
    store,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  first.applyToSession(session.signal)
  let savedUnit: 'mm' | 'in' = 'mm'
  const saving = Promise.withResolvers<undefined>()
  vi.mocked(settingsUtils.saveSettings).mockImplementation(async () => {
    await saving.promise
    savedUnit = 'in'
  })
  store.edit('modeling.defaultUnit', 'project', 'in')
  const next = prepareProjectSettings(
    store,
    target,
    async () => {
      const loaded = createSettings()
      loaded.modeling.defaultUnit.project = savedUnit
      return loaded
    },
    new AbortController().signal
  )
  saving.resolve(undefined)
  const prepared = await next
  expect(prepared.applyToSession(new AbortController().signal)).toBeUndefined()
  expect(store.current.peek().modeling.defaultUnit.current).toBe('in')
})

it('rereads a project if a save starts while its settings are being loaded', async () => {
  const store = await setup()
  const first = await prepareProjectSettings(
    store,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  first.applyToSession(new AbortController().signal)
  const startedReading = Promise.withResolvers<undefined>()
  const firstRead = Promise.withResolvers<ReturnType<typeof createSettings>>()
  const saving = Promise.withResolvers<undefined>()
  let savedUnit: 'mm' | 'in' = 'mm'
  vi.mocked(settingsUtils.saveSettings).mockImplementation(async () => {
    await saving.promise
    savedUnit = 'in'
  })
  let reads = 0
  const next = prepareProjectSettings(
    store,
    target,
    async () => {
      if (++reads === 1) {
        startedReading.resolve(undefined)
        return firstRead.promise
      }
      const loaded = createSettings()
      loaded.modeling.defaultUnit.project = savedUnit
      return loaded
    },
    new AbortController().signal
  )
  await startedReading.promise
  store.edit('modeling.defaultUnit', 'project', 'in')
  firstRead.resolve(createSettings())
  saving.resolve(undefined)
  const prepared = await next
  expect(prepared.applyToSession(new AbortController().signal)).toBeUndefined()
  expect(store.current.peek().modeling.defaultUnit.current).toBe('in')
})

it('refuses a prepared snapshot if the same project was edited before publication', async () => {
  const store = await setup()
  const first = await prepareProjectSettings(
    store,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  first.applyToSession(new AbortController().signal)
  const prepared = await prepareProjectSettings(
    store,
    target,
    async () => createSettings(),
    new AbortController().signal
  )
  store.edit('modeling.defaultUnit', 'project', 'in')
  await store.whenIdle()
  expect(prepared.applyToSession(new AbortController().signal)).toBeInstanceOf(
    Error
  )
  expect(store.current.peek().modeling.defaultUnit.current).toBe('in')
})

it('keeps later user defaults without treating unchanged project overrides as stale', async () => {
  const store = await setup()
  const load = async () => {
    const settings = createSettings()
    settings.modeling.defaultUnit.project = 'mm'
    return settings
  }
  const first = await prepareProjectSettings(
    store,
    target,
    load,
    new AbortController().signal
  )
  first.applyToSession(new AbortController().signal)
  const prepared = await prepareProjectSettings(
    store,
    target,
    load,
    new AbortController().signal
  )
  store.edit('modeling.defaultUnit', 'user', 'in')
  await store.whenIdle()
  expect(prepared.applyToSession(new AbortController().signal)).toBeUndefined()
  expect(store.current.peek().modeling.defaultUnit.user).toBe('in')
  expect(store.current.peek().modeling.defaultUnit.current).toBe('mm')
})

const useApp = vi.fn()
vi.mock('@src/lib/boot', () => ({ useApp: () => useApp() }))

it('saves a focused project edit to its owner before Back applies another project', async ({
  onTestFinished,
}) => {
  const store = await setup()
  useApp.mockReturnValue({
    settings: {
      store,
      edit: store.edit.bind(store),
      useSettings: () => store.current.peek(),
    },
  })
  async function load(path: string) {
    const prepared = await prepareProjectSettings(
      store,
      { ...target, path },
      async () => createSettings(),
      new AbortController().signal
    )
    expect(
      prepared.applyToSession(new AbortController().signal)
    ).toBeUndefined()
  }
  await load('/projects/A')
  const router = testNavigation(
    [
      {
        path: '/project/A',
        element: <TestDialog />,
        dialogs: {
          settings: (
            <SettingsFieldInput
              category="modeling"
              settingName="majorGridSpacing"
              settingsLevel="project"
              setting={
                store.current.peek().modeling
                  .majorGridSpacing as Setting<unknown>
              }
            />
          ),
        },
      },
      {
        path: '/project/B',
        loader: async () => {
          await load('/projects/B')
          return undefined
        },
        element: <p>Project B</p>,
      },
    ],
    { initialEntries: ['/project/B', '/project/A?settings=project'] }
  )
  onTestFinished(() => router.dispose())
  const view = render(<TestView router={router} />)
  onTestFinished(() => view.unmount())
  const field = view.getByRole('spinbutton')
  field.focus()
  fireEvent.change(field, { target: { value: '42' } })
  expect(settingsUtils.saveSettings).not.toHaveBeenCalled()
  await act(() => router.navigate(-1))
  await view.findByText('Project B')
  expect(settingsUtils.saveSettings).toHaveBeenCalledTimes(1)
  const saved = vi.mocked(settingsUtils.saveSettings).mock.calls[0]
  expect(saved[3]).toBe('/projects/A')
  expect(saved[1].modeling.majorGridSpacing.project).toBe(42)
  expect(store.current.peek().modeling.majorGridSpacing.project).toBeUndefined()
})
