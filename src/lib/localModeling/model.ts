import { Wllama } from '@wllama/wllama'
import wasmUrl from '@wllama/wllama/esm/wasm/wllama.wasm?url'
import localModel from '@root/local-modeling-model.json'
import { localModelingReadinessSignal } from '@src/lib/localModeling/readiness'

const bundledModelUrl = `zoo-mini-model://bundled/${localModel.filename}`

let modelPromise: Promise<Wllama> | undefined
let downloadPercent: number | undefined
const progressListeners = new Set<(percent: number | undefined) => void>()

function reportProgress(percent: number | undefined) {
  downloadPercent = percent
  localModelingReadinessSignal.value = {
    status: 'loading',
    ...(percent === undefined ? {} : { progress: percent }),
  }
  for (const listener of progressListeners) listener(percent)
}

export function subscribeModelProgress(
  listener: (percent: number | undefined) => void
): () => void {
  progressListeners.add(listener)
  listener(downloadPercent)
  return () => progressListeners.delete(listener)
}

export function loadLocalModelingModel(): Promise<Wllama> {
  if (!modelPromise) {
    const model = new Wllama(
      { default: wasmUrl },
      { suppressNativeLog: true, allowOffline: true }
    )
    reportProgress(0)
    const params = { n_gpu_layers: 0, n_ctx: 1024 }
    modelPromise = (async () => {
      if (window.electron) {
        const response = await fetch(bundledModelUrl).catch(
          (error: unknown) => {
            if (import.meta.env.MODE !== 'development')
              return Promise.reject(error)
            return undefined
          }
        )
        if (response?.ok) {
          await model.loadModel([await response.blob()], params)
          return
        }
        if (import.meta.env.MODE !== 'development') {
          return Promise.reject(
            new Error('The installed mini model is missing')
          )
        }
      }
      await model.loadModelFromUrl(localModel.url, {
        ...params,
        useCache: true,
        progressCallback: ({ loaded, total }) => {
          if (total > 0) reportProgress(Math.round((loaded / total) * 100))
        },
      })
    })()
      .then(() => {
        downloadPercent = undefined
        localModelingReadinessSignal.value = { status: 'ready' }
        return model
      })
      .catch(async (error: unknown) => {
        modelPromise = undefined
        downloadPercent = undefined
        localModelingReadinessSignal.value = {
          status: 'error',
          reason:
            error instanceof Error
              ? error.message
              : 'The mini model could not load.',
        }
        await model.exit()
        return Promise.reject(error)
      })
  }
  return modelPromise
}

export async function preloadLocalModelingModel(): Promise<void> {
  await loadLocalModelingModel()
}
