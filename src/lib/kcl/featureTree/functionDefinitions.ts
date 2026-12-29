import type { Program, SourceRange } from '@src/lang/wasm'
import type { RowNode } from '@src/lib/kcl/featureTree/rows'

export type FunctionDefinition = {
  type: 'FunctionDefinition'
  name: string
  sourceRange: SourceRange
}

// Calls come from execution, but a function can be defined without ever running.
function functionDefinitions(program?: Program | null): FunctionDefinition[] {
  const definitions: FunctionDefinition[] = []
  for (const statement of program?.body ?? []) {
    if (
      statement.type !== 'VariableDeclaration' ||
      statement.declaration.init.type !== 'FunctionExpression'
    )
      continue

    const hidden = statement.outerAttrs?.some((attribute) =>
      attribute.properties?.some(
        ({ key, value }) =>
          key.name === 'feature_tree' &&
          value.type === 'Literal' &&
          value.value === false
      )
    )
    if (!hidden) {
      definitions.push({
        type: 'FunctionDefinition',
        name: statement.declaration.id.name,
        sourceRange: [statement.start, statement.end, statement.moduleId],
      })
    }
  }
  return definitions
}

export function withFunctionDefinitions(
  roots: RowNode[],
  program?: Program | null
) {
  const definitions = functionDefinitions(program)
  if (!definitions.length) return roots
  const starts = Uint32Array.from(
    definitions,
    (definition) => definition.sourceRange[0]
  )
  const result: RowNode[] = []
  let next = 0
  function insertBefore(start: number) {
    while (
      next < definitions.length &&
      definitions[next].sourceRange[0] < start
    ) {
      const definition = definitions[next++]
      result.push({
        key: `definition-${definition.sourceRange[0]}`,
        definition,
        childCount: 0,
      })
    }
  }
  for (const root of roots) {
    if (!root.parameterRuns || next === definitions.length) {
      const item = root.row?.item
      if (item && 'sourceRange' in item) insertBefore(item.sourceRange[0])
      result.push(root)
      continue
    }

    for (const run of root.parameterRuns(starts.subarray(next))) {
      insertBefore(run.start)
      result.push(...run.rows)
    }
  }
  insertBefore(Infinity)
  return result
}
