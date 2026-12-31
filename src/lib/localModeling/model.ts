import { Wllama } from '@wllama/wllama'
import wasmUrl from '@wllama/wllama/esm/wasm/wllama.wasm?url'
import localModel from '@root/local-modeling-model.json'
import { localModelingReadinessSignal } from '@src/lib/localModeling/readiness'

const bundledModelUrl = `zoo-mini-model://bundled/${localModel.filename}`

type ModelRuntime = {
  model: Wllama
  abort: AbortController
  promise: Promise<Wllama>
  inference: Promise<void>
}

let runtime: ModelRuntime | undefined
let downloadPercent: number | undefined
const progressListeners = new Set<(percent: number | undefined) => void>()

function reportProgress(owner: ModelRuntime, percent: number | undefined) {
  if (runtime !== owner) return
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
  if (!runtime) {
    const model = new Wllama(
      { default: wasmUrl },
      { suppressNativeLog: true, allowOffline: true }
    )
    const owner: ModelRuntime = {
      model,
      abort: new AbortController(),
      promise: Promise.resolve(model),
      inference: Promise.resolve(),
    }
    runtime = owner
    reportProgress(owner, 0)
    const params = { n_gpu_layers: 0, n_ctx: 1024 }
    owner.promise = (async () => {
      if (window.electron) {
        const response = await fetch(bundledModelUrl, {
          signal: owner.abort.signal,
        }).catch((error: unknown) => {
          if (
            owner.abort.signal.aborted ||
            import.meta.env.MODE !== 'development'
          )
            return Promise.reject(error)
          return undefined
        })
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
      const configuredPath = import.meta.env.VITE_LOCAL_MODEL_ASSET_PATH
      if (
        configuredPath &&
        (!configuredPath.startsWith('/') || configuredPath.startsWith('//'))
      ) {
        return Promise.reject(
          new Error('The mini model asset path must be same-origin')
        )
      }
      const modelUrl = configuredPath
        ? `${configuredPath.replace(/\/+$/, '')}/${localModel.sha256}/${localModel.filename}`
        : localModel.url
      await model.loadModelFromUrl(modelUrl, {
        ...params,
        useCache: true,
        signal: owner.abort.signal,
        progressCallback: ({ loaded, total }) => {
          if (total > 0)
            reportProgress(owner, Math.round((loaded / total) * 100))
        },
      })
    })()
      .then(() => {
        owner.abort.signal.throwIfAborted()
        downloadPercent = undefined
        localModelingReadinessSignal.value = { status: 'ready' }
        return model
      })
      .catch(async (error: unknown) => {
        if (runtime === owner) {
          downloadPercent = undefined
          localModelingReadinessSignal.value = {
            status: 'error',
            reason:
              error instanceof Error
                ? error.message
                : 'The mini model could not load.',
          }
        }
        try {
          await model.exit()
        } finally {
          if (runtime === owner) runtime = undefined
        }
        return Promise.reject(error)
      })
  }
  return runtime.promise
}

export async function preloadLocalModelingModel(): Promise<void> {
  await loadLocalModelingModel()
}

export async function withLocalModelingModel<T>(
  run: (model: Wllama, signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  const model = await loadLocalModelingModel()
  const owner = runtime
  if (!owner || owner.model !== model) {
    return Promise.reject(
      new Error('The mini model session ended before inference started.')
    )
  }

  const activeSignal = signal
    ? AbortSignal.any([signal, owner.abort.signal])
    : owner.abort.signal
  const previous = owner.inference
  let release: () => void = () => undefined
  const finished = new Promise<void>((resolve) => {
    release = resolve
  })
  owner.inference = previous.then(() => finished)

  try {
    await new Promise<void>((resolve, reject) => {
      const onAbort = () =>
        reject(activeSignal.reason ?? new DOMException('Aborted', 'AbortError'))
      if (activeSignal.aborted) return onAbort()
      activeSignal.addEventListener('abort', onAbort, { once: true })
      void previous.then(resolve, reject).finally(() => {
        activeSignal.removeEventListener('abort', onAbort)
      })
    })
    activeSignal.throwIfAborted()
    return await run(model, activeSignal)
  } finally {
    release()
  }
}

export async function disposeLocalModelingModel(): Promise<void> {
  const owner = runtime
  if (!owner) return
  runtime = undefined
  downloadPercent = undefined
  localModelingReadinessSignal.value = { status: 'idle' }
  for (const listener of progressListeners) listener(undefined)
  owner.abort.abort()
  try {
    await owner.promise
  } catch {
    return
  }
  await owner.inference
  await owner.model.exit()
}
