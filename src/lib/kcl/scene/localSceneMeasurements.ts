import { signal, type Signal } from '@preact/signals-core'
import type {
  ModelingCmd,
  OkWebSocketResponseData,
  PhysicalProperties,
  Point3d,
  UnitArea,
  UnitLength,
  UnitMass,
  UnitVolume,
  WebSocketRequest,
} from '@kittycad/lib'
import { Box3, Mesh, Vector3 } from 'three'
import type { KITTYCAD_GLTF } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import { measureEdge, toEnginePoint } from '@src/lib/kcl/scene/measureEdge'
import { getModelingData } from '@src/lib/engineConnection/utils'
import { isModelingBatchResponse } from '@src/lib/kcSdkGuards'
import { v4 as uuidv4 } from 'uuid'
import { isErr } from '@src/lib/trap'
import { isArray } from '@src/lib/utils'
import { convertMaterialDensity } from '@src/registry/extensions/engineScene/physicalAnalysis/physicalAnalysisUtils'

type SendCommand = (command: ModelingCmd) => Promise<unknown>
type SendBatch = (
  command: Extract<WebSocketRequest, { type: 'modeling_cmd_batch_req' }>
) => Promise<unknown>
// Engine drains a modeling batch before handling the next command.
const physicalPropertiesBatchSize = 8

type BodyProperties = { volume: number; area: number; center: Point3d }
type Geometry = { bounds: Box3; length?: number }

