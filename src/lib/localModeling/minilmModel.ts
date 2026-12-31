import { Tokenizer } from '@huggingface/tokenizers'
import * as ort from 'onnxruntime-web'
import onnxModuleUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url'
import onnxWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import localModel from '@root/local-modeling-minilm.json'
import { supported as developmentExamples } from '@src/lib/localModeling/corpus'
import { localModelingReadinessSignal } from '@src/lib/localModeling/readiness'

const examples = developmentExamples.map(
  ([prompt, command]) => [prompt, command] as const
)

type LoadedMiniLM = {
  embed: (sentences: string[]) => Promise<Float32Array>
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

function modelUrl(filePath: string): string {
  return window.electron
    ? `zoo-mini-model://bundled/${localModel.repo}/${filePath}`
    : `https://huggingface.co/${localModel.repo}/resolve/${localModel.revision}/${filePath}`
}

async function fetchModelFile(filePath: string): Promise<Response> {
  const response = await fetch(modelUrl(filePath))
  if (!response.ok)
    return Promise.reject(
      new Error(`Unable to load MiniLM ${filePath}: HTTP ${response.status}`)
    )
  return response
}

async function fetchModelWeights(): Promise<Uint8Array> {
  const filePath = 'onnx/model_quantized.onnx'
  const response = await fetchModelFile(filePath)
  const size = localModel.files.find(
    (file) => file.path === filePath
  )?.sizeBytes
  if (!size || !response.body)
    return new Uint8Array(await response.arrayBuffer())

  const data = new Uint8Array(size)
  const reader = response.body.getReader()
  let offset = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (offset + value.length > size)
      return Promise.reject(
        new Error('The MiniLM model exceeds its pinned size')
      )
    data.set(value, offset)
    offset += value.length
    reportProgress(Math.round((offset / size) * 100))
  }
  if (offset !== size)
    return Promise.reject(new Error('The MiniLM model is incomplete'))
  return data
}

function createEmbedder(session: ort.InferenceSession, tokenizer: Tokenizer) {
  return async (sentences: string[]): Promise<Float32Array> => {
    if (sentences.length === 0) return new Float32Array()
    const encoded = sentences.map((sentence) => tokenizer.encode(sentence))
    const sequenceLength = Math.max(...encoded.map((item) => item.ids.length))
    if (sequenceLength > 512)
      return Promise.reject(
        new Error('The MiniLM request exceeds its context window')
      )
    const shape: [number, number] = [sentences.length, sequenceLength]
    const count = shape[0] * shape[1]
    const inputIds = new BigInt64Array(count)
    const attentionMask = new BigInt64Array(count)
    for (let row = 0; row < encoded.length; row++) {
      for (let column = 0; column < encoded[row].ids.length; column++) {
        const index = row * sequenceLength + column
        inputIds[index] = BigInt(encoded[row].ids[column])
        attentionMask[index] = 1n
      }
    }
    const output = await session.run({
      input_ids: new ort.Tensor('int64', inputIds, shape),
      attention_mask: new ort.Tensor('int64', attentionMask, shape),
      token_type_ids: new ort.Tensor('int64', new BigInt64Array(count), shape),
    })
    const hidden = output.last_hidden_state
    if (!hidden || hidden.dims.length !== 3 || hidden.dims[2] !== 384)
      return Promise.reject(
        new Error('The MiniLM model returned an unexpected embedding')
      )
    const values = hidden.data as Float32Array
    const vectors = new Float32Array(sentences.length * 384)
    for (let row = 0; row < sentences.length; row++) {
      let norm = 0
      const tokenCount = encoded[row].ids.length
      for (let dimension = 0; dimension < 384; dimension++) {
        let sum = 0
        for (let token = 0; token < tokenCount; token++) {
          sum += values[(row * sequenceLength + token) * 384 + dimension]
        }
        const mean = sum / tokenCount
        vectors[row * 384 + dimension] = mean
        norm += mean * mean
      }
      const scale = Math.sqrt(norm)
      if (scale > 0) {
        for (let dimension = 0; dimension < 384; dimension++)
          vectors[row * 384 + dimension] /= scale
      }
    }
    return vectors
  }
}

export function loadMiniLM(): Promise<LoadedMiniLM> {
  if (!modelPromise) {
    reportProgress(undefined)
    ort.env.wasm.wasmPaths = {
      mjs: new URL(onnxModuleUrl, import.meta.url).href,
      wasm: new URL(onnxWasmUrl, import.meta.url).href,
    }
    ort.env.wasm.numThreads = 1
    modelPromise = Promise.all([
      fetchModelFile('tokenizer.json').then((response) => response.json()),
      fetchModelFile('tokenizer_config.json').then((response) =>
        response.json()
      ),
      fetchModelWeights(),
    ])
      .then(async ([tokenizerJson, tokenizerConfig, weights]) => {
        const tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig)
        const session = await ort.InferenceSession.create(weights, {
          executionProviders: ['wasm'],
        })
        const embed = createEmbedder(session, tokenizer)
        const vectors = await embed(examples.map(([prompt]) => prompt))
        loadPercent = undefined
        localModelingReadinessSignal.value = { status: 'ready' }
        return { embed, examples, vectors }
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
