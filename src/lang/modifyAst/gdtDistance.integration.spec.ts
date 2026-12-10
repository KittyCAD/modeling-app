import type { ModelingCmd, OkModelingCmdResponse } from '@kittycad/lib'
import {
  createArrayExpression,
  createLiteral,
  createLocalName,
  createVariableDeclaration,
} from '@src/lang/create'
import { addDistanceGdt } from '@src/lang/modifyAst/gdt'
import {
  getSketchSegmentName,
  getVariableNameFromNodePath,
} from '@src/lang/queryAst'
import {
  assertParse,
  recast,
  type Artifact,
  type ArtifactGraph,
} from '@src/lang/wasm'
import { modelingCommandCodemods } from '@src/lib/commandBarConfigs/modelingCommandCodemods'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import {
  getDistanceFrameDefaults,
  type DistanceSelectionTarget,
} from '@src/lib/gdtFramePosition'
import { enginelessExecutor } from '@src/lib/testHelpers'
import { baseUnitToMm } from '@src/lib/utils'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { expect, it, vi } from 'vitest'
import offsetArcs from '@src/lang/modifyAst/fixtures/distance-offset-arcs.kcl?raw'

type Sweep = Extract<Artifact, { type: 'sweep' }>

function cap(graph: ArtifactGraph, sweep: Sweep, subType: 'start' | 'end') {
  const id = `${sweep.id}-${subType}`
  graph.set(id, {
    type: 'cap',
    id,
    subType,
    sweepId: sweep.id,
    pathIds: [sweep.pathId!],
    edgeCutEdgeIds: [],
    faceCodeRef: sweep.codeRef,
    cmdId: sweep.id,
  })
  return id
}

function wall(graph: ArtifactGraph, sweep: Sweep, source: Artifact) {
  const path = graph.get(sweep.pathId!)
  if (source.type !== 'segment' || path?.type !== 'path')
    throw new Error('Missing swept segment')
  const segId = `${sweep.id}-${source.id}-segment`
  graph.set(segId, {
    ...source,
    id: segId,
    originalSegId: source.id,
    pathId: path.id,
    codeRef: path.codeRef,
  })
  const id = `${segId}-wall`
  graph.set(id, {
    type: 'wall',
    id,
    sweepId: sweep.id,
    segId,
    pathIds: [path.id],
    edgeCutEdgeIds: [],
    faceCodeRef: sweep.codeRef,
    cmdId: sweep.id,
  })
  return id
}

function mockGeometry(
  engine: ConnectionManager,
  respond: (cmd: ModelingCmd) => OkModelingCmdResponse | undefined
) {
  return vi
    .spyOn(engine, 'sendSceneCommand')
    .mockImplementation(async (request) => {
      if (request.type !== 'modeling_cmd_req')
        throw new Error('Unexpected request')
      const response = respond(request.cmd)
      return response
        ? {
            success: true,
            request_id: 'test',
            resp: { type: 'modeling', data: { modeling_response: response } },
          }
        : null
    })
}

function variableZero(name: string, instance: ModuleType) {
  const valueAst = createLiteral(0, instance)
  return {
    valueAst,
    valueText: '0',
    valueCalculated: '0',
    variableName: name,
    variableIdentifierAst: createLocalName(name),
    variableDeclarationAst: createVariableDeclaration(name, valueAst),
    insertIndex: 0,
  }
}

