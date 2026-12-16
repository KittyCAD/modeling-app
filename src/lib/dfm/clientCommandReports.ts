import { getCodeRefsByArtifactId } from '@src/lang/std/artifactGraph'
import type { ExecState } from '@src/lang/wasm'
import { getContainedRelativePath } from '@src/lib/fileSystem/pathContainment'
import fsZds from '@src/lib/fs-zds'
import { toWebSafePath } from '@src/lib/paths'
import { isArray, isRecord } from '@src/lib/utils'
import type { ReportRow, ReviewReports } from '@src/lib/dfm/reports'

type EvidenceRole = 'geometry_origin' | 'candidate_input'
type ReportRecord = {
  row: ReportRow
  data: Record<string, unknown>
  family?: string
}

export function createReportSourceResolver(
  revision: ExecState,
  root: string,
  entrypoint: string,
  code: string,
  bodyId: string
) {
  const { artifactGraph, filenames } = revision
  const body = artifactGraph.get(bodyId)
  const entrypointBytes = new TextEncoder().encode(code)
  const decoder = new TextDecoder()
  const lineAt = (offset: number) =>
    decoder.decode(entrypointBytes.subarray(0, offset)).split('\n').length

  return (uuid: string, pocketFloor: boolean) => {
    const face = artifactGraph.get(uuid)
    const sweep =
      face?.type === 'wall' || face?.type === 'cap'
        ? artifactGraph.get(face.sweepId ?? '')
        : undefined
    const path =
      sweep?.type === 'sweep'
        ? artifactGraph.get(sweep.pathId ?? '')
        : undefined
    const plane =
      path?.type === 'path' ? artifactGraph.get(path.planeId) : undefined
    const origins = getCodeRefsByArtifactId(uuid, artifactGraph) ?? []
    if (sweep?.type === 'sweep') origins.push(sweep.codeRef)
    const fromSubtractTool =
      body?.type === 'compositeSolid' &&
      body.subType === 'subtract' &&
      path?.type === 'path' &&
      path.compositeSolidId === body.id &&
      body.toolIds.includes(path.id)
    if (fromSubtractTool && body) origins.push(body.codeRef)
    const refs = origins.map<{
      range: (typeof origins)[number]['range']
      role: EvidenceRole
    }>(({ range }) => ({
      range,
      role: 'geometry_origin',
    }))
    if (
      pocketFloor &&
      fromSubtractTool &&
      face?.type === 'cap' &&
      face.subType === 'start' &&
      sweep?.type === 'sweep' &&
      sweep.subType === 'extrusion' &&
      path?.type === 'path' &&
      path.subType === 'region' &&
      plane?.type === 'plane'
    ) {
      const sketch = artifactGraph.get(path.originPathId ?? '')
      const [start, end, module] = plane.codeRef.range
      if (
        sketch?.type === 'path' &&
        sketch.subType === 'sketch' &&
        sketch.planeId === plane.id &&
        plane.pathIds.includes(sketch.id) &&
        module === 0 &&
        sketch.codeRef.range[2] === module &&
        start >= sketch.codeRef.range[0] &&
        end <= sketch.codeRef.range[1] &&
        /^offsetPlane\s*\(/.test(
          decoder.decode(entrypointBytes.subarray(start, end))
        )
      ) {
        refs.push({ range: plane.codeRef.range, role: 'candidate_input' })
      }
    }
    const seen = new Set<string>()
    return refs.flatMap(({ range: [start, end, moduleId], role }) => {
      const module = filenames[moduleId]
      const path =
        module?.type === 'Local'
          ? module.value
          : moduleId === 0 || module?.type === 'Main'
            ? entrypoint
            : undefined
      const file =
        path &&
        getContainedRelativePath(
          { relative: fsZds.relative, sep: fsZds.sep },
          root,
          path
        )
      const key = JSON.stringify([role, file, start, end])
      if (!file || start < 0 || end <= start || seen.has(key)) return []
      if (path === entrypoint && end > entrypointBytes.length) return []
      seen.add(key)
      return [
        {
          role,
          file: toWebSafePath(file),
          byte_start: start,
          byte_end: end,
          ...(path === entrypoint
            ? {
                line_start: lineAt(start),
                line_end: lineAt(end - 1),
              }
            : {}),
        },
      ]
    })
  }
}

function counts(values: Iterable<string>) {
  const result = new Map<string, number>()
  for (const value of values) result.set(value, (result.get(value) ?? 0) + 1)
  return Object.fromEntries(result)
}

export function indexReports(reports: ReviewReports) {
  const features = new Map<
    string,
    { id: string; family: string; data: Record<string, unknown> }
  >()
  if (isRecord(reports.featureReport.features)) {
    for (const [family, records] of Object.entries(
      reports.featureReport.features
    )) {
      if (!isRecord(records)) continue
      for (const [id, data] of Object.entries(records)) {
        if (isRecord(data))
          features.set(`${family}:${id}`, { id, family, data })
      }
    }
  }
  const findings = new Map<string, Record<string, unknown>>()
  if (isArray(reports.dfmReport.findings)) {
    for (const finding of reports.dfmReport.findings) {
      if (isRecord(finding) && typeof finding.id === 'string') {
        findings.set(finding.id, finding)
      }
    }
  }
  return {
    features: reports.rows.features.flatMap((row) => {
      const feature = features.get(row.id)
      return feature
        ? [
            {
              row: { ...row, id: feature.id },
              family: feature.family,
              data: feature.data,
            },
          ]
        : []
    }),
    findings: reports.rows.dfm.flatMap((row) => {
      const data = findings.get(row.id)
      return data ? [{ row, data }] : []
    }),
  } satisfies Record<string, ReportRecord[]>
}

type ReportIndex = ReturnType<typeof indexReports>

export function summarizeReport(index: ReportIndex, coverage: string) {
  return {
    feature_count: index.features.length,
    finding_count: index.findings.length,
    feature_families: counts(index.features.map(({ family }) => family)),
    finding_statuses: counts(
      index.findings.map(({ data }) => String(data.status))
    ),
    feature_coverage: coverage,
  }
}

function recordSummary({ row, data, family }: ReportRecord) {
  return {
    id: row.id,
    ...(family
      ? { family, kind: data.kind }
      : {
          rule_id: data.rule,
          status: data.status,
          severity: data.severity,
          check: data.check,
        }),
    face_count: row.faceIds.length,
  }
}

function numericMeasurements(data: Record<string, unknown>) {
  return Object.entries(data).filter(([key, value]) => {
    if (typeof value === 'number') {
      return Number.isFinite(value) && !/(_face|_edge)$/.test(key)
    }
    return (
      /(_mm|_rad|_direction)$/.test(key) &&
      isArray(value) &&
      value.length <= 8 &&
      value.every((item) => typeof item === 'number' && Number.isFinite(item))
    )
  })
}

export function queryReport(
  index: ReportIndex,
  reports: ReviewReports,
  locateSource: ReturnType<typeof createReportSourceResolver>,
  request: {
    kind: keyof ReportIndex
    ruleId?: string
    id?: string
    offset: number
    limit: number
  }
) {
  const { kind, ruleId, id, offset, limit } = request
  const records = index[kind].filter(
    ({ data, row }) =>
      (!ruleId || data.rule === ruleId) && (!id || row.id === id)
  )
  if (!id) {
    return {
      total: records.length,
      records: records.slice(offset, offset + limit).map(recordSummary),
      next_offset: offset + limit < records.length ? offset + limit : null,
    }
  }

  const [record] = records
  if (!record) return new Error('That record is unavailable in this report.')
  const { row, data } = record
  const floor = data.pocket_floor_face ?? data.floor_face
  const floorUuid =
    typeof floor === 'number' ? reports.faceMap.get(floor) : undefined
  const related = isArray(data.related_feature_ids)
    ? data.related_feature_ids
    : []
  const faceIds =
    floorUuid && row.faceIds.includes(floorUuid)
      ? [floorUuid, ...row.faceIds.filter((id) => id !== floorUuid)]
      : row.faceIds
  const faces = faceIds.slice(offset, offset + limit).map((uuid) => ({
    face_uuid: uuid,
    kcl_references: locateSource(uuid, uuid === floorUuid),
  }))
  return {
    ...recordSummary(record),
    message:
      typeof data.message === 'string'
        ? data.message.slice(0, 2000)
        : undefined,
    measurements: Object.fromEntries(numericMeasurements(data)),
    related_feature_ids: related.slice(0, 32),
    related_feature_count: related.length,
    faces,
    next_offset: offset + limit < row.faceIds.length ? offset + limit : null,
  }
}

export function compareReports(
  before: Pick<ReportIndex, 'findings'>,
  after: Pick<ReportIndex, 'findings'>,
  ruleId?: string
) {
  function byRule(records: ReportRecord[]) {
    const rules = new Map<string, Record<string, unknown>[]>()
    for (const { data } of records) {
      const rule = String(data.rule)
      if (ruleId && rule !== ruleId) continue
      const entries = rules.get(rule) ?? []
      entries.push(data)
      rules.set(rule, entries)
    }
    return rules
  }
  function acrossRecords(records: Record<string, unknown>[]) {
    const ranges = new Map<
      string,
      { min: number; max: number; count: number }
    >()
    if (ruleId) {
      for (const record of records) {
        for (const [key, value] of numericMeasurements(record)) {
          if (typeof value !== 'number') continue
          const range = ranges.get(key) ?? { min: value, max: value, count: 0 }
          range.min = Math.min(range.min, value)
          range.max = Math.max(range.max, value)
          range.count += 1
          ranges.set(key, range)
        }
      }
    }
    return {
      statuses: counts(records.map(({ status }) => String(status))),
      ...(ruleId ? { measurement_ranges: Object.fromEntries(ranges) } : {}),
    }
  }
  const baseline = byRule(before.findings)
  const current = byRule(after.findings)
  const rules = [...new Set([...baseline.keys(), ...current.keys()])]
  return rules.map((rule) => ({
    rule_id: rule,
    before: acrossRecords(baseline.get(rule) ?? []),
    after: acrossRecords(current.get(rule) ?? []),
  }))
}
