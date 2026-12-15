import { encode } from '@msgpack/msgpack'
import type {
  ModelingCmd,
  Point3d,
  WebSocketRequest,
  OkModelingCmdResponse,
} from '@kittycad/lib'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'

import {
  buildPrism,
  type Profile,
  type SketchPlane,
} from '@src/lib/openCascade/geometry'

/** Per-run topology for single-contour regions. Measurements use modeling protocol units (mm). */
export function createOcctEngine(oc: OpenCascadeInstance, signal: AbortSignal) {
  const planes = new Map<string, SketchPlane>()
  let sketchPlane: SketchPlane | undefined
  const paths = new Map<
    string,
    {
      plane: SketchPlane
      segments: string[]
      points: Point3d[]
      circle?: Extract<Profile, { type: 'circle' }>
    }
  >()
  const regions = new Map<
    string,
    { profile: Profile; plane: SketchPlane; curves: string[] }
  >()
  const hidden = new Set<string>()
  const regionByPath = new Map<string, string>()
  let solid: Exclude<ReturnType<typeof buildPrism>, Error> | undefined
  function apply(id: string, cmd: ModelingCmd): OkModelingCmdResponse | Error {
    signal.throwIfAborted()
    // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check -- unimplemented commands return a diagnostic below
    switch (cmd.type) {
      case 'make_plane':
        planes.set(id, cmd)
        break
      case 'enable_sketch_mode':
        sketchPlane = planes.get(cmd.entity_id)
        break
      case 'sketch_mode_disable':
        sketchPlane = undefined
        break
      case 'start_path':
        if (!sketchPlane)
          return new Error('Unsupported OpenCascade sketch plane')
        paths.set(id, { segments: [], points: [], plane: sketchPlane })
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
        const curves = path.segments.map(() => crypto.randomUUID())
        regionByPath.set(cmd.object_id, id)
        regions.set(id, {
          curves,
          plane: path.plane,
          profile: path.circle ?? {
            type: 'polygon',
            points: path.points.slice(),
          },
        })
        return {
          type: cmd.type,
          data: {
            region_mapping: Object.fromEntries(
              path.segments.map((segment, i) => [curves[i], segment])
            ),
          },
        }
      }
      case 'extrude': {
        const region = cmd.target && regions.get(cmd.target)
        if (
          !region ||
          cmd.distance === 0 ||
          cmd.draft_angle ||
          cmd.direction ||
          cmd.direction_reference ||
          cmd.target_reference ||
          cmd.faces ||
          (cmd.opposite && cmd.opposite !== 'None') ||
          (cmd.body_type && cmd.body_type !== 'solid') ||
          solid
        )
          return new Error(
            'OpenCascade currently supports one straight extrusion'
          )
        const result = buildPrism(
          oc,
          region.profile,
          region.plane,
          cmd.distance,
          region.curves
        )
        if (result instanceof Error) return result
        solid = result
        break
      }
      case 'solid3d_get_extrusion_face_info':
        return {
          type: cmd.type,
          data: { faces: solid?.mesh.groups.map((group) => group.info) ?? [] },
        }
      case 'solid3d_get_adjacency_info':
        return { type: cmd.type, data: { edges: solid?.adjacency ?? [] } }
      case 'object_visible':
        if (cmd.hidden) hidden.add(cmd.object_id)
        else hidden.delete(cmd.object_id)
        break
      case 'begin_execution':
      case 'end_execution':
      case 'set_kcl_version':
      case 'edge_lines_visible':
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
    get hasSketchGeometry() {
      return [...paths.values()].some((path) => path.segments.length > 0)
    },
    get sketches() {
      return [...paths].flatMap(([sketchId, path]) =>
        path.segments.length && !hidden.has(sketchId)
          ? [
              {
                sketchId,
                plane: path.plane,
                segments: path.segments,
                regionId: regionByPath.get(sketchId),
                profile: path.circle ?? {
                  type: 'polygon' as const,
                  points: path.points,
                },
              },
            ]
          : []
      )
    },
    get solid() {
      return solid
    },
    engineSessionId: undefined,
    geometryOnly: true,
    startNewSession: async () => {
      paths.clear()
      hidden.clear()
      regionByPath.clear()
      regions.clear()
      solid = undefined
      planes.clear()
      sketchPlane = undefined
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
