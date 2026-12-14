import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { KCLError } from '@src/lang/errors'
import { sourceRangeContains } from '@src/lang/sourceRange'
import type { ArtifactGraph, Program, SourceRange } from '@src/lang/wasm'
import { getEXTNoPeriod, isStepFile } from '@src/lib/fileExtensions'

function foreignImportAt(program: Node<Program> | null, range: SourceRange) {
  if (range[0] === range[1]) return
  const statement = program?.body.find(
    (item) =>
      item.type === 'ImportStatement' &&
      sourceRangeContains([item.start, item.end, item.moduleId], range)
  )
  if (
    statement?.type !== 'ImportStatement' ||
    statement.path.type !== 'Foreign'
  )
    return

  const representation = statement.outerAttrs
    ?.flatMap((attr) => attr.properties ?? [])
    .find((property) => property.key.name === 'targetRepresentation')?.value
  return {
    path: statement.path.path,
    mesh:
      representation?.type === 'Name' && representation.name.name === 'mesh',
  }
}

export function failedBrepImportPath(
  program: Node<Program> | null,
  error: Pick<KCLError, 'kind' | 'sourceRange'>
) {
  if (error.kind !== 'engine' && error.kind !== 'engine_internal') return
  const imported = foreignImportAt(program, error.sourceRange)
  if (imported && isStepFile(imported.path) && !imported.mesh) {
    return imported.path
  }
}

const meshExtensions = new Set([
  'fbx',
  'fbxb',
  'glb',
  'gltf',
  'obj',
  'ply',
  'stl',
])

export function visibleMeshImportPath(
  program: Node<Program> | null,
  artifacts: ArtifactGraph,
  hidden: Record<string, boolean>
) {
  if (!program) return
  for (const artifact of artifacts.values()) {
    if (
      artifact.type !== 'importedGeometry' ||
      artifact.consumed ||
      hidden[artifact.id]
    )
      continue
    const imported = foreignImportAt(program, artifact.codeRef.range)
    if (
      imported &&
      (imported.mesh ||
        meshExtensions.has(getEXTNoPeriod(imported.path)?.toLowerCase() ?? ''))
    ) {
      return imported.path
    }
  }
}
