import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createLocalKeeperTool } from './keeper-local-tool.mjs'
import { startScreenshotWorker } from './keeper-native-worker.mjs'
import { startWorker } from './worker.mjs'

const defaultEngineCwd = fileURLToPath(
  new URL('../../../engine/', import.meta.url)
)
const supportedViews = new Set(['top', 'front', 'right', 'isometric'])

/** Start one local Keeper execution arm. Renderer startup follows the first image request. */
export async function startLocalEngineKeeper({
  engineCwd = defaultEngineCwd,
  engine = resolve(engineCwd, 'target/release/examples/implicit'),
  renderer = resolve(
    engineCwd,
    'tools/implicit-screenshot/target/release/implicit-screenshot'
  ),
  shader = fileURLToPath(
    new URL(
      '../../src/clientSideScene/localRenderer/implicit/march.wgsl',
      import.meta.url
    )
  ),
  mode = 'native',
  adapter = 'hardware',
  size = 512,
  frame,
} = {}) {
  if (!['native', 'hybrid', 'field'].includes(mode))
    throw new Error('Invalid local execution mode')
  const startup = {}
  let closing
  let renderWorker
  let evaluator
  let worker
  const executable = resolve(engine)
  // Native shader and renderer assets are relative to the Engine checkout.
  const engineProcess = { cwd: engineCwd }

  if (mode === 'field') {
    worker = await startWorker(executable, engineProcess)
    startup.preview = { processAndHandshakeMs: worker.startupMs }
    evaluator = createLocalKeeperTool({
      mode,
      frame,
      worker,
      async render({ revision, views, bounds, padding, payload }) {
        if (closing) throw new Error('Local Engine tool is closed')
        renderWorker ??= startScreenshotWorker(
          renderer,
          (address) => [
            '--worker',
            address,
            '--shader',
            shader,
            '--adapter',
            adapter,
          ],
          'jpg'
        ).catch((error) => {
          renderWorker = undefined
          throw error
        })
        const render = await renderWorker
        startup.renderer ??= {
          processAndHandshakeMs: render.startupMs,
          ...render.ready,
        }
        return render.run(
          { revision, views, bounds, padding, size },
          Buffer.from(payload, 'base64')
        )
      },
    })
  } else {
    worker = await startScreenshotWorker(
      executable,
      (address) => ['--native-screenshot-worker', address],
      'png',
      engineProcess
    )
    startup[mode] = { processAndHandshakeMs: worker.startupMs, ...worker.ready }
    evaluator = createLocalKeeperTool({
      mode,
      frame,
      worker: {
        async run({ revision, source, views, bounds, padding }) {
          const { images, ...response } = await worker.run({
            mode,
            revision,
            source,
            views,
            bounds,
            padding,
            size,
          })
          if (
            response.mode !== mode ||
            !Number.isSafeInteger(response.nativeSolids)
          )
            throw new Error(
              'Incorrect native execution mode or construction count'
            )
          return {
            ...response,
            payload: {
              revision,
              images: images.map((image, index) => ({
                ...image,
                frame: response.timings?.views?.[index]?.frame,
              })),
            },
          }
        },
      },
      render: ({ payload }) => payload,
    })
  }

  return {
    startup,
    execute(request) {
      if (closing) throw new Error('Local Engine tool is closed')
      // An unknown enum value would terminate the persistent Rust worker.
      const { snapshotViews: views = [] } = request
      if (
        !Array.isArray(views) ||
        views.some((view) => !supportedViews.has(view)) ||
        new Set(views).size !== views.length
      )
        return Promise.reject(new Error('Expected distinct supported named views'))
      return evaluator(request)
    },
    close() {
      closing ??= Promise.all([
        worker.close(),
        renderWorker?.then(
          (render) => render.close(),
          () => undefined
        ),
      ]).then(() => undefined)
      return closing
    },
  }
}
