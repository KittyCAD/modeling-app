import { gallery } from './gallery.mjs'
import { createServer } from 'vite'
const files = gallery()
const port = Number(process.env.ZDS_GALLERY_PORT ?? 15289),
  engine = Number(process.env.ZDS_GALLERY_ENGINE_PORT ?? 18289),
  mode = 'implicit'
const progressive = process.env.ZDS_GALLERY_PROGRESSIVE !== '0'
const nativePort = Number(process.env.ZDS_GALLERY_BACKGROUND_ENGINE_PORT ?? 0)
const editableNative = process.env.ZDS_GALLERY_EDITABLE_NATIVE === '1'
const executionTimeout = Number(process.env.ZDS_GALLERY_EXECUTION_TIMEOUT_MS ?? 0)
if (
  ![port, engine].every(
    (value) => Number.isInteger(value) && value > 0 && value <= 65535
  )
) {
  throw Error('Invalid local gallery port')
}
if (
  nativePort !== 0 &&
  (!progressive ||
    !Number.isInteger(nativePort) ||
    nativePort < 1 ||
    nativePort > 65535 ||
    nativePort === engine ||
    nativePort === port)
) {
  throw Error('Background native preview requires a separate local Engine port')
}
if (editableNative && nativePort === 0)
  throw Error('Editable native handoff requires a background Engine port')
