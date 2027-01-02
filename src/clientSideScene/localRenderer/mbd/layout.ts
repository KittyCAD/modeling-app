import type {
  ArtifactPlaneInfo,
  GdtAnnotationDefinition,
  GdtCharacteristic,
  GdtControlFrame,
  GdtDimension,
  GdtFeatureControl,
  GdtFeatureTag,
} from '@rust/kcl-lib/bindings/Artifact'
import type {
  MeasureText,
  TextAlignX,
  TextAlignY,
} from '@src/clientSideScene/localRenderer/mbd/font'
import { baseUnitToMm } from '@src/lib/utils'
import { Vector2, Vector3 } from 'three'

// Port of the engine's annotation layout: Annotation::setFeatureControl,
// Annotation::setFeatureTag and Annotation::setDimensions in
// engine/cpp/engine/scene/model/annotation.cpp.
//
// Layouts are in millimeters, in the annotation's frame plane: X and Y are the
// frame plane's axes, and the origin is the attachment point on the target.
// That point comes from the target's own geometry (see attachment.ts), so the
// target's plane and the frame plane can differ. Z, where given, is along the
// frame plane's normal: a distance's far end need not lie in the frame plane.

export type Vec2 = [x: number, y: number]
export type Vec3 = [x: number, y: number, z: number]

// Every part has the engine's depth bias: how far toward the camera it is
// drawn, so that it shows on the face it touches. In millimeters, before the
// renderer applies the engine's scene scale.
export type MbdLine = {
  points: (Vec2 | Vec3)[]
  widthPx: number
  depthBias: number
}
export type MbdDot = { position: Vec2; sizePx: number; depthBias: number }
// Filled, like a dimension's arrowheads.
export type MbdTriangle = { points: [Vec3, Vec3, Vec3]; depthBias: number }
export type MbdLabel = {
  text: string
  position: Vec2 | Vec3
  alignX: TextAlignX
  alignY: TextAlignY
  pointSize: number
  // Millimeters per font pixel: the engine's textScale3D.
  pixelSize: number
  depthBias: number
}
export type MbdLayout = {
  lines: MbdLine[]
  dots: MbdDot[]
  labels: MbdLabel[]
  triangles?: MbdTriangle[]
}

// Glyphs of the engine's GD&T font: Utils::MBD::Symbol in mbdutils.h.
export const MBD_GLYPHS = {
  boxStart: '{',
  boxBarBetween: '|',
  boxEnd: '}',
  letterBackwardUnderline: '_',
  punctuationBackwardUnderline: '\\',
  numericBackwardUnderline: '`',
  quarterSpace: String.fromCharCode(237),
  eighthSpace: String.fromCharCode(238),
  datumTriangle: String.fromCharCode(295),
  diameter: String.fromCharCode(216),
  plusMinus: String.fromCharCode(177),
}

// The symbol KCL sends for each characteristic (GdtFeatureControlKind::symbol).
const CHARACTERISTIC_GLYPHS: Record<GdtCharacteristic, string> = {
  angularity: String.fromCharCode(178),
  cylindricity: String.fromCharCode(179),
  circularity: String.fromCharCode(180),
  concentricity: String.fromCharCode(181),
  straightness: String.fromCharCode(182),
  parallelism: String.fromCharCode(183),
  flatness: String.fromCharCode(184),
  profileLine: String.fromCharCode(185),
  profileSurface: String.fromCharCode(186),
  symmetry: String.fromCharCode(187),
  perpendicularity: String.fromCharCode(188),
  runout: String.fromCharCode(189),
  position: String.fromCharCode(191),
}

// Annotation's default line width, and the datum setback line's.
const LINE_WIDTH_PX = 3
const DATUM_SETBACK_LINE_WIDTH_PX = 1
// Geometry::Constants::VERY_COARSE_EPSILON
const VERY_COARSE_EPSILON = 1e-5
// The engine's depth biases. Leaders and labels have none. The dot gets 1 mm
// more than its leader, because it sits on the face.
const DOT_DEPTH_BIAS = 1
const DATUM_TRIANGLE_DEPTH_BIAS = 1
const DATUM_SETBACK_DEPTH_BIAS = 2
// How far a dimension line sits from the measured points, as a fraction of the
// extension lines' length (setbackDimensionPositionFactor).
const DIMENSION_LINE_SETBACK = 0.8
// The engine's arrowhead: a triangle twice as long as it is wide, with its tip
// on the line's end (Geometry::Type::Arrow).
const ARROW_LENGTH = 2