it.each([
  { plane: 'XY', expected: 'XZ', unit: 'mm' },
  { plane: 'XZ', expected: 'XY', unit: 'mm' },
  { plane: 'YZ', expected: 'XY', unit: 'mm' },
  { plane: 'XY', expected: 'XZ', unit: 'in' },
] as const)(
  'uses arc centers for distance defaults across offset $plane planes in $unit',
  async ({ plane, expected, unit }) => {
    const { instance, rustContext, kclManager, engineCommandManager } =
      await buildTheWorldAndNoEngineConnection()
    const ast = assertParse(offsetArcs.replaceAll('XY', plane), instance)
    const { artifactGraph } = await enginelessExecutor(ast, rustContext)
    const sweeps = [...artifactGraph.values()].filter((a) => a.type === 'sweep')
    const rims = [...artifactGraph.values()].filter(
      (a) =>
        a.type === 'segment' &&
        getSketchSegmentName(ast, a.id, artifactGraph, instance) === 'rim'
    )
    expect(sweeps).toHaveLength(2)
    const selections = sweeps.map((sweep, index) => {
      const wallId = wall(artifactGraph, sweep, rims[index])
      return {
        engineEntityId: `rim-${index}`,
        artifact: artifactGraph.get(wallId),
        entityRef: {
          type: 'edge' as const,
          side_faces: [wallId, cap(artifactGraph, sweep, 'end')],
        },
      }
    })
    kclManager.artifactGraph = artifactGraph
    kclManager.fileSettings = { defaultLengthUnit: unit }
    const point = (x: number, y: number, z: number) =>
      plane === 'XY'
        ? { x, y, z }
        : plane === 'XZ'
          ? { x, y: -z, z: y }
          : { x: z, y: x, z: y }
    const controls = (id: string) => {
      const sign = id === 'rim-0' ? 1 : -1
      const z = id === 'rim-0' ? 2 : 7
      return [
        [20, 0],
        [20, 20],
        [0, 20],
      ].map(([x, y]) => point(sign * x, sign * y, z))
    }
    const query = mockGeometry(engineCommandManager, (cmd) => {
      if (cmd.type === 'curve_get_type' && cmd.curve_id.startsWith('rim-'))
        return { type: cmd.type, data: { curve_type: 'nurbs' } }
      if (cmd.type === 'curve_get_control_points')
        return {
          type: cmd.type,
          data: { control_points: controls(cmd.curve_id) },
        }
      if (
        cmd.type === 'curve_get_end_points' &&
        cmd.curve_id.startsWith('rim-')
      ) {
        const points = controls(cmd.curve_id)
        return { type: cmd.type, data: { start: points[0], end: points[2] } }
      }
      if (cmd.type === 'entity_get_parent_id')
        return { type: cmd.type, data: { entity_id: 'body' } }
      if (cmd.type === 'solid3d_get_common_edge') {
        const index = selections.findIndex((s) =>
          cmd.face_ids.includes(s.entityRef.side_faces[0])
        )
        return { type: cmd.type, data: { edge: `rim-${index}` } }
      }
      if (cmd.type === 'bounding_box') {
        const scale = baseUnitToMm(cmd.output_unit ?? 'mm')
        const id = cmd.entity_ids[0]
        const isRim = id?.startsWith('rim-')
        const sign = id === 'rim-0' ? 1 : -1
        const center = isRim
          ? point(sign * 10, sign * 10, id === 'rim-0' ? 2 : 7)
          : point(0, 0, 3.5)
        const dimensions = point(
          isRim ? 20 : 40,
          isRim ? 20 : 40,
          isRim ? 0 : 7
        )
        return {
          type: cmd.type,
          data: {
            center: {
              x: center.x / scale,
              y: center.y / scale,
              z: center.z / scale,
            },
            dimensions: {
              x: Math.abs(dimensions.x) / scale,
              y: Math.abs(dimensions.y) / scale,
              z: Math.abs(dimensions.z) / scale,
            },
          },
        }
      }
    })
    try {
      for (const hasLiveId of [true, false]) {
        const result = await modelingCommandCodemods['GDT Distance'].run({
          ast,
          kclManager,
          wasmInstance: instance,
          args: {
            objects: {
              graphSelections: selections.map((s) => ({
                ...s,
                engineEntityId: hasLiveId ? s.engineEntityId : undefined,
              })),
              otherSelections: [],
            },
          },
        })
        if (result instanceof Error) throw result
        const code = recast(result.modifiedAst, instance)
        if (code instanceof Error) throw code
        expect(code).toContain('gdt::distance(')
        expect(code).toContain(`framePlane = ${expected}`)
        expect(code).toContain(`framePosition = [0${unit},`)
        expect(code).toContain('firstRegion.tags.rim')
        expect(code).toContain('secondRegion.tags.rim')
        await enginelessExecutor(assertParse(code, instance), rustContext)
      }
    } finally {
      query.mockRestore()
    }
  }
)

