const glb = {
  type: 'gltf', storage: 'binary', presentation: 'compact',
  tessellation: { mode: 'visual' }, extras: ['geometry_uuids'],
} as const

export const modelExports = {
  glb: { label: 'GLB', suffixes: ['.glb'], mimeType: 'model/gltf-binary', format: glb },
  step: { label: 'STEP', suffixes: ['.step', '.stp'], mimeType: 'model/step', format: { type: 'step', units: 'mm' } },
  stl: { label: 'STL', suffixes: ['.stl'], mimeType: 'model/stl', format: { type: 'stl', units: 'mm', storage: 'binary' } },
} as const
export type ModelExport = keyof typeof modelExports

export function selectModelExport(
  kind: ModelExport, filename: string, entries: readonly { name: string; contents: Uint8Array }[],
) {
  const { suffixes } = modelExports[kind]
  const entry = entries.find(({ name, contents }) => contents.length > 0
    && suffixes.some((suffix) => name.toLowerCase().endsWith(suffix)))
  if (!entry) throw new Error(`The engine returned no ${modelExports[kind].label} model.`)
  return { name: filename.replace(/\.kcl$/i, '') + suffixes[0], bytes: Uint8Array.from(entry.contents).buffer }
}
