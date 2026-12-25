import type { Position } from '@src/lib/printing/slicing'
import JSZip from 'jszip'

// The portable OrcaWasm exporter flattens instances into a single mesh and
// centers its bounds, losing the cutter clearance of an offset plate. Export
// one master, then reference it at the actual build positions in 3MF. Only
// the fixed, local exporter output is accepted here, never uploaded projects.
export async function placeProject(bytes: Uint8Array, positions: Position[]) {
  if (
    positions.length === 1 &&
    positions[0].x === 128 &&
    positions[0].y === 128
  )
    return bytes
  const zip = await JSZip.loadAsync(bytes)
  const path = '3D/3dmodel.model'
  const model = await zip.file(path)?.async('uint8array')
  if (!model)
    return Promise.reject(new Error('The project has no editable mesh.'))
  // Avoid converting the entire mesh to a UTF-16 string. The generated build
  // contains one item and comes last in the file.
  const start = Math.max(0, model.length - 1024)
  const tail = new TextDecoder().decode(model.subarray(start))
  const match =
    /<build>\s*<item objectid="(\d+)" transform="1 0 0 0 1 0 0 0 1 128 128 0" printable="1" auto_drop="1"\/>\s*<\/build>\s*<\/model>\s*$/.exec(
      tail
    )
  if (!match || !positions.length)
    return Promise.reject(new Error('Could not verify the 3MF build layout.'))
  const id = match[1]
  const items = positions.map(
    ({ x, y }) =>
      '  <item objectid="' +
      id +
      '" transform="1 0 0 0 1 0 0 0 1 ' +
      x +
      ' ' +
      y +
      ' 0" printable="1" auto_drop="1"/>'
  )
  const build = new TextEncoder().encode(
    '<build>\n' + items.join('\n') + '\n </build>\n</model>\n'
  )
  const offset = start + match.index
  const output = new Uint8Array(offset + build.length)
  output.set(model.subarray(0, offset))
  output.set(build, offset)
  zip.file(path, output)
  return zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 4 },
  })
}
