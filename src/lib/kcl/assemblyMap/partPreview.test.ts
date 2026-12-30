import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { emptyExecState } from '@src/lang/wasm'
import { IDBFactory } from 'fake-indexeddb'
import { createPreviewCache } from '@src/lib/kcl/previews/cache'
import { createPreviewStore } from '@src/lib/kcl/previews/store'
import { localModelFormat } from '@src/clientSideScene/localRenderer/host'
import { beforeAll, beforeEach, expect, it, vi, onTestFinished } from 'vitest'
import type { LocalRendererProps } from '@src/clientSideScene/localRenderer/LocalRenderer'
import type { LocalRendererHost } from '@src/clientSideScene/localRenderer/host'
import type { PreviewContext } from '@src/lib/kcl/assemblyMap/previews'
import {
  createPartPreview,
  createModelLoader,
} from '@src/lib/kcl/assemblyMap/partPreview'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import { createThumbnailCapture } from '@src/lib/kcl/assemblyMap/vertical'
import {
  openKclGeometryExecution,
  captureDetachedKclThumbnail,
} from '@src/lib/kcl/scene/open'
import {
  createTestKclScene,
  createTestSettings,
} from '@src/lib/kcl/testFixtures'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { observeResize } from '@src/lib/observeResize'

vi.mock('@src/lib/observeResize', () => ({
  observeResize: vi.fn(() => () => {}),
}))

const created =
  vi.fn<(props: LocalRendererProps, host: LocalRendererHost) => void>()
const disposed = vi.fn()
const fit = vi.fn().mockResolvedValue(undefined)
vi.mock('@src/clientSideScene/sceneInfra', () => ({
  SceneInfra: class {
    camControls = {
      initTouchControls: vi.fn(),
      resetLocalCameraToDefaultView: vi.fn(),
      setCameraProjection: vi.fn(),
      onWindowResize: vi.fn(),
      zoomInteractionRevision: 0,
      zoomToFit: fit,
    }
    renderer = { domElement: document.createElement('canvas') }
    labelRenderer = { domElement: document.createElement('div') }
    animate = vi.fn()
    onCanvasResized = vi.fn()
    dispose = vi.fn()
  },
}))
const draw = vi.fn(() => true)
vi.mock('@src/clientSideScene/localRenderer/LocalRenderer', () => ({
  LocalRenderer: class {
    constructor(
      _layer: HTMLElement,
      _host: LocalRendererHost,
      props: LocalRendererProps
    ) {
      created(props, _host)
    }
    getFitBounds() {
      return {}
    }
    dispose = disposed
    readFrame = draw
    setDefaultPlaneVisibility() {}
  },
}))
vi.mock('@src/lib/kcl/scene/open', () => ({
  openKclGeometryExecution: vi.fn(),
  captureDetachedKclThumbnail: vi.fn(),
}))
vi.mock('@src/lang/kclLanguageVersion', () => ({
  getKclLanguageVersion: () => '3.0',
}))

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

beforeEach(() => {
  vi.clearAllMocks()
})

function fixture() {
  const edges = {
    'main.kcl': ['part.kcl'],
    'part.kcl': ['child.kcl'],
    'child.kcl': [],
  }
  const files = new Map(
    Object.keys(edges).map((path) => [path, new TextEncoder().encode(path)])
  )
  const data: PreviewContext = {
    graph: {
      root: 'main.kcl',
      snapshot: { src: 'main.kcl', files },
      buffers: new Set(),
      modules: new Map(
        Object.entries(edges).map(([path, imports]) => [
          path,
          { path, name: path, imports },
        ])
      ),
    },
    configuration: {},
    wasm: {} as ModuleType,
  }
  const settings = createTestSettings()
  settings.current.peek().modeling.viewportRendering.user = 'phosphor'
  const scene = createTestKclScene()
  const glb = new Uint8Array([103, 108, 84, 70, 2, 0, 0, 0, 12, 0, 0, 0])
  vi.mocked(scene.runtime.exportModel).mockResolvedValue([
    { name: 'part.glb', contents: glb },
  ])
  vi.mocked(openKclGeometryExecution).mockResolvedValue({
    presentation: 'geometry-only',
    send: scene.commands.sendSceneCommand,
    commands: scene.commands,
    isConnected: scene.isConnected,
    runtime: scene.runtime,
    dispose: scene.dispose,
  })
  const loadModel = createModelLoader(
    data,
    createTestKclExecutionSettings(() => settings.current.peek()),
    () => settings,
    () => undefined
  )
  const open = createPartPreview(data.wasm, () => settings, loadModel)
  const container = document.createElement('div')
  const status = vi.fn()
  const mount = () => open('part.kcl', container, status)
  return {
    mount,
    scene,
    container,
    status,
    files,
    data,
    glb,
    settings,
    loadModel,
  }
}

