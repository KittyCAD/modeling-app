import { isArray, isRecord } from '@src/lib/utils'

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
const pocket = { label: 'Pocket', color: '#009E73' }
const boss = { label: 'Boss', color: '#CC79A7' }
const blindHole = { label: 'Blind hole', color: '#56B4E9' }
const throughHole = { label: 'Through hole', color: '#0072B2' }
const opening = { label: 'Opening', color: '#D55E00' }
const wall = { label: 'Wall', color: '#858585' }
const error = { label: 'Error', color: '#D55E00' }
const warning = { label: 'Warning', color: '#E69F00' }
const ok = { label: 'OK', color: '#0072B2' }
const notEvaluated = { label: 'Not evaluated', color: '#858585' }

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
  detail: string
  measurements: string[]
  faceIds: string[]
  dfm?: {
    rule: string
    bucket: DfmBucket
    summaryOnly: boolean
    approach?: string
  }
}

export interface ReviewReports {
  featureReport: Record<string, unknown>
  dfmReport: Record<string, unknown>
  faceMap: ReadonlyMap<number, string>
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
  featureReport: unknown,
  dfmReport: unknown,
  faceMap: ReadonlyMap<number, string>
): ReviewReports | Error {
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
      featureRows.push({
        id: `${family}:${id}`,
        title:
          category === pocket &&
          positiveId(record.floor_face ?? record.back_face)
            ? `Pocket on face ${String(record.floor_face ?? record.back_face)}`
            : `${style.label} · ${id}`,
        category: style.label,
        color: style.color,
        detail: typeof record.kind === 'string' ? formatLabel(record.kind) : '',
        measurements: measurements(record, featureDetails),
        faceIds: faces,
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
    featureReport,
    faceMap,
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

const featureGroupLabels: Record<string, string> = {
  Pocket: 'Pockets and recesses',
  Boss: 'Bosses',
  'Blind hole': 'Blind holes',
  'Through hole': 'Through holes',
  Opening: 'Openings',
  Wall: 'Walls',
  'Unclassified region': 'Unclassified regions',
}

export function featureGroups(rows: readonly ReportRow[]) {
  const groups = new Map<string, ReportRow[]>()
  for (const row of rows) {
    const members = groups.get(row.category)
    if (members) members.push(row)
    else groups.set(row.category, [row])
  }
  return [...groups].map(([id, rows]) => ({
    id,
    label: featureGroupLabels[id] ?? id,
    rows,
  }))
}