// A feature control annotation that only defines a datum: no control frame and
// no prefix text.
export function layoutDatum(
  definition: GdtAnnotationDefinition,
  control: GdtFeatureControl,
  measure: MeasureText
): MbdLayout | undefined {
  const name = control.definedDatum
  if (!name || control.controlFrame || control.prefix) {
    return undefined
  }
  const { fontPointSize: pointSize } = definition
  const [offsetX, offsetY] = definition.offset
  const { labelOffset, textPadding, textSize, pixelSize } = textMetrics(
    definition.fontScale
  )
  const side = offsetX < 0 ? -1 : 1
  const layout: MbdLayout = { lines: [], dots: [], labels: [] }

  // With no X offset the engine drops the leader, centers the datum on the
  // attachment point and does not let it sit above that point.
  const simple = Math.abs(offsetX) < VERY_COARSE_EPSILON
  if (!simple) {
    Object.assign(layout, leaderLayout(definition, control))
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

// A feature control annotation drawn as one label: a control frame, prefix
// text (gdt::annotation), or the prefix above the frame. No defined datum.
export function layoutControlText(
  definition: GdtAnnotationDefinition,
  control: GdtFeatureControl
): MbdLayout | undefined {
  const { controlFrame: frame, prefix } = control
  if ((!frame && !prefix) || control.definedDatum) {
    return undefined
  }
  const lines: string[] = []
  if (prefix) {
    lines.push(`${prefix}${MBD_GLYPHS.quarterSpace}`)
  }
  if (frame) {
    lines.push(controlFrameText(frame, control.precision))
  }
  const [offsetX, offsetY] = definition.offset
  const { labelOffset, textPadding, pixelSize } = textMetrics(
    definition.fontScale
  )
  const labelOnLeft = offsetX < 0
  const side = labelOnLeft ? -1 : 1
  return {
    ...leaderLayout(definition, control),
    labels: [
      {
        text: lines.join('\n'),
        position: [offsetX + side * (labelOffset + textPadding), offsetY],
        alignX: labelOnLeft ? 'right' : 'left',
        alignY: 'center',
        pointSize: definition.fontPointSize,
        pixelSize,
        depthBias: 0,
      },
    ],
  }
}

// A feature tag on a plane, which is how gdt::note draws: the engine places it
// inline, with no leader and its top left corner at the offset from the
// plane's origin.
export function layoutInlineTag(
  definition: GdtAnnotationDefinition,
  tag: GdtFeatureTag
): MbdLayout {
  const { pixelSize } = textMetrics(definition.fontScale)
  return {
    lines: [],
    dots: [],
    labels: [
      {
        text: tag.showKey ? `${tag.key}: ${tag.value}` : tag.value,
        position: definition.offset,
        alignX: 'left',
        alignY: 'top',
        pointSize: definition.fontPointSize,
        pixelSize,
        depthBias: 0,
      },
    ],
  }
}

// A distance between the layout's origin, the from end, and the to end, in the
// same coordinates. The value is the engine's measurement: the length between
// the ends in world space, which a skewed or scaled frame plane would distort
// here. Extension lines rise from both ends toward the frame plane's +Y, and
// the dimension line between them carries the value, or points at it from
// outside when it doesn't fit. Undefined when the ends are in line with the
// frame plane's normal, which leaves the engine no direction to draw in.
export function layoutDimension(
  definition: GdtAnnotationDefinition,
  dimension: GdtDimension,
  to: Vec3,
  lengthMm: number,
  measure: MeasureText
): MbdLayout | undefined {
  const [offsetX, offsetY] = definition.offset
  const { fontScale, fontPointSize: pointSize } = definition
  const end = new Vector3(...to)
  const length = end.length()
  const length2D = Math.hypot(to[0], to[1])
  if (length2D < VERY_COARSE_EPSILON) {
    return undefined
  }
  const lengthAxis2D = new Vector2(to[0], to[1]).divideScalar(length2D)
  const lengthAxis = end.clone().divideScalar(length)
  // The engine steps along the dimension by world millimeters, and the renderer
  // scales layouts by the frame plane's axes, so a step is divided by the scale.
  const lengthStep = lengthAxis
    .clone()
    .divideScalar(layoutScaleAlong(definition.plane, lengthAxis))
  const setbackAxis2D = new Vector2(-lengthAxis2D.y, lengthAxis2D.x)
  if (setbackAxis2D.y < 0) {
    setbackAxis2D.negate()
  }
  const setbackAxis = new Vector3(setbackAxis2D.x, setbackAxis2D.y, 0)
  const lineStart = setbackAxis
    .clone()
    .multiplyScalar(DIMENSION_LINE_SETBACK * offsetY)
  const lineEnd = end
    .clone()
    .addScaledVector(setbackAxis, DIMENSION_LINE_SETBACK * offsetY)
  const lineCenter = lineStart
    .clone()
    .add(lineEnd)
    .multiplyScalar(0.5)
    .addScaledVector(lengthStep, -offsetX)

  const { textPadding, pixelSize } = textMetrics(fontScale)
  const linePadding = 10 * fontScale
  const arrowSize = 5 * fontScale * dimension.arrowScale
  const text = dimensionText(definition, dimension, lengthMm)
  const textWidth = pixelSize * measure(text, pointSize).width
  const textAlong = new Vector2(lineCenter.x, lineCenter.y).dot(lengthAxis2D)
  const leftEdge = textAlong - textWidth / 2 - 2 * textPadding - linePadding
  const rightEdge = textAlong + textWidth / 2 + 2 * textPadding + linePadding
  const offLeft = leftEdge < 0
  const offRight = rightEdge > length2D

  const lines: MbdLine[] = [
    segment(new Vector3(), setbackAxis.clone().multiplyScalar(offsetY)),
    segment(end, end.clone().addScaledVector(setbackAxis, offsetY)),
  ]
  let textPosition = lineCenter
  let triangles: MbdTriangle[]
  if (offLeft || offRight) {
    // Past the end it overflows, with arrows pointing in from outside.
    const fullWidth = textWidth / 2 + linePadding + arrowSize * 2
    const startShift = lengthStep.clone().multiplyScalar(offLeft ? leftEdge : 0)
    const endShift = lengthStep
      .clone()
      .multiplyScalar(offLeft ? 0 : rightEdge - length2D)
    textPosition = offLeft
      ? lineStart
          .clone()
          .addScaledVector(lengthStep, -fullWidth)
          .add(startShift)
      : lineEnd.clone().addScaledVector(lengthStep, fullWidth).add(endShift)
    lines.push(
      segment(
        lineStart
          .clone()
          .addScaledVector(lengthStep, -4 * arrowSize)
          .add(startShift),
        lineStart
      ),
      segment(
        lineEnd
          .clone()
          .addScaledVector(lengthStep, 4 * arrowSize)
          .add(endShift),
        lineEnd
      )
    )
    triangles = [
      arrowhead(lineStart, lengthAxis.clone().negate(), arrowSize),
      arrowhead(lineEnd, lengthAxis, arrowSize),
    ]
  } else {
    // Between the arrows, which point outward.
    const gap = textWidth / 2 + textPadding
    lines.push(
      segment(lineStart, lineCenter.clone().addScaledVector(lengthStep, -gap)),
      segment(lineCenter.clone().addScaledVector(lengthStep, gap), lineEnd)
    )
    triangles = [
      arrowhead(lineStart, lengthAxis, arrowSize),
      arrowhead(lineEnd, lengthAxis.clone().negate(), arrowSize),
    ]
  }
  return {
    lines,
    dots: [],
    labels: [
      {
        text,
        position: textPosition.toArray(),
        alignX: 'center',
        alignY: 'center',
        pointSize,
        pixelSize,
        depthBias: 0,
      },
    ],
    triangles,
  }
}

// The measured length in the program's units, always to 3 decimals, and the
// tolerance to its own precision.
function dimensionText(
  definition: GdtAnnotationDefinition,
  dimension: GdtDimension,
  lengthMm: number
) {
  const { quarterSpace, plusMinus } = MBD_GLYPHS
  let text = toFixedHalfEven(lengthMm / baseUnitToMm(definition.units), 3)
  if (dimension.tolerance != null) {
    text += `${quarterSpace}${plusMinus}${quarterSpace}${formatTolerance(dimension.tolerance, dimension.precision)}`
  }
  return text
}

function segment(start: Vector3, end: Vector3): MbdLine {
  return {
    points: [start.toArray(), end.toArray()],
    widthPx: LINE_WIDTH_PX,
    depthBias: 0,
  }
}

// How far a unit step in a layout direction goes in world millimeters. The
// renderer scales layouts by the frame plane's axes, which a scale transform
// lengthens.
function layoutScaleAlong(plane: ArtifactPlaneInfo, direction: Vector3) {
  const xScale = Math.hypot(plane.xAxis.x, plane.xAxis.y, plane.xAxis.z)
  const yScale = Math.hypot(plane.yAxis.x, plane.yAxis.y, plane.yAxis.z)
  return Math.hypot(direction.x * xScale, direction.y * yScale, direction.z)
}

// An arrowhead with its tip at the given point and its base back along the
// given direction. Its width is perpendicular to that direction and to the
// frame plane's normal.
function arrowhead(tip: Vector3, back: Vector3, size: number): MbdTriangle {
  const across = new Vector3()
    .crossVectors(back, new Vector3(0, 0, 1))
    .normalize()
    .multiplyScalar(size / 2)
  const base = tip.clone().addScaledVector(back, ARROW_LENGTH * size)
  return {
    points: [
      base.clone().sub(across).toArray(),
      base.clone().add(across).toArray(),
      tip.toArray(),
    ],
    depthBias: 0,
  }
}

function textMetrics(fontScale: number) {
  const textSize = 5 * fontScale
  return {
    // Length of the leader's horizontal shoulder.
    labelOffset: 15 * fontScale,
    textPadding: 2 * fontScale,
    textSize,
    pixelSize: 0.03 * textSize,
  }
}

// mbdAnnotationLeadingArrowPath: from the attachment point to the offset, then
// along the frame plane's X axis toward the label. The engine draws the
// leader's line end as a screen-space point sprite.
function leaderLayout(
  definition: GdtAnnotationDefinition,
  control: GdtFeatureControl
): Pick<MbdLayout, 'lines' | 'dots'> {
  const [offsetX, offsetY] = definition.offset
  const { fontScale } = definition
  const side = offsetX < 0 ? -1 : 1
  const dots: MbdDot[] = []
  if (control.leaderType === 'dot') {
    const arrowSize = 5 * fontScale * control.leaderScale
    dots.push({
      position: [0, 0],
      sizePx: arrowSize / 2,
      depthBias: DOT_DEPTH_BIAS,
    })
  }
  return {
    lines: [
      {
        points: [
          [0, 0],
          [offsetX, offsetY],
          [offsetX + side * textMetrics(fontScale).labelOffset, offsetY],
        ],
        widthPx: LINE_WIDTH_PX,
        depthBias: 0,
      },
    ],
    dots,
  }
}

// The boxed frame: characteristic, optional diameter, tolerance, then the
// datum references.
function controlFrameText(frame: GdtControlFrame, precision: number) {
  const { boxStart, boxBarBetween, boxEnd, letterBackwardUnderline, diameter } =
    MBD_GLYPHS
  let text = `${boxStart}${CHARACTERISTIC_GLYPHS[frame.characteristic]}${letterBackwardUnderline}${boxBarBetween}`
  if (frame.diameter) {
    text += `${diameter}${letterBackwardUnderline}`
  }
  text += boxed(formatTolerance(frame.tolerance, precision))
  for (const datum of frame.datums) {
    text += `${boxBarBetween}${datum}${letterBackwardUnderline}`
  }
  return `${text}${boxEnd}`
}

// Utils::MBD::formatTolerance without a leading zero.
function formatTolerance(value: number, precision: number) {
  const text = toFixedHalfEven(value, precision)
  // Rounding can carry to 1, as 0.999 to 1.00, so check the rounded text.
  if (value === 0) {
    return text
  }
  return text.replace(/^(-?)0\./, '$1.')
}

// Inside a frame's box, each character is followed by the backward underline
// for its kind.
function boxed(text: string) {
  return Array.from(text)
    .map((char) => `${char}${backwardUnderline(char)}`)
    .join('')
}

// std::fixed rounds an exact tie to even, where toFixed rounds it away from
// zero: 0.125 at 2 digits is .12 from the engine but .13 from toFixed.
function toFixedHalfEven(value: number, precision: number) {
  // toFixed works on the double's exact value, so this is its exact decimal
  // expansion for any tolerance.
  const exact = Math.abs(value).toFixed(100)
  const end = exact.indexOf('.') + 1 + precision
  const kept = exact.slice(0, precision > 0 ? end : end - 1)
  const isTie = /^50*$/.test(exact.slice(end))
  if (isTie && Number(kept.at(-1)) % 2 === 0) {
    return `${value < 0 ? '-' : ''}${kept}`
  }
  return value.toFixed(precision)
}

function backwardUnderline(char: string) {
  if (/[0-9]/.test(char)) {
    return MBD_GLYPHS.numericBackwardUnderline
  }
  // C's ispunct for ASCII.
  if (/[!-/:-@[-`{-~]/.test(char)) {
    return MBD_GLYPHS.punctuationBackwardUnderline
  }
  return MBD_GLYPHS.letterBackwardUnderline
}
