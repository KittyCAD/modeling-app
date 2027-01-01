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

export interface ProjectPart {
  master: Uint8Array
  positions: Position[]
  label?: string
}

// The local exporter writes a fixed, single-object 3MF. Reuse its precise
// vertex and triangle data, per-part Z transform and per-volume metadata.
// Do not round-trip the mesh through JS floats or copy it for each instance.
export async function composePlate(parts: ProjectPart[]) {
  if (parts.length === 1)
    return placeProject(parts[0].master, parts[0].positions)
  const encode = new TextEncoder()
  const decode = new TextDecoder()
  const segments: Uint8Array[] = []
  const metadata: string[] = []
  const items: string[] = []
  const path = '3D/3dmodel.model'
  const configPath = 'Metadata/model_settings.config'
  let result: JSZip | undefined
  const invalid = new Error('Could not verify all editable parts in this 3MF.')
  for (const [i, part] of parts.entries()) {
    const zip = await JSZip.loadAsync(part.master)
    const model = await zip.file(path)?.async('uint8array')
    const config = await zip.file(configPath)?.async('string')
    if (!model || !config || !part.positions.length)
      return Promise.reject(invalid)
    const header = decode.decode(model.subarray(0, 4096))
    const trailer = decode.decode(
      model.subarray(Math.max(0, model.length - 1024))
    )
    const head = /<resources>\s*<object id="1" type="model">\s*<mesh>/.exec(
      header
    )
    const tail =
      /<\/mesh>\s*<\/object>\s*<object id="2" type="model">\s*<components>\s*<component objectid="1" transform="([0-9 .+e-]+)"\/>\s*<\/components>\s*<\/object>\s*<\/resources>\s*<build>\s*<item objectid="2" transform="1 0 0 0 1 0 0 0 1 128 128 0"/.exec(
        trailer
      )
    const info = /<object id="2">[\s\S]*?<\/object>/.exec(config)
    if (!head || !tail || !info || !info[0].includes('<part id="1"'))
      return Promise.reject(invalid)
    if (!result) {
      result = zip
      segments.push(
        encode.encode(header.slice(0, head.index) + '<resources>\n')
      )
    }
    const meshId = 2 * i + 1
    const id = meshId + 1
    const label =
      part.label?.replace(/[^\p{L}\p{N}_. -]/gu, '_').slice(0, 80) ||
      'Solid ' + (i + 1)
    metadata.push(
      info[0]
        .replace('<object id="2">', '<object id="' + id + '">')
        .replace('<part id="1"', '<part id="' + meshId + '"')
        .replaceAll(
          'key="name" value="object"',
          'key="name" value="' + label + '"'
        )
    )
    const start = encode.encode(
      header.slice(0, head.index + head[0].length)
    ).length
    const end = model.length - encode.encode(trailer.slice(tail.index)).length
    if (start >= end) return Promise.reject(invalid)
    segments.push(
      encode.encode('<object id="' + meshId + '" type="model"><mesh>'),
      model.subarray(start, end),
      encode.encode(
        '</mesh></object>\n<object id="' +
          id +
          '" type="model"><components><component objectid="' +
          meshId +
          '" transform="' +
          tail[1] +
          '"/></components></object>\n'
      )
    )
    for (const p of part.positions)
      items.push(
        '<item objectid="' +
          id +
          '" transform="1 0 0 0 1 0 0 0 1 ' +
          p.x +
          ' ' +
          p.y +
          ' 0" printable="1" auto_drop="1"/>'
      )
  }
  if (!result) return Promise.reject(invalid)
  segments.push(
    encode.encode(
      '</resources>\n<build>\n' + items.join('\n') + '\n</build>\n</model>\n'
    )
  )
  const xml = new Uint8Array(segments.reduce((sum, n) => sum + n.byteLength, 0))
  let cursor = 0
  for (const segment of segments) {
    xml.set(segment, cursor)
    cursor += segment.byteLength
  }
  result.file(path, xml)
  result.file(
    configPath,
    '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n' +
      metadata.join('\n') +
      '\n<assemble/>\n</config>\n'
  )
  return result.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 4 },
  })
}
