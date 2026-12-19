import { signal, type Signal } from '@preact/signals-core'
import type {
  ModelingCmd,
  PhysicalProperties,
  Point3d,
  UnitArea,
  UnitLength,
  UnitMass,
  UnitVolume,
} from '@kittycad/lib'
import { Box3, Mesh, Vector3 } from 'three'
import type { KITTYCAD_GLTF } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import { sampleEdge } from '@src/clientSideScene/localRenderer/sampleEdge'
import { getModelingData } from '@src/lib/engineConnection/utils'
import { isErr } from '@src/lib/trap'
import { isArray } from '@src/lib/utils'
import { convertMaterialDensity } from './physicalAnalysis/physicalAnalysisUtils'

type SendCommand = (command: ModelingCmd) => Promise<unknown>
type BodyProperties = { volume: number; area: number; center: Point3d }
type Geometry = { bounds: Box3; length?: number }

export type LocalSceneMeasurementState = {
  generation: number | null
  status: 'pending' | 'ready' | 'failed'
  sendModelingCommand: SendCommand
  visibilityRevision?: number
  setObjectsHidden?: (hidden: ReadonlyMap<string, boolean>) => void
}

const states = new WeakMap<
  object,
  Signal<LocalSceneMeasurementState | undefined>
>()

export function getLocalSceneMeasurementState(key: object) {
  let state = states.get(key)
  if (!state) {
    state = signal<LocalSceneMeasurementState | undefined>(undefined)
    states.set(key, state)
  }
  return state
}

const mmPerUnit: Record<UnitLength, number> = {
  mm: 1,
  cm: 10,
  m: 1000,
  in: 25.4,
  ft: 304.8,
  yd: 914.4,
}
const squareMetersPerUnit: Record<UnitArea, number> = {
  mm2: 1e-6,
  cm2: 1e-4,
  dm2: 1e-2,
  m2: 1,
  km2: 1e6,
  in2: 0.0254 ** 2,
  ft2: 0.3048 ** 2,
  yd2: 0.9144 ** 2,
}
const cubicMetersPerUnit: Record<UnitVolume, number> = {
  mm3: 1e-9,
  cm3: 1e-6,
  m3: 1,
  in3: 0.0254 ** 3,
  ft3: 0.3048 ** 3,
  yd3: 0.9144 ** 3,
  ml: 1e-6,
  l: 1e-3,
  usfloz: 0.0000295735295625,
  usgal: 0.003785411784,
}
const kilogramsPerUnit: Record<UnitMass, number> = {
  g: 1e-3,
  kg: 1,
  lb: 0.45359237,
}

function toEnginePoint(point: Vector3): Vector3 {
  return new Vector3(point.x * 1000, -point.z * 1000, point.y * 1000)
}

function toEngineBounds(bounds: Box3): Box3 {
  return new Box3(
    toEnginePoint(new Vector3(bounds.min.x, bounds.min.y, bounds.max.z)),
    toEnginePoint(new Vector3(bounds.max.x, bounds.max.y, bounds.min.z))
  )
}

function buildGeometry(gltf: KITTYCAD_GLTF | undefined) {
  const geometry = new Map<string, Geometry>()
  const edges = new Map<string, () => Geometry | undefined>()
  const getGeometry = (id: string) => geometry.get(id) ?? edges.get(id)?.()
  const bodyIdsByMesh = new Map<number, string>()
  const brep = gltf?.userData.gltfExtensions?.KITTYCAD_boundary_representation
  if (!gltf || !brep) return getGeometry

  for (const solid of brep.solids) {
    const id = solid.extras?.KITTYCAD?.uuid
    if (id) bodyIdsByMesh.set(solid.mesh, id)
  }
  gltf.scene.updateWorldMatrix(true, true)
  gltf.scene.traverse((node) => {
    if (!(node instanceof Mesh)) return
    const faceId = node.userData.faceUuid
    const bodyId = bodyIdsByMesh.get(node.userData.bodyMeshIndex)
    if (!faceId && !bodyId) return
    const worldBounds = new Box3().setFromObject(node)
    if (worldBounds.isEmpty()) return
    const bounds = toEngineBounds(worldBounds)
    if (faceId) {
      const face = geometry.get(faceId)
      if (face) {
        face.bounds.union(bounds)
      } else {
        geometry.set(faceId, { bounds })
      }
    }
    if (bodyId) {
      const body = geometry.get(bodyId)
      if (body) body.bounds.union(bounds)
      else geometry.set(bodyId, { bounds: bounds.clone() })
    }
  })

  const segments = new Map(
    gltf.userData.KITTYCAD?.sketches?.map((segment) => [
      segment.edge,
      segment.segmentId,
    ])
  )
  brep.edges.forEach((edge, index) => {
    const id = edge.extras?.KITTYCAD?.uuid ?? segments.get(index)
    const curve = brep.curves3D[edge.curve[0]]
    if (!id || !curve) return
    edges.set(id, () => {
      edges.delete(id)
      const sampled = sampleEdge(edge, curve, brep.vertices)
      if (sampled instanceof Error || sampled.length < 2) return undefined
      const points = sampled.map(toEnginePoint)
      const length = points
        .slice(1)
        .reduce((sum, point, i) => sum + point.distanceTo(points[i]), 0)
      const measured = { bounds: new Box3().setFromPoints(points), length }
      geometry.set(id, measured)
      return measured
    })
  })
  return getGeometry
}