it('executes only the selected subtree and waits for a drawn local frame before replacing the image', async () => {
  const { mount, scene, container, status, files } = fixture()
  const close = mount()
  await vi.waitFor(() => expect(created).toHaveBeenCalledOnce())
  expect(created.mock.calls[0][0].viewportRendering).toBe('phosphor')
  expect(scene.runtime.exportModel).toHaveBeenCalledExactlyOnceWith(
    localModelFormat
  )
  expect(scene.dispose).toHaveBeenCalledOnce()
  const controls = created.mock.calls[0][1].sceneInfra.camControls
  expect(scene.runtime.execute).toHaveBeenCalledWith(
    {
      src: 'part.kcl',
      files: new Map([
        ['part.kcl', files.get('part.kcl')],
        ['child.kcl', files.get('child.kcl')],
      ]),
    },
    {},
    expect.any(Function)
  )
  expect(
    controls.interactionGuards.rotate.callback(
      new MouseEvent('mousedown', { buttons: 1 })
    )
  ).toBe(true)
  expect(status).toHaveBeenNthCalledWith(1, {
    executing: scene.runtime.executing,
    commands: scene.commands,
  })
  created.mock.calls[0][0].onModelLoadSettled?.(true)
  expect(draw).toHaveBeenCalledOnce()
  expect(status).toHaveBeenLastCalledWith('ready')
  close()
  expect(container.childElementCount).toBe(0)
  expect(scene.dispose).toHaveBeenCalledOnce()
})

it('fits a resized part pane until the user pans or zooms', async () => {
  const { mount, container } = fixture()
  const close = mount()
  onTestFinished(close)
  await vi.waitFor(() => expect(created).toHaveBeenCalledOnce())
  const controls = created.mock.calls[0][1].sceneInfra.camControls
  const resize = vi
    .mocked(observeResize)
    .mock.calls.find(([elements]) => elements.includes(container))![1]
  Object.defineProperties(container, {
    clientWidth: { value: 260 },
    clientHeight: { value: 480 },
  })
  resize()
  expect(fit).toHaveBeenCalledOnce()
  controls.zoomInteractionRevision++
  resize()
  expect(fit).toHaveBeenCalledOnce()
})

it('releases a late scene without executing when the preview already closed', async () => {
  const { mount, scene, status } = fixture()
  const close = mount()
  close()
  await vi.waitFor(() => expect(scene.dispose).toHaveBeenCalledOnce())
  expect(scene.runtime.execute).not.toHaveBeenCalled()
  expect(status).not.toHaveBeenCalled()
})

it('keeps the picture on a failed draw and ignores further callbacks for that attempt', async () => {
  const { mount, scene, status } = fixture()
  const close = mount()
  await vi.waitFor(() => expect(created).toHaveBeenCalledOnce())
  draw.mockReturnValueOnce(false)
  const settle = created.mock.calls[0][0].onModelLoadSettled
  settle?.(true)
  settle?.(true)
  expect(status).toHaveBeenCalledTimes(3)
  expect(status).toHaveBeenLastCalledWith(expect.any(Error))
  close()
  expect(scene.dispose).toHaveBeenCalledOnce()
})

