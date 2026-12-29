import { Wllama } from '@wllama/wllama'
import wasmUrl from '@wllama/wllama/esm/wasm/wllama.wasm?url'
import localModel from '@root/local-modeling-model.json'
import { localModelingReadinessSignal } from '@src/lib/localModeling/readiness'
import {
  possibleLocalModelingCommands,
  type LocalModelingCommand,
} from '@src/lib/localModeling/command'

const bundledModelUrl = `zoo-mini-model://bundled/${localModel.filename}`

function commandSchema(input: string) {
  return {
    type: 'object',
    properties: {
      command: {
        type: 'string',
        enum: possibleLocalModelingCommands(input),
      },
    },
    required: ['command'],
    additionalProperties: false,
  }
}

const parameterArguments: Record<LocalModelingCommand, string[]> = {
  Fillet: ['radius'],
  Shell: ['thickness'],
  Extrude: ['length'],
  Appearance: ['color', 'backfaceColor', 'metalness', 'roughness', 'opacity'],
  Chamfer: ['length'],
  'Offset plane': ['offset'],
  Translate: ['x', 'y', 'z'],
  Rotate: ['angle'],
  Scale: ['factor'],
  'parameter.edit': ['value'],
}

function parameterSchema(command: LocalModelingCommand, input: string) {
  const extra =
    command === 'Rotate'
      ? { axis: { type: 'string', enum: ['X', 'Y', 'Z'] } }
      : command === 'parameter.edit'
        ? { targetName: { type: 'string' } }
        : {}
  return {
    type: 'object',
    properties: {
      argument: { type: 'string', enum: parameterArguments[command] },
      value: { type: 'string' },
      scope: {
        type: 'string',
        enum:
          command === 'parameter.edit'
            ? ['named']
            : command === 'Appearance'
              ? [/\bmodel\b/i.test(input) ? 'model' : 'selected']
              : ['selected'],
      },
      ...extra,
    },
    required: ['argument', 'value', 'scope', ...Object.keys(extra)],
    additionalProperties: false,
  }
}

const commandPrompt = `Choose exactly one native CAD command for the user's requested operation. The target type matters:
- Edges/corners: Fillet rounds to a radius; Chamfer bevels to a length.
- A solid/body: Shell hollows it; Translate moves it along an axis; Rotate turns it around an axis; Scale resizes it; Appearance sets color or material.
- A sketch/profile/region: Extrude adds 3D depth, whether the user says extrude, pull, push, raise, project, or give depth. Never Translate, Offset plane, or Scale a sketch/profile/region in this task.
- A plane or planar face: Offset plane creates a parallel construction plane.
- An exact named numeric variable such as blockHeight or gearCount: parameter.edit changes its value. This is not Scale or Extrude.
Examples:
"Smooth the corners with a 3 mm radius" -> Fillet
"Bevel these edges by 2 mm" -> Chamfer
"Hollow this part with 4 mm walls" -> Shell
"Pull this profile 5 cm" -> Extrude
"Give the selected sketch 3 inches of depth" -> Extrude
"Offset this plane by 10 mm" -> Offset plane
"Shift the selected solid 2 cm along Y" -> Translate
"Rotate this body 30 degrees around Z" -> Rotate
"Scale this body by 1.2" -> Scale
"Set backface color of this body to blue" -> Appearance
"Change blockHeight to 25 mm" -> parameter.edit
"Drill a 2 mm hole" -> unsupported
"Move this part 2 mm" -> unsupported
Return unsupported for other operations, questions, vague targets, or multi-step work. Never invent geometry. Reply using the required JSON schema.`

