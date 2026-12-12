import { Wllama } from '@wllama/wllama'
import wasmUrl from '@wllama/wllama/esm/wasm/wllama.wasm?url'
import adapterUrl from '../src/lib/models/local-kcl-lora.gguf?url'
import system from '../src/lib/localKclEditPrompt.txt?raw'

const modelUrl =
  'https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/resolve/f86cb2c1fa58255f8052cc32aeede1b7482d4361/qwen2.5-coder-1.5b-instruct-q4_k_m.gguf'
const model = new Wllama(
  { default: wasmUrl },
  { suppressNativeLog: true, allowOffline: true }
)
let loaded
window.runProbe = async ({ code, prompt, selection, useSchema = true }) => {
  loaded ??= fetch(adapterUrl)
    .then((response) => response.blob())
    .then((blob) =>
      model.loadModelFromUrl(modelUrl, {
        n_gpu_layers: 0,
        n_ctx: 4096,
        useCache: true,
        lora_adapters: [{ blob }],
      })
    )
  await loaded
  const messages = [
    { role: 'system', content: system },
    {
      role: 'user',
      content: `CURRENT KCL:\n${code}\n\nSELECTION:\n${selection}\n\nREQUEST:\n${prompt}`,
    },
  ]
  const response = await model.createChatCompletion({
    messages,
    temperature: 0,
    max_tokens: 180,
    ...(useSchema
      ? {
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: 'kcl_patch',
              schema: {
                type: 'object',
                properties: {
                  append: { type: 'string' },
                },
                required: ['append'],
                additionalProperties: false,
              },
              strict: true,
            },
          },
        }
      : {}),
  })
  return { text: response.choices[0]?.message.content, usage: response.usage }
}
