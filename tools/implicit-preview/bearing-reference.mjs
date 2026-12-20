// The KCL execution reserves module 0 for the entrypoint.
const ROOT_MODULE_ID = 0

const sameRange = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2]

function sweptSourceId(id, graph) {
  const path = graph.get(id)
  if (path?.type !== 'path' || !path.sweepId) return id
  const sweep = graph.get(path.sweepId)
  return sweep?.type === 'sweep' && sweep.pathId === id ? sweep.id : id
}

function operationSourceId(operation) {
  const arg = operation.unlabeledArg?.value
  const solid =
    arg?.type === 'Array' && arg.value.length === 1 ? arg.value[0] : arg
  return solid?.type === 'Solid' ? solid.value.artifactId : undefined
}

// Whole-module import artifacts identify the parent import. Recover the
// executing call from its module's operations and its one evaluated solid.
export function getImportedPatternCopySource(
  bodyId,
  { artifactGraph, filenames, operations }
) {
  const patterns = [...artifactGraph.values()].filter(
    (artifact) => artifact.type === 'pattern'
  )
  const containing = patterns.filter(({ copyIds }) => copyIds.includes(bodyId))
  if (containing.length !== 1) return
  const [pattern] = containing
  const index = pattern.copyIds.indexOf(bodyId)
  if (
    pattern.subType !== 'circular' ||
    pattern.copyIds.lastIndexOf(bodyId) !== index ||
    pattern.codeRef.range[2] !== ROOT_MODULE_ID
  )
    return

  const imports = (operations.map[ROOT_MODULE_ID] ?? []).filter(
    (operation) =>
      operation.type === 'ModuleInstance' &&
      !operation.glob &&
      sameRange(operation.sourceRange, pattern.codeRef.range)
  )
  if (imports.length !== 1) return
  const { moduleId } = imports[0]
  const modulePath = filenames[moduleId]
  if (moduleId === ROOT_MODULE_ID || modulePath?.type !== 'Local') return

  const sourceId = sweptSourceId(pattern.sourceId, artifactGraph)
  // Repeated uses of the same stock can alter the resulting array indices.
  if (
    patterns.some(
      (other) =>
        other !== pattern &&
        other.subType === pattern.subType &&
        sameRange(other.codeRef.range, pattern.codeRef.range) &&
        sweptSourceId(other.sourceId, artifactGraph) === sourceId
    )
  )
    return

  const calls = (operations.map[moduleId] ?? []).filter(
    (operation) =>
      operation.type === 'StdLibCall' && operation.name === 'patternCircular3d'
  )
  const matched = calls.filter((operation) => {
    const source = operationSourceId(operation)
    const { instances, useOriginal } = operation.labeledArgs
    return (
      !operation.isError &&
      operation.sourceRange[2] === moduleId &&
      operation.sourceRange[0] < operation.sourceRange[1] &&
      (!useOriginal ||
        (useOriginal.value.type === 'Bool' && !useOriginal.value.value)) &&
      instances?.value.type === 'Number' &&
      instances.value.value === pattern.copyIds.length + 1 &&
      source !== undefined &&
      sweptSourceId(source, artifactGraph) === sourceId
    )
  })
  if (matched.length !== 1) return
  const [call] = matched
  if (
    calls.some(
      (other) =>
        other !== call && sameRange(other.sourceRange, call.sourceRange)
    )
  )
    return
  return {
    bodyId,
    pattern,
    index: index + 1,
    path: modulePath.value,
    range: call.sourceRange,
  }
}

// A terminal pattern call makes its array the declaration's value.
export function getImportedPatternCopyBinding(ast, { range: [start, end] }) {
  const candidates = ast.body.flatMap((item) => {
    if (item.type !== 'VariableDeclaration') return []
    const { id, init } = item.declaration
    const call = init.type === 'PipeExpression' ? init.body.at(-1) : init
    if (
      call?.type === 'CallExpressionKw' &&
      call.callee.name.name === 'patternCircular3d' &&
      call.start === start &&
      call.end === end
    )
      return [id.name]
    return []
  })
  return candidates.length === 1 ? candidates[0] : undefined
}
