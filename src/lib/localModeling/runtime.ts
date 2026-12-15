import { Wllama } from '@wllama/wllama'
import wasmUrl from '@wllama/wllama/esm/wasm/wllama.wasm?url'
import localModel from '@root/local-modeling-model.json'
import { localModelingReadinessSignal } from '@src/lib/localModeling/readiness'

const bundledModelUrl = `zoo-mini-model://bundled/${localModel.filename}`

const commandSchema = {
  type: 'object',
  properties: {
    command: {
      type: 'string',
      enum: ['Fillet', 'Shell', 'Extrude', 'Appearance', 'unsupported'],
    },
  },
  required: ['command'],
  additionalProperties: false,
}

const parameterSchema = {
  type: 'object',
  properties: {
    argument: {
      type: 'string',
      enum: ['radius', 'thickness', 'length', 'color'],
    },
    value: { type: 'string' },
    scope: { type: 'string', enum: ['selected', 'model'] },
  },
  required: ['argument', 'value', 'scope'],
  additionalProperties: false,
}

const commandPrompt = `Classify a short CAD modeling request into exactly one native command. Fillet rounds edges with a radius. Shell hollows a body with wall thickness. Extrude pulls a sketch or profile into a solid. Appearance changes a solid's color. Return unsupported for every other operation, questions, or text without an action. Do not treat similar operations as interchangeable. Examples:
"Round selected edges by 3 mm" -> Fillet
"Hollow this part with 4 mm walls" -> Shell
"Pull this profile 5 cm" -> Extrude
"Change the colour of this model to green" -> Appearance
"Paint this solid #00ff00" -> Appearance
"Bevel this edge 2 mm" -> unsupported
"Drill a 2 mm hole" -> unsupported
"Move this part 2 mm" -> unsupported
"What is a 2 mm fillet?" -> unsupported
"2 mm" -> unsupported
Classify intent only; never invent a dimension or choose geometry. Reply using the required JSON schema.`

const parameterPrompt = `Fill the native CAD command's argument from the user's text. Return JSON with argument, value, and scope. Copy the exact explicit length and unit or color from the request; do not invent or change it. Fillet uses radius, Shell uses thickness, Extrude uses length, Appearance uses color. Scope is "model" only when the command is Appearance and the request says "model"; otherwise scope is "selected". Examples:
COMMAND: Fillet; REQUEST: Round these edges by 2 mm -> {"argument":"radius","value":"2 mm","scope":"selected"}
COMMAND: Shell; REQUEST: Hollow this body with 3mm walls -> {"argument":"thickness","value":"3mm","scope":"selected"}
COMMAND: Extrude; REQUEST: Pull this profile 5 cm -> {"argument":"length","value":"5 cm","scope":"selected"}
COMMAND: Appearance; REQUEST: Change the colour of this model to green -> {"argument":"color","value":"green","scope":"model"}
COMMAND: Appearance; REQUEST: Paint this solid blue -> {"argument":"color","value":"blue","scope":"selected"}
Never choose geometry IDs or write KCL. Reply using the required JSON schema.`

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

function loadModel(): Promise<Wllama> {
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
  await loadModel()
}

export async function prepareLocalModelingIntent(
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
    const classification = await model.createChatCompletion({
      messages: [
        { role: 'system', content: commandPrompt },
        { role: 'user', content: input },
      ],
      temperature: 0,
      max_tokens: 32,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'command', schema: commandSchema, strict: true },
      },
      abortSignal: signal,
    })
    const commandText = classification.choices[0]?.message.content ?? ''
    let command: unknown
    try {
      command = JSON.parse(commandText)
    } catch {
      return ''
    }
    if (
      !command ||
      typeof command !== 'object' ||
      Object.keys(command).length !== 1 ||
      !('command' in command) ||
      typeof command.command !== 'string'
    )
      return ''
    if (command.command === 'unsupported') return commandText
    if (!['Fillet', 'Shell', 'Extrude', 'Appearance'].includes(command.command))
      return ''
    signal?.throwIfAborted()
    const parameters = await model.createChatCompletion({
      messages: [
        { role: 'system', content: parameterPrompt },
        {
          role: 'user',
          content: `COMMAND: ${command.command}; REQUEST: ${input}`,
        },
      ],
      temperature: 0,
      max_tokens: 72,
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'parameters',
          schema: parameterSchema,
          strict: true,
        },
      },
      abortSignal: signal,
    })
    const parameterText = parameters.choices[0]?.message.content ?? ''
    let parsedParameters: unknown
    try {
      parsedParameters = JSON.parse(parameterText)
    } catch {
      return ''
    }
    if (
      !parsedParameters ||
      typeof parsedParameters !== 'object' ||
      Object.keys(parsedParameters).length !== 3 ||
      !('argument' in parsedParameters) ||
      !('value' in parsedParameters) ||
      !('scope' in parsedParameters)
    )
      return ''
    return JSON.stringify({
      command: command.command,
      argument: parsedParameters.argument,
      value: parsedParameters.value,
      scope: parsedParameters.scope,
    })
  } finally {
    if (onProgress) progressListeners.delete(onProgress)
  }
}
