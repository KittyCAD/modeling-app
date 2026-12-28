import type { NamedView } from '@rust/kcl-lib/bindings/NamedView'
import { SettingsValues } from '@src/lib/settings/values'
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
import type {
  BaseUnit,
  DynamicBooleanSetEvent,
  SetEventTypes,
  SettingsLevel,
  SettingsPaths,
  WildcardSetEvent,
} from '@src/lib/settings/settingsTypes'
import {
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
import type { CommandBar } from '@src/lib/commands/commandBar'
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
  commandDispatch: Pick<CommandBar, 'send'>
  defaultProjectLibraries: readonly ProjectLibrarySetting[]
  projectLibrarySettingDefaultPolicies: readonly ProjectLibrarySettingDefaultPolicy[]
  extensionSettings: ResolvedExtensionSettings
  fileOperations: FileOperationsRegistryService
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
  values: SettingsValues
}

export type SettingsActorType = ActorRefFrom<typeof settingsMachine>

type SettingsLoadInput = Omit<
  SettingsActorDepsType,
  'currentProject' | 'commandDispatch'
>

async function loadSettings(
  input: SettingsLoadInput,
  project?: ProjectSettingsTarget,
  read = readAndValidateSettings
) {
  const { settings } = await read(input.fileOperations, {
    defaultProjectLibraries: input.defaultProjectLibraries,
    projectLibrarySettingDefaultPolicies:
      input.projectLibrarySettingDefaultPolicies,
    extensionSettings: input.extensionSettings,
    projectPath: project?.path,
    projectReadOnly: project?.readWriteAccess === false,
    projectSignal: project?.signal,
  })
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

      const { currentProject, extensionSettings, fileOperations } =
        input.context
      await input.context.values.persist(
        input.level === 'user' ? undefined : currentProject,
        (settings, project) =>
          saveSettings(
            fileOperations,
            settings,
            extensionSettings,
            project?.path,
            project?.signal
          )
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
        commandDispatch: Pick<CommandBar, 'send'>
      },
      {
        settings: SettingsType
        actor: AnyActorRef
        commandDispatch: Pick<CommandBar, 'send'>
      }
    >(({ input, receive }) => {
      // If the user wants to hide the settings commands
      //from the command bar don't add them.
      if (input.settings.commandBar.includeSettings.current === false) {
        return
      }
      let commands: Command[] = []

      const updateCommands = (newSettings: SettingsType) => {
        const project = input.actor.getSnapshot().context.currentProject
        return settingsWithCommandConfigs(newSettings)
          .map((type) =>
            createSettingsCommand({
              type,
              context: newSettings,
              isProjectAvailable:
                !!project && project.readWriteAccess !== false,
              send: (event) => input.actor.send(event),
            })
          )
          .filter((c) => c !== null)
      }

      const addCommands = (actor: Pick<CommandBar, 'send'>) =>
        actor.send({
          type: 'Add commands',
          data: { commands: commands },
        })

      const removeCommands = (actor: Pick<CommandBar, 'send'>) =>
        actor.send({
          type: 'Remove commands',
          data: { commands: commands },
        })

      receive(({ type, settings: newSettings, commandDispatch }) => {
        if (type !== 'update') {
          return
        }
        removeCommands(commandDispatch)
        commands =
          newSettings.commandBar.includeSettings.current === false
            ? []
            : updateCommands(newSettings)
        addCommands(commandDispatch)
      })

      // Initial command registration
      // Note: Async hideOnPlatform values are already resolved in loadAndValidateSettings,
      // so we can just register commands synchronously here
      commands = updateCommands(input.settings)
      addCommands(input.commandDispatch)
    }),
  },
  actions: {
    toastSuccess: ({ context, event }) => {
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
    clearProjectSettings: assign(({ context }) =>
      context.values.reset('project')
    ),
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

      return context.values.reset(event.level)
    }),
    toastSettingsReset: ({ event }) => {
      if (event.type !== 'Reset settings') return
      toast.success(`Your ${event.level}-level settings were reset.`)
    },
    setAllSettings: assign(({ event, context }) =>
      event.type === 'Set all settings'
        ? context.values.replace(event.settings)
        : {}
    ),
    setSettingAtLevel: assign(({ context, event }) => {
      if (!('data' in event)) return {}
      if (
        event.data.level === 'project' &&
        context.currentProject?.readWriteAccess === false
      )
        return {}
      const path = event.type === '*' ? event.data.path : event.type.slice(4)
      return context.values.set(path, event.data.level, event.data.value, event)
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
      context.values.preview(
        'modeling.backfaceColor',
        change.level,
        change.value,
        event
      )
      return { deferredEvents }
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
      commandDispatch: context.commandDispatch,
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
      ...input,
      deferredEvents: [],
      values: new SettingsValues(settingsFromInput(input)),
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
        commandDispatch: context.commandDispatch,
      }),
    },
  ],
  states: {
    idle: {
      entry: ['setThemeClass', 'sendThemeToWatcher'],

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
              commandDispatch: context.commandDispatch,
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
            'toastSettingsReset',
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
              ...context.values.replace(event.settings),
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
              context.values.replace(event.output)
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
          actions: ['flushDeferredSettingsEvents'],
        },
        onError: {
          target: 'idle',
          actions: [
            ({ event }) => {
              console.error('Error persisting settings', event.error)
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
        }),
        onDone: {
          target: 'idle',
          actions: [
            assign(({ context, event }) =>
              context.values.replace(event.output)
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
              context.values.replace(event.output)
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
          }
        },
      },
    },
  },
})

export function getOnlySettingsFromContext(
  s: SettingsMachineContext
): SettingsType {
  return s.values.current.peek()
}

function settingsFromInput(s: SettingsMachineInput): SettingsType {
  const {
    currentProject: _c,
    commandDispatch: _cba,
    defaultProjectLibraries: _defaultProjectLibraries,
    projectLibrarySettingDefaultPolicies: _projectLibrarySettingDefaultPolicies,
    extensionSettings: _extensionSettings,
    fileOperations: _fileOperations,
    ...settings
  } = s
  return settings
}
