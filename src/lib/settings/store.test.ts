import { Setting } from '@src/lib/settings/Setting'
import { effect } from '@preact/signals-core'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createSettings } from '@src/lib/settings/initialSettings'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import type { BaseUnit, SettingsLevel } from '@src/lib/settings/settingsTypes'
import * as settingsUtils from '@src/lib/settings/settingsUtils'
import { area } from '@src/lib/workspaces/presets'
import { workspaceSettings } from '@src/lib/workspaces/registry/settings'
import { SettingsStore } from '@src/lib/settings/store'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { mockToast } = vi.hoisted(() => ({
  mockToast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('react-hot-toast', () => ({ default: mockToast }))

afterEach(() => vi.restoreAllMocks())

function createColorSettingsHarness(initialSettings = createSettings()) {
  const writes: {
    user: string | undefined
    project: string | undefined
    path: string | undefined
    finish: () => void
    fail: () => void
  }[] = []
  let activeWrites = 0
  let maximumActiveWrites = 0
  vi.spyOn(settingsUtils, 'saveSettings').mockImplementation(
    async (_files, settings, _extensions, path) => {
      activeWrites += 1
      maximumActiveWrites = Math.max(maximumActiveWrites, activeWrites)
      // Allow a later preview to arrive before reading the captured values.
      await Promise.resolve()
      try {
        await new Promise<void>((resolve, reject) => {
          writes.push({
            user: settings.modeling.backfaceColor.user,
            project: settings.modeling.backfaceColor.project,
            path,
            finish: resolve,
            fail: () => reject(new Error('write failed')),
          })
        })
      } finally {
        activeWrites -= 1
      }
    }
  )
  let finishReload: (settings: SettingsType) => void = () => {
    throw new Error('Reload has not started')
  }
  const store = new SettingsStore(initialSettings, {
    files: testFileOperations,
  })
  store.project.value = {
    path: '/projects/first',
    name: 'first',
    readWriteAccess: true,
  }
  const read = vi.spyOn(store, 'read').mockImplementation((_target, legacy) =>
    legacy
      ? Promise.resolve(createSettings())
      : new Promise((resolve) => {
          finishReload = resolve
        })
  )
  return {
    store,
    read,
    writes,
    setColor(
      value: string,
      level: SettingsLevel = 'user',
      doNotPersist = false
    ) {
      store.edit('modeling.backfaceColor', level, value, !doNotPersist)
    },
    finishReload: (settings: SettingsType) => finishReload(settings),
    maximumActiveWrites: () => maximumActiveWrites,
    stop: () => {
      store.dispose()
    },
  }
}

it('uses the same dotted plugin key for editing and feedback', () => {
  const store = new SettingsStore(
    createSettings({
      plugins: {
        'local.sample': {
          createSetting: () =>
            new Setting({
              defaultValue: false,
              validate: (value) => typeof value === 'boolean',
              feedback: 'Sample enabled',
            }),
        },
      },
    })
  )
  mockToast.success.mockClear()
  store.edit('plugins.local.sample', 'user', true)
  expect(store.current.peek().plugins['local.sample'].current).toBe(true)
  expect(mockToast.success).toHaveBeenCalledWith('Sample enabled', {
    id: 'set.plugins.local.sample.success',
  })
  store.dispose()
})

it('blocks restart and withholds success until a failed save is retried', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const save = vi
    .spyOn(settingsUtils, 'saveSettings')
    .mockRejectedValueOnce(new Error('read only'))
    .mockResolvedValue(undefined)
  const store = new SettingsStore(createSettings(), {
    files: testFileOperations,
  })
  mockToast.success.mockClear()
  store.reset('user')
  await expect(store.whenSaved()).rejects.toThrow('could not be saved')
  expect(mockToast.success).not.toHaveBeenCalled()
  expect(mockToast.error).toHaveBeenCalled()
  store.reset('user')
  await store.whenSaved()
  expect(save).toHaveBeenCalledTimes(2)
  expect(mockToast.success).toHaveBeenCalledOnce()
  store.dispose()
})

it('keeps the last loaded values when a refresh cannot read user TOML', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const read = vi
    .spyOn(settingsUtils, 'readAndValidateSettings')
    .mockRejectedValue(new Error('invalid TOML'))
  const store = new SettingsStore(createSettings(), {
    files: testFileOperations,
  })
  store.ready.value = true
  store.current.peek().modeling.defaultUnit.user = 'cm'
  store.reload()
  await store.whenIdle()
  expect(read).toHaveBeenCalledWith(
    testFileOperations,
    expect.objectContaining({ onUserReadFailure: 'reject' })
  )
  expect(store.current.peek().modeling.defaultUnit.user).toBe('cm')
  store.dispose()
})

describe('backface color persistence', () => {
  it.each([false, true])(
    'previews each color immediately and coalesces saves when the first write rejects: %s',
    async (rejectFirst) => {
      const harness = createColorSettingsHarness()
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {})
      const previews: string[] = []
      let stopWatching = () => {}
      try {
        await harness.store.whenIdle()
        const setting = harness.store.current.peek().modeling.backfaceColor
        stopWatching = effect(() => {
          previews.push(setting.currentSignal.value)
        })
        previews.length = 0
        harness.setColor('#FF0000')
        harness.setColor('#00FF00')
        harness.setColor('#0000FF')

        expect(setting.current).toBe('#0000FF')
        expect(previews).toEqual(['#FF0000', '#00FF00', '#0000FF'])
        await vi.waitFor(() => expect(harness.writes).toHaveLength(1))
        expect(harness.writes[0].user).toBe('#FF0000')
        if (rejectFirst) harness.writes[0].fail()
        else harness.writes[0].finish()

        await vi.waitFor(() => expect(harness.writes).toHaveLength(2))
        expect(harness.writes[1].user).toBe('#0000FF')
        expect(setting.current).toBe('#0000FF')
        expect(previews).toEqual(['#FF0000', '#00FF00', '#0000FF'])
        harness.writes[1].finish()
        await harness.store.whenIdle()
        expect(harness.maximumActiveWrites()).toBe(1)
        expect(consoleError).toHaveBeenCalledTimes(rejectFirst ? 1 : 0)
      } finally {
        stopWatching()
        harness.stop()
      }
    }
  )

  it('keeps the latest preview across a reload triggered by the active write', async () => {
    const harness = createColorSettingsHarness()
    const previews: string[] = []
    const subscription = effect(() => {
      previews.push(
        harness.store.current.value.modeling.backfaceColor.currentSignal.value
      )
    })
    try {
      await harness.store.whenIdle()
      harness.setColor('#FF0000')
      await vi.waitFor(() => expect(harness.writes).toHaveLength(1))
      harness.store.reload()
      harness.setColor('#00FF00')
      harness.setColor('#0000FF')
      expect(harness.store.current.peek().modeling.backfaceColor.current).toBe(
        '#0000FF'
      )
      previews.length = 0
      harness.writes[0].finish()
      await vi.waitFor(() => expect(harness.read).toHaveBeenCalledOnce())
      harness.setColor('#FFFFFF')
      expect(harness.store.current.peek().modeling.backfaceColor.current).toBe(
        '#FFFFFF'
      )
      previews.length = 0

      const diskSettings = createSettings()
      diskSettings.modeling.backfaceColor.user = '#FF0000'
      harness.finishReload(diskSettings)
      await vi.waitFor(() => expect(harness.writes).toHaveLength(2))
      expect(harness.writes[1].user).toBe('#FFFFFF')
      expect(previews).toContain('#FFFFFF')
      expect(previews.every((color) => color === '#FFFFFF')).toBe(true)
      harness.writes[1].finish()
      await harness.store.whenIdle()
      expect(harness.maximumActiveWrites()).toBe(1)
    } finally {
      subscription()
      harness.stop()
    }
  })

  it('does not persist a later preview marked doNotPersist', async () => {
    const harness = createColorSettingsHarness()
    try {
      await harness.store.whenIdle()
      harness.setColor('#FF0000')
      harness.setColor('#00FF00')
      harness.setColor('#0000FF', 'user', true)
      expect(harness.store.current.peek().modeling.backfaceColor.current).toBe(
        '#0000FF'
      )
      await vi.waitFor(() => expect(harness.writes).toHaveLength(1))
      expect(harness.writes[0].user).toBe('#FF0000')
      harness.writes[0].finish()
      await vi.waitFor(() => expect(harness.writes).toHaveLength(2))
      expect(harness.writes[1].user).toBe('#00FF00')
      harness.writes[1].finish()
      await harness.store.whenIdle()
      expect(harness.writes).toHaveLength(2)
      expect(harness.store.current.peek().modeling.backfaceColor.current).toBe(
        '#0000FF'
      )
    } finally {
      harness.stop()
    }
  })

  it.each([false, true])(
    'preserves reset ordering when the last color comes after reset: %s',
    async (colorAfterReset) => {
      const harness = createColorSettingsHarness()
      const previews: string[] = []
      let stopWatching = () => {}
      try {
        await harness.store.whenIdle()
        const setting = harness.store.current.peek().modeling.backfaceColor
        stopWatching = effect(() => {
          previews.push(setting.currentSignal.value)
        })
        harness.setColor('#FF0000')
        if (colorAfterReset) harness.store.reset('user')
        harness.setColor('#0000FF', 'user', true)
        if (!colorAfterReset) harness.store.reset('user')
        previews.length = 0
        await vi.waitFor(() => expect(harness.writes).toHaveLength(1))
        harness.writes[0].finish()
        await vi.waitFor(() => expect(harness.writes).toHaveLength(2))
        expect(harness.writes[1].user).toBeUndefined()
        harness.writes[1].finish()
        await harness.store.whenIdle()
        const expected = colorAfterReset ? '#0000FF' : setting.default
        expect(setting.current).toBe(expected)
        expect(previews.every((color) => color === expected)).toBe(true)
        expect(harness.writes).toHaveLength(2)
      } finally {
        stopWatching()
        harness.stop()
      }
    }
  )

  const nextProject = {
    path: '/projects/second',
    name: 'second',
    metadata: null,
    children: [],
    kcl_file_count: 1,
    directory_count: 0,
    default_file: '/projects/second/main.kcl',
    readWriteAccess: true,
  }
  const boundaries = [
    { type: 'clear.project' },
    { type: 'load.project', project: nextProject },
  ]
  it.each(boundaries)(
    'preserves color save ownership across $type',
    async (boundary) => {
      const harness = createColorSettingsHarness()
      try {
        await harness.store.whenIdle()
        harness.setColor('#FF0000', 'project')
        harness.setColor('#00FF00', 'project')
        if (boundary.project) harness.store.open(boundary.project)
        else harness.store.clearProject()
        harness.setColor(
          '#0000FF',
          boundary.type === 'load.project' ? 'project' : 'user'
        )
        await vi.waitFor(() => expect(harness.writes).toHaveLength(1))
        expect(harness.writes[0]).toMatchObject({
          project: '#FF0000',
          path: '/projects/first',
        })
        harness.writes[0].finish()
        await vi.waitFor(() => expect(harness.writes).toHaveLength(2))
        expect(harness.writes[1]).toMatchObject({
          project: '#00FF00',
          path: '/projects/first',
        })
        harness.writes[1].finish()
        await vi.waitFor(() => expect(harness.writes).toHaveLength(3))
        expect(harness.writes[2]).toMatchObject(
          boundary.type === 'load.project'
            ? { user: undefined, project: '#0000FF', path: nextProject.path }
            : { user: '#0000FF', project: undefined, path: undefined }
        )
        harness.writes[2].finish()
        await harness.store.whenIdle()
        expect(harness.store.project.peek()?.path).toBe(
          boundary.type === 'load.project' ? nextProject.path : undefined
        )
        expect(
          harness.store.current.peek().modeling.backfaceColor.current
        ).toBe('#0000FF')
        expect(harness.maximumActiveWrites()).toBe(1)
      } finally {
        harness.stop()
      }
    }
  )
})

