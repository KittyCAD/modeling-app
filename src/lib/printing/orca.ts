// OrcaWasm v2.4.2 patch 24. The API uses owned byte ranges and JSON manifests.
// https://github.com/Hiosdra/OrcaWasm/blob/f59f6da546dc00893c3955f8139ad7068086a5fd/bridge/onewasm_slicer_api.h

import { bounds } from '@src/lib/printing/geometry'
import { materials } from '@src/lib/printing/materials'
import {
  buildHeight,
  maxStlBytes,
  nozzleOffsetY,
} from '@src/lib/printing/print'
import { composePlate, type ProjectPart } from '@src/lib/printing/project'
import {
  arrangePlate,
  type Output,
  type Position,
  printerModel,
  type Settings,
  type SliceInput,
} from '@src/lib/printing/slicing'
import { type Paths, stride, toolpaths } from '@src/lib/printing/toolpaths'
import { isArray } from '@src/lib/utils'

type EntryPoint =
  | 'init'
  | 'project_set_objects'
  | 'project_slice'
  | 'project_get_asset'
  | 'project_export'
export type Engine = Record<
  `_onewasm_${EntryPoint}`,
  (session: number, ...args: number[]) => number
> & {
  HEAPU8: Uint8Array
  HEAPU32: Uint32Array
  _malloc(size: number): number
  _free(ptr: number): void
  _onewasm_free(ptr: number): void
  _onewasm_session_create(): number
  _onewasm_session_destroy(session: number): void
  _onewasm_last_error(session: number): number
  UTF8ToString(ptr: number): string
}
export type Profile = Record<string, unknown>
const encode = new TextEncoder()
const decode = new TextDecoder()

function sessionIO(engine: Engine, session: number) {
  async function call(
    name: EntryPoint,
    inputs: (string | Uint8Array | object)[],
    output: boolean
  ) {
    const owned: number[] = []
    function allocate(size: number) {
      const ptr = engine._malloc(size)
      if (!ptr) return 0
      owned.push(ptr)
      return ptr
    }
    try {
      const args: number[] = []
      for (const item of inputs) {
        const bytes =
          item instanceof Uint8Array
            ? item
            : encode.encode(
                typeof item === 'string' ? item : JSON.stringify(item)
              )
        const ptr = allocate(bytes.length)
        if (!ptr)
          return Promise.reject(new Error('Not enough memory for this plate.'))
        engine.HEAPU8.set(bytes, ptr)
        args.push(ptr, bytes.length)
      }
      const result = output ? allocate(8) : 0
      if (output && !result)
        return Promise.reject(new Error('Not enough memory for this plate.'))
      if (output) args.push(result, result + 4)
      const code = engine[`_onewasm_${name}`](session, ...args)
      if (code !== 0) {
        const error = engine.UTF8ToString(engine._onewasm_last_error(session))
        return Promise.reject(
          new Error(
            error?.trim() === 'Errors' || error?.includes('print is empty')
              ? 'No printable paths. Check thin walls, increase the scale or try the Arachne wall generator.'
              : error?.slice(0, 300) || 'OrcaSlicer could not process the part.'
          )
        )
      }
      if (!output) return new Uint8Array()
      const address = engine.HEAPU32[result >>> 2]
      const length = engine.HEAPU32[(result >>> 2) + 1]
      try {
        if (!address || !length || address + length > engine.HEAPU8.length)
          return Promise.reject(
            new Error('OrcaSlicer returned an empty result.')
          )
        if (length > 128 * 1024 * 1024)
          return Promise.reject(
            new Error(
              'This plate is too large for a browser preview. Reduce the copies or increase layer height.'
            )
          )
        return engine.HEAPU8.slice(address, address + length)
      } finally {
        if (address) engine._onewasm_free(address)
      }
    } finally {
      for (const ptr of owned) engine._free(ptr)
    }
  }
  return {
    set: (name: 'init' | 'project_set_objects', ...args: object[]) =>
      call(name, args, false),
    read: async (
      name: 'project_slice' | 'project_export',
      ...args: (string | object)[]
    ) => JSON.parse(decode.decode(await call(name, args, true))) as unknown,
    asset: (id: string) => call('project_get_asset', [id], true),
  }
}

