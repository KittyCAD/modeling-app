import fsZds from '@src/lib/fs-zds'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'

/** Both scene transports understand native imports. Keep the import in memory
 * and give the model a fixed name so a project path never becomes KCL code. */
export const version = '3.0'
export function stepSnapshot(
  bytes: Uint8Array,
  representation: 'mesh' | 'brep'
): KclSourceSnapshot {
  const program = `@settings(kclVersion = ${version})
@(targetRepresentation = ${representation})
import "part.step" as previewModel
`
  const entry = fsZds.join('/preview', 'main.kcl')
  return {
    src: entry,
    files: new Map([
      [entry, new TextEncoder().encode(program)],
      [fsZds.join('/preview', 'part.step'), bytes.slice()],
    ]),
  }
}