it('reopens the actual GLB in a fresh viewport and only re-executes for changes inside the selected subtree', async () => {
  const { mount, files, data, scene, glb } = fixture()
  const db = new IDBFactory()
  async function visit(count: number) {
    const assets = createPreviewCache('account', createPreviewStore(db))
    onTestFinished(assets.dispose)
    data.cache = { assets, execution: 'mm', streamed: 'dark' }
    const close = mount()
    await vi.waitFor(() => expect(created).toHaveBeenCalledTimes(count))
    const [props, host] = created.mock.calls[count - 1]
    props.onModelLoadSettled?.(true)
    const files = await host.exportModel(localModelFormat)
    expect(files?.[0].contents).toEqual(glb)
    close()
    assets.dispose()
    return host.sceneInfra
  }
  const first = await visit(1)
  files.set('main.kcl', new Uint8Array([3]))
  expect(await visit(2)).not.toBe(first)
  expect(openKclGeometryExecution).toHaveBeenCalledOnce()
  files.set('child.kcl', new Uint8Array([4]))
  await visit(3)
  expect(scene.runtime.execute).toHaveBeenCalledTimes(2)
  expect(scene.runtime.exportModel).toHaveBeenCalledTimes(2)
  expect(disposed).toHaveBeenCalledTimes(3)
})

it('shares the GLB and matching solid IDs between Tree inspection and Exploded', async () => {
  const { data, scene, mount, loadModel, glb } = fixture()
  const db = new IDBFactory()
  const assets = createPreviewCache('account', createPreviewStore(db))
  onTestFinished(assets.dispose)
  data.cache = { assets, execution: 'mm', streamed: 'dark' }
  vi.mocked(scene.runtime.execute).mockImplementationOnce(
    async (_src, _settings, onMembers) => {
      onMembers?.({ 'child.kcl': ['body'] })
      return emptyExecState()
    }
  )
  const close = mount()
  await vi.waitFor(() => expect(created).toHaveBeenCalledOnce())
  close()
  const reopened = createPreviewCache('account', createPreviewStore(db))
  onTestFinished(reopened.dispose)
  data.cache.assets = reopened
  const model = await loadModel(
    'part.kcl',
    new AbortController().signal,
    { width: 500, height: 300 },
    vi.fn()
  )
  expect(model).toMatchObject({
    glb,
    members: new Map([['child.kcl', ['body']]]),
  })
  expect(scene.runtime.execute).toHaveBeenCalledOnce()
  expect(scene.runtime.exportModel).toHaveBeenCalledOnce()
})

it('shows a cached child while its edited parent is still rendering', async () => {
  const { data, settings, files } = fixture()
  const assets = createPreviewCache(
    'account',
    createPreviewStore(new IDBFactory())
  )
  onTestFinished(assets.dispose)
  data.cache = { assets, execution: 'mm', streamed: 'dark' }
  const thumbnail = createThumbnailCapture(
    data,
    () => settings,
    () => undefined
  )
  const { signal } = new AbortController()
  const capture = vi.mocked(captureDetachedKclThumbnail)
  const image = new Uint8Array([7])
  capture.mockResolvedValue(image)
  await thumbnail('part.kcl', signal)
  await thumbnail('main.kcl', signal)
  files.set('main.kcl', new Uint8Array([33]))
  const pending = Promise.withResolvers<Uint8Array>()
  capture.mockReturnValueOnce(pending.promise)
  const parent = thumbnail('main.kcl', signal)
  await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(3))
  expect(await thumbnail('part.kcl', signal)).toEqual(image)
  expect(capture).toHaveBeenCalledTimes(3)
  pending.resolve(image)
  await parent
  files.set('child.kcl', new Uint8Array([42]))
  await thumbnail('part.kcl', signal)
  await thumbnail('main.kcl', signal)
  expect(capture).toHaveBeenCalledTimes(5)
})
