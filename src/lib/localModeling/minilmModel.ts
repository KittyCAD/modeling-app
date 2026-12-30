import { env, pipeline } from '@huggingface/transformers'
import onnxModuleUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url'
import onnxWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import localModel from '@root/local-modeling-minilm.json'
import examples from '@src/lib/localModeling/minilmExamples.json'
import { localModelingReadinessSignal } from '@src/lib/localModeling/readiness'

type LoadedMiniLM = {
  embed: Awaited<ReturnType<typeof pipeline<'feature-extraction'>>>
  examples: readonly (readonly [string, string])[]
  vectors: Float32Array
}

let modelPromise: Promise<LoadedMiniLM> | undefined
let loadPercent: number | undefined
const progressListeners = new Set<(percent: number | undefined) => void>()

function reportProgress(percent: number | undefined) {
  loadPercent = percent
  localModelingReadinessSignal.value = {
    status: 'loading',
    ...(percent === undefined ? {} : { progress: percent }),
  }
  for (const listener of progressListeners) listener(percent)
}

export function subscribeMiniLMProgress(
  listener: (percent: number | undefined) => void
): () => void {
  progressListeners.add(listener)
  listener(loadPercent)
  return () => progressListeners.delete(listener)
}

export function loadMiniLM(): Promise<LoadedMiniLM> {
  if (!modelPromise) {
    reportProgress(undefined)
    const wasm = env.backends.onnx.wasm
    if (!wasm) {
      const reason = 'The ONNX WebAssembly backend is unavailable'
      localModelingReadinessSignal.value = { status: 'error', reason }
      return Promise.reject(new Error(reason))
    }
    wasm.wasmPaths = {
      mjs: new URL(onnxModuleUrl, import.meta.url).href,
      wasm: new URL(onnxWasmUrl, import.meta.url).href,
    }
    wasm.numThreads = 1
    if (window.electron) {
      env.allowRemoteModels = false
      env.allowLocalModels = true
      env.localModelPath = 'zoo-mini-model://bundled/'
    }
    modelPromise = pipeline('feature-extraction', localModel.repo, {
      device: 'wasm',
      dtype: 'q8',
      revision: localModel.revision,
      progress_callback: (progress) => {
        if (
          progress.status === 'progress' &&
          typeof progress.progress === 'number'
        )
          reportProgress(Math.round(progress.progress))
      },
    })
      .then(async (embed) => {
        const exampleVectors = await embed(
          examples.map(([prompt]) => prompt),
          { pooling: 'mean', normalize: true }
        )
        const vectors = Float32Array.from(exampleVectors.data as Float32Array)
        loadPercent = undefined
        localModelingReadinessSignal.value = { status: 'ready' }
        return {
          embed,
          examples: examples as [string, string][],
          vectors,
        }
      })
      .catch((error: unknown) => {
        modelPromise = undefined
        loadPercent = undefined
        localModelingReadinessSignal.value = {
          status: 'error',
          reason:
            error instanceof Error
              ? error.message
              : 'The mini model could not load.',
        }
        return Promise.reject(error)
      })
  }
  return modelPromise
}

export async function preloadMiniLM(): Promise<void> {
  await loadMiniLM()
}
