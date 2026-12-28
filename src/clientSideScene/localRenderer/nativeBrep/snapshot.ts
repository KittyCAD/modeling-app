interface NativeBrepBody {
  brep: NativeBrepBrep
  id: string
}
interface NativeBrepBrep {
  curves2D: NativeBrepCurve[]
  faces: NativeBrepFace[]
  loops: NativeBrepTrimLoop[]
  surfaces: NativeBrepSurface[]
}
interface NativeBrepCircle {
  origin?: number[]
  radius: number
  xAxis?: number[]
  yAxis?: number[]
}
type NativeBrepCoordinateSystem = 'z-up'
type NativeBrepCurve =
  | { type: 'polyline'; points: number[][] }
  | {
      line: NativeBrepLine
      type: 'line'
    }
  | {
      circle: NativeBrepCircle
      type: 'circle'
    }
  | {
      nurbs: NativeBrepNurbsCurve
      type: 'nurbs'
    }
interface NativeBrepFace {
  loops: number[][]
  surface: number[]
}
interface NativeBrepLine {
  direction: number[]
  origin?: number[]
}
interface NativeBrepNurbs {
  closed?: boolean[]
  controlPoints: number[][]
  knotVector: number[]
  numControlPoints: number[]
  numKnots: number[]
  order: number[]
  weights?: number[]
}
interface NativeBrepNurbsCurve {
  controlPoints: number[][]
  knotVector: number[]
  order: number
  weights?: number[]
}
interface NativeBrepPlane {
  origin?: number[]
  xAxis?: number[]
  yAxis?: number[]
}
export interface NativeBrepSceneSnapshot {
  bodies: NativeBrepBody[]
  coordinateSystem: NativeBrepCoordinateSystem
  errors: string[]
  version: number
}
export interface NativeBrepSnapshot {
  brep: NativeBrepBrep
  version: number
}
type NativeBrepSurface =
  | {
      plane: NativeBrepPlane
      type: 'plane'
    }
  | {
      nurbs: NativeBrepNurbs
      type: 'nurbs'
    }
interface NativeBrepTrace {
  curve: number[]
  t: number[]
}
interface NativeBrepTrimLoop {
  traces?: NativeBrepTrace[]
}
