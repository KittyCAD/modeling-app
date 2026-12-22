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
    if (root.row || !root.getChildren || next === definitions.length) {
      const item = root.row?.item
      if (item && 'sourceRange' in item) insertBefore(item.sourceRange[0])
      result.push(root)
      continue
    }

    // Only parameter groups can span a definition. Keep other branches lazy.
    const parameters = root.getChildren()
    let from = 0
    function flush(end: number) {
      if (end === from) return
      const children = parameters.slice(from, end)
      // Match MIN_VARIABLE_GROUP in feature_tree.rs.
      if (children.length < 5) result.push(...children)
      else
        result.push({
          key: `${root.key}-${from}`,
          childCount: children.length,
          getChildren: () => children,
        })
      from = end
    }
    parameters.forEach((parameter, index) => {
      const item = parameter.row?.item
      if (
        item?.type === 'VariableDeclaration' &&
        definitions[next]?.sourceRange[0] < item.sourceRange[0]
      ) {
        flush(index)
        insertBefore(item.sourceRange[0])
      }
    })
    flush(parameters.length)
  }
  insertBefore(Infinity)
  return result
}
