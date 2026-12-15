import type { CamFeature } from '@src/lib/cam/types'
import { hexToRgba, isArray, isRecord } from '@src/lib/utils'
import type { DfmFaceProvenance, DfmRunResult } from './ipc'

export type ReportTab = 'features' | 'dfm'
type Details = readonly [field: string, label: string, unit?: string]

const findingBuckets = [
  { id: 'review', label: 'Needs review' },
  { id: 'advisory', label: 'Advisory' },
  { id: 'not-evaluated', label: 'Not evaluated' },
  { id: 'passed', label: 'Passed' },
] as const

export type DfmBucket = (typeof findingBuckets)[number]['id']

const unclassified = { label: 'Unclassified region', color: '#7955BC' }
const pocket = { label: 'Pocket', color: '#009E73', priority: 2 }
const boss = { label: 'Boss', color: '#CC79A7', priority: 3 }
const blindHole = { label: 'Blind hole', color: '#56B4E9', priority: 5 }
const throughHole = { label: 'Through hole', color: '#0072B2', priority: 5 }
const opening = { label: 'Opening', color: '#D55E00', priority: 4 }
const wall = { label: 'Wall', color: '#858585', priority: 0 }
const error = { label: 'Error', color: '#D55E00', priority: 5 }
const warning = { label: 'Warning', color: '#E69F00', priority: 4 }
const ok = { label: 'OK', color: '#0072B2', priority: 2 }
const notEvaluated = { label: 'Not evaluated', color: '#858585', priority: 3 }

export const reportLegends = {
  features: [pocket, boss, blindHole, throughHole, opening, wall, unclassified],
  dfm: [error, warning, ok, notEvaluated, unclassified],
}

const featureDetails: readonly Details[] = [
  ['local_depth_mm', 'Depth', 'mm'],
  ['web_depth_mm', 'Web depth', 'mm'],
  ['full_diameter_depth_mm', 'Full-diameter depth', 'mm'],
  ['diameter_mm', 'Diameter', 'mm'],
  ['height_mm', 'Height', 'mm'],
  ['thickness_mm', 'Thickness', 'mm'],
  ['nesting_depth', 'Nesting depth'],
]

const findingDetails: readonly Details[] = [
  ['local_depth_mm', 'Local depth', 'mm'],
  ['cutter_diameter_mm', 'Cutter diameter', 'mm'],
  ['minimum_cutter_diameter_mm', 'Diameter for ≤4:1', 'mm'],
  ['ratio', 'Measured ratio', '×'],
  ['threshold_ratio', 'Maximum ratio', '×'],
  ['corner_radius_mm', 'Corner radius', 'mm'],
  ['required_radius_mm', 'Required radius', 'mm'],
  ['floor_radius_mm', 'Floor radius', 'mm'],
  ['round_cutter_diameter_cap_mm', 'Maximum round cutter diameter', 'mm'],
  ['full_diameter_depth_mm', 'Full-diameter depth', 'mm'],
  ['diameter_mm', 'Diameter', 'mm'],
  ['tip_depth_mm', 'Tip depth', 'mm'],
  ['thickness_mm', 'Thickness', 'mm'],
  ['minimum_thickness_mm', 'Minimum thickness', 'mm'],
  ['nominal_thickness_mm', 'Nominal thickness', 'mm'],
  ['unsupported_height_mm', 'Unsupported height', 'mm'],
  ['estimated_setup_count', 'Estimated setups'],
  ['verified_pocket_recess_direction_count', 'Pocket directions'],
  ['required_reach_mm', 'Required reach', 'mm'],
  ['working_reach_mm', 'Working reach', 'mm'],
  ['margin_mm', 'Margin', 'mm'],
]

const findingTitles = new Map([
  ['29', 'Pocket corner radius'],
  ['30', 'Corner radius consistency'],
  ['31', 'Pocket floor radius'],
  ['32', 'Pocket depth-to-cutter ratio'],
  ['33', 'Minimum wall thickness'],
  ['34', 'Wall height to thickness'],
  ['35', 'Wall thickness consistency'],
  ['36', 'Bore depth-to-diameter ratio'],
  ['37', 'Thread depth'],
  ['38', 'Bore bottom'],
  ['39', 'Thread callout'],
  ['40', 'Hole position tolerance'],
  ['41', 'Setup directions'],
  ['42', 'Directional undercut'],
  ['43', 'Tool access'],
  ['46', 'Available drill sizes'],
  ['48', 'Machine work envelope'],
  ['window_radius', 'Window corner radius'],
  ['unclassified', 'Unclassified regions'],
])