const parameterPrompts: Record<LocalModelingCommand, string> = {
  Fillet:
    'For Fillet, copy the explicit radius length to value. Use argument "radius" and scope "selected". Example: Round these edges by 2 mm -> {"argument":"radius","value":"2 mm","scope":"selected"}.',
  Shell:
    'For Shell, copy the explicit wall thickness to value. Use argument "thickness" and scope "selected". Example: Hollow this body with 3mm walls -> {"argument":"thickness","value":"3mm","scope":"selected"}.',
  Extrude:
    'For Extrude, copy the explicit sketch/profile depth to value. Use argument "length" and scope "selected". Example: Pull this profile 5 cm -> {"argument":"length","value":"5 cm","scope":"selected"}.',
  Chamfer:
    'For Chamfer, copy the explicit bevel length to value. Use argument "length" and scope "selected". Example: Bevel these edges by 2 mm -> {"argument":"length","value":"2 mm","scope":"selected"}.',
  'Offset plane':
    'For Offset plane, copy the signed offset length to value. Use argument "offset" and scope "selected". Example: Offset this plane by -10 mm -> {"argument":"offset","value":"-10 mm","scope":"selected"}.',
  Translate:
    'For Translate, use argument x, y, or z matching the axis explicitly named after "along". Copy the signed distance to value. Scope is "selected". Examples: Move this body 5 mm along X -> {"argument":"x","value":"5 mm","scope":"selected"}; Shift this solid 2 cm along Y -> {"argument":"y","value":"2 cm","scope":"selected"}.',
  Rotate:
    'For Rotate, use argument "angle", copy the signed degree angle to value, and copy the axis after "around" into axis as X, Y, or Z. Scope is "selected". Example: Rotate this body 30 degrees around Z -> {"argument":"angle","value":"30deg","scope":"selected","axis":"Z"}.',
  Scale:
    'For Scale, use argument "factor", copy the positive unitless multiplier to value, and scope "selected". Example: Scale this body by 1.2 -> {"argument":"factor","value":"1.2","scope":"selected"}.',
  Appearance:
    'For Appearance, argument is color, backfaceColor, metalness, roughness, or opacity, whichever the request names. Use color for a plain color request; backfaceColor only if the word backface appears. Copy the color or percentage to value. Scope is "model" only for a whole model color request that says model. For this/body/part/solid, scope is "selected". Examples: Change the colour of this model to green -> {"argument":"color","value":"green","scope":"model"}; Make the selected body blue -> {"argument":"color","value":"blue","scope":"selected"}; Set metalness of this part to 75% -> {"argument":"metalness","value":"75%","scope":"selected"}; Set backface color of this body to blue -> {"argument":"backfaceColor","value":"blue","scope":"selected"}.',
  'parameter.edit':
    'For parameter.edit, argument is "value", value is the explicit number and unit, scope is "named", targetName is the exact case-sensitive variable name copied from the request. Example: Change blockHeight to 25 mm -> {"argument":"value","value":"25 mm","scope":"named","targetName":"blockHeight"}.',
}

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
        {
          role: 'user',
          content: `REQUEST: ${input}\nChoose one: ${possibleLocalModelingCommands(input).join(', ')}.`,
        },
      ],
      temperature: 0,
      max_tokens: 32,
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'command',
          schema: commandSchema(input),
          strict: true,
        },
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
    if (!Object.hasOwn(parameterArguments, command.command)) return ''
    const commandName = command.command as LocalModelingCommand
    signal?.throwIfAborted()
    const parameters = await model.createChatCompletion({
      messages: [
        { role: 'system', content: parameterPrompts[commandName] },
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
          schema: parameterSchema(commandName, input),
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
      Object.keys(parsedParameters).length !==
        (commandName === 'Rotate' || commandName === 'parameter.edit'
          ? 4
          : 3) ||
      !('argument' in parsedParameters) ||
      !('value' in parsedParameters) ||
      !('scope' in parsedParameters) ||
      (commandName === 'Rotate' && !('axis' in parsedParameters)) ||
      (commandName === 'parameter.edit' && !('targetName' in parsedParameters))
    )
      return ''
    return JSON.stringify({
      command: command.command,
      argument: parsedParameters.argument,
      value: parsedParameters.value,
      scope: parsedParameters.scope,
      ...(commandName === 'Rotate' && 'axis' in parsedParameters
        ? { axis: parsedParameters.axis }
        : {}),
      ...(commandName === 'parameter.edit' && 'targetName' in parsedParameters
        ? { targetName: parsedParameters.targetName }
        : {}),
    })
  } finally {
    if (onProgress) progressListeners.delete(onProgress)
  }
}