if (
  !Number.isInteger(executionTimeout) ||
  executionTimeout < 0 ||
  executionTimeout > 2_147_483_647
) {
  throw Error('Invalid gallery execution timeout')
}
const origin = `http://127.0.0.1:${port}`
Object.assign(process.env, {
  VITE_ZOO_API_TOKEN: 'localhost',
  VITE_ZOO_API_BASE_URL: origin,
  VITE_ZOO_BASE_DOMAIN: 'localhost',
  VITE_KITTYCAD_WEBSOCKET_URL: `ws://127.0.0.1:${engine}/ws/modeling/commands`,
  VITE_ZOOKEEPER_WEBSOCKET_URL: `ws://127.0.0.1:${port}/local-disabled`,
  VITE_ZOO_SITE_BASE_URL: origin,
  VITE_ZOO_SITE_APP_URL: origin,
  VITE_WASM_URL: '',
  VITE_ZOO_IMPLICIT_FIELD: mode === 'implicit' ? '1' : '0',
  VITE_ZOO_IMPLICIT_SELECTION: '1',
  VITE_ZOO_BACKGROUND_NATIVE_PORT: String(nativePort),
  VITE_ZOO_EDITABLE_NATIVE_HANDOFF: editableNative ? '1' : '0',
})
const server = await createServer({
  open: false,
  plugins: [
    {
      name: 'local-demo',
      enforce: 'pre',
      transform(code, id) {
        if (executionTimeout > 0 && id.endsWith('/kcl/modeling/session.ts')) {
          return code.replace(
            /('KCL execution timed out\. Return to this view to reconnect\.'[\s\S]*?)(60_000)/,
            (_, timeoutHandler) => timeoutHandler + executionTimeout
          )
        }
        if (executionTimeout > 0 && id.endsWith('/kcl/scene/open.ts')) {
          return code.replaceAll(
            'AbortSignal.timeout(45_000)',
            `AbortSignal.timeout(${executionTimeout})`
          )
        }
        // This demo has a geometry server only. Use the browser's directory
        // library for both the seeded gallery and projects created from Home.
        if (id.endsWith('/cloudProjects/registry/index.ts')) {
          return code.replace(/\blibrary,?\s*\]/, ']')
        }
        if (id.endsWith('/cloudProjects/registry/extension.ts')) {
          return code
            .replace('enabled: true', 'enabled: false')
            .replace(
              'if (!session?.isLoggedIn.value || !baseUrl) return',
              'return'
            )
        }
        if (id.endsWith('/projectLibraries/registry/index.ts')) {
          return code.replace(
            'legacyProjectDirectory ?? initialDefaultDir',
            "'/documents'"
          )
        }
        if (id.endsWith('/localRenderer/LocalWebGPUSceneView.tsx')) {
          // The demo does not need an offscreen, full-resolution thumbnail draw.
          return code.replace(
            'const captureThumbnail = host.captureThumbnail',
            'const captureThumbnail = undefined'
          )
        }
        if (progressive && id.endsWith('/localRenderer/LocalRenderer.ts')) {
          return code
            .replace(
              "import { meshFromPackedFieldScene } from '@src/clientSideScene/localRenderer/implicit/field'",
              "import { buildMesh, warmMeshWorkers } from '/tools/implicit-preview/mesh-comparison-browser.js'\nimport { meshDetailPlan } from '/tools/implicit-preview/mesh-detail.js'"
            )
            .replace(
              '    this.appliedImplicitField = field',
              "    this.appliedImplicitField = field\n    if (field?.kind === 'pending') warmMeshWorkers()"
            )
            .replace(
              "new URLSearchParams(window.location.search).get('implicitSection') === '1'",
              'false'
            )
            .replace(
              /    const root = meshFromPackedFieldScene\([\s\S]*?\n    this\.requestImplicitSelection\(\)/,
              `    const isCurrent = () => !this.disposed && this.gpu === gpu && this.appliedImplicitField === field
    const cancel = new AbortController()
    const signal = AbortSignal.any([this.lifetime.signal, cancel.signal])
    const unsubscribe = this.host.implicitField?.subscribe(current => {
      if (current !== field) cancel.abort()
    })
    const packed = field.field
    delete this.container.dataset.implicitMeshDetail
    delete this.container.dataset.implicitMeshFrames
    delete this.container.dataset.implicitMeshRefinement
    delete this.container.dataset.implicitMeshGeometryBytes
    delete this.container.dataset.implicitDrawnTriangles
    const meshPass = this.host.meshPass
    if (meshPass) meshPass.value = 32
    const {passes, detailFor} = meshDetailPlan(packed)
    const createMaterial = () => new ModelMaterial({
      backfaceColor: this.backfaceColor,
      style: this.modelStyle,
    })
    void buildMesh(gpu.device, packed, 'gpu', 32, false, {
      isCurrent, signal, parallel: true, createMaterial, detailFor: detailFor(32),
    }).then(async ({model: root, geometryBytes, drawnTriangles}) => {
      if (!isCurrent()) {
        disposeObject3D(root)
        return
      }
      this.implicitNotice?.remove()
      this.implicitNotice = null
      gpu.scene.add(root)
      root.updateMatrixWorld(true)
      this.modelBounds.setFromObject(root)
      const model = {
        token: field.token,
        progressive: 'building',
        root,
        firstDraw: Promise.withResolvers<boolean>(),
        selectionSettled: Promise.withResolvers<void>(),
      }
      this.implicitModel = model
      this.container.dataset.implicitMeshDetail = '32'
      this.container.dataset.implicitMeshGeometryBytes = String(geometryBytes)
      this.container.dataset.implicitDrawnTriangles = String(drawnTriangles)
      this.updateAmbientOcclusionScale(this.modelBounds)
      if (this.cameraFraming.phase === 'initial-load') {
        this.frameCamera(false).catch(reportRejection)
      }
      this.invalidateBaseRender()
      this.requestImplicitSelection()
      const isCurrentModel = () => isCurrent() && this.implicitModel === model
      const presented = []
      const timer = this.host.firstFrame
      const started = timer?.peek()?.started
      const waitForFrame = async (detail) => {
        if (!(await model.firstDraw.promise) || !isCurrentModel()) return false
        // Let the current mesh finish drawing and reach a browser paint
        // before scheduling more extraction work on the same device.
        await gpu.device.queue.onSubmittedWorkDone()
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        if (!isCurrentModel()) return false
        presented.push(detail)
        this.container.dataset.implicitMeshFrames = presented.join(',')
        const timing = timer?.peek()
        if (detail !== 32 && timer && timing?.mode === 'implicit' && timing.started === started) {
          timer.value = {
            ...timing,
            meshRefinements: [
              ...(timing.meshRefinements ?? []),
              { detail, elapsedMs: performance.now() - timing.started },
            ],
          }
        }
        return true
      }
      if (!(await waitForFrame(32))) return
      const background = this.beginBackgroundNativePreview(field)
      try {
        for (const detail of passes) {
          if (meshPass) meshPass.value = detail
          const refinedMesh = await buildMesh(gpu.device, packed, 'gpu', detail, false, {
            isCurrent: isCurrentModel, signal, parallel: true, smooth: true, createMaterial,
            detailFor: detailFor(detail),
          })
          const {model: refined} = refinedMesh
          if (!isCurrentModel()) {
            disposeObject3D(refined)
            return
          }
          const previous = model.root
          gpu.scene.remove(previous)
          gpu.scene.add(refined)
          refined.updateMatrixWorld(true)
          model.root = refined
          model.firstDraw = Promise.withResolvers<boolean>()
          this.container.dataset.implicitMeshDetail = String(detail)
          this.container.dataset.implicitMeshGeometryBytes = String(refinedMesh.geometryBytes)
          this.container.dataset.implicitDrawnTriangles = String(refinedMesh.drawnTriangles)
          if (this.implicitBodySelectionToken || model.omittedBodyIds?.size) this.rebuildSelectionTargets()
          disposeObject3D(previous)
          this.invalidateBaseRender()
          if (!(await waitForFrame(detail))) return
        }
        model.progressive = 'complete'
      } catch (error) {
        if (!isCurrentModel()) return
        model.progressive = 'failed'
        this.container.dataset.implicitMeshRefinement = 'failed'
        console.warn('Mesh preview refinement failed', error)
      }
      if (isCurrentModel()) void this.presentBackgroundNativePreview(field, background)
    }).catch((error) => {
      if (!isCurrent()) return
      this.implicitNotice?.remove()
      this.showImplicitNotice('Mesh preview could not be built')
      console.error(error)
    }).finally(() => {
      unsubscribe?.()
      if (meshPass && isCurrent()) meshPass.value = null
    })`
            )
        }
      },
      configureServer(server) {
        server.middlewares.use('/demo', (_req, res) => {
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(`<!doctype html><title>Implicit CAD demo</title><body style="font:16px system-ui;padding:5vw">Opening the implicit modeling project…<script type=module>
      try {
        const files=${JSON.stringify(files).replaceAll('<', '\\u003c')}
        const root=await navigator.storage.getDirectory()
        const documents=await root.getDirectoryHandle('documents',{create:true})
        const name="Implicit CAD Demo - Gallery"
        const folder=await documents.getDirectoryHandle(name,{create:true})
        async function create(dir,file,text) {
          try {await dir.getFileHandle(file);return} catch(e){if(e.name!=='NotFoundError') throw e}
          const stream=await (await dir.getFileHandle(file,{create:true})).createWritable()
          await stream.write(text);await stream.close()
        }
        await create(root,'settings.toml',${JSON.stringify('[settings.modeling]\nuse_local_renderer = true\nenable_ssao = false\ncamera_projection = "orthographic"\n[settings.app.appearance]\ntheme = "light"\n[settings.plugins]\nzookeeper = false\ncloud-sync = false\n')})
        for(const [file,text] of files){
          const parts=file.split('/'),base=parts.pop()
          let parent=folder
          for(const p of parts)parent=await parent.getDirectoryHandle(p,{create:true})
          await create(parent,base,text)
        }
        location.replace('/local/'+encodeURIComponent('/documents/'+name))
      }catch(e){document.body.textContent=e.message}
      </script>`)
        })
      },
    },
  ],
  envDir: 'target/desktop-timing-build/env',
  cacheDir: `node_modules/.vite-desktop-timing-${port}`,
  optimizeDeps: {
    include: [
      '@lezer/lr',
      'vite-plugin-node-polyfills/shims/buffer',
      'vite-plugin-node-polyfills/shims/process',
    ],
  },
  server: {
    host: '127.0.0.1',
    port,
    strictPort: true,
    hmr: false,
    watch: null,
  },
})
await server.listen()
server.printUrls()
console.log(`Open ${origin}/demo`, files.length, 'KCL files')