export interface ReportRow {
  id: string
  title: string
  category: string
  color: string
  priority: number
  detail: string
  measurements: string[]
  faceIds: string[]
  targetFaceIds?: string[]
  cam?: CamFeature
  dfm?: {
    rule: string
    bucket: DfmBucket
    summaryOnly: boolean
    approach?: string
  }
}

export interface ReviewReports {
  dfmReport: Record<string, unknown>
  rows: Record<ReportTab, ReportRow[]>
  summary: Record<ReportTab, string>
  partCoverage: string
}

function positiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function faceIds(value: unknown): number[] | undefined {
  return isArray(value) && value.every(positiveId) ? [...value] : undefined
}

function camVector(value: unknown): CamFeature['approach'] | undefined {
  if (
    !isArray(value) ||
    value.length !== 3 ||
    !value.every(
      (part): part is number =>
        typeof part === 'number' && Number.isFinite(part)
    )
  )
    return undefined
  return [value[0], value[1], value[2]]
}

function camDirection(value: unknown): CamFeature['approach'] | undefined {
  const axis = camVector(value)
  if (!axis) return undefined
  const rounded = axis.map(Math.round)
  if (
    rounded.filter((part) => Math.abs(part) === 1).length !== 1 ||
    rounded.some(
      (part, index) =>
        Math.abs(part - axis[index]) >= 0.0001 || Math.abs(part) > 1
    )
  )
    return undefined
  return [rounded[0], rounded[1], rounded[2]]
}

export function verifyLiveFaceMap(
  provenance: DfmFaceProvenance,
  liveChildren: readonly string[]
): Map<number, string> | Error {
  const indices = new Set<number>()
  const map = new Map<number, string>()
  for (const face of provenance.faces) {
    const { occt_face_id, source_face_index, uuid } = face
    if (
      !positiveId(occt_face_id) ||
      map.has(occt_face_id) ||
      !Number.isSafeInteger(source_face_index) ||
      source_face_index < 0 ||
      source_face_index >= provenance.faces.length ||
      indices.has(source_face_index) ||
      typeof uuid !== 'string' ||
      liveChildren[source_face_index]?.toLowerCase() !== uuid.toLowerCase()
    ) {
      return new Error('The report faces do not match the live body.')
    }
    indices.add(source_face_index)
    map.set(occt_face_id, uuid.toLowerCase())
  }
  if (!map.size || new Set(map.values()).size !== map.size) {
    return new Error('The report faces do not match the live body.')
  }
  return map
}

function measurements(
  record: Record<string, unknown>,
  fields: readonly Details[]
) {
  return fields.flatMap(([field, label, unit]) => {
    const value = record[field]
    return typeof value === 'number' && Number.isFinite(value)
      ? [
          `${label} ${Number(value.toPrecision(5))}${unit === '×' ? unit : unit ? ` ${unit}` : ''}`,
        ]
      : []
  })
}

function formatLabel(value: string) {
  return value.replaceAll('_', ' ').replace(/^./, (char) => char.toUpperCase())
}

function findingTitle(rule: string, subtitle = findingTitles.get(rule)) {
  if (/^\d+$/.test(rule))
    return subtitle ? `Rule ${rule} · ${subtitle}` : `Rule ${rule}`
  return subtitle ?? formatLabel(rule)
}

function approachLabel(value: unknown) {
  if (
    !isArray(value) ||
    value.length !== 3 ||
    !value.every(
      (component): component is number =>
        typeof component === 'number' && Number.isFinite(component)
    )
  )
    return undefined

  const axis = value.findIndex(
    (component, index) =>
      Math.abs(Math.abs(component) - 1) < 0.0001 &&
      value.every(
        (other, otherIndex) => otherIndex === index || Math.abs(other) < 0.0001
      )
  )
  return axis >= 0
    ? `Approach ${value[axis] < 0 ? '−' : '+'}${'XYZ'[axis]}`
    : `Approach (${value.map((component) => Number(component.toPrecision(3))).join(', ')})`
}

