import type { modelingCommandCodemods } from '@src/lib/commandBarConfigs/modelingCommandCodemods'
import { codeSelection, codemodSelections } from '@src/lib/kcl/tools/focus'
import { sourceRangeToUtf16 } from '@src/lang/errors'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import {
  prepareModelingCodemodAst,
  type ModelingCodemod,
  type CodemodModel,
  normalizeFocusPath,
} from '@src/lang/modifyAst/modelingCodemodDefinition'
import { parse, recast, resultIsOk, type Program } from '@src/lang/wasm'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import type { EditorTool, Refactoring } from '@src/lib/editors/tools/tools'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

/** The scene lends one execution's geometry and mock execution capability. */
interface GeometryModel {
  readonly areaId: symbol
  readonly editorId: symbol
  readonly execution: CodemodModel
  readonly ast: Node<Program>
  readonly wasmInstance: ModuleType
  check: (ast: Node<Program>) => Promise<Error | undefined>
  current: () => boolean
}

type Commands = typeof modelingCommandCodemods
/** Keep the dialog name paired with its own argument type across the untyped extension boundary. */
type Submission = {
  [K in keyof ModelingCommandSchema]: {
    type: K
    data?: ModelingCommandSchema[K]
  }
}[keyof ModelingCommandSchema]

export class GeometryRequest {
  constructor(
    readonly command: Submission,
    readonly model: GeometryModel
  ) {}
}

export function geometryToolId(name: string) {
  return 'kcl.geometry.' + name
}

export function geometryTool<Name extends keyof Commands>(name: Name) {
  function accepts(value: unknown): value is GeometryRequest & {
    command: { type: Name; data: ModelingCommandSchema[Name] }
  } {
    return (
      value instanceof GeometryRequest &&
      value.command.type === name &&
      value.command.data !== undefined
    )
  }
  const tool: EditorTool = {
    id: geometryToolId(name),
    title: name,
    area: 'kcl.modeling',
    needsExecution: true,
    selectionSource: 'input',
    refactoring: 'kcl.refactor.' + name,
    collect(snapshot, input) {
      if (!accepts(input)) return new Error('Missing input for ' + name)
      const { model } = input
      if (
        model.areaId !== snapshot.areaId ||
        model.editorId !== snapshot.editorId ||
        model.execution.code !== snapshot.source ||
        !model.current()
      )
        return new Error('The selected geometry is no longer current.')
      return input
    },
  }
  const refactoring: Refactoring = {
    id: tool.refactoring,
    async plan(snapshot, input) {
      if (!accepts(input)) return new Error('Missing input for ' + name)
      const {
        command: { data: args },
        model,
      } = input
      // Registry discovery runs before the generated command definitions are available.
      const { modelingCommandCodemods } = await import(
        '@src/lib/commandBarConfigs/modelingCommandCodemods'
      )
      snapshot.signal.throwIfAborted()
      if (!model.current()) return new Error('The model changed before ' + name)
      const definitions: {
        [K in keyof Commands]: ModelingCodemod<ModelingCommandSchema[K]>
      } = modelingCommandCodemods
      const codemod = definitions[name]
      const { wasmInstance } = model
      const ast = prepareModelingCodemodAst({
        codemod,
        commandArgs: args,
        source: { ast: model.ast, code: snapshot.source },
        experimentalFeaturesAllowed:
          model.execution.fileSettings.experimentalFeatures?.type === 'Allow',
        wasmInstance,
      })
      if (ast instanceof Error) return ast
      const result = await codemod.run({
        args,
        ast,
        model: model.execution,
        wasmInstance,
      })
      if (result instanceof Error) return result
      snapshot.signal.throwIfAborted()
      if (!model.current())
        return new Error('The model changed before checking ' + name)
      const error = await model.check(result.modifiedAst)
      if (error) return error
      snapshot.signal.throwIfAborted()
      if (!model.current())
        return new Error('The model changed while checking ' + name)
      const source = recast(result.modifiedAst, wasmInstance)
      if (source instanceof Error) return source
      const parsed = parse(source, wasmInstance)
      if (parsed instanceof Error) return parsed
      if (!resultIsOk(parsed))
        return new Error('Unable to parse the proposed edit.')
      const paths = normalizeFocusPath(codemod, result, args)
      if (!paths?.length) return source
      const selections = codemodSelections(parsed.program, paths, wasmInstance)
      if (selections instanceof Error) return selections
      if (!selections?.graphSelections.length) return source
      for (const { codeRef } of selections.graphSelections) {
        if (codeRef) codeRef.range = sourceRangeToUtf16(codeRef.range, source)
      }
      return { source, selection: codeSelection(selections, source.length) }
    },
  }
  return { name, tool, refactoring }
}
