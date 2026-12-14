import { posix } from '@chainner/node-path'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import { KCLError } from '@src/lang/errors'
import type { Program } from '@src/lang/wasm'
import { SceneWarning } from '@src/lib/kcl/scene/SceneWarning'
import { failedBrepImportPath } from '@src/lib/kcl/scene/importWarnings'

export function SceneExecutionWarning({
  error,
  program,
  localRendering,
  onShowCode,
}: {
  error: Error | string
  program: Node<Program> | null
  localRendering: boolean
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
          shapes. For a visual reference, set{' '}
          <code className="font-mono text-xs">targetRepresentation = mesh</code>
          {localRendering ? ' and use streaming.' : '.'}
        </>
      ) : (
        'Check the error in Code to see what stopped the model from updating.'
      )}
    </SceneWarning>
  )
}