export function parseReviewReports(
  result: Extract<DfmRunResult, { ok: true }>,
  liveChildren: readonly string[]
): ReviewReports | Error {
  const faceMap = verifyLiveFaceMap(result.faceProvenance, liveChildren)
  if (faceMap instanceof Error) return faceMap
  const { featureReport, dfmReport } = result
  const invalid = new Error('Analysis Situs returned an invalid report.')
  if (
    !isRecord(featureReport) ||
    featureReport.schema !== 'fruit-loops.feature-report' ||
    featureReport.schema_version !== 1 ||
    !isRecord(featureReport.features) ||
    !isArray(featureReport.faces) ||
    !isRecord(featureReport.coverage) ||
    typeof featureReport.coverage.part_coverage !== 'string' ||
    !isArray(featureReport.coverage.unclassified_regions) ||
    !isRecord(dfmReport) ||
    dfmReport.schema !== 'fruit-loops.dfm-report' ||
    dfmReport.schema_version !== 1 ||
    !isArray(dfmReport.findings)
  )
    return invalid

  const reportedFaces = new Set(
    featureReport.faces.map((face) => (isRecord(face) ? face.id : undefined))
  )
  if (
    featureReport.faces.length !== faceMap.size ||
    [...faceMap.keys()].some((id) => !reportedFaces.has(id))
  )
    return invalid

  const mappedFaces = (ids: number[]) => {
    const mapped = ids.map((id) => faceMap.get(id))
    return mapped.every((uuid): uuid is string => uuid !== undefined)
      ? [...new Set(mapped)]
      : undefined
  }

  const featureRows: ReportRow[] = []
  for (const [family, category, faceKey] of [
    ['pockets', pocket, 'face_ids'],
    ['recesses', pocket, 'face_ids'],
    ['bosses', boss, 'wall_face_ids'],
    ['holes', throughHole, 'wall_face_ids'],
    ['openings', opening, 'face_ids'],
    ['walls', wall, 'face_ids'],
  ] as const) {
    const records = featureReport.features[family]
    if (records === undefined) continue
    if (!isRecord(records)) return invalid
    for (const [id, record] of Object.entries(records)) {
      if (!isRecord(record)) return invalid
      const ids = faceIds(record[faceKey])
      if (!ids) return invalid
      const blind =
        family === 'holes' &&
        typeof record.kind === 'string' &&
        record.kind.startsWith('blind_')
      const extra =
        family === 'bosses'
          ? record.cap_face
          : blind
            ? record.end_face
            : undefined
      if (positiveId(extra)) ids.push(extra)
      const faces = mappedFaces(ids)
      if (!faces) return invalid
      const style = blind ? blindHole : category
      const floor = record.floor_face ?? record.back_face
      const geometry = isRecord(record.geometry) ? record.geometry : undefined
      const approach = camDirection(
        category === pocket
          ? record.approach_direction
          : geometry?.axis_into_part
      )
      const walls = faceIds(record.wall_face_ids)
      const profile = isArray(geometry?.profile) ? geometry.profile : []
      const entry = camVector(geometry?.entry_origin_mm)
      const cylinder = isRecord(profile[0]) ? profile[0] : undefined
      const diameter = cylinder?.diameter_mm
      const depth = cylinder?.end_depth_mm
      const simpleBore =
        family === 'holes' &&
        ['blind_flat', 'blind_conical', 'through', 'through_web'].includes(
          String(record.kind)
        ) &&
        cylinder?.type === 'cylinder' &&
        cylinder.start_depth_mm === 0 &&
        entry &&
        typeof diameter === 'number' &&
        Number.isFinite(diameter) &&
        diameter > 0 &&
        typeof depth === 'number' &&
        Number.isFinite(depth) &&
        depth > 0 &&
        (profile.length === 1 ||
          (blind &&
            profile.length === 2 &&
            isRecord(profile[1]) &&
            ['flat', 'cone'].includes(String(profile[1].type))))
      const bore = simpleBore ? { entry, diameter, depth } : undefined
      const cornerRadii = isArray(record.corner_radii_mm)
        ? record.corner_radii_mm.filter(
            (radius): radius is number =>
              typeof radius === 'number' &&
              Number.isFinite(radius) &&
              radius > 0
          )
        : []
      const pocketPlan =
        category === pocket &&
        (cornerRadii.length || typeof record.parent_pocket_id === 'string')
          ? {
              ...(typeof record.parent_pocket_id === 'string'
                ? { parentId: record.parent_pocket_id }
                : {}),
              ...(cornerRadii.length
                ? { cutterLimit: 2 * Math.min(...cornerRadii) }
                : {}),
            }
          : undefined
      const targetFaceIds =
        category === pocket && positiveId(floor)
          ? mappedFaces([floor])
          : family === 'holes' && walls?.length
            ? mappedFaces(walls)
            : undefined
      const targets =
        category === pocket || simpleBore ? targetFaceIds : undefined
      featureRows.push({
        id,
        title:
          category === pocket &&
          positiveId(record.floor_face ?? record.back_face)
            ? `Pocket on face ${String(record.floor_face ?? record.back_face)}`
            : `${style.label} · ${id}`,
        category: style.label,
        priority: style.priority,
        color: style.color,
        detail: typeof record.kind === 'string' ? formatLabel(record.kind) : '',
        measurements: measurements(record, featureDetails),
        faceIds: faces,
        ...(targetFaceIds?.length ? { targetFaceIds } : {}),
        ...(approach &&
        targets?.length &&
        targets.every((target) => faces.includes(target))
          ? {
              cam: {
                id,
                kind:
                  category === pocket
                    ? 'pocket'
                    : blind
                      ? 'blind-hole'
                      : 'through-hole',
                faceIds: faces,
                targetIds: targets,
                approach:
                  category === pocket
                    ? approach
                    : [-approach[0], -approach[1], -approach[2]],
                ...(bore ? { bore } : {}),
                ...(pocketPlan ? { pocket: pocketPlan } : {}),
              },
            }
          : {}),
      })
    }
  }

  const findingRows: ReportRow[] = []
  const findingKeys = new Set<string>()
  const holes = featureReport.features.holes
  for (const finding of dfmReport.findings) {
    if (
      !isRecord(finding) ||
      typeof finding.id !== 'string' ||
      findingKeys.has(finding.id) ||
      typeof finding.rule !== 'string' ||
      typeof finding.message !== 'string' ||
      typeof finding.status !== 'string'
    )
      return invalid
    findingKeys.add(finding.id)
    const ids = faceIds(finding.face_ids)
    const faces = ids && mappedFaces(ids)
    if (!faces) return invalid
    const style =
      finding.status === 'not_evaluated'
        ? notEvaluated
        : finding.severity === 'error' ||
            (finding.status === 'flagged' && !finding.severity)
          ? error
          : finding.severity === 'warning' ||
              finding.status === 'borderline' ||
              finding.status === 'conditional'
            ? warning
            : finding.status === 'pass'
              ? ok
              : undefined
    if (!style) return invalid
    const partWide =
      finding.rule === '41' || finding.rule === 'manufacturing_context'
    const bucket: DfmBucket =
      style === notEvaluated
        ? 'not-evaluated'
        : style === ok
          ? 'passed'
          : style === warning && finding.status === 'conditional'
            ? 'advisory'
            : 'review'
    const subtitle =
      finding.rule === '36' && finding.check === 'drill_working_depth'
        ? 'Drill working depth'
        : findingTitles.get(finding.rule)
    const bore =
      (finding.rule === '36' || finding.rule === '38') &&
      isArray(finding.related_feature_ids) &&
      isRecord(holes)
        ? finding.related_feature_ids
            .map((id) => (typeof id === 'string' ? holes[id] : undefined))
            .find(isRecord)
        : undefined
    const values = measurements({ ...bore, ...finding }, findingDetails)
    if (isArray(finding.radius_groups)) {
      for (const group of finding.radius_groups) {
        if (isRecord(group))
          values.push(...measurements(group, [['radius_mm', 'Radius', 'mm']]))
      }
    }
    findingRows.push({
      id: finding.id,
      title: findingTitle(finding.rule, subtitle),
      category: style.label,
      color: style.color,
      priority: partWide ? style.priority - 6 : style.priority,
      detail: finding.message,
      measurements: values,
      faceIds: faces,
      dfm: {
        rule: finding.rule,
        bucket,
        summaryOnly: partWide,
        approach:
          finding.rule === '30'
            ? approachLabel(finding.approach_direction)
            : undefined,
      },
    })
  }

  const coverageRows: ReportRow[] = []
  for (const [
    index,
    region,
  ] of featureReport.coverage.unclassified_regions.entries()) {
    if (!isRecord(region) || typeof region.reason !== 'string') return invalid
    const ids = faceIds(region.face_ids)
    const faces = ids && mappedFaces(ids)
    if (!faces) return invalid
    coverageRows.push({
      id: `unclassified:${index}`,
      title: ids.length
        ? `Unclassified region on face ${ids[0]}`
        : unclassified.label,
      category: unclassified.label,
      priority: -0.5,
      color: unclassified.color,
      detail: region.reason,
      measurements: [],
      faceIds: faces,
      dfm: {
        rule: 'unclassified',
        bucket: 'not-evaluated',
        summaryOnly: false,
      },
    })
  }

  const reported = findingRows.filter((row) => row.category !== ok.label)
  const passed = findingRows.filter((row) => row.category === ok.label)
  return {
    dfmReport,
    rows: {
      features: [...featureRows, ...coverageRows],
      dfm: [...reported, ...passed, ...coverageRows],
    },
    summary: {
      features: `${featureRows.length} recognized · ${coverageRows.length} unclassified regions`,
      dfm: `${findingRows.length} findings${coverageRows.length ? ` · ${coverageRows.length} unclassified regions` : ''}`,
    },
    partCoverage: formatLabel(featureReport.coverage.part_coverage),
  }
}

