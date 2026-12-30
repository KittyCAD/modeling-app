import type { KclManager } from '@src/lang/KclManager'
import {
  createModelingCodemodActor,
  type ModelingCodemod,
} from '@src/lang/modifyAst/modelingCodemod'
import { modelingCommandCodemods } from '@src/lib/commandBarConfigs/modelingCommandCodemods'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import type RustContext from '@src/lib/rustContext'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { ModelingMachineEvent } from '@src/machines/modelingMachine'

type Name = keyof typeof modelingCommandCodemods
type Request<K extends Name = Name> = {
  [P in K]: { type: P; data?: ModelingCommandSchema[P] }
}[K]

const definitions: { [K in Name]: ModelingCodemod<ModelingCommandSchema[K]> } =
  modelingCommandCodemods

/** The file route still queries actor.can() and sends command events directly.
 * Keep its busy state and failure handling until that route owns an Area.
 */
export const legacyCodemodTransitions = Object.fromEntries(
  Object.keys(definitions).map((name) => [name, 'Applying legacy codemod'])
)

function isRequest(
  event: ModelingMachineEvent
): event is Extract<ModelingMachineEvent, { type: Name }> {
  return Object.hasOwn(definitions, event.type)
}

interface Resources {
  kclManager: KclManager
  rustContext: RustContext
  wasmInstance: ModuleType
}

function run<K extends Name>(event: Request<K>, resources: Resources) {
  return createModelingCodemodActor<ModelingCommandSchema[K]>(
    definitions[event.type]
  )({
    input: { ...resources, data: event.data },
  })
}

export function applyLegacyCodemod({
  input,
}: {
  input: Resources & { event: ModelingMachineEvent }
}) {
  const { event, ...resources } = input
  if (!isRequest(event))
    return Promise.reject(new Error('Unknown modeling command.'))
  return run(event, resources)
}
