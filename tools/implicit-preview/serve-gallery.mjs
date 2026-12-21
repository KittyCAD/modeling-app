import { gallery } from './gallery.mjs'
import { createServer } from 'vite'
const files = gallery()
const port = 15289,
  engine = 18289,
  mode = 'implicit'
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
  VITE_ZOO_IMPLICIT_SELECTION: '0',
})
const server = await createServer({
  open: false,
  plugins: [
    {
      name: 'local-demo',
      enforce: 'pre',
      // File navigation drops the developer query flag. Keep section controls on this origin.
      transform(code, id) {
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
        if (id.endsWith('/localRenderer/LocalRenderer.ts')) {
          return code
            .replace(
              "import { meshFromPackedFieldScene } from '@src/clientSideScene/localRenderer/implicit/field'",
              "import { buildMesh } from '/tools/implicit-preview/mesh-comparison-browser.js'"
            )
            .replace(
              "new URLSearchParams(window.location.search).get('implicitSection') === '1'",
              'false'
            )
            .replace(
              '    const model = this.implicitModel\n    if (!model) return\n    const { token, firstDraw } = model',
              '    const model = this.implicitModel\n    if (model) { model.selectionSettled.resolve(); return }\n    if (!model) return\n    const { token, firstDraw } = model'
            )
            .replace(
              /    const root = meshFromPackedFieldScene\([\s\S]*?\n    this\.requestImplicitSelection\(\)/,
              `    const isCurrent = () => !this.disposed && this.gpu === gpu && this.appliedImplicitField === field
    const packed = field.field
    delete this.container.dataset.implicitMeshDetail
    delete this.container.dataset.implicitMeshFrames
    this.showImplicitNotice('Building mesh preview…')
    const hasTubes = packed.bodies.some(body => (body.prototype ?? body).wallThickness)
    const transparent = new Set(packed.bodies.filter(body => body.material?.opacity < 1).map(body => body.prototype ?? body))
    const isWheel = new URLSearchParams(location.search).get('file')?.startsWith('01 Wheel/')
    // A coarse grid can miss an annulus completely. Keep the pitch
    // smaller than the wall even on the first pass, only for thin sweeps.
    const detailFor = (detail) => (source) => {
      const {low, high, wallThickness} = source
      const span = Math.max(...high.map((v,i) => v - low[i]))
      if (hasTubes && wallThickness) {
        const samples = detail === 32 ? 1.15 : detail === 64 ? 1.5 : 2
        return Math.min(256, Math.max(Math.min(64, detail), Math.ceil(samples * span / wallThickness)))
      }
      if (hasTubes && transparent.has(source)) return Math.min(detail, 128)
      return detail === 32 || span > 200 ? detail : 64
    }
    void buildMesh(gpu.device, packed, 'gpu', 32, false, { isCurrent, detailFor: detailFor(32) }).then(async ({model: root}) => {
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
        root,
        firstDraw: Promise.withResolvers<boolean>(),
        selectionSettled: Promise.withResolvers<void>(),
      }
      this.implicitModel = model
      this.container.dataset.implicitMeshDetail = '32'
      this.updateAmbientOcclusionScale(this.modelBounds)
      if (this.cameraFraming.phase === 'initial-load') {
        this.frameCamera(false).catch(reportRejection)
      }
      this.invalidateBaseRender()
      const isCurrentModel = () => isCurrent() && this.implicitModel === model
      const presented = []
      const waitForFrame = async (detail) => {
        if (!(await model.firstDraw.promise) || !isCurrentModel()) return false
        // Let the current mesh finish drawing and reach a browser paint
        // before scheduling more extraction work on the same device.
        await gpu.device.queue.onSubmittedWorkDone()
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        if (!isCurrentModel()) return false
        presented.push(detail)
        this.container.dataset.implicitMeshFrames = presented.join(',')
        return true
      }
      try {
        if (!(await waitForFrame(32))) return
        for (const detail of isWheel || hasTubes ? [64, 256] : [64]) {
          const {model: refined} = await buildMesh(gpu.device, packed, 'gpu', 64, false, {
            isCurrent: isCurrentModel, smooth: true,
            detailFor: detailFor(detail),
          })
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
          disposeObject3D(previous)
          this.invalidateBaseRender()
          if (!(await waitForFrame(detail))) return
        }
      } catch (error) {
        if (isCurrentModel()) console.warn('Mesh preview refinement failed', error)
      }
    }).catch((error) => {
      if (!isCurrent()) return
      this.implicitNotice?.remove()
      this.showImplicitNotice('Mesh preview could not be built')
      console.error(error)
    })`
            )
            .replace(
              /await this\.resetCamera\(\);?\s*\}\s*finally\s*\{/,
              `const shot = initial && this.implicitModel && location.pathname.includes('Implicit%20CAD%20Demo') && ({
          '04-gear-rack.kcl': [0,6,-2.5, 16,60,151],
          '09-chamfer-start.kcl': [36,21,17, 29,29,6],
          '10-chamfer-boss.kcl': [36,21,17, 10,31,10],
          '12-cone-cylinder.kcl': [0,2,14, 17,-33,18],
          '13-stopped-fillet.kcl': [0,0,5, 14,30,26],
          '14-three-edge-corner.kcl': [0,0,10, 32,38,32],
        })[new URLSearchParams(location.search).get('file')?.split('/').pop()]
        if (shot) {
          const [x,y,z,dx,dy,dz] = shot
          await controls.lookAt({center:{x,y,z},vantage:{x:x+dx,y:y+dy,z:z+dz},up:{x:0,y:0,z:1}})
        } else await this.resetCamera()
      } finally {`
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
        location.replace('/local/'+encodeURIComponent('/documents/'+name)+'?implicitSection=1')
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
console.log('Open http://127.0.0.1:15289/demo', files.length, 'KCL files')
