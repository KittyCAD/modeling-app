import { signal } from '@preact/signals-core'
import { emptyExecState } from '@src/lang/wasm'
import type { AuthRegistryService } from '@src/lib/auth/registry/contract'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import type { KclRuntime } from '@src/lib/kcl/execution/runtime'
import type { ScenePresentation } from '@src/lib/kcl/scene/connection'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import { createSceneSelection } from '@src/lib/kcl/scene/selection'
import { MachineManager } from '@src/lib/MachineManager'
import { createSettings } from '@src/lib/settings/initialSettings'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { authMachine } from '@src/machines/authMachine'
import { commandBarMachine } from '@src/machines/commandBarMachine'
import { settingsMachine } from '@src/machines/settingsMachine'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import { onTestFinished, vi } from 'vitest'
import { createActor } from 'xstate'

/** Unstarted actors supply real settings contracts without persistence or native initialization. */
export function createTestSettings() {
  const current = signal(createSettings())
  const wasm = new Promise<ModuleType>(() => {})
  const commands = createActor(commandBarMachine, {
    input: {
      commands: [],
      machineManager: new MachineManager(),
      wasmInstancePromise: wasm,
    },
  })
  const actor = createActor(settingsMachine, {
    input: {
      ...current.peek(),
      commandBarActor: commands,
      defaultProjectLibraries: [],
      projectLibrarySettingDefaultPolicies: [],
      extensionSettings: {},
      fileOperations: testFileOperations,
      wasmInstancePromise: wasm,
    },
  })
  onTestFinished(() => {
    actor.stop()
    commands.stop()
  })
  return {
    current,
    actor,
    get: () => current.value,
    send: (event) => actor.send(event),
    useSettings: () => current.value,
  } satisfies SettingsRegistryService
}

export function createTestAuth(
  token: AuthRegistryService['token']
): AuthRegistryService {
  const actor = createActor(authMachine, {
    input: { fileOperations: Promise.resolve(testFileOperations) },
  })
  onTestFinished(() => {
    actor.stop()
  })
  const state = signal(actor.getSnapshot())
  return {
    actor,
    state,
    token,
    send: (event) => actor.send(event),
    user: signal(undefined),
    isLoggedIn: signal(false),
    organization: {
      current: signal(undefined),
      loading: signal(false),
      error: signal(undefined),
      refresh: async () => {},
    },
    hasMultipleSignedInEnvironments: async () => false,
    sessionExpiredNotice: signal(undefined),
    clearSessionExpiredNotice: vi.fn(),
    useAuthState: () => state.value,
    useToken: () => token.value,
    useUser: () => undefined,
  }
}

export function createTestKclRuntime() {
  return {
    nativeContextHost: {
      create: () =>
        Promise.reject(new Error('No native context in this fixture')),
      run: <T>(work: () => Promise<T>) => work(),
      projectSourceFiles: () => [],
      deliverResponse: <T>(work: () => Promise<T>) => work(),
    },
    sources: signal<KclRuntime['sources']['value']>(undefined),
    interrupt: vi.fn(),
    borrowModel: vi.fn<KclRuntime['borrowModel']>(
      () => new Error('No native model in this fixture')
    ),
    executedSource: signal(''),
    version: signal(null),
    parseDiagnostics: signal([]),
    ast: signal<KclRuntime['ast']['value']>(null),
    fileSettings: signal<KclRuntime['fileSettings']['value']>({}),
    executionRevision: signal(0),
    executionElapsedMs: signal<number | null>(null),
    events: new EventTarget(),
    state: signal(emptyExecState()),
    executing: signal(false),
    logs: signal<string[]>([]),
    machineFailure: signal<KclRuntime['machineFailure']['value']>(undefined),
    failed: signal(false),
    execute: vi.fn<KclRuntime['execute']>(async () => emptyExecState()),
    exportModel: vi
      .fn<KclRuntime['exportModel']>()
      .mockResolvedValue(undefined),
    runExport: (_visibility, work) => work(),
    dispose: vi.fn<KclRuntime['dispose']>(async () => {}),
  } satisfies KclRuntime
}

/** Complete scene resources keep lifetime tests checked against the production contract. */
export function createTestKclScene(
  presentation: ScenePresentation = 'streamed',
  overrides: Partial<KclSceneResource> = {}
) {
  const settings = createSettings()
  const preferences = createScenePresentationPreferences(() => settings)
  onTestFinished(preferences.dispose)
  const selection = createSceneSelection(
    { pick: async () => undefined, present: async () => {} },
    ['face', 'edge', 'solid3d']
  )
  onTestFinished(selection.dispose)
  return {
    selection,
    commands: {
      sendSceneCommand: vi.fn<KclSceneResource['commands']['sendSceneCommand']>(
        async () => null
      ),
      pendingCommands: {},
    },
    captureScreenshot: vi.fn(() => ''),
    element: document.createElement('div'),
    presentation,
    localHost: undefined,
    preferences,
    snapshotCamera: vi.fn<KclSceneResource['snapshotCamera']>(() => ({
      pivot_rotation: { x: 0, y: 0, z: 0, w: 1 },
      pivot_position: { x: 0, y: 0, z: 0 },
      eye_offset: 100,
      fov_y: 45,
      is_ortho: false,
      ortho_scale_factor: 1.6,
      ortho_scale_enabled: true,
      world_coord_system: 'right_handed_up_z',
    })),
    restoreCamera: vi.fn<KclSceneResource['restoreCamera']>(async () => {}),
    runtime: createTestKclRuntime(),
    isConnected: () => true,
    resize: vi.fn<KclSceneResource['resize']>(async () => {}),
    resume: vi.fn<KclSceneResource['resume']>(),
    applySettings: vi.fn<KclSceneResource['applySettings']>(async () => {}),
    frameModel: vi.fn<KclSceneResource['frameModel']>(async () => {}),
    dispose: vi.fn<KclSceneResource['dispose']>(async () => {}),
    ...overrides,
  } satisfies KclSceneResource
}