it('places YZ hole rims and skips curve queries for an explicit position', async () => {
  const { instance, rustContext, kclManager, engineCommandManager } =
    await buildTheWorldAndNoEngineConnection()
  const ast = assertParse(
    `@settings(defaultLengthUnit = ft, kclVersion = 3.0)
support = offsetPlane(YZ, offset = 4mm)
profile = sketch(on = support) {
  outer = circle(center = [0mm, 0mm], start = [20mm, 0mm])
  left = circle(center = [-6mm, -1mm], start = [-3mm, -1mm])
  right = circle(center = [6mm, -1mm], start = [9mm, -1mm])
}
profileRegion = region(sketch = profile, point = [0mm, 10mm])
plate = extrude(profileRegion, length = 5mm)`,
    instance
  )
  const { artifactGraph } = await enginelessExecutor(ast, rustContext)
  const sweep = [...artifactGraph.values()].find((a) => a.type === 'sweep')
  if (!sweep?.pathId) throw new Error('Missing extrusion')
  const engineBodyId = sweep.pathId
  const capId = cap(artifactGraph, sweep, 'end')
  const otherSelections = ['left', 'right'].map((name, index) => {
    const segment = [...artifactGraph.values()].find(
      (a) =>
        a.type === 'segment' &&
        getSketchSegmentName(ast, a.id, artifactGraph, instance) === name
    )
    if (!segment) throw new Error('Missing rim segment')
    return {
      type: 'enginePrimitive' as const,
      entityId: name,
      parentEntityId: sweep.id,
      primitiveIndex: index + 1,
      primitiveType: 'edge' as const,
      entityRef: {
        type: 'edge' as const,
        side_faces: [capId, wall(artifactGraph, sweep, segment)],
      },
    }
  })
  kclManager.artifactGraph = artifactGraph
  kclManager.fileSettings = { defaultLengthUnit: 'ft' }

  const point = (y: number, z: number) => ({ x: 0, y, z })
  const rimY = (id: string) => (id === 'left' ? -6 : 6)
  const query = mockGeometry(engineCommandManager, (cmd) => {
    // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check -- Only these queries have mock geometry.
    switch (cmd.type) {
      case 'entity_get_parent_id':
        return { type: cmd.type, data: { entity_id: engineBodyId } }
      case 'face_is_planar':
        return {
          type: cmd.type,
          data: { z_axis: { x: 1, y: 0, z: 0 }, origin: point(0, 0) },
        }
      case 'curve_get_type':
        return { type: cmd.type, data: { curve_type: 'nurbs' } }
      case 'curve_get_end_points': {
        const seam = point(rimY(cmd.curve_id), 2)
        return { type: cmd.type, data: { start: seam, end: seam } }
      }
      case 'curve_get_control_points':
        return {
          type: cmd.type,
          data: {
            control_points: [
              [0, 3],
              [3, 3],
              [3, 0],
              [3, -3],
              [0, -3],
              [-3, -3],
              [-3, 0],
              [-3, 3],
              [0, 3],
            ].map(([dy, dz]) => point(rimY(cmd.curve_id) + dy, -1 + dz)),
          },
        }
      case 'bounding_box': {
        const unit = baseUnitToMm(cmd.output_unit ?? 'mm')
        const [id] = cmd.entity_ids
        const body = !id || id === engineBodyId
        return {
          type: cmd.type,
          data: {
            center: body ? point(0, 0) : point(rimY(id) / unit, 2 / unit),
            dimensions: body
              ? { x: 5 / unit, y: 40 / unit, z: 40 / unit }
              : point(0, 0),
          },
        }
      }
      default:
        return undefined
    }
  })
  try {
    const run = modelingCommandCodemods['GDT Distance'].run
    const context = { ast, kclManager, wasmInstance: instance }
    const args = {
      objects: { graphSelections: [], otherSelections },
      precision: variableZero('capEnd001', instance),
    }
    const result = await run({ ...context, args })
    if (result instanceof Error) throw result
    const code = recast(result.modifiedAst, instance)
    if (code instanceof Error) throw code
    expect(code).toContain('framePlane = YZ')
    expect(code).toContain('framePosition = [0ft, -0.0947ft]')
    expect(code).toContain('precision = capEnd001')
    expect(code).toContain('tagEnd = $capEnd002')
    expect(code).toContain('plate.faces.capEnd002')
    expect(code).toContain('profileRegion.tags.left')
    expect(code).toContain('profileRegion.tags.right')
    expect(code).not.toContain('edgeId(')

    query.mockClear()
    const zero = {
      valueAst: createArrayExpression([
        createLiteral(0, instance),
        createLiteral(0, instance),
      ]),
      valueText: '[0, 0]',
      valueCalculated: '[0, 0]',
    }
    const explicit = await run({
      ...context,
      args: { ...args, framePosition: zero },
    })
    if (explicit instanceof Error) throw explicit
    const explicitCode = recast(explicit.modifiedAst, instance)
    expect(explicitCode).toContain('framePlane = YZ')
    expect(explicitCode).toContain('framePosition = [0, 0]')
    expect(
      query.mock.calls.map(
        ([request]) => request.type === 'modeling_cmd_req' && request.cmd.type
      )
    ).toEqual(['bounding_box', 'face_is_planar'])

    for (const frame of [{}, { framePlane: 'YZ', framePosition: zero }]) {
      const closedRim = await run({
        ...context,
        args: {
          ...args,
          ...frame,
          objects: {
            graphSelections: [],
            otherSelections: [otherSelections[0]],
          },
        },
      })
      if (closedRim instanceof Error) throw closedRim
      const diameterCode = recast(closedRim.modifiedAst, instance)
      expect(diameterCode).toContain('gdt::diameter(')
      expect(diameterCode).not.toContain('gdt::distance(')
    }

    await enginelessExecutor(assertParse(code, instance), rustContext)
  } finally {
    query.mockRestore()
  }
})

