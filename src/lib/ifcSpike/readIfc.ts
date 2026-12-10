import { requireIfc } from '@src/lib/ifcSpike/validation'
import * as IFC from 'web-ifc'
import { Matrix4, Vector3 } from 'three'
import {
  ifcClass,
  isPart,
  kinds,
  validateItems,
  type Geometry,
  type Item,
  type MeshData,
} from '@src/lib/ifcSpike/model'

export interface ImportedIfc {
  items: Item[]
  geometry: Geometry
}
type Handle = { value: number }

export function decodeIfc(api: IFC.IfcAPI, bytes: Uint8Array): ImportedIfc {
  const model = api.OpenModel(bytes)
  requireIfc(model >= 0, 'Could not open this IFC file.')
  try {
    const idsOf = (type: number) => {
      const ids = api.GetLineIDsWithType(model, type)
      return Array.from({ length: ids.size() }, (_, i) => ids.get(i))
    }
    const get = (id: number) => api.GetLine(model, id)
    const items = new Map<number, Item>()
    for (const kind of kinds) {
      for (const id of idsOf(
        api.GetTypeCodeFromName(ifcClass(kind).toUpperCase())
      )) {
        const obj = get(id)
        items.set(id, {
          id: obj.GlobalId.value,
          name: obj.Name?.value || ifcClass(kind),
          tag: obj.Tag?.value || obj.GlobalId.value,
          kind,
          body: isPart(kind) ? String(id) : undefined,
          properties: Object.create(null),
        })
      }
    }
    for (const type of [
      IFC.IFCRELAGGREGATES,
      IFC.IFCRELCONTAINEDINSPATIALSTRUCTURE,
    ]) {
      for (const id of idsOf(type)) {
        const rel = get(id)
        const parent = items.get(
          (rel.RelatingObject ?? rel.RelatingStructure).value
        )
        for (const child of (rel.RelatedObjects ??
          rel.RelatedElements) as Handle[]) {
          const item = items.get(child.value)
          requireIfc(
            parent && item,
            'This prototype cannot display one of the IFC classes in this hierarchy.'
          )
          requireIfc(
            !item.parent || item.parent === parent.id,
            'Multiple parents for ' + item.name
          )
          item.parent = parent.id
        }
      }
    }
    for (const id of idsOf(IFC.IFCRELDEFINESBYPROPERTIES)) {
      const rel = get(id)
      const pset = get(rel.RelatingPropertyDefinition.value)
      for (const ref of rel.RelatedObjects as Handle[]) {
        const item = items.get(ref.value)
        if (!item) continue
        for (const propRef of (pset.HasProperties ?? []) as Handle[]) {
          const prop = get(propRef.value)
          if (!prop.Name || prop.NominalValue?.value == null) continue
          const name = prop.Name.value
          const value = String(prop.NominalValue.value)
          if (
            pset.Name?.value === 'Zoo_Identification' &&
            name === 'EquipmentTag'
          )
            item.tag = value
          else item.properties![name] = value
        }
      }
    }
    const geometry: Geometry = new Map()
    const point = new Vector3()
    api.StreamAllMeshes(model, (flat) => {
      const item = items.get(flat.expressID)
      if (!item?.body) return
      const mesh: MeshData = { points: [], triangles: [] }
      for (let j = 0; j < flat.geometries.size(); j++) {
        const placed = flat.geometries.get(j)
        const shape = api.GetGeometry(model, placed.geometryExpressID)
        try {
          const vertices = api.GetVertexArray(
            shape.GetVertexData(),
            shape.GetVertexDataSize()
          )
          const indices = api.GetIndexArray(
            shape.GetIndexData(),
            shape.GetIndexDataSize()
          )
          const matrix = new Matrix4().fromArray(placed.flatTransformation)
          const offset = mesh.points.length
          for (let i = 0; i < vertices.length; i += 6)
            mesh.points.push(
              point.fromArray(vertices, i).applyMatrix4(matrix).toArray()
            )
          for (let i = 0; i < indices.length; i += 3)
            mesh.triangles.push([
              offset + indices[i],
              offset + indices[i + 1],
              offset + indices[i + 2],
            ])
        } finally {
          shape.delete()
        }
      }
      if (mesh.triangles.length) geometry.set(item.body, mesh)
    })
    const records = validateItems([...items.values()])
    for (const item of records) {
      requireIfc(
        !item.body || geometry.has(item.body),
        'Missing IFC geometry for ' + item.tag
      )
    }
    return { items: records, geometry }
  } finally {
    api.CloseModel(model)
  }
}

export async function openIfc(file: File) {
  const { default: wasmUrl } = await import('web-ifc/web-ifc.wasm?url')
  const api = new IFC.IfcAPI()
  await api.Init(() => wasmUrl, true)
  try {
    return decodeIfc(api, new Uint8Array(await file.arrayBuffer()))
  } finally {
    api.Dispose()
  }
}
