import type { NamedView } from '@rust/kcl-lib/bindings/NamedView'
import { batch } from '@preact/signals-core'
import {
  createSettingsCommand,
  settingsWithCommandConfigs,
} from '@src/lib/commandBarConfigs/settingsCommandConfig'
import type { Command } from '@src/lib/commandTypes'
import type { ProjectSettingsTarget } from '@src/lib/settings/project'
import type { ProjectLibrarySetting } from '@src/lib/projectLibraries'
import { Setting } from '@src/lib/settings/Setting'
import type { ResolvedExtensionSettings } from '@src/lib/settings/extensionSettings'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import { createSettings } from '@src/lib/settings/initialSettings'
import type {
  BaseUnit,
  DynamicBooleanSetEvent,
  SetEventTypes,
  SettingsLevel,
  SettingsPaths,
  WildcardSetEvent,
} from '@src/lib/settings/settingsTypes'
import {
  clearSettingsAtLevel,
  formatSettingsLabel,
  loadAndValidateSettings,
  readAndValidateSettings,
  saveSettings,
} from '@src/lib/settings/settingsUtils'
import {
  darkModeMatcher,
  getSystemTheme,
  setThemeClass,
  Themes,
} from '@src/lib/theme'
import { capitaliseFC, hasProperty, hexToRgba } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { commandBarMachine } from '@src/machines/commandBarMachine'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ProjectLibrarySettingDefaultPolicy } from '@src/registry/contracts/projectLibraries'
import toast from 'react-hot-toast'
import type { ActorRefFrom, AnyActorRef } from 'xstate'
import {
  assertEvent,
  assign,
  enqueueActions,
  fromCallback,
  fromPromise,
  sendTo,
  setup,
} from 'xstate'

export type SettingsActorDepsType = {
  currentProject?: ProjectSettingsTarget
  commandBarActor: ActorRefFrom<typeof commandBarMachine>
  defaultProjectLibraries: readonly ProjectLibrarySetting[]
  projectLibrarySettingDefaultPolicies: readonly ProjectLibrarySettingDefaultPolicy[]
  extensionSettings: ResolvedExtensionSettings
  fileOperations: FileOperationsRegistryService
  wasmInstancePromise: Promise<ModuleType>
}
export type SettingsMachineInput = SettingsType & SettingsActorDepsType

export type SettingsMachineEvent = (
  | WildcardSetEvent<SettingsPaths>
  | DynamicBooleanSetEvent
  | SetEventTypes
  | {
      type: 'set.modeling.units'
      data: { level: SettingsLevel; value: BaseUnit }
    }
  | {
      type: 'Reset settings'
      level: SettingsLevel
    }
  | {
      type: 'Set all settings'
      settings: SettingsType
    }
  | {
      type: 'set.app.namedViews'
      data: {
        value: NamedView
        toastCallback: () => void
        level: SettingsLevel
      }
    }
  | { type: 'load.project'; project: ProjectSettingsTarget }
  | {
      type: 'Apply project settings'
      project: ProjectSettingsTarget
      settings: SettingsType
    }
  | { type: 'reload.settings' }
  | { type: 'clear.project' }
) & { doNotPersist?: boolean }

export type SettingsMachineContext = SettingsMachineInput & {
  deferredEvents: SettingsMachineEvent[]
  pendingConfirmation?: SettingsMachineEvent
  backfaceColorToPersist: Record<SettingsLevel, string | undefined>
  pendingBackfaceColors: Partial<Record<SettingsLevel, SettingsMachineEvent>>
}

export type SettingsActorType = ActorRefFrom<typeof settingsMachine>

type SettingsLoadInput = Omit<
  SettingsActorDepsType,
  'currentProject' | 'commandBarActor'
>