function nativeSettings(profile: Profile, settings: Settings) {
  const { printer, layerHeight, infill, supports } = settings
  if (
    profile.printer_model !== 'Bambu Lab ' + printerModel(printer) ||
    profile.printable_height !== String(buildHeight) ||
    !isArray(profile.filament_type) ||
    profile.filament_type[0] !== materials[settings.material].type ||
    !isArray(profile.extruder_offset) ||
    profile.extruder_offset[0] !== '0x' + nozzleOffsetY ||
    !isArray(profile.nozzle_diameter) ||
    profile.nozzle_diameter[0] !== '0.4'
  )
    return new Error('The printer profile does not match this plate.')
  const { brim } = settings
  const outer = brim !== 'none' && brim !== 'auto'
  return {
    ...profile,
    bed_size_x: 256,
    bed_size_y: 256,
    curr_bed_type:
      settings.plate === 'smooth' ? 'High Temp Plate' : 'Textured PEI Plate',
    layer_height: String(layerHeight),
    wall_generator: settings.generator,
    wall_loops: String(settings.walls),
    top_shell_layers: String(settings.top),
    bottom_shell_layers: String(settings.bottom),
    top_shell_thickness: '0',
    bottom_shell_thickness: '0',
    seam_position: settings.seam,
    sparse_infill_pattern: infill === 100 ? 'rectilinear' : settings.pattern,
    support_on_build_plate_only:
      settings.plateOnly && supports !== 'off' ? '1' : '0',
    brim_type: outer ? 'outer_only' : brim === 'auto' ? 'auto_brim' : 'no_brim',
    brim_width: outer ? brim : '5',
    sparse_infill_density: infill + '%',
    enable_support: supports === 'off' ? '0' : '1',
    support_type: supports === 'tree' ? 'tree(auto)' : 'normal(auto)',
    enable_arc_fitting: '0',
    use_relative_e_distances: '1',
  }
}

interface PlateResult {
  plateId: string
  assets: { id: string; kind: string; byteLength: number }[]
  statistics: {
    timeSeconds: { normal: number }
    filament: { totalMassG: number; totalLengthMm: number }
  }
}

function plateData(bodies: Uint8Array[], positions: Position[][]) {
  const blob =
    bodies.length === 1
      ? bodies[0]
      : new Uint8Array(bodies.reduce((total, s) => total + s.byteLength, 0))
  let cursor = 0
  const meshes = bodies.map((body, i) => {
    const offset = cursor
    if (bodies.length > 1) blob.set(body, offset)
    cursor += body.byteLength
    return {
      id: 'mesh-' + i,
      format: 'stl',
      dataRange: { offset, length: body.byteLength },
    }
  })
  const objects = meshes.map((mesh, i) => ({
    id: 'solid-' + i,
    meshId: mesh.id,
    extruderId: 0,
  }))
  const instances = positions.flatMap((group, index) =>
    group.map(({ x, y }, i) => ({
      id: 'copy-' + index + '-' + i,
      objectId: objects[index].id,
      plateId: 'bed',
      transform: { matrix: [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, 0, 0, 0, 0, 1] },
    }))
  )
  return {
    blob,
    manifest: {
      schemaVersion: '0.3',
      plates: [{ id: 'bed', index: 0 }],
      meshes,
      objects,
      instances,
    },
  }
}

async function masterProject(io: ReturnType<typeof sessionIO>) {
  const exported = (await io.read('project_export', 'project.3mf', {
    schemaVersion: '0.3',
    preservation: 'best-effort',
    includeSliceArtifacts: false,
  })) as { asset?: { id: string; kind: string; byteLength: number } }
  if (
    exported.asset?.kind !== 'project' ||
    exported.asset.id !== 'project:export'
  )
    return Promise.reject(
      new Error('Could not assemble the OrcaSlicer project.')
    )
  const project = await io.asset(exported.asset.id)
  if (
    project.byteLength !== exported.asset.byteLength ||
    project[0] !== 80 ||
    project[1] !== 75
  )
    return Promise.reject(
      new Error('OrcaSlicer returned an incomplete project.')
    )

  return project
}

// A mixed job can still yield valid G-code when an entire thin component
// disappears. Require body deposition at every planned instance.
function missingInstance(
  paths: Paths,
  sizes: number[][],
  layout: Position[][]
) {
  const pending = layout.flatMap((group, i) =>
    group.map((p) => ({
      ...p,
      index: i,
      width: sizes[i][0],
      depth: sizes[i][1],
    }))
  )
  const moves = paths.segments
  for (let i = 0; i < moves.length && pending.length; i += stride) {
    const kind = moves[i + 7]
    if (kind === 3 || kind === 5) continue
    const j = pending.findIndex(
      (p) =>
        Math.abs(moves[i] - p.x) <= p.width / 2 + 0.05 &&
        Math.abs(moves[i + 1] - p.y) <= p.depth / 2 + 0.05
    )
    if (j >= 0) pending.splice(j, 1)
  }
  return pending[0]?.index
}

