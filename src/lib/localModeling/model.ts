import { signal, type ReadonlySignal } from '@preact/signals-core'
import localModel from '@root/local-modeling-model.json'
import type { LocalModelingReadiness } from '@src/lib/localModeling/readiness'
import type { Wllama } from '@wllama/wllama'
import wasmUrl from '@wllama/wllama/esm/wasm/wllama.wasm?url'
import compatWasmUrl from '@wllama/wllama-compat/wasm/wllama.wasm?url'

const bundledModelUrl = `zoo-mini-model://bundled/${localModel.filename}`

type ModelSession = {
  model?: Wllama
  abort: AbortController
  promise: Promise<Wllama>
  inference: Promise<void>
}

export function createLocalModelingModel() {
  const readiness = signal<LocalModelingReadiness>({ status: 'idle' })
  let session: ModelSession | undefined

  function reportProgress(owner: ModelSession, percent: number | undefined) {
    if (session !== owner) {
      return
    }
    readiness.value = {
      status: 'loading',
      ...(percent === undefined ? {} : { progress: percent }),
    }
  }

  function load(): Promise<Wllama> {
    if (!session) {
      const owner: ModelSession = {
        abort: new AbortController(),
        promise: Promise.resolve(undefined as unknown as Wllama),
        inference: Promise.resolve(),
      }
      session = owner
      reportProgress(owner, 0)
      owner.promise = (async () => {
        const { Wllama } = await import('@wllama/wllama')
        owner.abort.signal.throwIfAborted()
        const model = new Wllama(
          { default: wasmUrl },
          { suppressNativeLog: true, allowOffline: true }
        )
        model.setCompat({ wasm: compatWasmUrl })
        owner.model = model
        const params = { n_gpu_layers: 0, n_ctx: 1024 }
        if (window.electron) {
          const response = await fetch(bundledModelUrl, {
            signal: owner.abort.signal,
          }).catch((error: unknown) => {
            if (
              owner.abort.signal.aborted ||
              import.meta.env.MODE !== 'development'
            ) {
              return Promise.reject(error)
            }
            return undefined
          })
          if (response?.ok) {
            await model.loadModel([await response.blob()], params)
            return model
          }
          if (import.meta.env.MODE !== 'development') {
            return Promise.reject(
              new Error('The installed mini model is missing')
            )
          }
        }
        const configuredPath =
          import.meta.env.VITE_LOCAL_MODEL_ASSET_PATH ||
          (import.meta.env.VERCEL_ENV === 'preview'
            ? '/mini-models'
            : undefined)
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
            if (total > 0) {
              reportProgress(owner, Math.round((loaded / total) * 100))
            }
          },
        })
        return model
      })()
        .then(async (model) => {
          owner.abort.signal.throwIfAborted()
          reportProgress(owner, undefined)
          const { warmLocalModelingEngine } = await import(
            '@src/lib/localModeling/runtime'
          )
          await warmLocalModelingEngine(model, owner.abort.signal)
          owner.abort.signal.throwIfAborted()
          if (session === owner) {
            readiness.value = { status: 'ready' }
          }
          return model
        })
        .catch(async (error: unknown) => {
          if (session === owner) {
            readiness.value = {
              status: 'error',
              reason:
                error instanceof Error
                  ? error.message
                  : 'The mini model could not load.',
            }
          }
          try {
            await owner.model?.exit()
          } finally {
            if (session === owner) {
              session = undefined
            }
          }
          return Promise.reject(error)
        })
    }
    return session.promise
  }

  async function preload(): Promise<void> {
    await load()
  }

  async function loadForRequest(requestSignal?: AbortSignal): Promise<Wllama> {
    requestSignal?.throwIfAborted()
    const loading = load()
    if (!requestSignal) {
      return loading
    }
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        requestSignal.removeEventListener('abort', onAbort)
        reject(
          requestSignal.reason ?? new DOMException('Aborted', 'AbortError')
        )
      }
      requestSignal.addEventListener('abort', onAbort, { once: true })
      void loading.then(
        (model) => {
          requestSignal.removeEventListener('abort', onAbort)
          resolve(model)
        },
        (error) => {
          requestSignal.removeEventListener('abort', onAbort)
          reject(error)
        }
      )
      if (requestSignal.aborted) {
        onAbort()
      }
    })
  }

  async function withModel<T>(
    run: (model: Wllama, signal: AbortSignal) => Promise<T>,
    requestSignal?: AbortSignal
  ): Promise<T> {
    const model = await loadForRequest(requestSignal)
    const owner = session
    if (!owner || owner.model !== model) {
      return Promise.reject(
        new Error('The mini model session ended before inference started.')
      )
    }

    const activeSignal = requestSignal
      ? AbortSignal.any([requestSignal, owner.abort.signal])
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
          reject(
            activeSignal.reason ?? new DOMException('Aborted', 'AbortError')
          )
        if (activeSignal.aborted) {
          return onAbort()
        }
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

  async function dispose(): Promise<void> {
    const owner = session
    if (!owner) {
      readiness.value = { status: 'idle' }
      return
    }
    session = undefined
    readiness.value = { status: 'idle' }
    owner.abort.abort()
    try {
      await owner.promise
    } catch {
      return
    }
    await owner.inference
    await owner.model?.exit()
  }

  const publicReadiness: ReadonlySignal<LocalModelingReadiness> = readiness
  return {
    readiness: publicReadiness,
    preload,
    withModel,
    dispose,
  }
}

export type LocalModelingModel = ReturnType<typeof createLocalModelingModel>
