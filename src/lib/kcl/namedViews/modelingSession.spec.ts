import {
  beforeAll,
  beforeEach,
  onTestFinished,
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
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { filterArtifacts } from '@src/lang/std/artifactGraph'
import { namedViewsForExport } from '@src/lang/std/kclNamedViews'
import type { Artifact, ExecState, KclNamedViewArtifact } from '@src/lang/wasm'
import { emptyExecState } from '@src/lang/wasm'
import { initialiseWasmNode } from '@src/lang/wasmUtilsNode'
import { isSameView, moduleKeyOf } from '@src/lib/kcl/namedViews/activation'
import type { LocalViewRenderer } from '@src/clientSideScene/localRenderer/host'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import { Signal } from '@src/lib/signal'
import { PerspectiveCamera, Vector3 } from 'three'

beforeAll(async () => {
  await initialiseWasmNode()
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

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  vi.mocked(resetCameraPosition).mockClear()
})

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
  const camera = new PerspectiveCamera()
  camera.position.z = 1
  const controls = {
    camera,
    target: new Vector3(),
    cameraChange: new Signal(),
    setCameraToAxis: vi.fn().mockResolvedValue(undefined),
    setCameraProjection: vi.fn().mockResolvedValue(undefined),
    zoomToFit: vi.fn().mockResolvedValue(undefined),
    viewIsometric: vi.fn().mockResolvedValue(undefined),
    setObjectsHidden: vi.fn().mockResolvedValue(null),
  }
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
    sceneInfra: { camControls: controls },
    machineInput: {
      manager: { setObjectsHidden: controls.setObjectsHidden, isReady: true },
    },
    isConnected: () => true,
    runtime,
  } as unknown as KclSceneResource)
  const views = createModelingNamedViews({
    resource,
    execution: signal({ running: false, stale: false }),
    sketchOpen: () => false,
    settingsActor: createTestSettings().actor,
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
  const { setCameraToAxis, setObjectsHidden, camera, cameraChange } =
    tab.controls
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
    camera.position.x++
    cameraChange.dispatch()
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
  const camControls = tab.controls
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
  const controls = tab.controls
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

it('uses the declaring module of a whole-module import for row identity and reapplication', async () => {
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
  const result = {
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
  const [defaultRow, importedRow, localRow] = viewRows(views, result.namedViews)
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
  const tab = modelingTab(result, 'streamed')
  onTestFinished(() => tab.views.dispose())
  tab.views.activate(localRow.target)
  await flush()
  expect(isSameView(importedRow.identity, tab.views.active.value)).toBe(false)
  expect(isSameView(localRow.identity, tab.views.active.value)).toBe(true)
  expect(tab.controls.setCameraToAxis).toHaveBeenCalledWith(
    expect.objectContaining({ axis: 'z' })
  )
  expect(tab.controls.setObjectsHidden).toHaveBeenCalledExactlyOnceWith(
    new Map([['body-1', false]])
  )
  tab.controls.setObjectsHidden.mockClear()
  tab.controls.setCameraToAxis.mockClear()

  tab.runtime.state.value = { ...result, namedViews: { ...result.namedViews } }
  await flush()

  expect(tab.controls.setObjectsHidden).toHaveBeenCalledExactlyOnceWith(
    new Map([['body-1', false]])
  )
  expect(tab.controls.setCameraToAxis).not.toHaveBeenCalled()

  const exported = namedViewsForExport({
    namedViewResolution: result.namedViews,
    fallbackDistance: 12,
  })
  expect(Object.keys(exported)).toEqual(['panel::Front', 'main::Front'])
  expect(exported['panel::Front'].except_ids).toEqual(['body-1'])
  expect(exported['main::Front'].except_ids).toEqual([])
})