export async function sliceMesh(
  engine: Engine,
  profile: Profile,
  { stl, settings, additional = [], label }: SliceInput,
  stage: (message: string) => void
): Promise<Output> {
  const parts = [{ stl, label }, ...additional]
  const bodies = parts.map((p) => p.stl)
  if (
    bodies.reduce((total, body) => total + body.byteLength, 0) *
      settings.copies >
    maxStlBytes
  )
    return Promise.reject(
      new Error(
        'The plate exceeds 50 MB of mesh data. Reduce copies or model detail.'
      )
    )
  const sizes: number[][] = []
  for (const body of bodies) {
    const size = bounds(body, true, settings)
    if (size instanceof Error) return Promise.reject(size)
    sizes.push(size)
  }
  const layout = arrangePlate(sizes, settings)
  if (layout instanceof Error) return Promise.reject(layout)
  const session = engine._onewasm_session_create()
  if (!session) return Promise.reject(new Error('Unable to start OrcaSlicer.'))
  let gcode: Uint8Array
  const masters: ProjectPart[] = []
  let stats: PlateResult['statistics']
  try {
    const io = sessionIO(engine, session)
    stage('Preparing plate…')
    const config = nativeSettings(profile, settings)
    if (config instanceof Error) return Promise.reject(config)
    await io.set('init', config)
    const setPlate = (meshes: Uint8Array[], positions: Position[][]) => {
      const { blob, manifest } = plateData(meshes, positions)
      return io.set('project_set_objects', blob, manifest)
    }
    await setPlate(bodies, layout)
    stage('Slicing in OrcaSlicer…')
    const result = (await io.read('project_slice', {
      schemaVersion: '0.3',
      plateSelection: 'all',
      includeGcode: true,
      includeStatistics: true,
    })) as { plateResults?: PlateResult[] }
    const plate = result.plateResults?.[0]
    const asset = plate?.assets?.find((a) => a.kind === 'gcode')
    if (!plate || plate.plateId !== 'bed' || !asset || asset.id !== 'gcode:bed')
      return Promise.reject(
        new Error('No printable layers. Check the solid and settings.')
      )
    gcode = await io.asset(asset.id)
    if (gcode.byteLength !== asset.byteLength)
      return Promise.reject(new Error('OrcaSlicer returned incomplete G-code.'))
    stats = plate.statistics
    stage('Building editable 3MF…')
    for (const [i, part] of parts.entries()) {
      const positions = layout[i]
      if (
        parts.length > 1 ||
        positions.length > 1 ||
        positions[0].x !== 128 ||
        positions[0].y !== 128
      )
        await setPlate([part.stl], [[{ x: 128, y: 128 }]])
      masters.push({
        master: await masterProject(io),
        positions,
        label: part.label,
      })
    }
  } finally {
    engine._onewasm_session_destroy(session)
  }

  const project = await composePlate(masters)
  stage('Reading toolpaths…')
  const header = decode.decode(gcode.subarray(0, 2048))
  const layers = Number(/^; total layer number: (\d+)/m.exec(header)?.[1])
  const seconds = stats?.timeSeconds?.normal
  const grams = stats?.filament?.totalMassG
  const length = stats?.filament?.totalLengthMm
  if (
    ![layers, seconds, grams, length].every((n) => Number.isFinite(n) && n > 0)
  )
    return Promise.reject(
      new Error('The slice is missing layers or estimates.')
    )
  const paths = await toolpaths(
    gcode,
    layers,
    printerModel(settings.printer),
    new AbortController().signal
  )
  const missing = missingInstance(paths, sizes, layout)
  if (missing !== undefined)
    return Promise.reject(
      new Error(
        'No body paths for ' +
          (parts[missing].label || 'solid ' + (missing + 1)) +
          '. Check thin walls, orientation or scale.'
      )
    )
  const supportGrams =
    (paths.supportLength *
      Math.PI *
      (1.75 / 2) ** 2 *
      Number(/^; filament_density: ([\d.]+)/m.exec(header)?.[1])) /
    1000
  if (!Number.isFinite(supportGrams))
    return Promise.reject(new Error('Missing filament density.'))
  return {
    gcode,
    project,
    paths,
    estimate: { seconds, grams, length, layers, supportGrams },
  }
}