function isPoint(value: unknown): value is Point3d {
  return (
    !!value &&
    typeof value === 'object' &&
    ['x', 'y', 'z'].every((axis) =>
      Number.isFinite((value as Record<string, unknown>)[axis])
    )
  )
}

async function readBodyProperties(
  id: string,
  send: SendCommand
): Promise<BodyProperties | Error> {
  // This command shares the tessellation between area, volume and center.
  // Mass depends on the density chosen in Studio, so only cache the geometry.
  const response = await send({
    type: 'physical_properties',
    entity_ids: [id],
    material_density: 1,
    material_density_unit: 'kg:m3',
    material_mass: 1,
    material_mass_unit: 'kg',
    mass_output_unit: 'kg',
    density_output_unit: 'kg:m3',
    volume_output_unit: 'm3',
    surface_area_output_unit: 'm2',
    center_of_mass_output_unit: 'm',
    bounding_box_output_unit: 'm',
  })
  const frame = isArray(response) ? response[0] : response
  const result = getModelingData(
    frame && typeof frame === 'object'
      ? frame
      : new Error('Engine returned no physical properties.'),
    'physical_properties',
    'Physical properties are unavailable for this model.'
  )
  if (result.type === 'error') return result.error
  const data = result.data as Partial<PhysicalProperties> | undefined
  const volume = data?.volume?.volume
  const area = data?.surface_area?.surface_area
  const center = data?.center_of_mass?.center_of_mass
  if (
    typeof volume !== 'number' ||
    !Number.isFinite(volume) ||
    typeof area !== 'number' ||
    !Number.isFinite(area) ||
    !isPoint(center)
  ) {
    return new Error('Engine returned incomplete physical properties.')
  }
  return { volume, area, center }
}

function mergeProperties(bodies: BodyProperties[]): BodyProperties {
  const volume = bodies.reduce((sum, body) => sum + body.volume, 0)
  const center = new Vector3()
  for (const body of bodies) {
    center.addScaledVector(
      new Vector3(body.center.x, body.center.y, body.center.z),
      body.volume
    )
  }
  if (volume) center.divideScalar(volume)
  return {
    volume,
    area: bodies.reduce((sum, body) => sum + body.area, 0),
    center,
  }
}

function response(type: ModelingCmd['type'], data: object) {
  return {
    success: true,
    resp: { type: 'modeling', data: { modeling_response: { type, data } } },
  }
}

function localDistance(a: Box3, b: Box3, axis: 'x' | 'y' | 'z') {
  const distances = [
    Math.abs(a.min[axis] - b.min[axis]),
    Math.abs(a.min[axis] - b.max[axis]),
    Math.abs(a.max[axis] - b.min[axis]),
    Math.abs(a.max[axis] - b.max[axis]),
  ]
  return {
    min_distance: Math.min(...distances),
    max_distance: Math.max(...distances),
  }
}

