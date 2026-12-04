import type {
  GdtAnnotationDefinition,
  GdtCharacteristic,
  GdtControlFrame,
  GdtFeatureControl,
  GdtFeatureTag,
} from '@rust/kcl-lib/bindings/Artifact'
import type {
  MeasureText,
  TextAlignX,
  TextAlignY,
} from '@src/clientSideScene/localRenderer/mbd/font'

// Port of the engine's annotation layout: Annotation::setFeatureControl and
// Annotation::setFeatureTag in engine/cpp/engine/scene/model/annotation.cpp.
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
  boxBarBetween: '|',
  boxEnd: '}',
  letterBackwardUnderline: '_',
  punctuationBackwardUnderline: '\\',
  numericBackwardUnderline: '`',
  quarterSpace: String.fromCharCode(237),
  eighthSpace: String.fromCharCode(238),
  datumTriangle: String.fromCharCode(295),
  diameter: String.fromCharCode(216),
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
const LEADER_LINE_WIDTH_PX = 3
const DATUM_SETBACK_LINE_WIDTH_PX = 1
// Geometry::Constants::VERY_COARSE_EPSILON
const VERY_COARSE_EPSILON = 1e-5
// The engine's depth biases. Leaders and labels have none. The dot gets 1 mm
// more than its leader, because it sits on the face.
const DOT_DEPTH_BIAS = 1
const DATUM_TRIANGLE_DEPTH_BIAS = 1
const DATUM_SETBACK_DEPTH_BIAS = 2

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
        widthPx: LEADER_LINE_WIDTH_PX,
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
  text += formatTolerance(frame.tolerance, precision)
  for (const datum of frame.datums) {
    text += `${boxBarBetween}${datum}${letterBackwardUnderline}`
  }
  return `${text}${boxEnd}`
}

// Utils::MBD::formatTolerance with its defaults: no leading zero, and each
// character followed by the backward underline for its kind.
function formatTolerance(value: number, precision: number) {
  let text = toFixedHalfEven(value, precision)
  if (value !== 0 && Math.abs(value) < 1 && precision > 0) {
    text = value > 0 ? text.slice(1) : `-${text.slice(2)}`
  }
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
