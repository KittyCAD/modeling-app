import { createServer } from 'vite'
import { readFile } from 'node:fs/promises'
process.env.VITE_ZOO_API_BASE_URL = 'http://localhost:5173/preview-api'
process.env.VITE_WASM_BASE_URL = 'http://localhost:5173/'
const server = await createServer({
  server: {
    host: 'localhost',
    port: 5173,
    strictPort: true,
    proxy: {
      '/preview-api': {
        target: 'https://api.dev.zoo.dev',
        changeOrigin: true,
        rewrite: (s) => s.replace(/^\/preview-api/, ''),
        bypass(req, res) {
          if (req.method === 'GET') return
          res.writeHead(405)
          res.end()
          return false
        },
      },
    },
  },
  plugins: [
    {
      name: 'ifc-local-preview',
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          const path = req.url?.split('?')[0]
          try {
            if (path === '/local-ifc-example.kcl') {
              res.setHeader('Content-Type', 'text/plain')
              res.end(
                await readFile(new URL('../utility-skid.kcl', import.meta.url))
              )
              return
            }
            if (path === '/open-skid') {
              res.setHeader('Content-Type', 'text/html')
              res.end(
                '<!doctype html><title>Water conditioning skid</title><main>Opening the utility skid in Zoo...</main><script type="module" src="/local-ifc-launch.js"></script>'
              )
              return
            }
            if (
              path === '/local-ifc-launch.js' ||
              path === '/local-ifc-tabs.js'
            ) {
              res.setHeader('Content-Type', 'text/javascript')
              res.end(
                await readFile(
                  new URL(
                    path.endsWith('tabs.js') ? './tabs.mjs' : './launch.mjs',
                    import.meta.url
                  )
                )
              )
              return
            }
            next()
          } catch (e) {
            next(e)
          }
        })
      },
      transformIndexHtml() {
        return [
          {
            tag: 'script',
            attrs: { type: 'module', src: '/local-ifc-tabs.js' },
            injectTo: 'body',
          },
        ]
      },
    },
  ],
})
await server.listen()
server.printUrls()
