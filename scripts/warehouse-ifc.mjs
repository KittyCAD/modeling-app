import { createHash } from 'node:crypto'
import { Euler, Vector3 } from 'three'

// IFC4 product class and the attributes following IfcElement.Tag.
const classes = {
  footing: ['IFCFOOTING', '.PAD_FOOTING.'],
  pedestal: ['IFCFOOTING', '.USERDEFINED.'],
  gradeBeam: ['IFCFOOTING', '.FOOTING_BEAM.'],
  subbase: ['IFCBUILDINGELEMENTPART', '.USERDEFINED.'],
  vaporBarrier: ['IFCCOVERING', '.MEMBRANE.'],
  slab: ['IFCSLAB', '.BASESLAB.'],
  apron: ['IFCSLAB', '.USERDEFINED.'],
  basePlate: ['IFCDISCRETEACCESSORY', '.ANCHORPLATE.'],
  anchor: ['IFCMECHANICALFASTENER', '$,$,.ANCHORBOLT.'],
  columnWeb: ['IFCCOLUMN', '.COLUMN.'],
  columnFlange: ['IFCPLATE', '.USERDEFINED.'],
  capPlate: ['IFCPLATE', '.USERDEFINED.'],
  trussBottom: ['IFCMEMBER', '.CHORD.'],
  trussTop: ['IFCMEMBER', '.CHORD.'],
  trussPost: ['IFCMEMBER', '.POST.'],
  trussWeb: ['IFCMEMBER', '.BRACE.'],
  purlin: ['IFCMEMBER', '.PURLIN.'],
  roofLiner: ['IFCCOVERING', '.INSULATION.'],
  roofSheet: ['IFCSLAB', '.ROOF.'],
  ridgeCap: ['IFCCOVERING', '.ROOFING.'],
  gutter: ['IFCPIPESEGMENT', '.GUTTER.'],
  downpipe: ['IFCPIPESEGMENT', '.RIGIDSEGMENT.'],
  wall: ['IFCWALL', '.STANDARD.'],
  gable: ['IFCCOVERING', '.CLADDING.'],
  clerestory: ['IFCWINDOW', '$,$,.WINDOW.,$,$'],
  mullion: ['IFCMEMBER', '.MULLION.'],
  transom: ['IFCMEMBER', '.MEMBER.'],
  girt: ['IFCMEMBER', '.MEMBER.'],
  exitFrame: ['IFCMEMBER', '.MEMBER.'],
  exitLeaf: ['IFCDOOR', '$,$,.DOOR.,$,$'],
  pushBar: ['IFCDISCRETEACCESSORY', '.USERDEFINED.'],
  overheadFrame: ['IFCMEMBER', '.MEMBER.'],
  overheadDoor: ['IFCDOOR', '$,$,.DOOR.,$,$'],
  overheadTrack: ['IFCMEMBER', '.USERDEFINED.'],
  dockFrame: ['IFCMEMBER', '.MEMBER.'],
  dockDoor: ['IFCDOOR', '$,$,.DOOR.,$,$'],
  dockSeal: ['IFCDISCRETEACCESSORY', '.USERDEFINED.'],
  dockBumper: ['IFCDISCRETEACCESSORY', '.USERDEFINED.'],
  dockGuard: ['IFCDISCRETEACCESSORY', '.USERDEFINED.'],
  dockLeveller: ['IFCPLATE', '.USERDEFINED.'],
  dockLip: ['IFCPLATE', '.USERDEFINED.'],
  dockEdge: ['IFCPLATE', '.USERDEFINED.'],
  officeRoof: ['IFCSLAB', '.ROOF.'],
  officeWall: ['IFCWALL', '.STANDARD.'],
  officeFrame: ['IFCMEMBER', '.MULLION.'],
  officeGlass: ['IFCWINDOW', '$,$,.WINDOW.,$,$'],
  packTop: ['IFCPLATE', '.USERDEFINED.'],
  packFrame: ['IFCMEMBER', '.MEMBER.'],
  manufacturingTape: ['IFCCOVERING', '.FLOORING.'],
  assemblyTape: ['IFCCOVERING', '.FLOORING.'],
  deliveryTape: ['IFCCOVERING', '.FLOORING.'],
  packingTape: ['IFCCOVERING', '.FLOORING.'],
  portalTape: ['IFCCOVERING', '.FLOORING.'],
}

