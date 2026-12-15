import { encode } from '@msgpack/msgpack'
import type {
  ModelingCmd,
  Point3d,
  WebSocketRequest,
  OkModelingCmdResponse,
} from '@kittycad/lib'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'

import { prismVolume, type Profile } from '@src/lib/openCascade/geometry'

/** Per-run topology for single-contour regions. Measurements use modeling protocol units (mm). */
export function createOcctEngine(oc: OpenCascadeInstance, signal: AbortSignal) {
  const paths = new Map<
    string,
    {
      segments: string[]
      points: Point3d[]
      circle?: Extract<Profile, { type: 'circle' }>
    }
  >()
  const regions = new Map<string, Profile>()
  const volumes: number[] = []
  function apply(id: string, cmd: ModelingCmd): OkModelingCmdResponse | Error {
    signal.throwIfAborted()
    // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check -- unimplemented commands return a diagnostic below
    switch (cmd.type) {
      case 'start_path':
        paths.set(id, { segments: [], points: [] })
        break
      case 'move_path_pen': {
        const path = paths.get(cmd.path)
        if (!path || path.points.length || cmd.to.z !== 0)
          return new Error('Unsupported OpenCascade path start')
        path.points.push(cmd.to)
        break
      }
      case 'extend_path': {
        const path = paths.get(cmd.path)
        const s = cmd.segment
        if (!path || path.circle || !path.points.length)
          return new Error('Unsupported OpenCascade contour')
        if (s.type === 'line' && !s.relative && s.end.z === 0) {
          path.points.push(s.end)
        } else if (
          s.type === 'arc' &&
          !s.relative &&
          !path.segments.length &&
          s.radius > 0 &&
          s.start.unit === 'radians' &&
          s.end.unit === 'radians' &&
          Math.abs(Math.abs(s.end.value - s.start.value) - 2 * Math.PI) < 1e-8
        ) {
          path.circle = { type: 'circle', ...s.center, radius: s.radius }
        } else
          return new Error(`Unsupported OpenCascade path segment: ${s.type}`)
        path.segments.push(id)
        break
      }
      case 'create_region': {
        const path = paths.get(cmd.object_id)
        if (
          !path ||
          !path.segments.includes(cmd.segment) ||
          !path.segments.includes(cmd.intersection_segment)
        )
          return new Error('Unsupported OpenCascade region')
        regions.set(
          id,
          path.circle ?? { type: 'polygon', points: path.points.slice() }
        )
        return {
          type: cmd.type,
          data: {
            region_mapping: Object.fromEntries(
              path.segments.map((segment) => [crypto.randomUUID(), segment])
            ),
          },
        }
      }
      case 'extrude': {
        const profile = cmd.target && regions.get(cmd.target)
        if (
          !profile ||
          cmd.distance === 0 ||
          cmd.draft_angle ||
          cmd.direction ||
          cmd.direction_reference ||
          cmd.target_reference ||
          cmd.faces ||
          (cmd.opposite && cmd.opposite !== 'None') ||
          (cmd.body_type && cmd.body_type !== 'solid') ||
          volumes.length
        )
          return new Error(
            'OpenCascade currently measures one straight extrusion'
          )
        const volume = prismVolume(oc, profile, cmd.distance)
        if (volume instanceof Error) return volume
        volumes.push(volume)
        break
      }
      case 'solid3d_get_extrusion_face_info':
        return { type: cmd.type, data: { faces: [] } }
      case 'solid3d_get_adjacency_info':
        return { type: cmd.type, data: { edges: [] } }
      case 'begin_execution':
      case 'end_execution':
      case 'set_kcl_version':
      case 'make_plane':
      case 'enable_sketch_mode':
      case 'sketch_mode_disable':
      case 'edge_lines_visible':
      case 'object_visible':
      case 'set_grid_scale':
      case 'set_default_system_properties':
      case 'object_bring_to_front':
        break
      default:
        return new Error(
          `Unsupported OpenCascade modeling command: ${cmd.type}`
        )
    }
    return { type: 'empty' }
  }
  function dispatch(id: string, _range: string, json: string) {
    const request: WebSocketRequest = JSON.parse(json)
    if (request.type === 'modeling_cmd_req') {
      const response = apply(request.cmd_id, request.cmd)
      if (response instanceof Error) return response
      return encode({
        success: true,
        request_id: id,
        resp: { type: 'modeling', data: { modeling_response: response } },
      })
    }
    if (request.type !== 'modeling_cmd_batch_req')
      return new Error(`Unexpected request: ${request.type}`)
    const responses: Record<string, { response: OkModelingCmdResponse }> = {}
    for (const { cmd_id, cmd } of request.requests) {
      const response = apply(cmd_id, cmd)
      if (response instanceof Error) return response
      responses[cmd_id] = { response }
    }
    return encode({
      success: true,
      request_id: id,
      resp: { type: 'modeling_batch', data: { responses } },
    })
  }
  return {
    volumes,
    engineSessionId: undefined,
    geometryOnly: true,
    startNewSession: async () => {
      paths.clear()
      regions.clear()
      volumes.length = 0
    },
    trackExecution: () => () => {},
    waitForAllModelingCommands: async () => [],
    sendModelingCommandFromWasm: async (
      id: string,
      range: string,
      json: string
    ) => {
      const result = dispatch(id, range, json)
      return result instanceof Error ? Promise.reject(result) : result
    },
    fireModelingCommandFromWasm: (id: string, range: string, json: string) => {
      const result = dispatch(id, range, json)
      // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- wasm-bindgen observes synchronous transport errors via exceptions.
      if (result instanceof Error) throw result
      return undefined
    },
  }
}