export type LocalSceneMeasurementState = {
  generation: number | null
  status: 'pending' | 'ready' | 'failed'
  sendModelingCommand: SendCommand
  visibilityRevision?: number
  setObjectsHidden?: (hidden: ReadonlyMap<string, boolean>) => void
  hasBody?: (id: string) => boolean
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

function toEngineBounds(bounds: Box3): Box3 {
  return new Box3(
    toEnginePoint(new Vector3(bounds.min.x, bounds.min.y, bounds.max.z)),
    toEnginePoint(new Vector3(bounds.max.x, bounds.max.y, bounds.min.z))
  )
}

function nativeMeasurements(gltf: KITTYCAD_GLTF | undefined) {
  const lengths = new Map<string, number>()
  const bounds = new Map<string, Box3>()
  function addBounds(id: string, pair: unknown) {
    if (!isArray(pair) || pair.length !== 2) return
    const [min, max] = pair
    if (
      !isArray(min) ||
      !isArray(max) ||
      min.length !== 3 ||
      max.length !== 3 ||
      !min.every(
        (v): v is number => typeof v === 'number' && Number.isFinite(v)
      ) ||
      !max.every(
        (v): v is number => typeof v === 'number' && Number.isFinite(v)
      )
    )
      return
    const box = new Box3(new Vector3(...min), new Vector3(...max))
    if (!box.isEmpty()) bounds.set(id, box)
  }
  for (const body of gltf?.userData.KITTYCAD?.selectionTopology ?? []) {
    const { faces, edges, faceBoundsMm, edgeBoundsMm, edgeLengthsMm } = body
    // A partial array could shift native indices. Only null entries denote missing values.
    if (faceBoundsMm && faceBoundsMm.length === faces?.length)
      faces.forEach((id, i) => addBounds(id, faceBoundsMm[i]))
    if (edgeBoundsMm && edgeBoundsMm.length === edges.length)
      edges.forEach(([id], i) => addBounds(id, edgeBoundsMm[i]))
    if (edgeLengthsMm && edgeLengthsMm.length === edges.length)
      edges.forEach(([id], i) => {
        const length = edgeLengthsMm[i]
        if (
          typeof length === 'number' &&
          Number.isFinite(length) &&
          length >= 0
        )
          lengths.set(id, length)
      })
  }
  return { lengths, bounds }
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
      const measured = measureEdge(edge, curve, brep.vertices)
      if (measured) geometry.set(id, measured)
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

function bodyPropertiesCommand(id: string | null): ModelingCmd {
  // This command shares the tessellation between area, volume and center.
  // Mass depends on the density chosen in Studio, so only cache the geometry.
  return {
    type: 'physical_properties',
    entity_ids: id === null ? [] : [id],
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
  }
}

async function readBodyProperties(id: string | null, send: SendCommand) {
  const response = await send(bodyPropertiesCommand(id))
  const frame = isArray(response) ? response[0] : response
  const result = getModelingData(
    frame && typeof frame === 'object'
      ? frame
      : new Error('Engine returned no physical properties.'),
    'physical_properties',
    'Physical properties are unavailable for this model.'
  )
  if (result.type === 'error') return result.error
  return parseBodyProperties(result.data)
}

function parseBodyProperties(data: Partial<PhysicalProperties> | undefined) {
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
  liveFallback = false,
  sendBatch?: SendBatch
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
  const missingBodyIds = solids?.some((solid) => !solid.extras?.KITTYCAD?.uuid)
  const initiallyHidden = new Set(gltf?.userData.KITTYCAD?.hiddenBodyIds)
  const visibleIds = (hidden?: ReadonlyMap<string, boolean>) =>
    bodyIds.filter((id) => !(hidden?.get(id) ?? initiallyHidden.has(id)))
  const hiddenById = new Map(hiddenOverrides)
  let visibleBodyIds = visibleIds(hiddenById)
  // Legacy exports omit hidden bodies. Capture Engine's aggregate separately
  // whenever the export cannot describe the full scene.
  const useSceneAggregate =
    !!sendBatch &&
    !hiddenOverrides &&
    !gltf?.userData.KITTYCAD?.selectionTopology
  const prefetchIds =
    useSceneAggregate && solids?.length ? [null, ...bodyIds] : bodyIds
  const pendingPrefetch = new Map(
    sendBatch
      ? prefetchIds.map(
          (id) => [id, Promise.withResolvers<undefined>()] as const
        )
      : []
  )
  let prefetch: Promise<void> | undefined
  let visibilityVersion = 0
  const setObjectsHidden = (hidden: ReadonlyMap<string, boolean>) => {
    if (!current()) return
    for (const [id, value] of hidden) hiddenById.set(id, value)
    const next = visibleIds(hiddenById)
    if (
      !useSceneAggregate &&
      next.length === visibleBodyIds.length &&
      next.every((id, index) => id === visibleBodyIds[index])
    )
      return

    visibleBodyIds = next
    const refreshAggregate = useSceneAggregate && prefetchIds.includes(null)
    if (refreshAggregate) {
      bodyProperties.delete(null)
      // An older batch may still resolve. Its aggregate belongs to the old
      // visibility, so keep the refreshed result separate from that batch.
      visibilityVersion++
      const refresh = propertiesFor(null)
      void Promise.all([prefetch, refresh]).then(updateReadiness)
    }
    const currentState = state.peek()!
    state.value = {
      ...currentState,
      status: refreshAggregate ? 'pending' : currentState.status,
      visibilityRevision: (currentState.visibilityRevision ?? 0) + 1,
    }
  }

  let native: ReturnType<typeof nativeMeasurements> | undefined
  const measurements = () => (native ??= nativeMeasurements(gltf))
  let geometry: ReturnType<typeof buildGeometry> | undefined
  const getGeometry = (id: string) => (geometry ??= buildGeometry(gltf))(id)
  const knownBodies = new Set(bodyIds)
  const bodyProperties = new Map<
    string | null,
    Promise<BodyProperties | Error>
  >()
  // Share in-flight requests and successful results across the status bar and panel.
  function propertiesFor(id: string | null) {
    let pending = bodyProperties.get(id)
    if (!pending) {
      const request = readBodyProperties(id, send)
        .catch((error: unknown) =>
          error instanceof Error
            ? error
            : new Error('Physical properties are unavailable.')
        )
        .then((properties) => {
          if (isErr(properties) && bodyProperties.get(id) === request)
            bodyProperties.delete(id)
          return properties
        })
      bodyProperties.set(id, request)
      pending = request
    }
    return pending
  }
  const current = () =>
    state.peek()?.sendModelingCommand === sendLocal && isCurrent()

  async function updateReadiness() {
    const version = visibilityVersion
    const properties = await Promise.all(
      prefetchIds.map(
        (id) => bodyProperties.get(id) ?? Promise.resolve(undefined)
      )
    )
    if (current() && visibilityVersion === version) {
      state.value = {
        ...state.peek()!,
        status:
          !missingBodyIds &&
          properties.every((value) => value !== undefined && !isErr(value))
            ? 'ready'
            : 'failed',
      }
    }
  }

  const sendLive: SendCommand = async (command) => {
    const response = await send(command)
    return current()
      ? response
      : new Error('The model changed before the request completed.')
  }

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
      case 'solid3d_get_edge_uuid': {
        // Native indices are body-local. GLB edge order can differ after splitting.
        const topology = gltf?.userData.KITTYCAD?.selectionTopology?.find(
          (body) => body.bodyId === command.object_id
        )
        const edge_id = topology?.edges[command.edge_index]?.[0]
        if (edge_id) return response(command.type, { edge_id })
        return liveFallback
          ? sendLive(command)
          : new Error('Edge topology is unavailable.')
      }
      case 'edge_get_length': {
        const exact = measurements().lengths.get(command.edge_id)
        if (exact !== undefined)
          return response(command.type, { length: exact })
        const length = getGeometry(command.edge_id)?.length
        return length === undefined
          ? liveFallback
            ? sendLive(command)
            : new Error('Edge geometry is unavailable.')
          : response(command.type, { length, approximate: true })
      }
      case 'entity_get_distance': {
        if (command.distance_type?.type !== 'on_axis') {
          return liveFallback
            ? sendLive(command)
            : new Error(
                'Select X, Y, or Z distance to measure the loaded geometry.'
              )
        }
        const { bounds } = measurements()
        const first =
          bounds.get(command.entity_id1) ??
          getGeometry(command.entity_id1)?.bounds
        const second =
          bounds.get(command.entity_id2) ??
          getGeometry(command.entity_id2)?.bounds
        if (!first || !second)
          return liveFallback
            ? sendLive(command)
            : new Error('The selected geometry is unavailable.')
        return response(command.type, {
          ...localDistance(first, second, command.distance_type.axis),
          approximate:
            !bounds.has(command.entity_id1) || !bounds.has(command.entity_id2),
        })
      }
      case 'volume':
      case 'surface_area':
      case 'center_of_mass':
      case 'mass': {
        const sceneAggregate =
          useSceneAggregate && command.entity_ids.length === 0
        if (sceneAggregate && !prefetchIds.includes(null)) {
          return liveFallback
            ? sendLive(command)
            : new Error('Whole-model physical properties are unavailable.')
        }
        if (
          !sendBatch &&
          liveFallback &&
          !hiddenOverrides &&
          command.entity_ids.length === 0
        ) {
          return sendLive(command)
        }
        if (command.entity_ids.some((id) => !knownBodies.has(id))) {
          return liveFallback
            ? sendLive(command)
            : new Error('The selected body is unavailable.')
        }
        const ids = sceneAggregate
          ? [null]
          : command.entity_ids.length
            ? command.entity_ids
            : visibleBodyIds
        const version = visibilityVersion
        await Promise.all(
          ids.map((id) =>
            bodyProperties.has(id)
              ? Promise.resolve()
              : (pendingPrefetch.get(id)?.promise ?? Promise.resolve())
          )
        )
        if (!current() || (sceneAggregate && version !== visibilityVersion))
          return new Error(
            'The model changed before physical analysis finished.'
          )
        const bodies = await Promise.all(ids.map(propertiesFor))
        if (!current() || (sceneAggregate && version !== visibilityVersion))
          return new Error(
            'The model changed before physical analysis finished.'
          )
        if (prefetch && state.peek()?.status === 'failed') {
          void updateReadiness()
        }
        if (
          !bodies.every((body): body is BodyProperties => !isErr(body)) ||
          bodies.length === 0
        ) {
          if (liveFallback) return sendLive(command)
          return (
            bodies.find(isErr) ??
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

  if (sendBatch && prefetchIds.length) {
    const version = visibilityVersion
    prefetch = Promise.resolve()
      .then(async () => {
        if (typeof requestAnimationFrame === 'function') {
          await new Promise<void>((resolve) => {
            const timeout = setTimeout(resolve, 100)
            requestAnimationFrame(() => {
              clearTimeout(timeout)
              setTimeout(resolve, 0)
            })
          })
        }

        for (
          let offset = 0;
          offset < prefetchIds.length;
          offset += physicalPropertiesBatchSize
        ) {
          if (!current()) return
          const requests = prefetchIds
            .slice(offset, offset + physicalPropertiesBatchSize)
            .filter((id) => id !== null || version === visibilityVersion)
            .map((id) => ({ id, cmd_id: uuidv4() }))
          if (!requests.length) continue

          let results:
            | Extract<
                OkWebSocketResponseData,
                { type: 'modeling_batch' }
              >['data']['responses']
            | undefined
          try {
            const response = await sendBatch({
              type: 'modeling_cmd_batch_req',
              batch_id: uuidv4(),
              requests: requests.map(({ id, cmd_id }) => ({
                cmd_id,
                cmd: bodyPropertiesCommand(id),
              })),
              responses: true,
            })
            const reply = isArray(response) ? response[0] : response
            if (reply && isModelingBatchResponse(reply) && reply.success) {
              results = reply.resp.data.responses
            }
          } catch {
            // Retry individually if the connection or the Engine rejected the batch.
          }

          // Publish completed results before replaying any omitted requests.
          for (const { id, cmd_id } of requests) {
            if (!current()) return
            if (id === null && version !== visibilityVersion) continue
            const result = results?.[cmd_id]
            if (!result) continue
            if (
              'response' in result &&
              result.response.type === 'physical_properties'
            ) {
              const properties = parseBodyProperties(result.response.data)
              if (!isErr(properties)) {
                bodyProperties.set(id, Promise.resolve(properties))
              }
            }
            pendingPrefetch.get(id)?.resolve(undefined)
          }

          // Older Engine versions may omit commands after a per-body error.
          for (const { id, cmd_id } of requests) {
            if (!current()) return
            if (id === null && version !== visibilityVersion) continue
            if (!results?.[cmd_id]) {
              await propertiesFor(id)
              pendingPrefetch.get(id)?.resolve(undefined)
            }
          }
        }

        if (visibilityVersion === version) await updateReadiness()
      })
      .finally(() => {
        for (const pending of pendingPrefetch.values())
          pending.resolve(undefined)
        pendingPrefetch.clear()
      })
  }

  state.value = {
    generation,
    status: prefetch ? 'pending' : missingBodyIds ? 'failed' : 'ready',
    sendModelingCommand: sendLocal,
    setObjectsHidden,
    hasBody: (id) => knownBodies.has(id),
  }
  return () => {
    if (state.peek()?.sendModelingCommand === sendLocal) state.value = undefined
  }
}
