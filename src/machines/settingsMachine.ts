import type { NamedView } from '@rust/kcl-lib/bindings/NamedView'
import { SettingsValues } from '@src/lib/settings/values'
import type { ProjectSettingsTarget } from '@src/lib/settings/project'
import type { ProjectLibrarySetting } from '@src/lib/projectLibraries'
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
  loadAndValidateSettings,
  readAndValidateSettings,
  saveSettings,
} from '@src/lib/settings/settingsUtils'
import { hasProperty, hexToRgba } from '@src/lib/utils'
import { notifyEdit, notifyReset } from '@src/lib/settings/feedback'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ProjectLibrarySettingDefaultPolicy } from '@src/registry/contracts/projectLibraries'
import type { ActorRefFrom } from 'xstate'
import { assertEvent, assign, enqueueActions, fromPromise, setup } from 'xstate'

export type SettingsActorDepsType = {
  currentProject?: ProjectSettingsTarget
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

type SettingsLoadInput = Omit<SettingsActorDepsType, 'currentProject'>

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
  },
  actions: {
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

      notifyReset(event.level)
      return context.values.reset(event.level)
    }),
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
      const settings = context.values.set(
        path,
        event.data.level,
        event.data.value,
        event
      )
      notifyEdit(settings, path, event.data.level, event.data.value)
      return settings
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
  },
}).createMachine({
  initial: 'loadingUser',
  context: ({ input }) => {
    return {
      ...input,
      deferredEvents: [],
      values: new SettingsValues(settingsFromInput(input)),
    }
  },
  states: {
    idle: {
      on: {
        '*': { target: 'persisting settings', actions: 'setSettingAtLevel' },
        'Reset settings': {
          target: 'persisting settings',

          actions: ['resetSettings'],
        },

        'Set all settings': {
          actions: ['setAllSettings', 'flushDeferredSettingsEvents'],
        },

        'Apply project settings': {
          actions: [
            assign(({ context, event }) => ({
              ...context.values.replace(event.settings),
              currentProject: event.project,
            })),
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
    defaultProjectLibraries: _defaultProjectLibraries,
    projectLibrarySettingDefaultPolicies: _projectLibrarySettingDefaultPolicies,
    extensionSettings: _extensionSettings,
    fileOperations: _fileOperations,
    ...settings
  } = s
  return settings
}