describe('settings store', () => {
  it.each([
    ['retrocad', true],
    ['phosphor', true],
    ['retrocad', false],
    ['phosphor', false],
  ] as const)(
    'preserves the SSAO preference across %s style changes when initially %s',
    async (style, enabled) => {
      const initialSettings = createSettings()
      initialSettings.modeling.enableSSAO.user = enabled
      const persisted: Array<{
        style: string
        ssao: boolean
        level?: string
      }> = []
      const store = new SettingsStore(initialSettings, {
        files: testFileOperations,
      })
      vi.spyOn(settingsUtils, 'saveSettings').mockImplementation(
        async (_files, settings, _definitions, path) => {
          persisted.push({
            style: settings.modeling.viewportRendering.current,
            ssao: settings.modeling.enableSSAO.current,
            level: path ? 'project' : 'user',
          })
        }
      )
      try {
        await store.whenIdle()
        store.edit('modeling.viewportRendering', 'user', style)
        await store.whenIdle()
        expect(persisted.at(-1)).toEqual({
          style,
          ssao: enabled,
          level: 'user',
        })

        for (const local of [true, false]) {
          store.edit('modeling.useLocalRenderer', 'user', local)
          await store.whenIdle()
          expect(persisted.at(-1)).toEqual({
            style,
            ssao: enabled,
            level: 'user',
          })
        }

        store.edit('modeling.enableSSAO', 'user', !enabled)
        await store.whenIdle()
        expect(persisted.at(-1)).toEqual({
          style,
          ssao: !enabled,
          level: 'user',
        })
        store.edit('modeling.viewportRendering', 'user', 'default')
        await store.whenIdle()
        expect(persisted.at(-1)).toEqual({
          style: 'default',
          ssao: !enabled,
          level: 'user',
        })

        const restored = createSettings()
        restored.modeling.viewportRendering.user = style
        restored.modeling.enableSSAO.user = enabled
        store.apply(restored)
        expect(store.current.peek().modeling.enableSSAO.current).toBe(enabled)
        expect(store.current.peek().modeling.viewportRendering.current).toBe(
          style
        )
      } finally {
        store.dispose()
      }
    }
  )

  it('reports a Workspace update without printing the saved definitions', async () => {
    const harness = createColorSettingsHarness(
      createSettings(workspaceSettings)
    )
    try {
      await harness.store.whenIdle()
      mockToast.success.mockClear()
      const workspace = {
        id: 'user.global.review',
        label: 'Review',
        defaultScope: 'global' as const,
        defaultVersion: 1,
        layout: area('files', 'global'),
      }
      harness.store.edit('layout.workspaces', 'user', [workspace], false)
      expect(mockToast.success).toHaveBeenLastCalledWith(
        'Updated personal Workspaces.',
        { id: 'set.layout.workspaces.success' }
      )
    } finally {
      harness.stop()
    }
  })

  it('keeps service dependencies out of settings values', () => {
    const settings = createSettings()
    const store = new SettingsStore(settings, { files: testFileOperations })
    expect(store.current.value).toBe(settings)
  })

  it('serializes edits received while persistence is pending', async () => {
    mockToast.success.mockClear()
    const persistedUnits: Array<BaseUnit | undefined> = []
    const persistedProjectPaths: Array<string | undefined> = []
    const projectPath = '/projects/bracket'
    const finishPersisting: Array<() => void> = []
    let activeWrites = 0
    let maximumActiveWrites = 0
    const initialSettings = createSettings()
    initialSettings.modeling.defaultUnit.user = 'in'
    vi.spyOn(settingsUtils, 'saveSettings').mockImplementation(
      async (_fileOperations, settings, _extensions, path) => {
        persistedUnits.push(settings.modeling.defaultUnit.project)
        persistedProjectPaths.push(path)
        activeWrites += 1
        maximumActiveWrites = Math.max(maximumActiveWrites, activeWrites)
        await new Promise<void>((resolve) => {
          finishPersisting.push(() => {
            activeWrites -= 1
            resolve()
          })
        })
      }
    )
    const store = new SettingsStore(initialSettings, {
      files: testFileOperations,
    })
    store.project.value = {
      path: projectPath,
      name: 'bracket',
      readWriteAccess: true,
    }
    await store.whenIdle()

    store.edit('modeling.defaultUnit', 'project', 'mm')
    store.edit('modeling.defaultUnit', 'project', 'yd')
    store.edit('modeling.defaultUnit', 'project', 'cm')
    store.reset('user')

    expect(persistedUnits).toEqual(['mm'])
    expect(mockToast.success).not.toHaveBeenCalledWith(
      'Your user-level settings were reset.'
    )

    finishPersisting.shift()?.()
    await vi.waitFor(() =>
      expect(store.current.peek().modeling.defaultUnit.project === 'yd').toBe(
        true
      )
    )
    expect(persistedUnits).toEqual(['mm', 'yd'])

    finishPersisting.shift()?.()
    await vi.waitFor(() =>
      expect(store.current.peek().modeling.defaultUnit.project === 'cm').toBe(
        true
      )
    )
    expect(persistedUnits).toEqual(['mm', 'yd', 'cm'])

    finishPersisting.shift()?.()
    await vi.waitFor(() =>
      expect(store.current.peek().modeling.defaultUnit.user === undefined).toBe(
        true
      )
    )
    expect(mockToast.success).not.toHaveBeenCalledWith(
      'Your user-level settings were reset.'
    )
    finishPersisting.shift()?.()
    await store.whenIdle()
    expect(mockToast.success).toHaveBeenCalledWith(
      'Your user-level settings were reset.'
    )

    expect(store.current.peek().modeling.defaultUnit.project).toBe('cm')
    expect(persistedProjectPaths).toEqual([
      projectPath,
      projectPath,
      projectPath,
      undefined,
    ])
    expect(maximumActiveWrites).toBe(1)

    store.dispose()
  })
})