it.each(['start', 'end'] as const)(
  'qualifies %s caps through their multi-region extrusion output',
  async (side) => {
    const { instance, rustContext } = await buildTheWorldAndNoEngineConnection()
    const ast = assertParse(
      `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  left = circle(center = [0mm, 0mm], start = [5mm, 0mm])
  right = circle(center = [20mm, 0mm], start = [25mm, 0mm])
}
leftRegion = region(segments = [profile.left])
rightRegion = region(segments = [profile.right])
plate = extrude([leftRegion, rightRegion], length = 5mm, tagStart = $start, tagEnd = $end)`,
      instance
    )
    const { artifactGraph } = await enginelessExecutor(ast, rustContext)
    const graphSelections = ['right', 'left'].map((name) => {
      const sweep = [...artifactGraph.values()].find((a) => {
        const path =
          a.type === 'sweep' && a.pathId
            ? artifactGraph.get(a.pathId)
            : undefined
        return (
          path?.type === 'path' &&
          getVariableNameFromNodePath(
            path.codeRef.pathToNode,
            ast,
            instance
          ) === `${name}Region`
        )
      })
      const segment = [...artifactGraph.values()].find(
        (a) =>
          a.type === 'segment' &&
          getSketchSegmentName(ast, a.id, artifactGraph, instance) === name
      )
      if (sweep?.type !== 'sweep' || !segment)
        throw new Error('Missing region output')
      return {
        entityRef: {
          type: 'edge' as const,
          side_faces: [
            wall(artifactGraph, sweep, segment),
            cap(artifactGraph, sweep, side),
          ],
        },
      }
    })
    const result = addDistanceGdt({
      ast,
      artifactGraph,
      objects: { graphSelections, otherSelections: [] },
      wasmInstance: instance,
    })
    if (result instanceof Error) throw result
    const code = recast(result.modifiedAst, instance)
    if (code instanceof Error) throw code
    expect(code.replace(/\s+/g, '')).toContain(
      `sideFaces=[rightRegion.tags.right,plate[1].faces.${side}]`
    )
    expect(code.replace(/\s+/g, '')).toContain(
      `sideFaces=[leftRegion.tags.left,plate[0].faces.${side}]`
    )
    await enginelessExecutor(result.modifiedAst, rustContext)
  }
)

