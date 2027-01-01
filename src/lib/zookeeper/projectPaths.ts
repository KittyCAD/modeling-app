import { projectFilePathParts } from '@src/lib/pathUtils'

// Reference geometry travels with the prompt. Only editable sources can be
// changed by a text patch, even if a tool echoes a binary import as output.
export function editableSource(path: string) {
  return /\.(kcl|md|markdown)$/i.test(path) && visible(path)
}
function visible(path: string) {
  const parts = projectFilePathParts(path)
  return !!parts?.length && parts.every((part) => !part.startsWith('.'))
}
export function promptSource(path: string) {
  return (
    editableSource(path) ||
    (visible(path) &&
      /\.(step|stp|stl|obj|gltf|glb|ply|fbx|sldprt|dxf)$/i.test(path))
  )
}