async function loadSettings(
  input: SettingsLoadInput,
  project?: ProjectSettingsTarget,
  read = readAndValidateSettings
) {
  const { settings } = await read(
    input.fileOperations,
    input.wasmInstancePromise,
    {
      defaultProjectLibraries: input.defaultProjectLibraries,
      projectLibrarySettingDefaultPolicies:
        input.projectLibrarySettingDefaultPolicies,
      extensionSettings: input.extensionSettings,
      projectPath: project?.path,
      projectReadOnly: project?.readWriteAccess === false,
      projectSignal: project?.signal,
    }
  )
  return settings
}

function backfaceColorChange(event: SettingsMachineEvent) {
  if (
    !('data' in event) ||
    (event.type !== 'set.modeling.backfaceColor' &&
      !(event.type === '*' && event.data.path === 'modeling.backfaceColor'))
  ) {
    return
  }
  const { level, value } = event.data
  if (
    value !== undefined &&
    (typeof value !== 'string' || hexToRgba(value) === null)
  ) {
    return
  }
  return { level, value }
}

function restorePendingBackfaceColors(
  settings: SettingsType,
  pending: SettingsMachineContext['pendingBackfaceColors']
) {
  for (const event of Object.values(pending)) {
    const change = backfaceColorChange(event)
    if (change) settings.modeling.backfaceColor[change.level] = change.value
  }
}

function replaceSettings(
  context: SettingsMachineContext,
  settings: SettingsType
) {
  const backfaceColorToPersist = {
    user: settings.modeling.backfaceColor.user,
    project: settings.modeling.backfaceColor.project,
  }
  batch(() =>
    restorePendingBackfaceColors(settings, context.pendingBackfaceColors)
  )
  return { ...settings, backfaceColorToPersist }
}