export function dfmGroupId(bucket: DfmBucket, rule: string) {
  return `${bucket}:${rule}`
}

export function dfmSections(rows: readonly ReportRow[]) {
  return findingBuckets.flatMap((bucket) => {
    const groups = new Map<string, ReportRow[]>()
    for (const row of rows) {
      if (row.dfm?.bucket !== bucket.id) continue
      const members = groups.get(row.dfm.rule)
      if (members) members.push(row)
      else groups.set(row.dfm.rule, [row])
    }
    if (!groups.size) return []
    return [
      {
        ...bucket,
        groups: [...groups]
          .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
          .map(([rule, rows]) => ({
            id: dfmGroupId(bucket.id, rule),
            label: findingTitle(rule, rule === '36' ? 'Bore depth' : undefined),
            rows,
          })),
      },
    ]
  })
}

export function reportFaceIndex(rows: readonly ReportRow[]) {
  const index = new Map<string, ReportRow[]>()
  for (const row of rows) {
    for (const face of row.faceIds) {
      const matches = index.get(face)
      if (matches) matches.push(row)
      else index.set(face, [row])
    }
  }
  return index
}

function reportFaceColors(
  rows: readonly ReportRow[],
  faceIds?: readonly string[]
) {
  const colors = new Map<string, string>()
  const priorities = new Map<string, number>()
  const included = faceIds && new Set(faceIds)
  for (const row of rows) {
    for (const face of row.faceIds) {
      if (included && !included.has(face)) continue
      if (row.priority <= (priorities.get(face) ?? -Infinity)) continue
      priorities.set(face, row.priority)
      colors.set(face, row.color)
    }
  }
  return colors
}

