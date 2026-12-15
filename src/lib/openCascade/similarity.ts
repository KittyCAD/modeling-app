import { type Matrix4, Vector3 } from 'three'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'
import type { OwnHandle } from '@src/lib/openCascade/geometry'

// gp_Trsf can represent rigid motion and a single common scale.
export function similarity(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  matrix: Matrix4
) {
  const e = matrix.elements
  const axes = [0, 1, 2].map((i) =>
    new Vector3().setFromMatrixColumn(matrix, i)
  )
  const size = axes[0].length()
  if (!size || !matrix.determinant() || !e.every(Number.isFinite))
    return new Error('Invalid OpenCascade transform')
  if (
    axes.some(
      (v, i) =>
        Math.abs(v.length() - size) > size * 1e-9 ||
        Math.abs(v.dot(axes[(i + 1) % 3])) > size * size * 1e-9
    )
  )
    return undefined
  const trsf = own(new oc.gp_Trsf())
  trsf.SetValues(
    e[0],
    e[4],
    e[8],
    e[12],
    e[1],
    e[5],
    e[9],
    e[13],
    e[2],
    e[6],
    e[10],
    e[14]
  )
  return trsf
}
