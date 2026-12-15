import type {
  ModelingCmd,
  OkModelingCmdResponse,
  UnitArea,
  UnitLength,
  UnitVolume,
} from '@kittycad/lib'
import type { OpenCascadeInstance, TopoDS_Shape } from 'replicad-opencascadejs'
import { type Body, withHandles } from '@src/lib/openCascade/geometry'

// Native geometry uses millimeters regardless of the document's display units.
const mm: Record<UnitLength, number> = {
  mm: 1,
  cm: 10,
  m: 1000,
  in: 25.4,
  ft: 304.8,
  yd: 914.4,
}
const mm2: Record<UnitArea, number> = {
  mm2: 1,
  cm2: 100,
  dm2: 1e4,
  m2: 1e6,
  km2: 1e12,
  in2: mm.in ** 2,
  ft2: mm.ft ** 2,
  yd2: mm.yd ** 2,
}
const mm3: Record<UnitVolume, number> = {
  mm3: 1,
  cm3: 1000,
  m3: 1e9,
  in3: mm.in ** 3,
  ft3: mm.ft ** 3,
  yd3: mm.yd ** 3,
  l: 1e6,
  ml: 1000,
  usgal: 3785411.784,
  usfloz: 3785411.784 / 128,
}
const kg = { kg: 1, g: 0.001, lb: 0.45359237 }

export function measure(
  oc: OpenCascadeInstance,
  bodies: [string, Body][],
  cmd: ModelingCmd
): OkModelingCmdResponse | Error | undefined {
  function find(id: string) {
    for (const [bodyId, body] of bodies) {
      const native = body.mesh.native
      if (id === bodyId) return native.shape
      const shape = native.faces.get(id) ?? native.edges.get(id)
      if (shape) return shape
    }
  }

  if (cmd.type === 'bounding_box') {
    const shapes = cmd.entity_ids.length
      ? cmd.entity_ids.map(find)
      : bodies.map(([, body]) => body.mesh.native.shape)
    const unit = mm[cmd.output_unit ?? 'mm']
    return withHandles((own) => {
      const bounds = own(new oc.Bnd_Box())
      for (const shape of shapes) {
        if (!shape) return new Error('Unknown OpenCascade bounds target')
        oc.BRepBndLib.AddOptimal(shape, bounds, false, false)
      }
      if (bounds.IsVoid()) return new Error('No geometry to bound')
      const a = own(bounds.CornerMin()),
        b = own(bounds.CornerMax())
      const center = {
        x: (a.X() + b.X()) / (2 * unit),
        y: (a.Y() + b.Y()) / (2 * unit),
        z: (a.Z() + b.Z()) / (2 * unit),
      }
      const dimensions = {
        x: (b.X() - a.X()) / unit,
        y: (b.Y() - a.Y()) / unit,
        z: (b.Z() - a.Z()) / unit,
      }
      return { type: cmd.type, data: { center, dimensions } }
    })
  }
  if (cmd.type === 'solid3d_get_edge_uuid') {
    const body = bodies.find(([id]) => id === cmd.object_id)?.[1]
    const edge_id =
      body?.mesh.topology.brep.edges[cmd.edge_index]?.extras.KITTYCAD.uuid
    return edge_id
      ? { type: cmd.type, data: { edge_id } }
      : new Error('No such edge exists at the requested index')
  }
  if (cmd.type === 'edge_get_length') {
    for (const [, body] of bodies) {
      const edge = body.mesh.native.edges.get(cmd.edge_id)
      if (!edge) continue
      const length = withHandles((own) => {
        const properties = own(new oc.GProp_GProps())
        oc.BRepGProp.LinearProperties(edge, properties, false, false)
        return properties.Mass()
      })
      return { type: cmd.type, data: { length } }
    }
    return new Error('Unknown OpenCascade edge')
  }
  if (cmd.type === 'entity_get_distance') {
    const left = find(cmd.entity_id1)
    const right = find(cmd.entity_id2)
    if (!left || !right) return new Error('Unknown OpenCascade distance target')
    if (cmd.distance_type.type !== 'on_axis')
      return new Error('Choose an axis to measure OpenCascade distances.')
    const axis = cmd.distance_type.axis
    function interval(shape: TopoDS_Shape) {
      return withHandles((own) => {
        const box = own(new oc.Bnd_Box())
        oc.BRepBndLib.AddOptimal(shape, box, false, false)
        const a = own(box.CornerMin())
        const b = own(box.CornerMax())
        return axis === 'x'
          ? [a.X(), b.X()]
          : axis === 'y'
            ? [a.Y(), b.Y()]
            : [a.Z(), b.Z()]
      })
    }
    const [a, b] = interval(left)
    const [c, d] = interval(right)
    return {
      type: cmd.type,
      data: {
        min_distance: Math.max(0, c - b, a - d),
        max_distance: Math.max(d - a, b - c),
      },
    }
  }
  if (
    cmd.type !== 'surface_area' &&
    cmd.type !== 'volume' &&
    cmd.type !== 'mass' &&
    cmd.type !== 'center_of_mass'
  )
    return

  // An empty selection in Physical Analysis means every visible body.
  const ids = cmd.entity_ids.length
    ? new Set(cmd.entity_ids)
    : bodies.map(([id]) => id)
  const selected: Body[] = []
  let area = 0
  for (const id of ids) {
    if (cmd.type === 'surface_area') {
      const shape = find(id)
      if (!shape) return new Error('Unknown OpenCascade surface')
      area += withHandles((own) => {
        const properties = own(new oc.GProp_GProps())
        oc.BRepGProp.SurfaceProperties(shape, properties, false, false)
        return properties.Mass()
      })
    } else {
      const body = bodies.find(([key]) => key === id)?.[1]
      if (!body) return new Error('Unknown OpenCascade body')
      if (body.volume !== undefined) selected.push(body)
    }
  }
  if (cmd.type === 'surface_area')
    return {
      type: cmd.type,
      data: {
        surface_area: area / mm2[cmd.output_unit],
        output_unit: cmd.output_unit,
      },
    }
  const volume = selected.reduce((sum, body) => sum + (body.volume ?? 0), 0)
  if (cmd.type === 'volume')
    return {
      type: cmd.type,
      data: {
        volume: volume / mm3[cmd.output_unit],
        output_unit: cmd.output_unit,
      },
    }
  if (cmd.type === 'mass') {
    const density =
      cmd.material_density *
      (cmd.material_density_unit === 'lb:ft3' ? kg.lb / mm3.ft3 : 1 / mm3.m3)
    return {
      type: cmd.type,
      data: {
        mass: (density * volume) / kg[cmd.output_unit],
        output_unit: cmd.output_unit,
      },
    }
  }
  if (!volume) return new Error('Center of mass requires a solid.')
  const center_of_mass = withHandles((own) => {
    const total = own(new oc.GProp_GProps())
    for (const body of selected) {
      const properties = own(new oc.GProp_GProps())
      oc.BRepGProp.VolumeProperties(
        body.mesh.native.shape,
        properties,
        true,
        false,
        false
      )
      total.Add(properties, 1)
    }
    const center = own(total.CentreOfMass())
    const unit = mm[cmd.output_unit]
    return { x: center.X() / unit, y: center.Y() / unit, z: center.Z() / unit }
  })
  return {
    type: cmd.type,
    data: { center_of_mass, output_unit: cmd.output_unit },
  }
}