describe('settings edits during a disk reload', () => {
  it.each([false, true])(
    'preserves queued edits when reload rejects: %s',
    async (rejectReload) => {
      const diskSettings = createSettings()
      diskSettings.modeling.defaultUnit.project = 'mm'
      const persistedUnits: Array<BaseUnit | undefined> = []
      let finishReload!: () => void
      const reload = new Promise<typeof diskSettings>((resolve, reject) => {
        finishReload = () =>
          rejectReload
            ? reject(new Error('disk read failed'))
            : resolve(diskSettings)
      })
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {})
      const store = new SettingsStore(createSettings(), {
        files: testFileOperations,
      })
      vi.spyOn(store, 'read').mockReturnValue(reload)
      vi.spyOn(settingsUtils, 'saveSettings').mockImplementation(
        async (_files, settings) => {
          persistedUnits.push(settings.modeling.defaultUnit.project)
        }
      )
      try {
        await store.whenIdle()
        store.reload()
        expect(!store.idle.peek()).toBe(true)
        store.edit('modeling.defaultUnit', 'project', 'in')
        store.edit('modeling.defaultUnit', 'project', 'ft')
        expect(persistedUnits).toEqual([])
        finishReload()
        await store.whenIdle()
        expect(persistedUnits).toEqual(['in', 'ft'])
        expect(store.current.peek().modeling.defaultUnit.project).toBe('ft')
        expect(consoleError).toHaveBeenCalledTimes(rejectReload ? 1 : 0)
      } finally {
        store.dispose()
        consoleError.mockRestore()
      }
    }
  )
})
