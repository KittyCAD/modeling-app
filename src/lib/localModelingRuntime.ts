import { Wllama } from '@wllama/wllama'
import wasmUrl from '@wllama/wllama/esm/wasm/wllama.wasm?url'
import adapterUrl from '@src/lib/models/local-kcl-lora.gguf?url'
import systemPrompt from '@src/lib/localKclEditPrompt.txt?raw'
import { localKclReadinessSignal } from '@src/lib/localKclReadiness'

const modelUrl =
  'https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/resolve/f86cb2c1fa58255f8052cc32aeede1b7482d4361/qwen2.5-coder-1.5b-instruct-q4_k_m.gguf'

const outputSchema = {
  type: 'object',
  properties: { append: { type: 'string' } },
  required: ['append'],
  additionalProperties: false,
}

let modelPromise: Promise<Wllama> | undefined
let downloadPercent: number | undefined
const progressListeners = new Set<(percent: number | undefined) => void>()

function reportProgress(percent: number | undefined) {
  downloadPercent = percent
  localKclReadinessSignal.value = {
    status: 'loading',
    ...(percent === undefined ? {} : { progress: percent }),
  }
  for (const listener of progressListeners) listener(percent)
}

function loadModel(): Promise<Wllama> {
  if (!modelPromise) {
    const model = new Wllama(
      { default: wasmUrl },
      { suppressNativeLog: true, allowOffline: true }
    )
    reportProgress(0)
    modelPromise = fetch(adapterUrl)
      .then((response) => {
        if (!response.ok)
          return Promise.reject(new Error('Could not load the KCL adapter.'))
        return response.blob()
      })
      .then((blob) =>
        model.loadModelFromUrl(modelUrl, {
          n_gpu_layers: 0,
          n_ctx: 4096,
          useCache: true,
          lora_adapters: [{ blob }],
          progressCallback: ({ loaded, total }) => {
            if (total > 0) reportProgress(Math.round((loaded / total) * 100))
          },
        })
      )
      .then(() => {
        reportProgress(undefined)
        localKclReadinessSignal.value = { status: 'ready' }
        return model
      })
      .catch(async (error: unknown) => {
        modelPromise = undefined
        reportProgress(undefined)
        localKclReadinessSignal.value = {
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

export async function preloadLocalKclModel(): Promise<void> {
  await loadModel()
}

export async function generateLocalKclEdit(
  input: { code: string; selection: string; prompt: string },
  signal?: AbortSignal,
  onProgress?: (percent: number | undefined) => void
): Promise<string> {
  if (onProgress) {
    progressListeners.add(onProgress)
    onProgress(downloadPercent)
  }
  try {
    const model = await loadModel()
    signal?.throwIfAborted()
    const response = await model.createChatCompletion({
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: `CURRENT KCL:\n${input.code}\n\nSELECTION:\n${input.selection}\n\nREQUEST:\n${input.prompt}`,
        },
      ],
      temperature: 0,
      max_tokens: 180,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'kcl_edit', schema: outputSchema, strict: true },
      },
      abortSignal: signal,
    })
    return response.choices[0]?.message.content ?? ''
  } finally {
    if (onProgress) progressListeners.delete(onProgress)
  }
}
