import type {
  GdtAnnotationDefinition,
  GdtFeatureControl,
} from '@rust/kcl-lib/bindings/Artifact'
import type {
  MeasureText,
  TextAlignX,
  TextAlignY,
} from '@src/clientSideScene/localRenderer/mbd/font'

// Port of the engine's annotation layout: Annotation::setFeatureControl in
// engine/cpp/engine/scene/model/annotation.cpp.
//
// Layouts are in millimeters, in the annotation's frame plane: X and Y are the
// frame plane's axes, and the origin is the attachment point on the target.
// That point comes from the target's own geometry (see attachment.ts), so the
// target's plane and the frame plane can differ.

export type Vec2 = [x: number, y: number]

// Every part has the engine's depth bias: how far toward the camera it is
// drawn, so that it shows on the face it touches. In millimeters, before the
// renderer applies the engine's scene scale.
export type MbdLine = { points: Vec2[]; widthPx: number; depthBias: number }
export type MbdDot = { position: Vec2; sizePx: number; depthBias: number }
export type MbdLabel = {
  text: string
  position: Vec2
  alignX: TextAlignX
  alignY: TextAlignY
  pointSize: number
  // Millimeters per font pixel: the engine's textScale3D.
  pixelSize: number
  depthBias: number
}
export type MbdLayout = { lines: MbdLine[]; dots: MbdDot[]; labels: MbdLabel[] }

// Glyphs of the engine's GD&T font: Utils::MBD::Symbol in mbdutils.h.
export const MBD_GLYPHS = {
  boxStart: '{',
  boxEnd: '}',
  letterBackwardUnderline: '_',
  eighthSpace: String.fromCharCode(238),
  datumTriangle: String.fromCharCode(295),
}

// Annotation's default line width, and the datum setback line's.
const LEADER_LINE_WIDTH_PX = 3
const DATUM_SETBACK_LINE_WIDTH_PX = 1
// Geometry::Constants::VERY_COARSE_EPSILON
const VERY_COARSE_EPSILON = 1e-5
// The engine's depth biases. The leader and the boxed label have none. The dot
// gets 1 mm more than its leader, because it sits on the face.
const DOT_DEPTH_BIAS = 1
const DATUM_TRIANGLE_DEPTH_BIAS = 1
const DATUM_SETBACK_DEPTH_BIAS = 2

// A feature control annotation that only defines a datum: no control frame and
// no prefix text. Other feature controls are not drawn yet.
export function layoutDatum(
  definition: GdtAnnotationDefinition,
  control: GdtFeatureControl,
  measure: MeasureText
): MbdLayout | undefined {
  const name = control.definedDatum
  if (!name || control.controlFrame || control.prefix) {
    return undefined
  }
  const { fontScale, fontPointSize: pointSize } = definition
  const [offsetX, offsetY] = definition.offset
  const labelOffset = 15 * fontScale
  const textPadding = 2 * fontScale
  const textSize = 5 * fontScale
  const arrowSize = 5 * fontScale * control.leaderScale
  const pixelSize = 0.03 * textSize
  const labelOnLeft = offsetX < 0
  const side = labelOnLeft ? -1 : 1
  const layout: MbdLayout = { lines: [], dots: [], labels: [] }

  // With no X offset the engine drops the leader, centers the datum on the
  // attachment point and does not let it sit above that point.
  const simple = Math.abs(offsetX) < VERY_COARSE_EPSILON
  if (!simple) {
    layout.lines.push({
      points: [
        [0, 0],
        [offsetX, offsetY],
        [offsetX + side * labelOffset, offsetY],
      ],
      widthPx: LEADER_LINE_WIDTH_PX,
      depthBias: 0,
    })
    if (control.leaderType === 'dot') {
      // The engine draws the dot as a screen-space point sprite.
      layout.dots.push({
        position: [0, 0],
        sizePx: arrowSize / 2,
        depthBias: DOT_DEPTH_BIAS,
      })
    }
  }

  const textPosition: Vec2 = simple
    ? [0, offsetY > 0 ? 0 : offsetY]
    : [offsetX + side * (labelOffset + textPadding), offsetY]
  const trianglePadding = pixelSize * 0.83 * pointSize
  const setbackHeight = textSize * 2
  const origin: Vec2 = [textPosition[0], textPosition[1] + trianglePadding]
  layout.labels.push({
    text: MBD_GLYPHS.datumTriangle,
    position: simple ? [0, setbackHeight] : origin,
    alignX: 'center',
    alignY: 'top',
    pointSize,
    pixelSize,
    depthBias: DATUM_TRIANGLE_DEPTH_BIAS,
  })

  const triangleHeight =
    pixelSize * measure(MBD_GLYPHS.datumTriangle, pointSize).height -
    trianglePadding
  const lineX = origin[0] - 2 * pixelSize
  const labelY = origin[1] - (triangleHeight + setbackHeight)
  layout.lines.push({
    points: [
      simple ? [0, 0] : [lineX, origin[1] - triangleHeight],
      [lineX, labelY],
    ],
    widthPx: DATUM_SETBACK_LINE_WIDTH_PX,
    depthBias: DATUM_SETBACK_DEPTH_BIAS,
  })

  // Eighth spaces keep narrow letters from colliding with the box glyphs.
  const { boxStart, boxEnd, eighthSpace, letterBackwardUnderline } = MBD_GLYPHS
  layout.labels.push({
    text: `${boxStart}${eighthSpace}${name}${letterBackwardUnderline}${eighthSpace}${boxEnd}`,
    position: [origin[0], labelY],
    alignX: 'center',
    alignY: 'top',
    pointSize,
    pixelSize,
    depthBias: 0,
  })
  return layout
}
