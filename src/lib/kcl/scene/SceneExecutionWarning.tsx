import { posix } from '@chainner/node-path'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import { KCLError } from '@src/lang/errors'
import { sourceRangeContains } from '@src/lang/sourceRange'
import type { Program } from '@src/lang/wasm'
import { isStepFile } from '@src/lib/fileExtensions'
import { SceneWarning } from '@src/lib/kcl/scene/SceneWarning'

export function SceneExecutionWarning({
  error,
  program,
  onShowCode,
}: {
  error: Error | string
  program: Node<Program> | null
  onShowCode: () => void
}) {
  const path =
    error instanceof KCLError ? failedBrepImportPath(program, error) : undefined
  const details =
    error instanceof KCLError
      ? error.msg
      : typeof error === 'string'
        ? error
        : error.message

  return (
    <SceneWarning
      title={
        path
          ? "Zoo couldn't import this STEP as B-rep"
          : "The scene couldn't update"
      }
      details={details}
      action={{ label: 'Show in Code', onClick: onShowCode }}
    >
      {path ? (
        <>
          <strong className="break-words">{posix.basename(path)}</strong> is
          missing from the scene. Zoo's B-rep importer works best with simple
          shapes. For a visual reference, use{' '}
          <code className="font-mono text-xs">
            @(targetRepresentation = mesh)
          </code>{' '}
          on the import.
        </>
      ) : (
        'Check the error in Code to see what stopped the model from updating.'
      )}
    </SceneWarning>
  )
}

function failedBrepImportPath(program: Node<Program> | null, error: KCLError) {
  const { kind, sourceRange } = error
  if (kind !== 'engine' && kind !== 'engine_internal') return
  if (sourceRange[0] === sourceRange[1]) return

  const statement = program?.body.find(
    (item) =>
      item.type === 'ImportStatement' &&
      sourceRangeContains([item.start, item.end, item.moduleId], sourceRange)
  )
  if (
    statement?.type !== 'ImportStatement' ||
    statement.path.type !== 'Foreign' ||
    !isStepFile(statement.path.path)
  )
    return

  const representation = statement.outerAttrs
    ?.flatMap((attr) => attr.properties ?? [])
    .find((property) => property.key.name === 'targetRepresentation')?.value
  if (representation?.type === 'Name' && representation.name.name === 'mesh')
    return

  return statement.path.path
}