export const settingsMachine = setup({
  types: {
    context: {} as SettingsMachineContext,
    input: {} as SettingsMachineInput,
    events: {} as SettingsMachineEvent,
  },
  actors: {
    persistSettings: fromPromise<
      undefined,
      {
        doNotPersist: boolean
        context: SettingsMachineContext
        level?: SettingsLevel
        toastCallback?: () => void
      }
    >(async ({ input }) => {
      // Without this, when a user changes the file, it'd
      // create a detection loop with the file-system watcher.
      if (input.doNotPersist) return
      if (
        input.level === 'project' &&
        input.context.currentProject?.readWriteAccess === false
      )
        return

      const {
        currentProject,
        extensionSettings,
        wasmInstancePromise,
        fileOperations,
      } = input.context
      const settings = getOnlySettingsFromContext(input.context)
      // Only color previews can change during this write. Copy their accepted
      // values before saveSettings awaits Wasm or filesystem operations.
      const backfaceColor = new Setting({
        defaultValue: settings.modeling.backfaceColor.default,
        validate: () => true,
      })
      backfaceColor.user = input.context.backfaceColorToPersist.user
      backfaceColor.project = input.context.backfaceColorToPersist.project

      await saveSettings(
        fileOperations,
        wasmInstancePromise,
        { ...settings, modeling: { ...settings.modeling, backfaceColor } },
        extensionSettings,
        input.level === 'user' ? undefined : currentProject?.path,
        input.level === 'user' ? undefined : currentProject?.signal
      )

      if (input.toastCallback) {
        input.toastCallback()
      }
    }),
    loadUserSettings: fromPromise<SettingsType, SettingsLoadInput>(
      ({ input }) => loadSettings(input)
    ),
    // Only legacy project activation initializes a missing identity. Reloading
    // a user setting must never cause a project.toml write or cloud upload.
    loadProjectSettings: fromPromise<
      SettingsType,
      SettingsLoadInput & {
        project: ProjectSettingsTarget
        settings: SettingsType
      }
    >(({ input }) =>
      loadSettings(input, input.project, loadAndValidateSettings)
    ),
    reloadSettings: fromPromise<
      SettingsType,
      SettingsLoadInput & { currentProject?: ProjectSettingsTarget }
    >(({ input }) => loadSettings(input, input.currentProject)),
    watchSystemTheme: fromCallback<{
      type: 'update.themeWatcher'
      theme: Themes
    }>(({ receive }) => {
      const listener = (e: MediaQueryListEvent) => {
        setThemeClass(e.matches ? Themes.Dark : Themes.Light)
      }

      receive((event) => {
        if (event.type !== 'update.themeWatcher') {
          return
        } else {
          if (event.theme === Themes.System) {
            darkModeMatcher?.addEventListener('change', listener)
          } else {
            darkModeMatcher?.removeEventListener('change', listener)
          }
        }
      })

      return () => darkModeMatcher?.removeEventListener('change', listener)
    }),
    registerCommands: fromCallback<
      {
        type: 'update'
        settings: SettingsType
        commandBarActor: ActorRefFrom<typeof commandBarMachine>
      },
      {
        settings: SettingsType
        actor: AnyActorRef
        commandBarActor: ActorRefFrom<typeof commandBarMachine>
      }
    >(({ input, receive }) => {
      // If the user wants to hide the settings commands
      //from the command bar don't add them.
      if (input.settings.commandBar.includeSettings.current === false) {
        return
      }
      let commands: Command[] = []

      const updateCommands = (newSettings: SettingsType) =>
        settingsWithCommandConfigs(newSettings)
          .map((type) =>
            createSettingsCommand({
              type,
              actor: input.actor,
            })
          )
          .filter((c) => c !== null)

      const addCommands = (actor: ActorRefFrom<typeof commandBarMachine>) =>
        actor.send({
          type: 'Add commands',
          data: { commands: commands },
        })

      const removeCommands = (actor: ActorRefFrom<typeof commandBarMachine>) =>
        actor.send({
          type: 'Remove commands',
          data: { commands: commands },
        })

      receive(({ type, settings: newSettings, commandBarActor }) => {
        if (type !== 'update') {
          return
        }
        removeCommands(commandBarActor)
        commands =
          newSettings.commandBar.includeSettings.current === false
            ? []
            : updateCommands(newSettings)
        addCommands(commandBarActor)
      })

      // Initial command registration
      // Note: Async hideOnPlatform values are already resolved in loadAndValidateSettings,
      // so we can just register commands synchronously here
      commands = updateCommands(input.settings)
      addCommands(input.commandBarActor)
    }),
  },
  actions: {
    toastSuccess: enqueueActions(({ context, event, enqueue }) => {
      const level =
        event.type === 'Reset settings'
          ? event.level
          : 'data' in event
            ? event.data.level
            : undefined
      if (
        level === 'project' &&
        context.currentProject?.readWriteAccess === false
      )
        return
      // In-memory previews have no write to wait for.
      if (event.doNotPersist) enqueue('confirmSettings')
      else enqueue.assign({ pendingConfirmation: event })
    }),
    confirmSettings: ({ context, event: trigger }) => {
      const event = context.pendingConfirmation ?? trigger
      if (event.type === 'Reset settings') {
        toast.success(`Your ${event.level}-level settings were reset.`)
        return
      }
      if (!('data' in event)) {
        return
      }
      const settingPath =
        event.type === '*' ? event.data.path : event.type.replace(/^set\./, '')
      if (
        settingPath === 'layout.configs' ||
        settingPath.startsWith('layout.configs.')
      ) {
        return
      }
      const eventParts = settingPath.split('.') as [keyof SettingsType, string]
      if (
        settingPath === 'app.libraries' ||
        settingPath === 'layout.workspaces'
      ) {
        toast.success(
          settingPath === 'layout.workspaces'
            ? 'Updated personal Workspaces.'
            : 'Updated project libraries.',
          { id: `${event.type}.success` }
        )
        return
      }
      const truncatedNewValue = event.data.value?.toString().slice(0, 28)
      const settingLabel = formatSettingsLabel(eventParts[1])
        .split(' ')
        .map(capitaliseFC)
        .join(' ')
      let message =
        `Set ${settingLabel}` +
        (truncatedNewValue
          ? ` to "${truncatedNewValue}${
              truncatedNewValue.length === 28 ? '...' : ''
            }"${
              event.data.level === 'project'
                ? ' for this project'
                : ' as a user default'
            }`
          : '')
      let duration = 1_500
      const category: unknown = context[eventParts[0]]
      const setting = hasProperty(category, eventParts[1])
        ? category[eventParts[1]]
        : undefined
      if (setting instanceof Setting && setting.restartRequired) {
        message += '. Reload the app to apply this change'
        duration = 5_000
      }
      toast.success(`${message}.`, {
        duration: message.split(' ').length * 100 + duration,
        id: `${event.type}.success`,
      })
    },
    /** Unload the project-level setting values from memory */
    clearProjectSettings: assign(({ context }) => {
      // Peel off all non-settings context
      const currentSettings = getOnlySettingsFromContext(context)
      batch(() => {
        clearSettingsAtLevel(currentSettings, 'project')
        restorePendingBackfaceColors(
          currentSettings,
          context.pendingBackfaceColors
        )
      })
      return {
        ...currentSettings,
        backfaceColorToPersist: {
          ...context.backfaceColorToPersist,
          project: undefined,
        },
      }
    }),
    /** Unload the current project's info from memory */
    clearCurrentProject: assign(({ context }) => {
      return { ...context, currentProject: undefined }
    }),
    resetSettings: assign(({ context, event }) => {
      if (!('level' in event)) return {}
      if (
        event.level === 'project' &&
        context.currentProject?.readWriteAccess === false
      )
        return {}

      console.log('Resetting settings at level', event.level)

      // Clear the selected level entirely so settings fall back to the
      // parent level/default rather than retaining stale values in memory.
      const newSettings = getOnlySettingsFromContext(context)
      batch(() => {
        clearSettingsAtLevel(newSettings, event.level)
        restorePendingBackfaceColors(newSettings, context.pendingBackfaceColors)
      })

      return {
        ...newSettings,
        backfaceColorToPersist: {
          ...context.backfaceColorToPersist,
          [event.level]: undefined,
        },
      }
    }),
    setAllSettings: assign(({ event, context }) =>
      event.type === 'Set all settings'
        ? replaceSettings(context, event.settings)
        : {}
    ),
    setSettingAtLevel: assign(({ context, event }) => {
      if (!('data' in event)) return {}
      if (
        event.data.level === 'project' &&
        context.currentProject?.readWriteAccess === false
      )
        return {}
      const colorChange = backfaceColorChange(event)
      if (colorChange) {
        const { level, value } = colorChange
        const pending = context.pendingBackfaceColors[level]
        const pendingBackfaceColors = { ...context.pendingBackfaceColors }
        // Replayed saves advance persistence without rolling back a newer preview.
        if (!pending || pending === event) {
          context.modeling.backfaceColor[level] = value
        }
        if (pending === event) delete pendingBackfaceColors[level]
        return {
          modeling: { ...context.modeling },
          backfaceColorToPersist: {
            ...context.backfaceColorToPersist,
            [level]: value,
          },
          pendingBackfaceColors,
        }
      }
      const { level, value } = event.data
      const settingPath =
        event.type === '*' ? event.data.path : event.type.replace(/^set\./, '')
      const [category, setting] = settingPath.split('.') as [
        keyof SettingsType,
        string,
      ]

      // @ts-ignore
      context[category][setting][level] = value

      const newContext = {
        ...context,
        [category]: {
          ...context[category],
          // @ts-ignore
          [setting]: context[category][setting],
        },
      }

      return newContext
    }),
    deferEventUntilSettingsPersist: assign(({ context, event }) => {
      const deferredEvents = [...context.deferredEvents]
      const change = backfaceColorChange(event)
      if (!change) return { deferredEvents: [...deferredEvents, event] }
      if (
        change.level === 'project' &&
        context.currentProject?.readWriteAccess === false
      )
        return {}
      const previous = deferredEvents.at(-1)
      const previousChange = previous && backfaceColorChange(previous)
      // Coalesce adjacent saves without crossing lifecycle/reset events or
      // converting a doNotPersist update into a write.
      if (
        previousChange?.level === change.level &&
        Boolean(previous?.doNotPersist) === Boolean(event.doNotPersist)
      ) {
        deferredEvents.pop()
      }
      deferredEvents.push(event)
      context.modeling.backfaceColor[change.level] = change.value
      return {
        deferredEvents,
        modeling: { ...context.modeling },
        pendingBackfaceColors: {
          ...context.pendingBackfaceColors,
          [change.level]: event,
        },
      }
    }),
    flushDeferredSettingsEvents: enqueueActions(({ context, enqueue }) => {
      // Drain one event per completed operation, retaining later previews and
      // their ordering across project changes, resets, and disk reloads.
      const [event, ...deferredEvents] = context.deferredEvents
      enqueue.assign({ deferredEvents })
      if (event) enqueue.raise(event)
    }),
    setThemeClass: ({ context }) => {
      const currentTheme = context.app.theme.current ?? Themes.System
      setThemeClass(
        currentTheme === Themes.System ? getSystemTheme() : currentTheme
      )
    },
    setEngineCameraProjection: () => {
      // Implementation moved to singletons.ts to provide necessary singletons.
    },
    setEngineHighlightEdges: () => {
      // Implementation moved to singletons.ts to provide necessary singletons.
    },
    updateRegisteredCommands: sendTo('registerCommands', ({ context }) => ({
      type: 'update',
      settings: getOnlySettingsFromContext(context),
      commandBarActor: context.commandBarActor,
    })),
    sendThemeToWatcher: sendTo('watchSystemTheme', ({ context }) => ({
      type: 'update.themeWatcher',
      theme: context.app.theme.current,
    })),
  },
}).createMachine({
  /** @xstate-layout N4IgpgJg5mDOIC5QGUwBc0EsB2VYDpMIAbMAYlnXwEMAHW-Ae2wCNHqAnCHKZNatAFdYAbQAMAXUShajWJizNpIAB6IAzAA4x+AIyaAbJoCsAFl1njAJmOaANCACeiXQHZ1+a7bdWDATnUxawBfYIdUDB4CIlIKKjoGNAALMABbMABhRmJGDnEpJBBZeUVsZTUELR19IzMLUy97J0RfTXxDBr8DAxtdMSs-UPD0LFxoknJKNHxUxggwYh58eYAzakFiNABVbAV85WKFTCVCiqq9QxNzSxsm50qDU3wrMXV1V2M-bT8xV6GQCKjPCECZxaYJfDJNJgfaFQ6lcoabQXWrXBq3Bz3YzqPz4AyvL7qYw1TS6Az-QFREGxKY0ej4WBoDhgaipACSEwAsnMYZIDnIjidQGdkSS6jdbJjEK5zHi-PouqYiQZjBSRlSYpN4vTqMQcgB3ADyHBYCjZ2GQAGt0ABjJLc+awmQChGnJHVS7i9GS5oIQweVxueVWVz4mW6NWRMbUrXTWbzRa4fA21lgDjUAAKHEYACswDbSk6ii7jmU3ZVRZ60Y0pQg+rorPglQ2rKZ-FY3DLI0DxjSqPGFkskpgoElFqO0ABRaBwIvw0uIise1H1Gu+3Rk3R6Uydaz47qqsIA9XRzVkABKcHQAAIpj25yWhap3SirquMevAriTK4urYBhYViaN2GqghE166sQt4nngD4lAu5Zkni1yaKG2i6OoBgblYtY7sYniGNYmjqKYmjyropggaeoK0gOiZQAySSMPqyApqQADiHBEHBgplsKL5itWH73BYKr4OoLzmBhHahlRwJnjk1AQPgtDZnmBY8a6-EIKYVgePopEfKRmhAQ2xi1m8FyuCGnxmHhJFyb25AAFSaQh2nnIJ74+iJgZPK87ykmR-SmK4wFHpS0a0Gm8iMjw0FRngZAQMwYCENgABujDWvgkXAtFHCxUCCU9ggOBZSmhaSG5T4VKFuIkUEO7uPKfihaYtb6JZQR+J8Sq-iR4XDIlBAFUV8V3lEZBptmHAqcQAgrLkqS5TBo0xZgcW4CVURlZljCVaW+Q1Xxz46ciRhiFhBjvEEPmIKSVk2b1O4NA5EVrfgincLgWyUBwyWpelWU5XlBDfTwf1pntFUCEd1V8nCj6nWczyfPiYgfL4xhhZoqGdR8OhXT0xJiL1HxaI5X3sD9UBQwDM25PNi3LatI3U0pkP-TDB1w8wx2I868G1RomEEURGHWZjrydV0Hjym2bw3bY2LqFTEO4Fmub5mggPYGl5XZWlYMc7TWvqWgPOHfzCMFELvGLn035dGIPgYW1ui9bLv7PK8LxGGRFG6erNM8ObOvTRws3M2gS0cCtJsa1A4cFlbfPYALdvFsLKMaMS+BiKYfg2NigZk+85m+h2pg6L+MpthhKtEqER7YDy8CFGD-I54uAC06ie88ZL4i8FFfmSta92YBe-L8fhhaGLyYVTmrdw75ahbWqEGPgfjyj+PR762EYfezY2bcVk1jGvWlnWRTxB8YWEysY6O6Fve94vUB5fDXxIh5zX6-0b7uTOr3EMW4OzdH6K7JUZMJ7rh3I2X+PRpZvE+K4ABZs1I6xASLBAYhawdj6M8CSG4F64zVi3IAA */
  initial: 'loadingUser',
  context: ({ input }) => {
    return {
      ...createSettings(),
      ...input,
      deferredEvents: [],
      backfaceColorToPersist: {
        user: input.modeling.backfaceColor.user,
        project: input.modeling.backfaceColor.project,
      },
      pendingBackfaceColors: {},
    }
  },
  invoke: [
    {
      src: 'watchSystemTheme',
      id: 'watchSystemTheme',
    },
    {
      src: 'registerCommands',
      id: 'registerCommands',
      // Peel off the non-settings context
      input: ({ context, self }) => ({
        settings: getOnlySettingsFromContext(context),
        actor: self,
        commandBarActor: context.commandBarActor,
      }),
    },
  ],
  states: {
    idle: {
      entry: [
        assign({ pendingConfirmation: undefined }),
        'setThemeClass',
        'sendThemeToWatcher',
      ],

      on: {
        '*': {
          target: 'persisting settings',
          actions: ['setSettingAtLevel', 'toastSuccess'],
        },

        'set.app.namedViews': {
          target: 'persisting settings',

          actions: ['setSettingAtLevel'],
        },

        'set.commandBar.includeSettings': {
          target: 'persisting settings',

          actions: [
            'setSettingAtLevel',
            'toastSuccess',
            'updateRegisteredCommands',
          ],
        },

        'set.modeling.useLocalRenderer': {
          target: 'persisting settings',
          actions: [
            'setSettingAtLevel',
            'toastSuccess',
            sendTo('registerCommands', ({ context }) => ({
              type: 'update',
              settings: getOnlySettingsFromContext(context),
              commandBarActor: context.commandBarActor,
            })),
          ],
        },

        'set.modeling.defaultUnit': {
          target: 'persisting settings',

          actions: ['setSettingAtLevel', 'toastSuccess'],
        },

        'set.app.theme': {
          target: 'persisting settings',

          actions: ['setSettingAtLevel', 'toastSuccess', 'sendThemeToWatcher'],
        },
        'set.textEditor.textWrapping': {
          target: 'persisting settings',

          actions: ['setSettingAtLevel'],
        },
        'set.textEditor.blinkingCursor': {
          target: 'persisting settings',

          actions: ['setSettingAtLevel'],
        },

        'set.layout.configs': {
          target: 'persisting settings',

          actions: ['setSettingAtLevel'],
        },

        'set.app.streamIdleMode': {
          target: 'persisting settings',

          actions: ['setSettingAtLevel', 'toastSuccess'],
        },

        'set.app.allowOrbitInSketchMode': {
          target: 'persisting settings',
          actions: ['setSettingAtLevel', 'toastSuccess'],
        },

        'set.app.zookeeperMode': {
          target: 'persisting settings',
          actions: ['setSettingAtLevel'],
        },

        'set.modeling.cameraProjection': {
          target: 'persisting settings',

          actions: [
            'setSettingAtLevel',
            'toastSuccess',
            'setEngineCameraProjection',
          ],
        },

        'set.modeling.highlightEdges': {
          target: 'persisting settings',

          actions: [
            'setSettingAtLevel',
            'toastSuccess',
            'setEngineHighlightEdges',
          ],
        },

        'set.modeling.backfaceColor': {
          target: 'persisting settings',

          actions: ['setSettingAtLevel', 'toastSuccess'],
        },

        'Reset settings': {
          target: 'persisting settings',

          actions: [
            'resetSettings',
            'toastSuccess',
            'sendThemeToWatcher',
            'updateRegisteredCommands',
          ],
        },

        'Set all settings': {
          actions: [
            'setAllSettings',
            'sendThemeToWatcher',
            'updateRegisteredCommands',
            'flushDeferredSettingsEvents',
          ],
        },

        'set.modeling.showScaleGrid': {
          target: 'persisting settings',
          actions: ['setSettingAtLevel', 'toastSuccess'],
        },

        'Apply project settings': {
          actions: [
            assign(({ context, event }) => ({
              ...replaceSettings(context, event.settings),
              currentProject: event.project,
            })),
            'sendThemeToWatcher',
            'updateRegisteredCommands',
          ],
        },
        'load.project': {
          target: 'loadingProject',
        },

        'reload.settings': {
          target: 'reloadingSettings',
        },

        'clear.project': {
          target: 'idle',
          reenter: true,
          actions: [
            'clearProjectSettings',
            'clearCurrentProject',
            'updateRegisteredCommands',
            'flushDeferredSettingsEvents',
          ],
        },
      },
    },
    reloadingSettings: {
      on: {
        '*': { actions: ['deferEventUntilSettingsPersist'] },
      },
      invoke: {
        src: 'reloadSettings',
        onDone: {
          target: 'idle',
          actions: [
            assign(({ context, event }) =>
              replaceSettings(context, event.output)
            ),
            'flushDeferredSettingsEvents',
            'sendThemeToWatcher',
            'updateRegisteredCommands',
          ],
        },
        onError: {
          target: 'idle',
          actions: [
            ({ event }) => {
              console.error('Error reloading settings', event)
            },
            'flushDeferredSettingsEvents',
          ],
        },
        input: ({ context }) => ({
          fileOperations: context.fileOperations,
          currentProject: context.currentProject,
          defaultProjectLibraries: context.defaultProjectLibraries,
          projectLibrarySettingDefaultPolicies:
            context.projectLibrarySettingDefaultPolicies,
          extensionSettings: context.extensionSettings,
          wasmInstancePromise: context.wasmInstancePromise,
        }),
      },
    },

    'persisting settings': {
      on: {
        '*': {
          actions: ['deferEventUntilSettingsPersist'],
        },
      },
      invoke: {
        src: 'persistSettings',
        onDone: {
          target: 'idle',
          actions: ['confirmSettings', 'flushDeferredSettingsEvents'],
        },
        onError: {
          target: 'idle',
          actions: [
            ({ context, event }) => {
              console.error('Error persisting settings', event.error)
              if (context.pendingConfirmation) {
                toast.error(
                  'Couldn’t save settings. Changes may be lost on reload.',
                  { id: 'settings.persist.error' }
                )
              }
            },
            'flushDeferredSettingsEvents',
          ],
        },
        input: ({ context, event }) => {
          let level: SettingsLevel | undefined
          if (event.type === 'Reset settings') {
            level = event.level
          } else if ('data' in event && 'level' in event.data) {
            level = event.data.level
          }
          if (
            event.type === 'set.app.namedViews' &&
            'toastCallback' in event.data
          ) {
            return {
              doNotPersist: event.doNotPersist ?? false,
              context,
              level,
              toastCallback: event.data.toastCallback,
            }
          }

          return {
            doNotPersist: event.doNotPersist ?? false,
            context,
            level,
          }
        },
      },
    },

    loadingUser: {
      invoke: {
        src: 'loadUserSettings',
        input: ({ context }) => ({
          fileOperations: context.fileOperations,
          defaultProjectLibraries: context.defaultProjectLibraries,
          projectLibrarySettingDefaultPolicies:
            context.projectLibrarySettingDefaultPolicies,
          extensionSettings: context.extensionSettings,
          wasmInstancePromise: context.wasmInstancePromise,
        }),
        onDone: {
          target: 'idle',
          actions: [
            assign(({ context, event }) =>
              replaceSettings(context, event.output)
            ),
            'sendThemeToWatcher',
            'updateRegisteredCommands',
          ],
        },
        onError: {
          target: 'idle',
          actions: ({ event }) => {
            console.error('Error loading user settings', event)
          },
        },
      },
    },
    loadingProject: {
      on: {
        '*': { actions: ['deferEventUntilSettingsPersist'] },
      },
      entry: [
        assign({
          currentProject: ({ event }) =>
            event.type === 'load.project' ? event.project : undefined,
        }),
      ],
      invoke: {
        src: 'loadProjectSettings',
        id: 'loadProjectSettings',
        onDone: {
          target: 'idle',
          actions: [
            assign(({ context, event }) =>
              replaceSettings(context, event.output)
            ),
            'flushDeferredSettingsEvents',
            'sendThemeToWatcher',
            'updateRegisteredCommands',
          ],
        },
        onError: {
          target: 'idle',
          actions: [
            ({ context, event: { error } }) =>
              !context.currentProject?.signal?.aborted &&
              !(hasProperty(error, 'name') && error.name === 'AbortError') &&
              console.error('Error loading project settings'),
            'flushDeferredSettingsEvents',
          ],
        },
        input: ({ event, context }) => {
          assertEvent(event, 'load.project')
          return {
            fileOperations: context.fileOperations,
            defaultProjectLibraries: context.defaultProjectLibraries,
            projectLibrarySettingDefaultPolicies:
              context.projectLibrarySettingDefaultPolicies,
            extensionSettings: context.extensionSettings,
            settings: getOnlySettingsFromContext(context),
            project: event.project,
            wasmInstancePromise: context.wasmInstancePromise,
          }
        },
      },
    },
  },
})

export function getOnlySettingsFromContext(
  s: SettingsMachineContext
): SettingsType {
  const {
    currentProject: _c,
    commandBarActor: _cba,
    defaultProjectLibraries: _defaultProjectLibraries,
    projectLibrarySettingDefaultPolicies: _projectLibrarySettingDefaultPolicies,
    extensionSettings: _extensionSettings,
    fileOperations: _fileOperations,
    wasmInstancePromise: _w,
    deferredEvents: _deferredEvents,
    pendingConfirmation: _pendingConfirmation,
    backfaceColorToPersist: _backfaceColorToPersist,
    pendingBackfaceColors: _pendingBackfaceColors,
    ...settings
  } = s
  return settings
}
