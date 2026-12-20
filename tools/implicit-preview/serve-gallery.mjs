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
  VITE_ZOO_IMPLICIT_SELECTION: mode === 'implicit' ? '1' : '0',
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
        if (id.endsWith('/localRenderer/LocalRenderer.ts')) {
          return code
            .replace(
              "new URLSearchParams(window.location.search).get('implicitSection') === '1'",
              "window.location.port === '15289'"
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