// IFC encodes a 128-bit GlobalId with 22 digits from its own base-64 alphabet.
function guid(name) {
  const digits =
    '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$'
  const hash = createHash('sha256').update(`Warehouse 01/${name}`).digest('hex')
  let bits = BigInt(`0x${hash.slice(0, 32)}`)
  let id = ''
  for (let i = 0; i < 22; i++) {
    id = digits[Number(bits & 63n)] + id
    bits >>= 6n
  }
  return `'${id}'`
}

function real(n) {
  if (!Number.isFinite(n)) {
    throw new Error('Expected a finite IFC coordinate')
  }
  const [base, exponent] = n.toString().split('e')
  return (
    (base.includes('.') ? base : `${base}.`) + (exponent ? `E${exponent}` : '')
  )
}

function label(text) {
  if (typeof text !== 'string' || !/^[ -~]{1,240}$/.test(text)) {
    throw new Error('Expected a printable ASCII family or material name')
  }
  return `'${text.replaceAll("'", "''").replaceAll('\\', '\\\\')}'`
}

/** Build an IFC4 snapshot from the same metre-based schedule as the viewer. */
export function warehouseIfc(model) {
  if (model.units !== 'm' || !model.families.length) {
    throw new Error('Expected a non-empty warehouse schedule in metres')
  }
  const data = []
  function add(type, args) {
    const ref = `#${data.length + 1}`
    data.push(`${ref}=${type}(${args});`)
    return ref
  }
  const point = (...xyz) => add('IFCCARTESIANPOINT', `(${xyz.map(real)})`)
  const direction = (v) => add('IFCDIRECTION', `(${v.toArray().map(real)})`)
  const axis = (p, z = '$', x = '$') =>
    add('IFCAXIS2PLACEMENT3D', `${p},${z},${x}`)
  const origin = axis(point(0, 0, 0))
  const up = direction(new Vector3(0, 0, 1))
  const context = add(
    'IFCGEOMETRICREPRESENTATIONCONTEXT',
    `$,'Model',3,1.E-7,${origin},$`
  )
  const metres = add('IFCSIUNIT', '*,.LENGTHUNIT.,$,.METRE.')
  const area = add('IFCSIUNIT', '*,.AREAUNIT.,$,.SQUARE_METRE.')
  const volume = add('IFCSIUNIT', '*,.VOLUMEUNIT.,$,.CUBIC_METRE.')
  const units = add('IFCUNITASSIGNMENT', `(${metres},${area},${volume})`)
  let parent = add(
    'IFCPROJECT',
    `${guid('project')},$,'Warehouse 01',$,$,$,'Concept',(${context}),${units}`
  )
  let placement = '$'
  for (const [type, name, extra] of [
    ['IFCSITE', 'Concept site', '$,$,$,$,$'],
    ['IFCBUILDING', 'Warehouse 01', '$,$,$'],
    ['IFCBUILDINGSTOREY', 'Ground floor', '0.'],
  ]) {
    placement = add('IFCLOCALPLACEMENT', `${placement},${origin}`)
    const child = add(
      type,
      `${guid(type)},$,'${name}',$,$,${placement},$,$,.ELEMENT.,${extra}`
    )
    add(
      'IFCRELAGGREGATES',
      `${guid(`link/${type}`)},$,$,$,${parent},(${child})`
    )
    parent = child
  }

  const materials = new Map()
  const products = []
  const names = new Set()
  const sections = new Map()
  function section(width, depth, height) {
    const key = [width, depth, height].join('/')
    if (sections.has(key)) {
      return sections.get(key)
    }
    // Extrusion starts half a height below the rotated local origin.
    const bottom = axis(point(0, 0, -height / 2))
    const profile = add(
      'IFCRECTANGLEPROFILEDEF',
      `.AREA.,$,$,${real(width)},${real(depth)}`
    )
    const solid = add(
      'IFCEXTRUDEDAREASOLID',
      `${profile},${bottom},${up},${real(height)}`
    )
    const quantities = [
      add('IFCQUANTITYLENGTH', `'LocalX',$,$,${real(width)},$`),
      add('IFCQUANTITYLENGTH', `'LocalY',$,$,${real(depth)},$`),
      add('IFCQUANTITYLENGTH', `'LocalZ',$,$,${real(height)},$`),
      add(
        'IFCQUANTITYVOLUME',
        `'GrossVolume',$,$,${real(width * depth * height)},$`
      ),
    ]
    const sizes = add(
      'IFCELEMENTQUANTITY',
      `${guid(`sizes/${key}`)},$,'KCL dimensions',$,'Gross rectangular envelope',(${quantities})`
    )
    const group = { solid, sizes, elements: [] }
    sections.set(key, group)
    return group
  }
  for (const { id, material, elements } of model.families) {
    if (names.has(id) || !elements.length) {
      throw new Error('Duplicate or empty IFC family')
    }
    names.add(id)
    const [type, attrs] = Object.hasOwn(classes, id)
      ? classes[id]
      : ['IFCBUILDINGELEMENTPROXY', '.USERDEFINED.']
    const group = materials.get(material) ?? []
    materials.set(material, group)
    for (const [i, element] of elements.entries()) {
      const [x, y, z, width, depth, height, rx, ry, rz] = element
      if (
        element.length !== 9 ||
        !element.every(Number.isFinite) ||
        Math.min(width, depth, height) <= 0
      ) {
        throw new Error(`Invalid IFC dimensions for ${id}`)
      }
      const tag = `${id}-${i + 1}`
      const rad = Math.PI / 180
      const rotation = new Euler(rx * rad, ry * rad, rz * rad, 'XYZ')
      const localZ = direction(new Vector3(0, 0, 1).applyEuler(rotation))
      const localX = direction(new Vector3(1, 0, 0).applyEuler(rotation))
      const frame = axis(point(x, y, z), localZ, localX)
      const location = add('IFCLOCALPLACEMENT', `${placement},${frame}`)
      const size = section(width, depth, height)
      const body = add(
        'IFCSHAPEREPRESENTATION',
        `${context},'Body','SweptSolid',(${size.solid})`
      )
      const shape = add('IFCPRODUCTDEFINITIONSHAPE', `$,$,(${body})`)
      const product = add(
        type,
        `${guid(`element/${tag}`)},$,${label(tag)},$,${label(id)},${location},${shape},${label(tag)},${attrs}`
      )
      products.push(product)
      group.push(product)
      size.elements.push(product)
    }
  }
  for (const [key, { sizes, elements }] of sections) {
    add(
      'IFCRELDEFINESBYPROPERTIES',
      `${guid(`dimension link/${key}`)},$,$,$,(${elements}),${sizes}`
    )
  }
  for (const [name, elements] of materials) {
    const material = add('IFCMATERIAL', `${label(name)},$,$`)
    add(
      'IFCRELASSOCIATESMATERIAL',
      `${guid(`material/${name}`)},$,$,$,(${elements}),${material}`
    )
  }
  add(
    'IFCRELCONTAINEDINSPATIALSTRUCTURE',
    `${guid('floor contents')},$,$,$,(${products}),${parent}`
  )
  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('Spatial review only'),'2;1');
FILE_NAME('warehouse.ifc','${new Date().toISOString().slice(0, 19)}',('Zoo Play'),('Zoo'),'Warehouse KCL','Zoo Design Studio','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
${data.join('\n')}
ENDSEC;
END-ISO-10303-21;
`
}
