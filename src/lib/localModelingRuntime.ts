import { Wllama } from '@wllama/wllama'
import wasmUrl from '@wllama/wllama/esm/wasm/wllama.wasm?url'

const modelUrl =
  'https://huggingface.co/bartowski/Qwen2.5-0.5B-Instruct-GGUF/resolve/41ba88dbac95fed2528c92514c131d73eb5a174b/Qwen2.5-0.5B-Instruct-Q4_K_M.gguf'

const outputSchema = {
  type: 'object',
  properties: {
    command: {
      type: 'string',
      enum: ['Fillet', 'Shell', 'Extrude', 'unsupported'],
    },
  },
  required: ['command'],
  additionalProperties: false,
}

const systemPrompt = `Classify a short CAD modeling request into exactly one native command. Fillet rounds edges with a radius. Shell hollows a body with wall thickness. Extrude pulls a sketch or profile into a solid. Return unsupported for every other operation, questions, or text without an action. Do not treat similar operations as interchangeable. Examples:
"Round selected edges by 3 mm" -> Fillet
"Hollow this part with 4 mm walls" -> Shell
"Pull this profile 5 cm" -> Extrude
"Bevel this edge 2 mm" -> unsupported
"Drill a 2 mm hole" -> unsupported
"Move this part 2 mm" -> unsupported
"What is a 2 mm fillet?" -> unsupported
"2 mm" -> unsupported
Classify intent only; never invent a dimension or choose geometry. Reply using the required JSON schema.`

let modelPromise: Promise<Wllama> | undefined
let downloadPercent: number | undefined
const progressListeners = new Set<(percent: number | undefined) => void>()

function reportProgress(percent: number | undefined) {
  downloadPercent = percent
  for (const listener of progressListeners) listener(percent)
}

function loadModel(): Promise<Wllama> {
  if (!modelPromise) {
    const model = new Wllama(
      { default: wasmUrl },
      { suppressNativeLog: true, allowOffline: true }
    )
    reportProgress(0)
    modelPromise = model
      .loadModelFromUrl(modelUrl, {
        n_gpu_layers: 0,
        n_ctx: 1024,
        useCache: true,
        progressCallback: ({ loaded, total }) => {
          if (total > 0) reportProgress(Math.round((loaded / total) * 100))
        },
      })
      .then(() => {
        reportProgress(undefined)
        return model
      })
      .catch(async (error: unknown) => {
        modelPromise = undefined
        reportProgress(undefined)
        await model.exit()
        return Promise.reject(error)
      })
  }
  return modelPromise
}

export async function classifyLocalModelingIntent(
  input: string,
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
        { role: 'user', content: input },
      ],
      temperature: 0,
      max_tokens: 32,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'command', schema: outputSchema, strict: true },
      },
      abortSignal: signal,
    })
    return response.choices[0]?.message.content ?? ''
  } finally {
    if (onProgress) progressListeners.delete(onProgress)
  }
}