export function dfmGeometryRows(rows: readonly ReportRow[]) {
  return rows.filter((row) => !row.dfm?.summaryOnly)
}

export function dfmFocusFaces(rows: readonly ReportRow[]) {
  return [...new Set(dfmGeometryRows(rows).flatMap(({ faceIds }) => faceIds))]
}

export function dfmFaceColors(
  rows: readonly ReportRow[],
  focusedRows: readonly ReportRow[],
  showAllColors: boolean
) {
  return reportFaceColors(showAllColors ? rows : dfmGeometryRows(focusedRows))
}

function mutedFeatureColor(color: string) {
  const rgba = hexToRgba(color)
  if (!rgba) return color

  const featureWeight = 0.34
  const channels = [
    [rgba.r, 173],
    [rgba.g, 184],
    [rgba.b, 191],
  ] as const
  return `#${channels
    .map(([channel, neutral]) =>
      Math.round(channel * 255 * featureWeight + neutral * (1 - featureWeight))
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`
}

export function featureFaceColors(
  rows: readonly ReportRow[],
  focusedRows: readonly ReportRow[],
  focusedFaceIds?: readonly string[]
) {
  const colors = reportFaceColors(rows)
  if (!focusedRows.length) return colors

  const focusedColors = reportFaceColors(focusedRows, focusedFaceIds)
  for (const [face, color] of colors) {
    colors.set(face, focusedColors.get(face) ?? mutedFeatureColor(color))
  }
  return colors
}
