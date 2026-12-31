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

function reportProgress(owner: ModelRuntime, percent: number | undefined) {
  if (runtime !== owner) return
  localModelingReadinessSignal.value = {
    status: 'loading',
    ...(percent === undefined ? {} : { progress: percent }),
  }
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
      const configuredPath =
        import.meta.env.VITE_LOCAL_MODEL_ASSET_PATH ||
        (import.meta.env.VERCEL_ENV === 'preview' ? '/mini-models' : undefined)
      if (
        configuredPath &&
        (!configuredPath.startsWith('/') || configuredPath.startsWith('//'))
      ) {
        return Promise.reject(
          new Error('The mini model asset path must be same-origin')
        )
      }
      if (!configuredPath && import.meta.env.MODE === 'production') {
        return Promise.reject(
          new Error('The production mini model asset path is not configured')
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
        localModelingReadinessSignal.value = { status: 'ready' }
        return model
      })
      .catch(async (error: unknown) => {
        if (runtime === owner) {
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

async function loadModelForRequest(signal?: AbortSignal): Promise<Wllama> {
  signal?.throwIfAborted()
  const loading = loadLocalModelingModel()
  if (!signal) return loading
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort)
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    void loading.then(
      (model) => {
        signal.removeEventListener('abort', onAbort)
        resolve(model)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      }
    )
    if (signal.aborted) onAbort()
  })
}

export async function withLocalModelingModel<T>(
  run: (model: Wllama, signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  const model = await loadModelForRequest(signal)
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
  localModelingReadinessSignal.value = { status: 'idle' }
  owner.abort.abort()
  try {
    await owner.promise
  } catch {
    return
  }
  await owner.inference
  await owner.model.exit()
}
