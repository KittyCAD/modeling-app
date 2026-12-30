import type { GeometryCommand } from '@src/lib/kcl/modeling/commands'
import type { CodemodInteraction } from '@src/lang/modifyAst/modelingCodemod'
import {
  createModelingCodemodActor,
  type ModelingCodemod,
} from '@src/lang/modifyAst/modelingCodemod'
import { modelingCommandCodemods } from '@src/lib/commandBarConfigs/modelingCommandCodemods'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import type RustContext from '@src/lib/rustContext'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

type Name = keyof typeof modelingCommandCodemods
type Request<K extends Name = Name> = {
  [P in K]: { type: P; data?: ModelingCommandSchema[P] }
}[K]

const definitions: { [K in Name]: ModelingCodemod<ModelingCommandSchema[K]> } =
  modelingCommandCodemods

export function isLegacyCodemod(type: string): type is Name {
  return Object.hasOwn(definitions, type)
}

interface Resources {
  kclManager: CodemodInteraction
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
  input: Resources & { event: GeometryCommand }
}) {
  const { event, ...resources } = input
  return run(event, resources)
}
