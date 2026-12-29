import {
  type Geometry,
  type Item,
  ifcClass,
  indexModel,
  projectOf,
} from '@src/lib/modelTree/model'
import { requireIfc } from '@src/lib/modelTree/validation'
import { v5 as uuid } from 'uuid'

const alphabet =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$'
function guid(key: string, namespace: string) {
  let value = BigInt(`0x${uuid(key, namespace).replaceAll('-', '')}`)
  let result = ''
  for (let i = 0; i < 22; i++) {
    result = alphabet[Number(value % 64n)] + result
    value /= 64n
  }
  return `'${result}'`
}
function quote(value: string) {
  const encoded = value.replace(/'|(?:\\|[^ -~])+/g, (chunk) => {
    if (chunk === "'") {
      return "''"
    }
    let hex = ''
    for (let i = 0; i < chunk.length; i++) {
      hex += chunk.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')
    }
    return `\\X2\\${hex}\\X0\\`
  })
  return `'${encoded}'`
}
function real(value: number) {
  requireIfc(Number.isFinite(value), 'Non-finite mesh coordinate')
  const decimal = Number(value.toFixed(9)).toString().toUpperCase()
  if (
    decimal.includes('.') ||
    (!decimal.includes('E') && !Number.isInteger(Number(decimal)))
  ) {
    return decimal
  }
  return decimal.includes('E') ? decimal.replace('E', '.E') : `${decimal}.`
}

export function writeIfc(items: Item[], geometry: Geometry) {
  const project = projectOf(items)
  const namespace = uuid(project.id, uuid.URL)
  const lines: string[] = []
  const add = (line: string) => {
    lines.push(`#${lines.length + 1}=${line};`)
    return `#${lines.length}`
  }
  const origin = add('IFCCARTESIANPOINT((0.,0.,0.))')
  const axis = add(`IFCAXIS2PLACEMENT3D(${origin},$,$)`)
  const context = add(
    `IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-7,${axis},$)`
  )
  const unit = add('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)')
  const units = add(`IFCUNITASSIGNMENT((${unit}))`)
  const refs = new Map<string, string>()
  function reference(item: Item) {
    const ref = refs.get(item.id)
    requireIfc(ref, `Missing IFC reference for ${item.tag}`)
    return ref
  }
  const placements = new Map<string, string>()
  const index = indexModel(items)
  const ordered = [...items].sort(
    (a, b) => index.ancestors(a).length - index.ancestors(b).length
  )
  for (const n of ordered) {
    const args = [
      guid(`object/${n.id}`, namespace),
      '$',
      quote(n.name),
      '$',
      '$',
    ]
    if (n.kind === 'Project') {
      refs.set(
        n.id,
        add(
          'IFCPROJECT(' +
            [...args, '$', '$', `(${context})`, units].join(',') +
            ')'
        )
      )
      continue
    }
    const parent = n.parent && placements.get(n.parent)
    const place = add(`IFCLOCALPLACEMENT(${parent ?? '$'},${axis})`)
    placements.set(n.id, place)
    let shape = '$'
    if (n.body) {
      const mesh = geometry.get(n.body)
      requireIfc(mesh?.triangles.length, `Missing triangles for ${n.tag}`)
      const points = add(
        'IFCCARTESIANPOINTLIST3D((' +
          mesh.points
            .map(([x, y, z]) => `(${[x, -z, y].map(real).join(',')})`)
            .join(',') +
          '))'
      )
      const faces = add(
        'IFCTRIANGULATEDFACESET(' +
          points +
          ',$,$,(' +
          mesh.triangles
            .map((t) => `(${t.map((i) => i + 1).join(',')})`)
            .join(',') +
          '),$)'
      )
      const rep = add(
        'IFCSHAPEREPRESENTATION(' +
          context +
          ",'Body','Tessellation',(" +
          faces +
          '))'
      )
      shape = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`)
    }
    args.push(place, shape)
    if (n.kind === 'Building') {
      args.push('$', '.ELEMENT.', '$', '$', '$')
    } else if (n.kind === 'Storey') {
      args.push('$', '.ELEMENT.', '$')
    } else if (n.kind === 'Assembly') {
      args.push(quote(n.tag), '.NOTDEFINED.', '.NOTDEFINED.')
    } else {
      args.push(quote(n.tag), '.NOTDEFINED.')
    }
    refs.set(n.id, add(`${ifcClass(n.kind).toUpperCase()}(${args.join(',')})`))
  }
  for (const n of items) {
    const id = reference(n)
    const groups = new Map<string, string[]>()
    for (const child of index.children(n.id)) {
      const spatial =
        (n.kind === 'Storey' || n.kind === 'Building') &&
        child.kind !== 'Storey'
      const rel = spatial
        ? 'IFCRELCONTAINEDINSPATIALSTRUCTURE'
        : 'IFCRELAGGREGATES'
      const refsForGroup = groups.get(rel) ?? []
      refsForGroup.push(reference(child))
      groups.set(rel, refsForGroup)
    }
    for (const [rel, children] of groups) {
      const list = `(${children.join(',')})`
      const ends = rel === 'IFCRELAGGREGATES' ? [id, list] : [list, id]
      add(
        rel +
          '(' +
          [guid(`rel/${rel}/${n.id}`, namespace), '$', '$', '$', ...ends].join(
            ','
          ) +
          ')'
      )
    }
    const props = {
      ...n.properties,
      EquipmentTag: n.tag,
      AssemblyPath: index
        .ancestors(n)
        .map((a) => a.tag)
        .join(' / '),
    }
    const properties = Object.entries(props).map(([key, value]) =>
      add(
        'IFCPROPERTYSINGLEVALUE(' +
          quote(key) +
          ',$,IFCTEXT(' +
          quote(value) +
          '),$)'
      )
    )
    const pset = add(
      'IFCPROPERTYSET(' +
        guid(`pset/${n.id}`, namespace) +
        ",$,'Zoo_Identification',$,(" +
        properties.join(',') +
        '))'
    )
    add(
      'IFCRELDEFINESBYPROPERTIES(' +
        guid(`properties/${n.id}`, namespace) +
        ',$,$,$,(' +
        id +
        '),' +
        pset +
        ')'
    )
  }
  return [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('Zoo model tree'),'2;1');",
    "FILE_NAME('model.ifc'," +
      quote(new Date().toISOString()) +
      ",('Zoo'),('Zoo'),'Zoo modeling-app','Zoo modeling-app','');",
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
    ...lines,
    'ENDSEC;',
    'END-ISO-10303-21;',
    '',
  ].join('\n')
}

export async function downloadIfc(
  items: Item[],
  exportGeometry: (items: Item[], signal: AbortSignal) => Promise<Geometry>,
  signal: AbortSignal
) {
  signal.throwIfAborted()
  const geometry = await exportGeometry(items, signal)
  signal.throwIfAborted()
  const project = projectOf(items)
  const name = `${project.tag}.ifc`
  const file = new Blob([writeIfc(items, geometry)], {
    type: 'application/x-step',
  })
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
  return name
}