/** Publish a scene-scoped provider before any disconnect decision. */
export function publishLocalSceneMeasurements(
  key: object,
  generation: number | null,
  gltf: KITTYCAD_GLTF | undefined,
  send: SendCommand,
  isCurrent: () => boolean,
  hiddenOverrides?: ReadonlyMap<string, boolean>,
  liveFallback = false
) {
  const state = getLocalSceneMeasurementState(key)
  const solids =
    gltf?.userData.gltfExtensions?.KITTYCAD_boundary_representation?.solids
  const bodyIds = [
    ...new Set(
      solids?.flatMap((solid) => {
        const id = solid.extras?.KITTYCAD?.uuid
        return id ? [id] : []
      })
    ),
  ]
  const initiallyHidden = new Set(gltf?.userData.KITTYCAD?.hiddenBodyIds)
  const visibleIds = (hidden?: ReadonlyMap<string, boolean>) =>
    bodyIds.filter((id) => !(hidden?.get(id) ?? initiallyHidden.has(id)))
  let visibleBodyIds = visibleIds(hiddenOverrides)
  const setObjectsHidden = (hidden: ReadonlyMap<string, boolean>) => {
    const next = visibleIds(hidden)
    if (
      !current() ||
      (next.length === visibleBodyIds.length &&
        next.every((id, index) => id === visibleBodyIds[index]))
    )
      return

    visibleBodyIds = next
    const currentState = state.peek()!
    state.value = {
      ...currentState,
      visibilityRevision: (currentState.visibilityRevision ?? 0) + 1,
    }
  }

  let geometry: ReturnType<typeof buildGeometry> | undefined
  const getGeometry = (id: string) => (geometry ??= buildGeometry(gltf))(id)
  const bodyProperties = new Map<string, BodyProperties>()
  let failure: Error | undefined
  const current = () =>
    state.peek()?.sendModelingCommand === sendLocal && isCurrent()

  const sendLocal: SendCommand = async (command) => {
    if (!current())
      return new Error('The model changed. Try again when it finishes loading.')
    if (
      command.type !== 'solid3d_get_edge_uuid' &&
      command.type !== 'edge_get_length' &&
      command.type !== 'entity_get_distance' &&
      command.type !== 'volume' &&
      command.type !== 'surface_area' &&
      command.type !== 'center_of_mass' &&
      command.type !== 'mass'
    ) {
      return new Error('This measurement is unavailable from the loaded model.')
    }
    switch (command.type) {
      case 'solid3d_get_edge_uuid':
        return send(command)
      case 'edge_get_length': {
        const length = getGeometry(command.edge_id)?.length
        return length === undefined
          ? liveFallback
            ? send(command)
            : new Error('Edge geometry is unavailable.')
          : response(command.type, { length })
      }
      case 'entity_get_distance': {
        const first = getGeometry(command.entity_id1)?.bounds
        const second = getGeometry(command.entity_id2)?.bounds
        if (
          liveFallback &&
          (!first || !second || command.distance_type?.type !== 'on_axis')
        )
          return send(command)
        if (!first || !second)
          return new Error('The selected geometry is unavailable.')
        if (command.distance_type?.type === 'on_axis') {
          return response(
            command.type,
            localDistance(first, second, command.distance_type.axis)
          )
        }
        return new Error(
          'Select X, Y, or Z distance to measure the loaded geometry.'
        )
      }
      case 'volume':
      case 'surface_area':
      case 'center_of_mass':
      case 'mass': {
        // Legacy GLBs do not track later Studio visibility changes.
        if (liveFallback && !hiddenOverrides && command.entity_ids.length === 0)
          return send(command)
        const properties = await ready
        if (!current())
          return new Error(
            'The model changed before physical analysis finished.'
          )
        const ids = command.entity_ids.length
          ? command.entity_ids
          : visibleBodyIds
        const bodies = ids.map((id) => properties.get(id))
        if (
          !bodies.every((body): body is BodyProperties => body !== undefined) ||
          bodies.length === 0
        ) {
          if (liveFallback) return send(command)
          return (
            failure ??
            new Error(
              'Physical properties are unavailable for the selected bodies.'
            )
          )
        }
        const { volume, area, center } = mergeProperties(bodies)
        switch (command.type) {
          case 'volume':
            return response(command.type, {
              volume: volume / cubicMetersPerUnit[command.output_unit],
            })
          case 'surface_area':
            return response(command.type, {
              surface_area: area / squareMetersPerUnit[command.output_unit],
            })
          case 'center_of_mass': {
            const factor = 1000 / mmPerUnit[command.output_unit]
            return response(command.type, {
              center_of_mass: {
                x: center.x * factor,
                y: center.y * factor,
                z: center.z * factor,
              },
            })
          }
          case 'mass': {
            const density = convertMaterialDensity(
              command.material_density,
              command.material_density_unit,
              'kg:m3'
            )
            return response(command.type, {
              mass: (density * volume) / kilogramsPerUnit[command.output_unit],
            })
          }
        }
      }
    }
  }

  const ready = Promise.resolve().then(async () => {
    // Yield until after the browser has had a chance to draw the model.
    if (bodyIds.length && typeof requestAnimationFrame === 'function') {
      await new Promise<void>((resolve) => {
        // A background tab may suspend animation frames.
        const timeout = setTimeout(resolve, 100)
        requestAnimationFrame(() => {
          clearTimeout(timeout)
          setTimeout(resolve, 0)
        })
      })
    }
    for (const id of bodyIds) {
      if (!current()) return bodyProperties
      try {
        const properties = await readBodyProperties(id, send)
        if (isErr(properties)) failure = properties
        else bodyProperties.set(id, properties)
      } catch (error) {
        failure =
          error instanceof Error
            ? error
            : new Error('Physical properties are unavailable.')
      }
    }
    if (current())
      state.value = {
        ...state.peek()!,
        status: failure ? 'failed' : 'ready',
      }
    return bodyProperties
  })
  state.value = {
    generation,
    status: 'pending',
    sendModelingCommand: sendLocal,
    setObjectsHidden,
  }
  return () => {
    if (state.peek()?.sendModelingCommand === sendLocal) state.value = undefined
  }
}
