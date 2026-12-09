import {
  commandsFacet,
  FILE_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import { keymapFacet } from '@src/registry/contracts/keymap'
import type { Feature } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { EXPERIMENTAL_POINT_AND_CLICK_FLAG } from '@src/lib/constants'
import {
  DefaultLayoutToolbarID,
  defaultLayoutConfig,
} from '@src/lib/layout/configs/default'
import { playwrightLayoutConfig } from '@src/lib/layout/configs/playwright'
import { collapseUnfocusedPanes } from '@src/lib/layout/paneFocus'
import {
  layoutService,
  paneFocusService,
  layoutUserFeatureTransformationsFacet,
} from '@src/lib/layout/registry/contract'
import {
  createLayoutExtension,
  TOGGLE_PANE_FOCUS_COMMAND,
} from '@src/lib/layout/registry/extension'
import type { Layout } from '@src/lib/layout/types'
import { AreaType, LayoutType } from '@src/lib/layout/types'
import {
  createLayoutWithMetadata,
  findLayoutChildNode,
  getOpenPanes,
  togglePaneLayoutNode,
} from '@src/lib/layout/utils'
import { createSettings } from '@src/lib/settings/initialSettings'
import {
  type RuntimeInfo,
  runtimeService,
} from '@src/registry/contracts/runtime'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { UserFeaturesRegistryService } from '@src/registry/contracts/userFeatures'
import {
  factory as defineFactory,
  contribute,
  type InputOf,
  provide,
  Registry,
} from 'plankton'
import { afterEach, describe, expect, it, vi } from 'vitest'

const playwrightRuntime: RuntimeInfo = {
  target: 'web',
  hasWindow: true,
  isDesktop: false,
  isWeb: true,
  isServer: false,
  isPlaywright: true,
}
const webRuntime: RuntimeInfo = {
  ...playwrightRuntime,
  isPlaywright: false,
}
type TestSettingsSnapshot = {
  value: string
  context: ReturnType<typeof createSettings>
}
type TestSettingsRegistryService = SettingsRegistryService & {
  resolve: () => void
}
function createSettingsService({
  settings = createSettings(),
  initialValue = 'idle',
}: {
  settings?: ReturnType<typeof createSettings>
  initialValue?: string
} = {}): TestSettingsRegistryService {
  let snapshot: TestSettingsSnapshot = {
    value: initialValue,
    context: settings,
  }
  const subscribers = new Set<(snapshot: TestSettingsSnapshot) => void>()
  const actor = {
    getSnapshot: () => snapshot,
    subscribe: vi.fn((subscriber: (snapshot: TestSettingsSnapshot) => void) => {
      subscribers.add(subscriber)
      return {
        unsubscribe: vi.fn(() => subscribers.delete(subscriber)),
      }
    }),
    send: vi.fn(),
  }
  return {
    actor,
    current: signal(settings),
    get: () => settings,
    send: actor.send,
    useSettings: () => settings,
    resolve: () => {
      snapshot = {
        value: 'idle',
        context: settings,
      }
      for (const subscriber of subscribers) {
        subscriber(snapshot)
      }
    },
  } as unknown as TestSettingsRegistryService
}
function createRuntimeService(runtimeInfo = playwrightRuntime) {
  const current = signal(runtimeInfo)
  return {
    current,
    get: () => current.value,
    refresh: () => current.value,
  }
}
function layoutForRuntime(
  runtimeInfo = playwrightRuntime,
  {
    settings = createSettingsService(),
    userFeatures = createUserFeaturesService(),
  }: {
    settings?: SettingsRegistryService
    userFeatures?: UserFeaturesRegistryService
  } = {}
) {
  return createLayoutExtension(
    defineFactory({
      create: () => ({ exports: createRuntimeService(runtimeInfo) }),
    }),
    {
      settings: defineFactory({ create: () => ({ exports: settings }) }),
      userFeatures: defineFactory({
        create: () => ({ exports: userFeatures }),
      }),
    }
  )
}
function createUserFeaturesService(
  featureIds: readonly Feature[] = []
): UserFeaturesRegistryService & {
  setFeatureIds: (featureIds: readonly Feature[]) => void
} {
  const context = signal({
    featureIds: new Set(featureIds),
  })
  const snapshot = {
    context: context.value,
    matches: () => true,
  }
  const state = signal(snapshot)
  const ready = signal(true)
  const actor = {
    getSnapshot: () => snapshot,
    subscribe: vi.fn(() => ({
      unsubscribe: vi.fn(),
    })),
    stop: vi.fn(),
  }
  return {
    actor,
    send: vi.fn(),
    state,
    context,
    contextSignal: context,
    ready,
    has: (_featureFlagId: Feature, defaultValue: boolean) => defaultValue,
    useContext: () => context.value,
    useHas: (_featureFlagId: Feature, defaultValue: boolean) => defaultValue,
    setFeatureIds: (nextFeatureIds: readonly Feature[]) => {
      context.value = {
        featureIds: new Set(nextFeatureIds),
      }
    },
  } as unknown as UserFeaturesRegistryService & {
    setFeatureIds: (featureIds: readonly Feature[]) => void
  }
}
const FEATURE_CONTROLLED_PANE_ID = 'test-feature-controlled-pane'
function setFeatureControlledPaneEnabled(rootLayout: Layout, enabled: boolean) {
  const toolbar = findLayoutChildNode({
    rootLayout,
    targetNodeId: DefaultLayoutToolbarID.Left,
  })
  if (toolbar?.type !== LayoutType.Panes) {
    return rootLayout
  }
  const paneIndex = toolbar.children.findIndex(
    (child) => child.id === FEATURE_CONTROLLED_PANE_ID
  )
  if (enabled && paneIndex === -1) {
    toolbar.children.push({
      id: FEATURE_CONTROLLED_PANE_ID,
      label: 'Feature-controlled pane',
      icon: 'model',
      type: LayoutType.Simple,
      areaType: AreaType.Debug,
    })
  } else if (!enabled && paneIndex !== -1) {
    toolbar.children.splice(paneIndex, 1)
  }
  return rootLayout
}
function hasFeatureControlledPane(rootLayout: Layout) {
  return Boolean(
    findLayoutChildNode({
      rootLayout,
      targetNodeId: FEATURE_CONTROLLED_PANE_ID,
    })
  )
}
// Toolbar commands load generated WASM; this suite exercises the extension's own behavior.
vi.mock('@src/registry/extensions/commands/toolbarCommands', () => ({
  createToolbarCommands: () => [],
}))

describe('layout extension', () => {
  let registry: Registry | undefined
  afterEach(async () => {
    await registry?.dispose()
    registry = undefined
  })
  it('applies the tab preference to loading, opening, contributions, and resets', async () => {
    const settings = createSettings()
    const service = createSettingsService({
      settings,
    })
    const savedLayout = togglePaneLayoutNode({
      rootLayout: structuredClone(playwrightLayoutConfig),
      targetNodeId: 'variables',
      shouldExpand: true,
      paneOpenBehavior: settings.layout.paneOpenBehavior.current,
    })
    settings.layout.configs.user = {
      default: createLayoutWithMetadata(savedLayout),
    }
    registry = new Registry()
    await registry.configure([
      layoutForRuntime(playwrightRuntime, { settings: service }),
    ])
    const layout = registry.required(layoutService)
    const toolbar = () =>
      findLayoutChildNode({
        rootLayout: layout.get(),
        targetNodeId: DefaultLayoutToolbarID.Left,
      })
    expect(toolbar()).toMatchObject({
      activeIndices: [1, 3],
      sizes: [50, 50],
    })

    // Exercise opening tabs both before and after the current tab's index.
    layout.togglePane('variables')
    expect(toolbar()).toMatchObject({
      activeIndices: [1],
      sizes: [100],
    })
    settings.layout.paneOpenBehavior.user = 'single'
    layout.togglePane('feature-tree')
    expect(toolbar()).toMatchObject({
      activeIndices: [0],
      sizes: [100],
    })
    layout.togglePane('feature-tree')
    expect(toolbar()).toMatchObject({
      activeIndices: [],
      sizes: [],
    })
    layout.togglePane('code')
    expect(toolbar()).toMatchObject({
      activeIndices: [1],
      sizes: [100],
    })
    settings.layout.paneOpenBehavior.user = 'multiple'
    layout.togglePane('variables')
    expect(toolbar()).toMatchObject({
      activeIndices: [1, 3],
      sizes: [50, 50],
    })
    settings.layout.paneOpenBehavior.user = 'single'
    expect(toolbar()).toMatchObject({
      activeIndices: [1],
      sizes: [100],
    })
    // Restoring multiple mode does not reopen panes that single mode closed.
    settings.layout.paneOpenBehavior.user = 'multiple'
    expect(toolbar()).toMatchObject({
      activeIndices: [1],
      sizes: [100],
    })
    settings.layout.paneOpenBehavior.user = 'single'
    layout.openPane('variables')
    expect(toolbar()).toMatchObject({
      activeIndices: [3],
      sizes: [100],
    })
    layout.openPane('variables')
    expect(toolbar()).toMatchObject({
      activeIndices: [3],
      sizes: [100],
    })
    layout.openPane('code')
    expect(toolbar()).toMatchObject({
      activeIndices: [1],
      sizes: [100],
    })
    layout.applyContributions([
      {
        id: 'extra-tab',
        kind: 'area',
        initiallyOpen: true,
        pane: {
          id: 'extra-tab',
          label: 'Extra',
          icon: 'code',
          type: LayoutType.Simple,
          areaType: AreaType.Code,
        },
        placement: {
          targetPaneId: DefaultLayoutToolbarID.Left,
          position: 'start',
        },
      },
    ])
    expect(toolbar()).toMatchObject({
      activeIndices: [0],
      sizes: [100],
    })
    layout.reset()
    expect(toolbar()).toMatchObject({
      activeIndices: [1],
      sizes: [100],
    })
  })
  it('opens panes idempotently without changing sibling sizes or previous snapshots', async () => {
    const settings = createSettings()
    settings.layout.configs.user = {
      default: createLayoutWithMetadata(
        structuredClone(playwrightLayoutConfig)
      ),
    }
    registry = new Registry()
    await registry.configure([
      layoutForRuntime(playwrightRuntime, {
        settings: createSettingsService({ settings }),
      }),
    ])
    const layout = registry.required(layoutService)
    const initial = structuredClone(layout.get())
    expect(layout.openPane('code')).toEqual(initial)
    expect(layout.openPane('code')).toEqual(initial)
    layout.togglePane('code')
    const closed = layout.get()
    const closedSnapshot = structuredClone(closed)
    const opened = layout.openPane('code')
    expect(opened).toBe(layout.signal.value)
    expect(closed).toEqual(closedSnapshot)
    expect(
      findLayoutChildNode({
        rootLayout: opened,
        targetNodeId: DefaultLayoutToolbarID.Left,
      })
    ).toMatchObject({
      activeIndices: [1],
      sizes: [100],
    })
    layout.openPane('variables')
    const resized = structuredClone(layout.get())
    const toolbar = findLayoutChildNode({
      rootLayout: resized,
      targetNodeId: DefaultLayoutToolbarID.Left,
    })
    if (toolbar?.type !== LayoutType.Panes) {
      throw new Error('Expected a pane toolbar')
    }
    expect(toolbar.activeIndices).toEqual([1, 3])
    toolbar.sizes = [25, 75]
    layout.set(resized)
    expect(layout.openPane('code')).toEqual(resized)
    expect(layout.openPane('variables')).toEqual(resized)
  })
  it('applies View pane changes to the focused layout and leaves it active for no-ops', async () => {
    registry = new Registry()
    await registry.configure([layoutForRuntime(webRuntime)])
    const layout = registry.required(layoutService)
    const focus = registry.required(paneFocusService)
    layout.reset('hybrid-cad')
    const base = layout.get()
    const projected = collapseUnfocusedPanes(base, 'modeling-scene')
    const detach = focus.attach(vi.fn(), { base, projected })

    expect(focus.layout.value).toBe(projected)
    expect(layout.openPane('modeling-scene')).toBe(base)
    expect(focus.layout.value).toBe(projected)

    layout.togglePane('logs')
    expect(focus.layout.value).toBeUndefined()
    expect(getOpenPanes({ rootLayout: layout.get() })).toEqual([
      'modeling-scene',
      'logs',
    ])
    detach()
  })

  it('provides the app layout service from runtime, settings, and feature services', async () => {
    registry = new Registry()
    await registry.configure([layoutForRuntime()])
    const layout = registry.required(layoutService)
    expect(layout.get()).toEqual(playwrightLayoutConfig)
    expect(layout.signal.value).toEqual(playwrightLayoutConfig)
    expect(layout).toMatchObject({
      applyContributions: expect.any(Function),
    })
  })
  it('applies contributed user-feature transformations after settings hydrate', async () => {
    const settings = createSettings()
    settings.layout.configs.user = {
      default: createLayoutWithMetadata(structuredClone(defaultLayoutConfig)),
    }
    const testSettingsService = createSettingsService({
      settings,
      initialValue: 'loadingUser',
    })
    const testUserFeaturesService = createUserFeaturesService()
    registry = new Registry()
    await registry.configure([
      [
        contribute(
          layoutUserFeatureTransformationsFacet,
          () =>
            ({
              id: 'test-user-feature-layout',
              feature: EXPERIMENTAL_POINT_AND_CLICK_FLAG,
              transform: setFeatureControlledPaneEnabled,
            }) satisfies InputOf<typeof layoutUserFeatureTransformationsFacet>
        ),
      ],
      layoutForRuntime(webRuntime, {
        settings: testSettingsService,
        userFeatures: testUserFeaturesService,
      }),
    ])
    const layout = registry.required(layoutService)
    testSettingsService.resolve()
    expect(hasFeatureControlledPane(layout.get())).toBe(false)
    testUserFeaturesService.setFeatureIds([EXPERIMENTAL_POINT_AND_CLICK_FLAG])
    expect(hasFeatureControlledPane(layout.get())).toBe(true)
    testUserFeaturesService.setFeatureIds([])
    expect(hasFeatureControlledPane(layout.get())).toBe(false)
  })
  it('uses its injected runtime when another runtime is published', async () => {
    registry = new Registry()
    await registry.configure([
      provide(runtimeService, createRuntimeService(webRuntime)),
      layoutForRuntime(playwrightRuntime),
    ])
    expect(registry.required(layoutService).get()).toEqual(
      playwrightLayoutConfig
    )
    expect(registry.required(runtimeService).get().isPlaywright).toBe(false)
  })
})

it('contributes the remappable Space binding and routes its command to the active layout', async () => {
  const registry = new Registry()
  await registry.configure([layoutForRuntime()])
  try {
    const command = registry
      .get(commandsFacet)
      .find(({ id }) => id === TOGGLE_PANE_FOCUS_COMMAND)!
    const binding = registry
      .get(keymapFacet)
      .items.find(({ command }) => command === TOGGLE_PANE_FOCUS_COMMAND)
    expect(binding).toMatchObject({
      keystrokes: ['space'],
      when: FILE_COMMAND_SCOPES,
      title: 'Toggle pane focus',
    })
    expect(command.disabled).toBe(true)
    const toggle = vi.fn()
    const detach = registry.required(paneFocusService).attach(toggle)
    expect(command.disabled).toBe(false)
    command.onSubmit()
    expect(toggle).toHaveBeenCalledOnce()
    detach()
    expect(command.disabled).toBe(true)
  } finally {
    await registry.dispose()
  }
})