it('keeps mixed graph and primitive edges tied to their own frame and names their body once', async () => {
  const { instance, rustContext, kclManager, engineCommandManager } =
    await buildTheWorldAndNoEngineConnection()
  const ast = assertParse(
    `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  outer = circle(center = [0mm, 0mm], start = [20mm, 0mm])
}
profileRegion = region(segments = [profile.outer])
extrude(profileRegion, length = 10mm, tagEnd = $end)`,
    instance
  )
  const { artifactGraph } = await enginelessExecutor(ast, rustContext)
  const sweep = [...artifactGraph.values()].find((a) => a.type === 'sweep')
  const segment = [...artifactGraph.values()].find((a) => a.type === 'segment')
  if (!sweep?.pathId || !segment) throw new Error('Missing body')
  kclManager.artifactGraph = artifactGraph
  const sideFaces = [
    wall(artifactGraph, sweep, segment),
    cap(artifactGraph, sweep, 'end'),
  ]

  const query = mockGeometry(engineCommandManager, (cmd) => {
    if (
      cmd.type === 'bounding_box' &&
      !cmd.entity_ids.some((id) => id.startsWith('edge'))
    ) {
      return {
        type: cmd.type,
        data: {
          center: { x: 0, y: 0, z: 0 },
          dimensions: { x: 40, y: 40, z: 10 },
        },
      }
    }
    if (cmd.type === 'entity_get_parent_id')
      return { type: cmd.type, data: { entity_id: sweep.id } }
    if (cmd.type === 'curve_get_end_points') {
      const start = { x: -5, y: -5, z: -5 }
      const axis = cmd.curve_id === 'edgeZ' ? 'z' : 'x'
      return { type: cmd.type, data: { start, end: { ...start, [axis]: 5 } } }
    }
  })
  const tagged = {
    engineEntityId: 'edgeX',
    entityRef: { type: 'edge' as const, side_faces: sideFaces },
  }
  try {
    const result = await modelingCommandCodemods['GDT Distance'].run({
      ast,
      kclManager,
      wasmInstance: instance,
      args: {
        precision: variableZero('body001', instance),
        objects: {
          graphSelections: [
            tagged,
            tagged,
            {
              engineEntityId: 'edgeA',
              entityRef: {
                type: 'edge',
                side_faces: ['missing-wall', 'missing-cap'],
              },
              engineTopologyFallback: { parentId: sweep.id, primitiveIndex: 1 },
            },
          ],
          otherSelections: [
            {
              type: 'enginePrimitive',
              primitiveType: 'edge',
              entityId: 'edgeZ',
              parentEntityId: sweep.id,
              primitiveIndex: 2,
            },
          ],
        },
      },
    })
    if (result instanceof Error) throw result
    const code = recast(result.modifiedAst, instance)
    if (code instanceof Error) throw code
    const [, taggedLength, graphLength, primitiveLength] =
      code.split('gdt::distance(')
    expect(code.split('gdt::distance(')).toHaveLength(4)
    expect(code.match(/body001 = 0/g)).toHaveLength(1)
    expect(code.match(/precision = body001/g)).toHaveLength(3)
    expect(code.match(/body002 = extrude\(/g)).toHaveLength(1)
    expect(taggedLength).toContain('body002.faces.end')
    expect(taggedLength).toContain('framePlane = XY')
    expect(graphLength).toContain('edgeId(body002, index = 1)')
    expect(graphLength).toContain('framePlane = XY')
    expect(primitiveLength).toContain('edgeId(body002, index = 2)')
    expect(primitiveLength).toContain('framePlane = XZ')
    await enginelessExecutor(result.modifiedAst, rustContext)
  } finally {
    query.mockRestore()
  }
})

it.each([
  { kind: 'side-by-side top caps', y: 12, z: 0, plane: 'XY' },
  { kind: 'stacked cylindrical walls', y: 0, z: 12, plane: 'XZ' },
])(
  'infers the plane for $kind and leaves the setback to KCL',
  async ({ kind, y, z, plane }) => {
    const { instance, rustContext, kclManager, engineCommandManager } =
      await buildTheWorldAndNoEngineConnection()
    const ast = assertParse(
      `@settings(kclVersion = 3.0)
profile1 = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [4mm, 0mm])
}
support = offsetPlane(XY, offset = ${z}mm)
profile2 = sketch(on = support) {
  circle2 = circle(center = [0mm, ${y}mm], start = [4mm, ${y}mm])
}
region1 = region(segments = [profile1.circle1])
region2 = region(segments = [profile2.circle2])
extrude(region1, length = 5mm)
extrude(region2, length = 5mm)`,
      instance
    )
    const { artifactGraph } = await enginelessExecutor(ast, rustContext)
    const caps = kind === 'side-by-side top caps'
    const faces = [...artifactGraph.values()]
      .filter((a) => a.type === 'sweep')
      .map((sweep, index) => {
        if (caps) return cap(artifactGraph, sweep, 'end')
        const segment = [...artifactGraph.values()].find(
          (a) =>
            a.type === 'segment' &&
            getSketchSegmentName(ast, a.id, artifactGraph, instance) ===
              'circle' + (index + 1)
        )
        if (!segment) throw new Error('Missing cylinder wall')
        return wall(artifactGraph, sweep, segment)
      })
    expect(faces).toHaveLength(2)
    kclManager.artifactGraph = artifactGraph
    const height = caps ? 5 : 2.5
    const query = mockGeometry(engineCommandManager, (cmd) => {
      if (cmd.type === 'face_get_center') {
        const pos =
          cmd.object_id === faces[0]
            ? { x: 0, y: 0, z: height }
            : { x: 0, y, z: height + z }
        return { type: cmd.type, data: { pos } }
      }
    })
    try {
      const result = await modelingCommandCodemods['GDT Distance'].run({
        ast,
        kclManager,
        wasmInstance: instance,
        args: {
          objects: {
            graphSelections: faces.map((face_id) => ({
              entityRef: { type: 'face', face_id },
            })),
            otherSelections: [],
          },
        },
      })
      if (result instanceof Error) throw result
      const code = recast(result.modifiedAst, instance)
      expect(code).toContain('framePlane = ' + plane)
      expect(code).not.toContain('framePosition =')
    } finally {
      query.mockRestore()
    }
  }
)

it('uses endpoint midpoints to infer the plane when straight edge bounds are missing', async () => {
  const { instance, engineCommandManager, rustContext } =
    await buildTheWorldAndNoEngineConnection()
  const query = mockGeometry(engineCommandManager, (cmd) => {
    if (cmd.type === 'curve_get_end_points') {
      const z = cmd.curve_id === 'upper' ? 20 : 0
      return {
        type: cmd.type,
        data: { start: { x: -10, y: 0, z }, end: { x: 10, y: 0, z } },
      }
    }
    if (cmd.type === 'curve_get_type')
      return { type: cmd.type, data: { curve_type: 'line' } }
    if (cmd.type === 'entity_get_parent_id')
      return { type: cmd.type, data: { entity_id: 'body' } }
    if (
      cmd.type === 'bounding_box' &&
      !cmd.entity_ids.some((id) => ['upper', 'lower'].includes(id))
    ) {
      return {
        type: cmd.type,
        data: {
          center: { x: 0, y: 0, z: 10 },
          dimensions: { x: 20, y: 5, z: 20 },
        },
      }
    }
  })
  const target = (engineEntityId: string): DistanceSelectionTarget => ({
    isEdge: true,
    selection: { engineEntityId },
  })
  try {
    const defaults = await getDistanceFrameDefaults({
      data: {},
      measurements: [{ targets: [target('lower'), target('upper')] }],
      engineCommandManager,
      wasmInstance: instance,
      rustContext,
    })
    if (defaults instanceof Error) throw defaults
    expect(defaults.measurements[0].framePlane).toBe('XZ')
    expect(query).not.toHaveBeenCalledWith(
      expect.objectContaining({
        cmd: {
          type: 'bounding_box',
          entity_ids: ['lower', 'upper'],
          output_unit: 'mm',
        },
      })
    )
  } finally {
    query.mockRestore()
  }
})

it('infers the same plane for graph and viewport references to opposite caps without engine geometry', async () => {
  const { instance, engineCommandManager, rustContext } =
    await buildTheWorldAndNoEngineConnection()
  const ast = assertParse(
    `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle(center = [0mm, 0mm], start = [5mm, 0mm])
}
plate = extrude(region(sketch = profile, point = [0mm, 0mm]), length = 20mm)`,
    instance
  )
  const { artifactGraph } = await enginelessExecutor(ast, rustContext)
  const sweep = [...artifactGraph.values()].find((a) => a.type === 'sweep')
  if (!sweep?.pathId) throw new Error('Missing sweep')
  const graph: [DistanceSelectionTarget, DistanceSelectionTarget] = [
    {
      isEdge: true,
      selection: {
        engineEntityId: 'start-rim',
        entityRef: {
          type: 'edge',
          side_faces: [cap(artifactGraph, sweep, 'start'), 'wall'],
        },
      },
    },
    {
      isEdge: true,
      selection: {
        engineEntityId: 'end-rim',
        entityRef: {
          type: 'edge',
          side_faces: [cap(artifactGraph, sweep, 'end'), 'wall'],
        },
      },
    },
  ]
  const viewport = graph.map(
    ({ selection }, primitiveIndex): DistanceSelectionTarget => ({
      isEdge: true,
      selection: {
        type: 'enginePrimitive',
        primitiveType: 'edge',
        parentEntityId: sweep.id,
        primitiveIndex,
        entityId: primitiveIndex === 0 ? 'start-rim' : 'end-rim',
        entityRef: selection?.entityRef,
      },
    })
  )
  const query = mockGeometry(engineCommandManager, () => undefined)
  try {
    const defaults = await getDistanceFrameDefaults({
      data: {},
      measurements: [
        { targets: graph },
        { targets: [viewport[0], viewport[1]] },
      ],
      artifactGraph,
      engineCommandManager,
      wasmInstance: instance,
      rustContext,
    })
    if (defaults instanceof Error) throw defaults
    expect(defaults.measurements.map(({ framePlane }) => framePlane)).toEqual([
      'XZ',
      'XZ',
    ])
  } finally {
    query.mockRestore()
  }
})
