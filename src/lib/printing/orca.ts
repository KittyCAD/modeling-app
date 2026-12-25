// OrcaWasm v2.4.2 patch 24. The API uses owned byte ranges and JSON manifests.
// https://github.com/Hiosdra/OrcaWasm/blob/f59f6da546dc00893c3955f8139ad7068086a5fd/bridge/onewasm_slicer_api.h
import { bounds } from '@src/lib/printing/geometry'
import {
  arrange,
  printerModel,
  type Output,
  type Settings,
  type SliceInput,
} from '@src/lib/printing/slicing'
import { toolpaths } from '@src/lib/printing/toolpaths'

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
            error?.slice(0, 300) || 'OrcaSlicer could not process the part.'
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
  if (profile.printer_model !== 'Bambu Lab ' + printerModel(printer))
    return new Error('The printer profile does not match this plate.')
  if (
    !Number.isInteger(infill) ||
    infill < 0 ||
    infill > 100 ||
    ![0.12, 0.16, 0.2, 0.24, 0.28].includes(layerHeight)
  )
    return new Error('Check layer height and infill.')
  return {
    ...profile,
    bed_size_x: 256,
    bed_size_y: 256,
    layer_height: String(layerHeight),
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

export async function sliceMesh(
  engine: Engine,
  profile: Profile,
  { stl, settings }: SliceInput,
  stage: (message: string) => void
): Promise<Output> {
  const size = bounds(stl, true)
  if (size instanceof Error) return Promise.reject(size)
  const layout = arrange(size, settings)
  if (layout instanceof Error) return Promise.reject(layout)
  const session = engine._onewasm_session_create()
  if (!session) return Promise.reject(new Error('Unable to start OrcaSlicer.'))
  let gcode: Uint8Array
  let project: Uint8Array
  let stats: PlateResult['statistics']
  try {
    const io = sessionIO(engine, session)
    stage('Preparing plate…')
    const config = nativeSettings(profile, settings)
    if (config instanceof Error) return Promise.reject(config)
    await io.set('init', config)
    await io.set('project_set_objects', stl, {
      schemaVersion: '0.3',
      plates: [{ id: 'bed', index: 0 }],
      meshes: [
        {
          id: 'mesh',
          format: 'stl',
          dataRange: { offset: 0, length: stl.byteLength },
        },
      ],
      objects: [{ id: 'solid', meshId: 'mesh', extruderId: 0 }],
      instances: layout.map(({ x, y }, i) => ({
        id: 'copy-' + i,
        objectId: 'solid',
        plateId: 'bed',
        transform: { matrix: [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, 0, 0, 0, 0, 1] },
      })),
    })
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
    project = await io.asset(exported.asset.id)
    if (
      project.byteLength !== exported.asset.byteLength ||
      project[0] !== 80 ||
      project[1] !== 75
    )
      return Promise.reject(
        new Error('OrcaSlicer returned an incomplete project.')
      )
  } finally {
    engine._onewasm_session_destroy(session)
  }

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
