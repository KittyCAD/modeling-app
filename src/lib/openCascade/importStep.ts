import type { ModelingCmd } from '@kittycad/lib'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'
import {
  type Body,
  tessellate,
  withHandles,
} from '@src/lib/openCascade/geometry'

/** One KCL import owns all roots of the STEP assembly and their pickable subshapes. */
export function importStep(
  oc: OpenCascadeInstance,
  cmd: Extract<ModelingCmd, { type: 'import_files' }>
): Body | Error {
  const { format, files } = cmd
  if (
    format.type !== 'step' ||
    files.length !== 1 ||
    format.target_representation === 'mesh' ||
    format.split_closed_faces
  )
    return new Error(
      'OpenCascade requires a single STEP file with a B-rep target and unsplit faces'
    )
  const { coords } = format
  if (
    coords &&
    (coords.up.axis !== 'z' ||
      coords.up.direction !== 'positive' ||
      coords.forward.axis !== 'y' ||
      coords.forward.direction !== 'negative')
  )
    return new Error(
      'OpenCascade STEP imports require Z up and negative Y forward'
    )
  const file = '/' + crypto.randomUUID() + '.stp'
  try {
    oc.FS.writeFile(file, new Uint8Array(files[0].data))
    try {
      return withHandles((own) => {
        const reader = own(new oc.STEPControl_Reader())
        if (reader.ReadFile(file) !== oc.IFSelect_ReturnStatus.IFSelect_RetDone)
          return new Error('OpenCascade could not read the STEP file')
        const roots = reader.NbRootsForTransfer()
        if (!roots || reader.TransferRoots() !== roots)
          return new Error('OpenCascade could not transfer all STEP roots')
        const shape = own(reader.OneShape())
        if (
          shape.IsNull() ||
          !own(
            new oc.TopExp_Explorer(shape, oc.TopAbs_ShapeEnum.TopAbs_SOLID)
          ).More()
        )
          return new Error('Expected a STEP file containing solids')
        const props = own(new oc.GProp_GProps())
        oc.BRepGProp.VolumeProperties(shape, props, true, false, false)
        const volume = Math.abs(props.Mass())
        if (!Number.isFinite(volume) || volume <= 0)
          return new Error('Invalid STEP solid volume')
        const mesh = tessellate(oc, shape, [], [], true)
        return mesh instanceof Error
          ? mesh
          : { mesh, volume, surface: false, adjacency: [] }
      })
    } finally {
      oc.FS.unlink(file)
    }
  } catch (cause) {
    return new Error('OpenCascade could not import the STEP file', { cause })
  }
}
