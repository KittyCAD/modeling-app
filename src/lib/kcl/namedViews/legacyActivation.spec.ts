import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

const { mockToast } = vi.hoisted(() => ({
  mockToast: {
    dismiss: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}))

vi.mock('react-hot-toast', () => ({
  default: mockToast,
}))

vi.mock('@src/lib/resetCameraPosition', () => ({
  resetCameraPosition: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@src/lib/isPlaywright', () => ({
  isPlaywright: () => false,
}))

import { signal, batch } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import type { LocalViewRenderer } from '@src/clientSideScene/localRenderer/host'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'
import { createModelingPaneTarget } from '@src/lib/kcl/registry/modelingPaneTarget'
import { createNamedViewsArea } from '@src/lib/kcl/namedViews/editorView'
import type { ModulePath } from '@rust/kcl-lib/bindings/ModulePath'
import type { ResolvedViewBatch } from '@rust/kcl-lib/bindings/ResolvedViewBatch'

import {
  NamedViewsContents,
  canManageNamedView,
  viewRows,
} from '@src/lib/kcl/namedViews/NamedViewsContents'
import { createModelingNamedViews } from '@src/lib/kcl/namedViews/modelingSession'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import type { SettingsActorType } from '@src/machines/settingsMachine'
import type { KclManager } from '@src/lang/KclManager'
import { filterArtifacts } from '@src/lang/std/artifactGraph'
import { namedViewsForExport } from '@src/lang/std/kclNamedViews'
import type { Artifact, ExecState, KclNamedViewArtifact } from '@src/lang/wasm'
import { emptyExecState } from '@src/lang/wasm'
import { initialiseWasmNode } from '@src/lang/wasmUtilsNode'
import {
  activateNamedView,
  activeViewSignal,
  isSketchSessionOpen,
  reapplyActiveViewAfterReconnect,
  resetNamedViewSession,
  startTrackingActiveViewCamera,
} from '@src/lib/kcl/namedViews/legacyActivation'
import { isSameView, moduleKeyOf } from '@src/lib/kcl/namedViews/activation'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import { Signal } from '@src/lib/signal'
import { getKclDefaultViewName } from '@src/lib/wasm_lib_wrapper'
import { PerspectiveCamera, Vector3 } from 'three'

beforeAll(async () => {
  await initialiseWasmNode()
})

beforeEach(() => {
  vi.mocked(resetCameraPosition).mockClear()
})

const MAIN_PATH: ModulePath = { type: 'Main' }

const CODE_REF = {
  range: [0, 0, 0] as [number, number, number],
  nodePath: { steps: [] },
  pathToNode: [],
}

/** An unconsumed extrusion, so the universe has one member to report on. */
function body(id: string): Extract<Artifact, { type: 'sweep' }> {
  return {
    type: 'sweep',
    id,
    subType: 'extrusion',
    pathId: `${id}-path`,
    surfaceIds: [],
    edgeIds: [],
    method: 'new',
    trajectoryId: null,
    consumed: false,
    codeRef: CODE_REF,
  }
}

function namedViewArtifact(name: string): KclNamedViewArtifact {
  return {
    id: `view-${name}`,
    name,
    declaringModuleId: 0,
    camera: {
      look: { type: 'oriented', orientation: 'front' },
      target: null,
      distance: null,
      projection: 'orthographic',
    },
    baseline: 'show',
    showIds: [],
    hideIds: [],
    codeRef: CODE_REF,
  }
}

function execStateWith({
  views = ['Front'],
  bodies = ['body-1'],
  namedViews,
}: {
  views?: string[]
  bodies?: string[]
  namedViews?: ResolvedViewBatch | null
} = {}): ExecState {
  const artifacts: Artifact[] = [
    ...bodies.map(body),
    ...views.map((name) => ({
      type: 'namedView' as const,
      ...namedViewArtifact(name),
    })),
  ]

  const artifactGraph = new Map(
    artifacts.map((artifact) => [artifact.id, artifact])
  )
  const filenames = { 0: MAIN_PATH }
  const visibility = Object.fromEntries(bodies.map((id) => [id, false]))
  const batch =
    namedViews === undefined
      ? {
          defaultView: visibility,
          namedViews: views.map((name) => resolvedView(name, visibility)),
          failures: [],
        }
      : namedViews

  return {
    ...emptyExecState(),
    artifactGraph,
    filenames,
    namedViews: batch && {
      batch,
      artifacts: filterArtifacts({ types: ['namedView'] }, artifactGraph),
      filenames,
    },
  }
}

function resolvedDefault(
  defaultView: Record<string, boolean>
): ResolvedViewBatch {
  return { defaultView, namedViews: [], failures: [] }
}

function resolvedView(name: string, visibility: Record<string, boolean>) {
  const artifact = namedViewArtifact(name)
  return {
    info: {
      artifactId: artifact.id,
      name: artifact.name,
      moduleId: 0,
      modulePath: MAIN_PATH,
    },
    cameraIntent: artifact.camera,
    visibility,
  }
}

function resolvedFront(objectId: string): ResolvedViewBatch {
  const visibility = { [objectId]: false }
  return {
    defaultView: visibility,
    namedViews: [resolvedView('Front', visibility)],
    failures: [],
  }
}

type ModelingStateFake = Parameters<typeof isSketchSessionOpen>[0]

function modelingStateIn(stateValue: string): ModelingStateFake {
  return {
    matches: (value: string) => value === stateValue,
  } as unknown as ModelingStateFake
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function fakes({ isReady = true }: { isReady?: boolean } = {}) {
  const setObjectsHidden = vi.fn().mockResolvedValue(null)
  const setCameraToAxis = vi.fn().mockResolvedValue(undefined)
  const zoomToFit = vi.fn().mockResolvedValue(undefined)
  const viewIsometric = vi.fn().mockResolvedValue(undefined)
  const setCameraProjection = vi.fn().mockResolvedValue(undefined)
  const engineSceneGenerationSignal = signal(0)
  const execStateSignal = signal(execStateWith())
  const modelingStateSignal = signal<ModelingStateFake>(null)
  const camera = new PerspectiveCamera()
  camera.position.z = 1

  const raw = {
    systemDeps: {
      settings: {
        getSnapshot: () => ({
          context: {
            modeling: { cameraProjection: { current: 'orthographic' } },
          },
        }),
      },
    },
    get execState() {
      return execStateSignal.value
    },
    set execState(state: ExecState) {
      execStateSignal.value = state
    },
    execStateSignal,
    errors: [] as unknown[],
    get modelingState() {
      return modelingStateSignal.value
    },
    set modelingState(state: ModelingStateFake) {
      modelingStateSignal.value = state
    },
    modelingStateSignal,
    engineSceneGenerationSignal,
    engineCommandManager: { setObjectsHidden, isReady },
    sceneInfra: {
      camControls: {
        setCameraToAxis,
        setCameraProjection,
        zoomToFit,
        viewIsometric,
        target: new Vector3(),
        camera,
        cameraChange: new Signal(),
      },
    },
  }

  return {
    raw,
    kclManager: raw as unknown as KclManager,
    setObjectsHidden,
    setCameraToAxis,
    zoomToFit,
    engineSceneGenerationSignal,
  }
}

function frontTarget(f: ReturnType<typeof fakes>) {
  const view = f.raw.execState.namedViews?.batch.namedViews.find(
    ({ info }) => info.name === 'Front'
  )
  if (!view) throw new Error('Expected a resolved Front view')
  return { kind: 'declared' as const, view }
}

async function activateFront(f: ReturnType<typeof fakes>) {
  await activateNamedView({
    target: frontTarget(f),
    kclManager: f.kclManager,
  })
  f.setObjectsHidden.mockClear()
  f.setCameraToAxis.mockClear()
  f.zoomToFit.mockClear()
}

function modelingTab(
  result: ExecState,
  presentation: 'local' | 'streamed' = 'local'
) {
  const framingCamera = signal(false)
  const renderer = {
    setViewVisibility: vi
      .fn<LocalViewRenderer['setViewVisibility']>()
      .mockResolvedValue(undefined),
  }
  const viewRenderer = signal<LocalViewRenderer | undefined>(renderer)
  const controls = fakes()
  const runtime = {
    state: signal(result),
    sources: signal({ src: '/main.kcl', files: new Map<string, Uint8Array>() }),
    executing: signal(false),
    failed: signal(false),
  }
  const resource = signal({
    presentation,
    localHost:
      presentation === 'local' ? { framingCamera, viewRenderer } : undefined,
    sceneInfra: controls.raw.sceneInfra,
    machineInput: { manager: controls.raw.engineCommandManager },
    isConnected: () => true,
    runtime,
  } as unknown as KclSceneResource)
  const views = createModelingNamedViews({
    resource,
    execution: signal({ running: false, stale: false }),
    sketchOpen: () => false,
    settingsActor: controls.raw.systemDeps
      .settings as unknown as SettingsActorType,
  })
  return {
    controls,
    runtime,
    views,
    framingCamera,
    renderer,
    viewRenderer,
    resource,
  }
}

it('applies visibility before framing the local camera and restores Default locally', async () => {
  const front = resolvedView('Front', { plate: true, boss: false })
  const top = resolvedView('Top', { plate: false, boss: false })
  const defaultView = { plate: false, boss: true }
  const tab = modelingTab(
    execStateWith({
      namedViews: { defaultView, namedViews: [front, top], failures: [] },
    })
  )
  const { setViewVisibility } = tab.renderer
  const { setCameraToAxis, setObjectsHidden, raw } = tab.controls
  const applying = Promise.withResolvers<undefined>()
  setViewVisibility.mockReturnValueOnce(applying.promise)
  try {
    tab.views.activate({ kind: 'declared', view: front })
    await flush()
    expect(setViewVisibility).toHaveBeenCalledExactlyOnceWith(front.visibility)
    expect(tab.resource.peek().localHost?.activeViewVisibility?.()).toBe(
      front.visibility
    )
    expect(setCameraToAxis).not.toHaveBeenCalled()
    applying.resolve(undefined)
    await flush()
    expect(setCameraToAxis).toHaveBeenCalledOnce()
    tab.views.activate({ kind: 'declared', view: top })
    await flush()
    expect(setViewVisibility).toHaveBeenLastCalledWith(top.visibility)
    tab.views.activate({ kind: 'kclDefault' })
    await flush()
    expect(setViewVisibility).toHaveBeenLastCalledWith(defaultView)
    expect(resetCameraPosition).toHaveBeenCalledOnce()
    tab.views.activate({ kind: 'declared', view: front })
    await flush()
    raw.sceneInfra.camControls.camera.position.x++
    raw.sceneInfra.camControls.cameraChange.dispatch()
    await flush()
    expect(tab.views.active.value).toBeNull()
    expect(setViewVisibility).toHaveBeenLastCalledWith(defaultView)
    expect(resetCameraPosition).toHaveBeenCalledOnce()
    expect(setObjectsHidden).not.toHaveBeenCalled()
  } finally {
    applying.resolve(undefined)
    tab.views.dispose()
  }
})

it('restores default visibility after moving the camera during a parse error and undoing', async () => {
  const front = resolvedView('Front', { plate: true, boss: false })
  const defaultView = { plate: false, boss: true }
  const tab = modelingTab(
    execStateWith({
      namedViews: { defaultView, namedViews: [front], failures: [] },
    })
  )
  const { camControls } = tab.controls.raw.sceneInfra
  try {
    tab.views.activate({ kind: 'declared', view: front })
    await flush()
    expect(tab.renderer.setViewVisibility).toHaveBeenLastCalledWith(
      front.visibility
    )

    tab.runtime.failed.value = true
    tab.viewRenderer.value = undefined
    camControls.camera.position.x++
    camControls.cameraChange.dispatch()

    // Undo reuses the same model, so no new GLB applies the default visibility.
    tab.runtime.failed.value = false
    tab.viewRenderer.value = tab.renderer
    await flush()
    expect(tab.views.active.value).toBeNull()
    expect(tab.renderer.setViewVisibility).toHaveBeenLastCalledWith(defaultView)
    expect(resetCameraPosition).not.toHaveBeenCalled()
  } finally {
    tab.views.dispose()
  }
})

it('clears the selection without changing streamed geometry when editing the active view', async () => {
  const front = resolvedView('Front', { plate: true })
  const tab = modelingTab(
    execStateWith({
      bodies: ['plate'],
      namedViews: {
        defaultView: { plate: false },
        namedViews: [front],
        failures: [],
      },
    }),
    'streamed'
  )
  try {
    tab.views.activate({ kind: 'declared', view: front })
    await flush()
    tab.views.resetForEdit()
    await flush()
    expect(tab.views.active.value).toBeNull()
    expect(tab.controls.setObjectsHidden).toHaveBeenCalledExactlyOnceWith(
      new Map([['plate', true]])
    )
    expect(resetCameraPosition).not.toHaveBeenCalled()
  } finally {
    tab.views.dispose()
  }
})

it('retains a click made before the viewport mounts and resolves new IDs after an edit', async () => {
  const output = (id: string) =>
    execStateWith({
      namedViews: {
        defaultView: { [id]: false },
        namedViews: [resolvedView('Front', { [id]: true })],
        failures: [],
      },
    })
  const tab = modelingTab(output('original'))
  const host = tab.resource.peek().localHost
  const view = tab.runtime.state.peek().namedViews?.batch.namedViews[0]
  if (!host || !view) throw new Error('Missing local view')
  try {
    tab.viewRenderer.value = undefined
    tab.views.activate({ kind: 'declared', view })
    expect(host.activeViewVisibility?.()).toEqual({ original: true })
    await flush()
    expect(tab.controls.setCameraToAxis).not.toHaveBeenCalled()
    tab.viewRenderer.value = tab.renderer
    await flush()
    expect(tab.controls.setCameraToAxis).toHaveBeenCalledOnce()
    expect(tab.views.active.value).toEqual({ name: 'Front', moduleKey: 'Main' })
    tab.runtime.executing.value = true
    tab.viewRenderer.value = undefined
    tab.runtime.state.value = output('rebuilt')
    expect(host.activeViewVisibility?.()).toEqual({ rebuilt: true })
    tab.runtime.executing.value = false
    tab.viewRenderer.value = tab.renderer
    await flush()
    expect(tab.renderer.setViewVisibility).toHaveBeenLastCalledWith({
      rebuilt: true,
    })
    expect(tab.controls.setCameraToAxis).toHaveBeenCalledOnce()
    expect(tab.controls.setObjectsHidden).not.toHaveBeenCalled()
  } finally {
    tab.views.dispose()
  }
  expect(host.activeViewVisibility).toBeUndefined()
})

it('discards a local activation when a newer execution replaces its view', async () => {
  const tab = modelingTab(execStateWith())
  const view = tab.runtime.state.peek().namedViews?.batch.namedViews[0]
  if (!view) throw new Error('Missing local view')
  try {
    tab.viewRenderer.value = undefined
    tab.views.activate({ kind: 'declared', view })
    tab.runtime.state.value = execStateWith({ views: ['New'] })
    tab.viewRenderer.value = tab.renderer
    await flush()
    expect(tab.views.active.value).toBe('kclDefault')
    expect(tab.renderer.setViewVisibility).not.toHaveBeenCalled()
    expect(tab.controls.setCameraToAxis).not.toHaveBeenCalled()
    expect(tab.controls.setObjectsHidden).not.toHaveBeenCalled()
  } finally {
    tab.views.dispose()
  }
})

it('keeps Default View during the first model fit and clears it on the next manual move', () => {
  const tab = modelingTab(execStateWith())
  const controls = tab.controls.raw.sceneInfra.camControls
  try {
    tab.framingCamera.value = true
    controls.camera.position.z += 5
    controls.cameraChange.dispatch()
    tab.framingCamera.value = false
    controls.cameraChange.dispatch()
    expect(tab.views.active.value).toBe('kclDefault')
    controls.camera.position.z += 1
    controls.cameraChange.dispatch()
    expect(tab.views.active.value).toBeNull()
  } finally {
    tab.views.dispose()
  }
})

it('names the removed view when the Modeling session returns to Default View', async () => {
  const tab = modelingTab(execStateWith({ views: ['Top'] }))
  try {
    const view = tab.views.execState.value?.namedViews?.batch.namedViews[0]
    if (!view) throw new Error('Expected Top')
    tab.views.activate({ kind: 'declared', view })
    await flush()
    tab.runtime.state.value = execStateWith({ views: [] })
    await flush()
    expect(tab.views.active.value).toBe('kclDefault')
    expect(mockToast.error).toHaveBeenCalledWith(
      'The view "Top" is no longer in this program.'
    )
  } finally {
    tab.views.dispose()
  }
})

it('applies a named view from a separate pane to the last active Modeling camera', async () => {
  const documentModel = modelingTestContext()
  function pane() {
    const element = document.createElement('div')
    element.tabIndex = -1
    document.body.append(element)
    return {
      id: Symbol(),
      editor: documentModel.editor,
      element: signal(element),
      codeView: signal(undefined),
    } satisfies EditorAreaGroup
  }
  const a = pane()
  const b = pane()
  const picker = pane()
  const projectViews = () => [a, b, picker]
  const target = createModelingPaneTarget(
    projectViews,
    (view) => view === a || view === b
  )
  const navigation = {
    selectArea: vi.fn(),
    revealArea: vi.fn(),
  }
  const mode = createNamedViewsArea(target, () => navigation)
  const stop = target.start()
  const left = modelingTab(execStateWith({ views: ['Left preset'] }))
  const right = modelingTab(
    execStateWith({ views: ['Right preset', 'Another right preset'] })
  )
  const behavior = { presentation: signal(undefined) }
  const detachA = mode.attach(a, { views: left.views, behavior })
  const detachB = mode.attach(b, { views: right.views, behavior })
  const Bound = mode.contribution.bind({
    instance: picker,
    editor: picker.editor,
    onDispose: () => {},
  })
  if (Bound instanceof Error) throw Bound
  const { unmount } = render(
    createElement(Bound, {
      instance: picker,
      editor: picker.editor,
      active: true,
    }),
    { container: picker.element.value }
  )
  try {
    fireEvent.pointerDown(b.element.value)
    const applyRight = await screen.findByRole('button', {
      name: 'Apply Right preset',
    })
    act(() => applyRight.focus())
    fireEvent.click(applyRight)
    await flush()
    expect(right.controls.setCameraToAxis).toHaveBeenCalledOnce()
    expect(right.renderer.setViewVisibility).toHaveBeenCalledOnce()
    expect(right.controls.setObjectsHidden).not.toHaveBeenCalled()
    expect(left.renderer.setViewVisibility).not.toHaveBeenCalled()
    expect(navigation.revealArea).toHaveBeenLastCalledWith(b.id)
    expect(navigation.selectArea).not.toHaveBeenCalled()
    expect(left.controls.setCameraToAxis).not.toHaveBeenCalled()

    act(() => a.element.value.focus())
    const applyLeft = await screen.findByRole('button', {
      name: 'Apply Left preset',
    })
    expect(screen.queryByRole('button', { name: 'Right preset' })).toBeNull()
    act(() => applyLeft.focus())
    fireEvent.click(applyLeft)
    await flush()
    expect(left.controls.setCameraToAxis).toHaveBeenCalledOnce()
    expect(right.controls.setCameraToAxis).toHaveBeenCalledOnce()
    const BoundToRight = mode.contribution.bind({
      instance: b,
      editor: b.editor,
      onDispose: () => {},
    })
    if (BoundToRight instanceof Error) throw BoundToRight
    const { unmount: unmountRight } = render(
      createElement(BoundToRight, {
        instance: b,
        editor: b.editor,
        active: true,
        workspaceRole: 'primary',
      })
    )
    try {
      fireEvent.click(
        await screen.findByRole('button', {
          name: 'Apply Another right preset',
        })
      )
      await flush()
      expect(navigation.revealArea).toHaveBeenLastCalledWith(
        b.id,
        'kcl.modeling'
      )
      expect(right.controls.setCameraToAxis).toHaveBeenCalledTimes(2)
    } finally {
      unmountRight()
    }
  } finally {
    unmount()
    stop()
    detachA()
    detachB()
    left.views.dispose()
    right.views.dispose()
    for (const view of [a, b, picker]) view.element.value.remove()
    documentModel.dispose()
  }
})

it.each([
  {
    title: 'switches the Named Views tab to Modeling and applies its camera',
    action: 'Activate',
    separatePane: false,
  },
  {
    title:
      'switches the Named Views tab to Modeling and edits the selected view',
    action: 'Edit',
    separatePane: false,
  },
  {
    title: 'reveals the last active Modeling pane to edit its named view',
    action: 'Edit',
    separatePane: true,
  },
])('$title', async ({ action, separatePane }) => {
  const documentModel = modelingTestContext()
  const pane = (): EditorAreaGroup => ({
    id: Symbol(),
    editor: documentModel.editor,
    element: signal(document.createElement('div')),
    codeView: signal(undefined),
  })
  const picker = pane()
  const destination = separatePane ? pane() : picker
  const other = pane()
  const project = separatePane ? [other, destination, picker] : [picker]
  const modeling = signal(separatePane ? [other, destination] : [])
  const target = createModelingPaneTarget(
    () => project,
    (view) => modeling.value.includes(view)
  )
  const stop = target.start()
  const revealed = signal<symbol | undefined>()
  const mode = createNamedViewsArea(target, () => ({
    selectArea(id, kind) {
      if (id === picker.id && kind === 'kcl.modeling') modeling.value = [picker]
      return undefined
    },
    revealArea(id) {
      revealed.value = id
    },
  }))
  const tab = modelingTab(execStateWith())
  const edit = vi.fn()
  const detach = mode.attach(destination, {
    views: tab.views,
    behavior: {
      presentation: signal({
        Component: () => null,
        pickingEnabled: signal(true),
        attachCommands: () => () => {},
        NamedViews: ({ views, showModeling }) =>
          createElement(NamedViewsContents, {
            execState: views.execState.value,
            active: views.active.value,
            activate: views.activate,
            actionsDisabled: false,
            showModeling,
            management: {
              busy: false,
              create: vi.fn(),
              remove: vi.fn(),
              edit,
            },
          }),
      }),
    },
  })
  const Bound = mode.contribution.bind({
    instance: picker,
    editor: picker.editor,
    onDispose: () => {},
  })
  if (Bound instanceof Error) throw Bound
  const { unmount } = render(
    createElement(Bound, {
      instance: picker,
      editor: picker.editor,
      active: true,
    })
  )
  try {
    if (separatePane) {
      document.body.append(destination.element.value!)
      fireEvent.pointerDown(destination.element.value!)
    }
    if (action === 'Edit') {
      fireEvent.doubleClick(
        await screen.findByRole('button', { name: 'Front' })
      )
      expect(edit).toHaveBeenCalledWith(
        expect.objectContaining({
          artifact: expect.objectContaining({ name: 'Front' }),
        })
      )
    } else {
      fireEvent.click(
        await screen.findByRole('button', { name: 'Apply Front' })
      )
      await flush()
      expect(tab.controls.setCameraToAxis).toHaveBeenCalledOnce()
    }
    expect(revealed.value).toBe(destination.id)
    expect(modeling.value).toEqual(
      separatePane ? [other, destination] : [picker]
    )
  } finally {
    unmount()
    destination.element.value?.remove()
    detach()
    stop()
    tab.views.dispose()
    documentModel.dispose()
  }
})

it('replaces the old name and applies the renamed view when execution finishes for the edited source', async () => {
  const original = execStateWith({ views: ['Test'] })
  const renamed = execStateWith({ views: ['Testasdfasdf'] })
  const tab = modelingTab(original)
  function Pane() {
    useSignals()
    return createElement(NamedViewsContents, {
      execState: tab.views.execState.value,
      active: tab.views.active.value,
      activate: tab.views.activate,
      actionsDisabled: !tab.views.ready.value,
    })
  }
  const { unmount } = render(createElement(Pane))
  try {
    // The source edit can publish its new graph before real execution resolves its cameras.
    act(() =>
      batch(() => {
        tab.runtime.sources.value = { ...tab.runtime.sources.peek() }
        tab.runtime.state.value = {
          ...renamed,
          namedViews: original.namedViews,
        }
      })
    )
    expect(
      screen.getByRole('button', { name: 'Testasdfasdf' })
    ).toBeInTheDocument()
    expect(screen.getByText(/Waiting for execution/)).toBeInTheDocument()
    act(() => {
      tab.runtime.state.value = renamed
    })
    expect(screen.queryByRole('button', { name: 'Test' })).toBeNull()
    expect(screen.queryByText(/Waiting for execution/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Apply Testasdfasdf' }))
    await flush()
    expect(tab.controls.setCameraToAxis).toHaveBeenCalledOnce()
    expect(tab.views.active.value).toEqual({
      name: 'Testasdfasdf',
      moduleKey: 'Main',
    })
  } finally {
    unmount()
    tab.views.dispose()
  }
})

it('reapplies an imported named view only to the Modeling tab that activated it', async () => {
  const imported: ModulePath = {
    type: 'Local',
    value: '/parts/bracket.kcl',
    original_import_path: 'parts/bracket.kcl',
  }
  const output = (bodyId: string): ExecState => {
    const importedFront = {
      ...resolvedView('Front', { [bodyId]: true }),
      info: {
        artifactId: 'imported-front',
        name: 'Front',
        moduleId: 1,
        modulePath: imported,
      },
    }
    const result = execStateWith({
      bodies: [bodyId],
      namedViews: {
        defaultView: { [bodyId]: false },
        namedViews: [resolvedView('Front', { [bodyId]: false }), importedFront],
        failures: [],
      },
    })
    result.artifactGraph.set('imported-front', {
      type: 'namedView',
      ...namedViewArtifact('Front'),
      id: 'imported-front',
      declaringModuleId: 1,
      baseline: 'hide',
    })
    result.filenames[1] = imported
    if (result.namedViews) {
      result.namedViews.artifacts = filterArtifacts(
        { types: ['namedView'] },
        result.artifactGraph
      )
    }
    return result
  }
  const left = modelingTab(output('left-1'), 'streamed')
  const right = modelingTab(output('right-1'), 'streamed')
  try {
    const view = left.views.execState.value?.namedViews?.batch.namedViews.find(
      ({ info }) => info.artifactId === 'imported-front'
    )
    if (!view) throw new Error('Expected imported Front view in the left tab')
    left.views.activate({ kind: 'declared', view })
    await flush()
    expect(left.views.active.value).toEqual({
      name: 'Front',
      moduleKey: 'Local:/parts/bracket.kcl',
    })
    expect(left.controls.setObjectsHidden).toHaveBeenCalledWith(
      new Map([['left-1', true]])
    )
    expect(left.controls.setCameraToAxis).toHaveBeenCalledOnce()
    expect(right.views.active.value).toBe('kclDefault')
    expect(right.controls.setObjectsHidden).not.toHaveBeenCalled()

    left.runtime.state.value = output('left-2')
    left.runtime.sources.value = { ...left.runtime.sources.peek() }
    await flush()
    expect(left.controls.setObjectsHidden).toHaveBeenLastCalledWith(
      new Map([['left-2', true]])
    )
    expect(left.controls.setCameraToAxis).toHaveBeenCalledOnce()
    expect(right.controls.setCameraToAxis).not.toHaveBeenCalled()
  } finally {
    left.views.dispose()
    right.views.dispose()
  }
})

describe('moduleKeyOf', () => {
  it('distinguishes the module kinds and reports an absent path', () => {
    expect(moduleKeyOf(undefined)).toBeUndefined()
    expect(moduleKeyOf({ type: 'Main' })).toBe('Main')
    expect(
      moduleKeyOf({
        type: 'Local',
        value: '/project/parts/bracket.kcl',
        original_import_path: 'parts/bracket.kcl',
      })
    ).toBe('Local:/project/parts/bracket.kcl')
    expect(moduleKeyOf({ type: 'Std', value: 'std::view' })).toBe(
      'Std:std::view'
    )
  })
})

describe('isSameView', () => {
  it('treats Default View as itself and as nothing else', () => {
    expect(isSameView('kclDefault', 'kclDefault')).toBe(true)
    expect(isSameView('kclDefault', null)).toBe(false)
    expect(isSameView('kclDefault', { name: 'Front', moduleKey: 'Main' })).toBe(
      false
    )
    expect(isSameView({ name: 'Front', moduleKey: 'Main' }, 'kclDefault')).toBe(
      false
    )
  })

  it('separates one name declared by two modules', () => {
    expect(
      isSameView(
        { name: 'Front', moduleKey: 'Local:/project/main.kcl' },
        { name: 'Front', moduleKey: 'Local:/project/parts/bracket.kcl' }
      )
    ).toBe(false)
  })

  it('matches the same name in the same module', () => {
    expect(
      isSameView(
        { name: 'Front', moduleKey: 'Main' },
        { name: 'Front', moduleKey: 'Main' }
      )
    ).toBe(true)
  })

  it('separates two names from one module', () => {
    expect(
      isSameView(
        { name: 'Front', moduleKey: 'Main' },
        { name: 'Back', moduleKey: 'Main' }
      )
    ).toBe(false)
  })
})

describe('isSketchSessionOpen', () => {
  it('reports a sketch session and nothing else', () => {
    expect(isSketchSessionOpen(modelingStateIn('sketchSolveMode'))).toBe(true)
    expect(isSketchSessionOpen(modelingStateIn('idle'))).toBe(false)
  })

  it('reports no session before a modeling state exists', () => {
    expect(isSketchSessionOpen(null)).toBe(false)
    expect(isSketchSessionOpen(undefined)).toBe(false)
  })
})

describe('activateNamedView', () => {
  beforeEach(() => {
    resetNamedViewSession()
    mockToast.error.mockClear()
  })

  afterEach(() => {
    resetNamedViewSession()
  })

  it('sends nothing while a command would not reach the engine', async () => {
    const f = fakes({ isReady: false })

    await activateNamedView({
      target: frontTarget(f),
      kclManager: f.kclManager,
    })

    expect(f.setObjectsHidden).not.toHaveBeenCalled()
    expect(f.setCameraToAxis).not.toHaveBeenCalled()
    expect(activeViewSignal.value).toBeNull()
  })

  it('does not apply a result from a replaced execution', async () => {
    const f = fakes()
    const target = frontTarget(f)
    f.raw.execState = execStateWith({
      namedViews: resolvedFront('rebuilt-body'),
    })

    await activateNamedView({ target, kclManager: f.kclManager })

    expect(f.setObjectsHidden).not.toHaveBeenCalled()
    expect(f.setCameraToAxis).not.toHaveBeenCalled()
    expect(activeViewSignal.value).toBeNull()
  })

  it('sends Rust visibility and camera intent', async () => {
    const f = fakes()

    await activateNamedView({
      target: frontTarget(f),
      kclManager: f.kclManager,
    })

    expect(f.setObjectsHidden).toHaveBeenCalledWith(
      new Map([['body-1', false]])
    )
    expect(f.setCameraToAxis).toHaveBeenCalledWith({
      axis: '-y',
      target: undefined,
      distance: undefined,
    })
    expect(activeViewSignal.value).toEqual({ name: 'Front', moduleKey: 'Main' })
  })

  it('sends every visibility entry from Rust even when the graph omits the objects', async () => {
    const f = fakes()
    const batch = resolvedFront('body-1')
    batch.namedViews[0].visibility = {
      'body-1': false,
      'plane-1': false,
      'helix-1': false,
      'imported-1': false,
    }
    f.raw.execState = execStateWith({ namedViews: batch })

    await activateNamedView({
      target: frontTarget(f),
      kclManager: f.kclManager,
    })

    expect(f.setObjectsHidden).toHaveBeenCalledWith(
      new Map([
        ['body-1', false],
        ['plane-1', false],
        ['helix-1', false],
        ['imported-1', false],
      ])
    )
  })

  it('restores KCL visibility after camera movement without resetting the camera', async () => {
    const f = fakes()
    f.raw.execState = execStateWith({
      bodies: ['body-1', 'body-2'],
      namedViews: {
        ...resolvedFront('body-1'),
        defaultView: { 'body-1': true, 'body-2': false },
      },
    })
    await activateFront(f)
    const controls = f.raw.sceneInfra.camControls

    controls.cameraChange.dispatch()
    expect(activeViewSignal.value).toEqual({ name: 'Front', moduleKey: 'Main' })
    expect(f.setObjectsHidden).not.toHaveBeenCalled()

    controls.camera.position.x += 1
    controls.cameraChange.dispatch()
    await flush()
    expect(activeViewSignal.value).toBeNull()
    expect(resetCameraPosition).not.toHaveBeenCalled()
    expect(f.setCameraToAxis).not.toHaveBeenCalled()
    expect(f.setObjectsHidden).toHaveBeenCalledExactlyOnceWith(
      new Map([
        ['body-1', true],
        ['body-2', false],
      ])
    )

    // Reconnect can start tracking again when no named view is active.
    startTrackingActiveViewCamera(f.kclManager)
    controls.camera.position.x += 1
    controls.cameraChange.dispatch()
    await flush()
    expect(f.setObjectsHidden).toHaveBeenCalledOnce()

    await activateNamedView({
      target: { kind: 'kclDefault' },
      kclManager: f.kclManager,
    })
    expect(resetCameraPosition).toHaveBeenCalledOnce()
    expect(activeViewSignal.value).toBe('kclDefault')
    f.setObjectsHidden.mockClear()

    controls.camera.zoom *= 2
    controls.cameraChange.dispatch()
    await flush()
    expect(activeViewSignal.value).toBeNull()
    expect(resetCameraPosition).toHaveBeenCalledOnce()
    expect(f.setObjectsHidden).toHaveBeenCalledExactlyOnceWith(
      new Map([
        ['body-1', true],
        ['body-2', false],
      ])
    )
  })

  it('keeps a view active while applying its camera and reconnecting', async () => {
    const f = fakes()
    const controls = f.raw.sceneInfra.camControls
    f.setCameraToAxis.mockImplementation(async () => {
      controls.camera.position.x += 1
      controls.cameraChange.dispatch()
    })
    await activateFront(f)
    await activateFront(f)
    await reapplyActiveViewAfterReconnect(f.kclManager)
    expect(activeViewSignal.value).toEqual({ name: 'Front', moduleKey: 'Main' })

    controls.camera.zoom *= 2
    controls.cameraChange.dispatch()
    expect(activeViewSignal.value).toBeNull()
  })

  it('restores Default visibility using the retained actual batch after a mock publishes a different graph', async () => {
    const f = fakes()
    f.raw.execState = execStateWith({
      bodies: ['mock-body'],
      namedViews: resolvedFront('actual-body'),
    })
    await activateFront(f)

    const controls = f.raw.sceneInfra.camControls
    controls.camera.position.x += 1
    controls.cameraChange.dispatch()

    expect(activeViewSignal.value).toBeNull()
    expect(f.setObjectsHidden).toHaveBeenCalledExactlyOnceWith(
      new Map([['actual-body', false]])
    )
    expect(resetCameraPosition).not.toHaveBeenCalled()
  })

  it('clears the active selection on camera movement after the actual batch is invalidated', async () => {
    const f = fakes()
    f.raw.execState = execStateWith({ namedViews: resolvedFront('body-1') })
    await activateFront(f)
    f.raw.execState = { ...f.raw.execState, namedViews: null }

    const controls = f.raw.sceneInfra.camControls
    controls.camera.position.x += 1
    controls.cameraChange.dispatch()

    expect(activeViewSignal.value).toBeNull()
    expect(f.setObjectsHidden).not.toHaveBeenCalled()
    expect(resetCameraPosition).not.toHaveBeenCalled()
  })

  it('applies the Default camera without visibility when the actual batch is missing', async () => {
    const f = fakes()
    await activateFront(f)
    f.raw.execState = { ...f.raw.execState, namedViews: null }

    await activateNamedView({
      target: { kind: 'kclDefault' },
      kclManager: f.kclManager,
    })

    expect(f.setObjectsHidden).not.toHaveBeenCalled()
    expect(resetCameraPosition).toHaveBeenCalledOnce()
    expect(activeViewSignal.value).toBe('kclDefault')
  })

  it('resets the camera and selects Default for an empty actual result', async () => {
    const f = fakes()
    f.raw.execState = execStateWith({
      views: [],
      bodies: [],
      namedViews: resolvedDefault({}),
    })
    const [row] = viewRows([])
    if (!row.target) throw new Error('Expected Default View to be available')

    await activateNamedView({ target: row.target, kclManager: f.kclManager })

    expect(f.setObjectsHidden).toHaveBeenCalledExactlyOnceWith(new Map())
    expect(resetCameraPosition).toHaveBeenCalledOnce()
    expect(activeViewSignal.value).toBe('kclDefault')
  })

  it('still tracks camera movement after a newer result arrives during activation', async () => {
    const f = fakes()
    f.raw.execState = execStateWith({ namedViews: resolvedFront('body-1') })
    const cameraStarted = Promise.withResolvers<undefined>()
    const finishCamera = Promise.withResolvers<undefined>()
    f.setCameraToAxis.mockImplementationOnce(() => {
      cameraStarted.resolve(undefined)
      return finishCamera.promise
    })

    const activation = activateNamedView({
      target: frontTarget(f),
      kclManager: f.kclManager,
    })
    await cameraStarted.promise
    f.raw.execState = execStateWith({
      bodies: ['rebuilt-body'],
      namedViews: resolvedFront('rebuilt-body'),
    })
    f.engineSceneGenerationSignal.value += 1
    finishCamera.resolve(undefined)
    await activation

    expect(activeViewSignal.value).toEqual({ name: 'Front', moduleKey: 'Main' })
    expect(f.setObjectsHidden).toHaveBeenCalledExactlyOnceWith(
      new Map([['body-1', false]])
    )
    f.setObjectsHidden.mockClear()

    const controls = f.raw.sceneInfra.camControls
    controls.camera.position.x += 1
    controls.cameraChange.dispatch()

    expect(activeViewSignal.value).toBeNull()
    expect(f.setObjectsHidden).toHaveBeenCalledExactlyOnceWith(
      new Map([['rebuilt-body', false]])
    )
  })

  it('uses the declaring module of a whole-module import for row identity and reapplication', async () => {
    const f = fakes()
    const root: ModulePath = {
      type: 'Local',
      value: '/project/main.kcl',
      original_import_path: null,
    }
    const imported: ModulePath = {
      type: 'Local',
      value: '/project/panel.kcl',
      original_import_path: 'panel.kcl',
    }
    const importedView: Extract<Artifact, { type: 'namedView' }> = {
      ...namedViewArtifact('Front'),
      type: 'namedView',
      id: 'imported-front',
      declaringModuleId: 1,
      hideIds: ['body-1'],
      codeRef: {
        ...CODE_REF,
        pathToNode: [
          ['body', 'Program'],
          [0, 'ImportStatement'],
        ],
      },
    }
    const localView: Extract<Artifact, { type: 'namedView' }> = {
      ...namedViewArtifact('Front'),
      type: 'namedView',
      id: 'local-front',
    }
    localView.camera.look = { type: 'oriented', orientation: 'top' }
    const execState = execStateWith({ views: [] })
    execState.filenames = { 0: root, 1: imported }
    execState.artifactGraph.set(importedView.id, importedView)
    execState.artifactGraph.set(localView.id, localView)
    const batch: ResolvedViewBatch = {
      defaultView: { 'body-1': false },
      namedViews: [
        {
          info: {
            artifactId: importedView.id,
            name: 'Front',
            moduleId: 1,
            modulePath: imported,
          },
          cameraIntent: importedView.camera,
          visibility: { 'body-1': true },
        },
        {
          info: {
            artifactId: localView.id,
            name: 'Front',
            moduleId: 0,
            modulePath: root,
          },
          cameraIntent: localView.camera,
          visibility: { 'body-1': false },
        },
      ],
      failures: [],
    }
    f.raw.execState = {
      ...execState,
      namedViews: {
        batch,
        artifacts: filterArtifacts(
          { types: ['namedView'] },
          execState.artifactGraph
        ),
        filenames: execState.filenames,
      },
    }

    const views = [
      { artifact: importedView, moduleId: 1, modulePath: imported },
      { artifact: localView, moduleId: 0, modulePath: root },
    ]
    const [defaultRow, importedRow, localRow] = viewRows(
      views,
      f.raw.execState.namedViews
    )
    expect([defaultRow.key, importedRow.key, localRow.key]).toEqual([
      'kcl-default',
      'imported-front',
      'local-front',
    ])
    expect([importedRow.label, localRow.label]).toEqual([
      'panel::Front',
      'main::Front',
    ])
    expect(views.map(canManageNamedView)).toEqual([false, true])

    if (!localRow.target)
      throw new Error('Expected the local view to be available')
    await activateNamedView({
      target: localRow.target,
      kclManager: f.kclManager,
    })
    expect(isSameView(importedRow.identity, activeViewSignal.value)).toBe(false)
    expect(isSameView(localRow.identity, activeViewSignal.value)).toBe(true)
    expect(f.setCameraToAxis).toHaveBeenCalledWith(
      expect.objectContaining({ axis: 'z' })
    )
    expect(f.setObjectsHidden).toHaveBeenCalledExactlyOnceWith(
      new Map([['body-1', false]])
    )
    f.setObjectsHidden.mockClear()
    f.setCameraToAxis.mockClear()

    f.engineSceneGenerationSignal.value += 1

    expect(f.setObjectsHidden).toHaveBeenCalledExactlyOnceWith(
      new Map([['body-1', false]])
    )
    expect(f.setCameraToAxis).not.toHaveBeenCalled()

    const exported = namedViewsForExport({
      namedViewResolution: f.raw.execState.namedViews,
      fallbackDistance: 12,
    })
    expect(Object.keys(exported)).toEqual(['panel::Front', 'main::Front'])
    expect(exported['panel::Front'].except_ids).toEqual(['body-1'])
    expect(exported['main::Front'].except_ids).toEqual([])
  })

  it('restores KCL visibility and the preferred projection for Default View', async () => {
    const { resetCameraPosition: resetCamera } = await vi.importActual<{
      resetCameraPosition: typeof resetCameraPosition
    }>('@src/lib/resetCameraPosition')
    vi.mocked(resetCameraPosition).mockImplementationOnce(resetCamera)
    const f = fakes()
    f.raw.execState = execStateWith({
      namedViews: resolvedFront('actual-body'),
    })

    await activateNamedView({
      target: { kind: 'kclDefault' },
      kclManager: f.kclManager,
    })

    expect(f.setObjectsHidden).toHaveBeenCalledWith(
      new Map([['actual-body', false]])
    )
    expect(f.setCameraToAxis).not.toHaveBeenCalled()
    expect(
      f.raw.sceneInfra.camControls.setCameraProjection
    ).toHaveBeenCalledWith('orthographic')
    expect(activeViewSignal.value).toBe('kclDefault')
  })
})

describe('reapplying the active view after an execution', () => {
  beforeEach(() => {
    resetNamedViewSession()
    mockToast.error.mockClear()
  })

  afterEach(() => {
    resetNamedViewSession()
  })

  it('reads the Rust batch from the execution that just finished', async () => {
    const f = fakes()
    await activateFront(f)

    f.raw.execState = execStateWith({ bodies: ['body-1', 'body-2'] })
    f.engineSceneGenerationSignal.value += 1
    await flush()

    expect(f.setObjectsHidden).toHaveBeenCalledWith(
      new Map([
        ['body-1', false],
        ['body-2', false],
      ])
    )
  })

  it('sends no camera command', async () => {
    const f = fakes()
    await activateFront(f)

    f.engineSceneGenerationSignal.value += 1
    await flush()

    expect(f.setObjectsHidden).toHaveBeenCalledOnce()
    expect(f.setCameraToAxis).not.toHaveBeenCalled()
    expect(f.zoomToFit).not.toHaveBeenCalled()
  })

  it('does nothing when the execution reported errors', async () => {
    const f = fakes()
    await activateFront(f)

    f.raw.errors = [new Error('unresolved value')]
    f.raw.execState = execStateWith({ views: [] })
    f.engineSceneGenerationSignal.value += 1
    await flush()

    expect(f.setObjectsHidden).not.toHaveBeenCalled()
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(activeViewSignal.value).toEqual({ name: 'Front', moduleKey: 'Main' })

    // The errors are what stopped it, not a missing effect.
    f.raw.errors = []
    f.raw.execState = execStateWith()
    f.engineSceneGenerationSignal.value += 1
    await flush()

    expect(f.setObjectsHidden).toHaveBeenCalledOnce()
  })

  it('waits for a version 2 sketch session to close', async () => {
    const f = fakes()
    await activateFront(f)

    f.raw.modelingState = modelingStateIn('sketchSolveMode')
    f.engineSceneGenerationSignal.value += 1
    await flush()

    expect(f.setObjectsHidden).not.toHaveBeenCalled()

    // Exiting sketch mode rebuilds the scene before the session closes, and the
    // executions after it are cache hits that leave the generation alone.
    f.raw.modelingState = null
    await flush()

    expect(f.setObjectsHidden).toHaveBeenCalledOnce()
  })

  /**
   * A sketch session must not turn a view off, only postpone reapplying it.
   * Dropping the view here would leave the user in a sketch with the scene
   * silently reverted and no toast explaining it.
   */
  it('keeps the active view when the view is gone but a sketch is open', async () => {
    const f = fakes()
    await activateFront(f)

    f.raw.modelingState = modelingStateIn('sketchSolveMode')
    f.raw.execState = execStateWith({ views: [] })
    f.engineSceneGenerationSignal.value += 1
    await flush()

    expect(f.setObjectsHidden).not.toHaveBeenCalled()
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(activeViewSignal.value).toEqual({ name: 'Front', moduleKey: 'Main' })
  })

  it('does nothing for an exec state no execution produced', async () => {
    const f = fakes()
    await activateFront(f)

    // The shape a sketch-solve sync writes: a mock run over a program truncated
    // to the sketch block, so the views are missing and no command was sent.
    f.raw.execState = execStateWith({ views: [], bodies: [], namedViews: null })
    await flush()

    expect(f.setObjectsHidden).not.toHaveBeenCalled()
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(activeViewSignal.value).toEqual({ name: 'Front', moduleKey: 'Main' })

    // The absent generation bump is what stopped it, not a missing effect.
    f.raw.execState = execStateWith()
    f.engineSceneGenerationSignal.value += 1
    await flush()

    expect(f.setObjectsHidden).toHaveBeenCalledOnce()
  })

  it('installs one effect however many views are activated', async () => {
    const f = fakes()
    await activateFront(f)

    await activateNamedView({
      target: frontTarget(f),
      kclManager: f.kclManager,
    })
    f.setObjectsHidden.mockClear()

    f.engineSceneGenerationSignal.value += 1
    await flush()

    expect(f.setObjectsHidden).toHaveBeenCalledOnce()
  })

  it('remembers the active view after a resolution failure and reapplies on recovery', async () => {
    const f = fakes()
    await activateFront(f)
    const failedBatch = resolvedDefault({ 'default-body': true })
    failedBatch.failures.push({
      artifactId: 'view-Front',
      name: 'Front',
      moduleId: 0,
      sourceRange: [0, 0, 0],
      error: { type: 'missingModulePath', moduleId: 0 },
      message: 'Could not resolve Front.',
    })
    f.raw.execState = execStateWith({ namedViews: failedBatch })
    f.engineSceneGenerationSignal.value += 1
    await flush()

    expect(f.setObjectsHidden).not.toHaveBeenCalled()
    expect(await reapplyActiveViewAfterReconnect(f.kclManager)).toBe(false)
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(activeViewSignal.value).toEqual({ name: 'Front', moduleKey: 'Main' })

    f.raw.execState = execStateWith({ namedViews: resolvedFront('recovered') })
    f.engineSceneGenerationSignal.value += 1
    await flush()

    expect(f.setObjectsHidden).toHaveBeenCalledExactlyOnceWith(
      new Map([['recovered', false]])
    )
  })

  it('falls back to Default View, and says so, once the view is gone', async () => {
    const f = fakes()
    await activateFront(f)

    f.raw.execState = execStateWith({ views: [], namedViews: null })
    f.engineSceneGenerationSignal.value += 1
    await flush()
    expect(f.setObjectsHidden).not.toHaveBeenCalled()
    expect(resetCameraPosition).not.toHaveBeenCalled()
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(activeViewSignal.value).toEqual({ name: 'Front', moduleKey: 'Main' })

    f.raw.execState = execStateWith({
      views: [],
      namedViews: resolvedDefault({ 'actual-body': true }),
    })
    f.engineSceneGenerationSignal.value += 1
    await flush()

    expect(f.setObjectsHidden).toHaveBeenCalledWith(
      new Map([['actual-body', true]])
    )
    expect(resetCameraPosition).toHaveBeenCalledOnce()
    expect(activeViewSignal.value).toBe('kclDefault')
    expect(mockToast.error).toHaveBeenCalledOnce()
    expect(mockToast.error.mock.calls[0][0]).toContain('Front')
    expect(mockToast.error.mock.calls[0][0]).toContain(getKclDefaultViewName())
  })
})

describe('reapplying the active view after a reconnection', () => {
  beforeEach(() => {
    resetNamedViewSession()
    mockToast.error.mockClear()
  })

  afterEach(() => {
    resetNamedViewSession()
  })

  it('sends the camera as well as the visibility', async () => {
    const f = fakes()
    await activateFront(f)

    const movedTheCamera = await reapplyActiveViewAfterReconnect(f.kclManager)

    expect(movedTheCamera).toBe(true)
    expect(f.setObjectsHidden).toHaveBeenCalledWith(
      new Map([['body-1', false]])
    )
    expect(f.setCameraToAxis).toHaveBeenCalledWith({
      axis: '-y',
      target: undefined,
      distance: undefined,
    })
  })

  it('reports a restored camera when a newer result arrives during reconnect', async () => {
    const f = fakes()
    f.raw.execState = execStateWith({ namedViews: resolvedFront('body-1') })
    await activateFront(f)
    const cameraStarted = Promise.withResolvers<undefined>()
    const finishCamera = Promise.withResolvers<undefined>()
    f.setCameraToAxis.mockImplementationOnce(() => {
      cameraStarted.resolve(undefined)
      return finishCamera.promise
    })

    const reconnect = reapplyActiveViewAfterReconnect(f.kclManager)
    await cameraStarted.promise
    f.raw.execState = execStateWith({
      bodies: ['rebuilt-body'],
      namedViews: resolvedFront('rebuilt-body'),
    })
    finishCamera.resolve(undefined)

    await expect(reconnect).resolves.toBe(true)
    expect(f.setObjectsHidden).toHaveBeenCalledExactlyOnceWith(
      new Map([['body-1', false]])
    )
    expect(resetCameraPosition).not.toHaveBeenCalled()
  })

  it('restores visibility without replacing a preserved reconnect camera', async () => {
    const f = fakes()
    await activateFront(f)
    f.setCameraToAxis.mockClear()
    const moved = await reapplyActiveViewAfterReconnect(f.kclManager, {
      restoreCamera: false,
    })
    expect(moved).toBe(false)
    expect(f.setObjectsHidden).toHaveBeenCalledWith(
      new Map([['body-1', false]])
    )
    expect(f.setCameraToAxis).not.toHaveBeenCalled()
    expect(resetCameraPosition).not.toHaveBeenCalled()
  })

  it('keeps the preserved camera when an active named view disappears', async () => {
    const f = fakes()
    await activateFront(f)
    const cameraChange = f.raw.sceneInfra.camControls.cameraChange
    const subscribe = vi.spyOn(cameraChange, 'add')
    const unsubscribe = vi.spyOn(cameraChange, 'remove')
    f.raw.execState = execStateWith({
      views: [],
      namedViews: resolvedDefault({ 'actual-body': true }),
    })
    const moved = await reapplyActiveViewAfterReconnect(f.kclManager, {
      restoreCamera: false,
    })
    expect(moved).toBe(false)
    expect(f.setObjectsHidden).toHaveBeenCalledExactlyOnceWith(
      new Map([['actual-body', true]])
    )
    expect(resetCameraPosition).not.toHaveBeenCalled()
    expect(activeViewSignal.value).toBeNull()
    expect(subscribe).not.toHaveBeenCalled()
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(mockToast.error).toHaveBeenCalledOnce()
  })

  it('leaves the camera to the caller while Default View is active', async () => {
    const f = fakes()

    const movedTheCamera = await reapplyActiveViewAfterReconnect(f.kclManager)

    expect(movedTheCamera).toBe(false)
    expect(f.setObjectsHidden).not.toHaveBeenCalled()
    expect(f.setCameraToAxis).not.toHaveBeenCalled()
  })

  it('leaves the camera to the caller while a sketch session is open', async () => {
    const f = fakes()
    await activateFront(f)
    f.raw.modelingState = modelingStateIn('sketchSolveMode')

    const movedTheCamera = await reapplyActiveViewAfterReconnect(f.kclManager)

    expect(movedTheCamera).toBe(false)
    expect(f.setObjectsHidden).not.toHaveBeenCalled()
    expect(f.setCameraToAxis).not.toHaveBeenCalled()
    expect(activeViewSignal.value).toEqual({ name: 'Front', moduleKey: 'Main' })
  })

  it('falls back to Default View once the view is gone', async () => {
    const f = fakes()
    await activateFront(f)

    f.raw.execState = execStateWith({
      views: [],
      namedViews: resolvedDefault({ 'actual-body': false }),
    })
    const movedTheCamera = await reapplyActiveViewAfterReconnect(f.kclManager)

    expect(movedTheCamera).toBe(true)
    expect(f.setObjectsHidden).toHaveBeenCalledExactlyOnceWith(
      new Map([['actual-body', false]])
    )
    expect(resetCameraPosition).toHaveBeenCalledOnce()
    expect(f.setCameraToAxis).not.toHaveBeenCalled()
    expect(activeViewSignal.value).toBe('kclDefault')
    expect(mockToast.error).toHaveBeenCalledOnce()
  })
})
