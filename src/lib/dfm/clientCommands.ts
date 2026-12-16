import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { getContainedRelativePath } from '@src/lib/fileSystem/pathContainment'
import fsZds from '@src/lib/fs-zds'
import { toWebSafePath } from '@src/lib/paths'
import { uuidv4 } from '@src/lib/utils'
import {
  ClientCommandError,
  type ClientCommandDefinition,
  type ClientRequest,
} from '@src/lib/zookeeper/clientCommands'
import { bindDfmSource } from '@src/lib/dfm/source'
import type { ReviewReports } from '@src/lib/dfm/reports'
import {
  indexReports,
  createReportSourceResolver,
  summarizeReport,
  queryReport,
  compareReports,
} from '@src/lib/dfm/clientCommandReports'

const text = { type: 'string' } as const
const definitions: ClientCommandDefinition[] = [
  {
    id: 'fruit_loops.analyze',
    title: 'Analyze solids for CNC machining',
    description:
      'Run fresh feature and DfM checks for every solid in the active rendered file. Optionally supply a positive cutter diameter in mm. Suggest changes first and ask for permission before editing. Rerun after an approved edit.',
    input_schema: {
      type: 'object',
      properties: { cutter_diameter_mm: { type: 'number', minimum: 0 } },
      required: [],
      additionalProperties: false,
    },
  },
  {
    id: 'fruit_loops.query',
    title: 'Read CNC features, findings and KCL evidence',
    description:
      'Use kind features or findings, optionally filtered by rule_id. Supply id for measurements and face references. Follow next_offset for more records or faces.',
    input_schema: {
      type: 'object',
      properties: {
        report_id: text,
        kind: text,
        id: text,
        rule_id: text,
        offset: { type: 'integer', minimum: 0 },
      },
      required: ['report_id', 'kind'],
      additionalProperties: false,
    },
  },
  {
    id: 'fruit_loops.compare',
    title: 'Compare CNC reports after a change',
    description:
      'Compare two reviews of the same file and cutter. For multiple solids pass scope all with one report ID from each review to compare all solids together. Supply rule_id for measurement ranges.',
    input_schema: {
      type: 'object',
      properties: {
        before_report_id: text,
        after_report_id: text,
        scope: text,
        rule_id: text,
      },
      required: ['before_report_id', 'after_report_id'],
      additionalProperties: false,
    },
  },
]

interface SavedReport {
  id: string
  body: string
  solidCount: number
  path: string
  cutter?: number
  revision: number
  data: ReviewReports
  index: ReturnType<typeof indexReports>
  locate: ReturnType<typeof createReportSourceResolver>
  current: () => boolean
}

export function createDfmCommands(deps: {
  root: string
  signal: AbortSignal
  active: () => EditorAreaGroup | undefined
  view: (group: EditorAreaGroup) => ModelingViewContext | undefined
  token: () => string
  baseUrl: () => string | undefined
}) {
  const reports = new Map<string, SavedReport>()
  let revision = 0
  let running = false
  let owner = { token: deps.token(), url: deps.baseUrl() }
  const stale = () =>
    new ClientCommandError('Run a fresh analysis of the active rendered file.')
  const invalid = () => new ClientCommandError('Check the command arguments.')
  function summary(report: SavedReport) {
    return {
      report_id: report.id,
      body_id: report.body,
      revision: report.revision,
      ...summarizeReport(report.index, report.data.partCoverage),
    }
  }
  async function analyze(group: EditorAreaGroup, cutter?: number) {
    const scope = owner
    const { token, url } = scope
    const view = deps.view(group)
    const scene = view?.session.resource.peek()
    const state = view?.viewExecution.state.peek()
    const model = scene?.selection.model.peek()
    const path = group.editor.src.peek()
    const code = group.editor.contents.peek()
    const relative =
      path &&
      getContainedRelativePath(
        { relative: fsZds.relative, sep: fsZds.sep },
        deps.root,
        path
      )
    if (
      !view ||
      !scene ||
      !scene.isConnected() ||
      !state?.result ||
      state.running ||
      state.stale ||
      state.error ||
      !model ||
      !path ||
      !relative
    )
      return new ClientCommandError(
        'Render the active file in a Modeling Area first.'
      )
    const current = () =>
      owner === scope &&
      !deps.signal.aborted &&
      deps.active() === group &&
      deps.view(group) === view &&
      view.session.resource.peek() === scene &&
      view.viewExecution.state.peek() === state &&
      scene.selection.model.peek() === model &&
      scene.isConnected() &&
      group.editor.src.peek() === path &&
      group.editor.contents.peek() === code &&
      deps.token() === token &&
      deps.baseUrl() === url
    const source = bindDfmSource(scene, token, url, current, cutter)()
    const result = await source.review(deps.signal, () => {})
    if (!current()) return stale()
    if (result) return new ClientCommandError(result.message)
    const bodies = source.cachedReview?.()
    if (!bodies?.length)
      return new ClientCommandError('No solid bodies are available.')
    const execution = state.result
    revision++
    const summaries = bodies.map((body) => {
      if (body.state !== 'complete')
        return {
          body_id: body.id,
          error: body.state === 'failed' ? body.message : 'Incomplete analysis',
        }
      const report: SavedReport = {
        id: uuidv4(),
        body: body.id,
        solidCount: bodies.length,
        path,
        cutter,
        revision,
        data: body.report,
        index: indexReports(body.report),
        locate: createReportSourceResolver(
          execution,
          deps.root,
          path,
          code,
          body.id
        ),
        current,
      }
      reports.set(report.id, report)
      return summary(report)
    })
    for (const [id, report] of reports)
      if (report.revision < revision - 1) reports.delete(id)
    return {
      source_path: toWebSafePath(relative),
      revision,
      cutter_diameter_mm: cutter ?? null,
      units: { length: 'mm', angle: 'rad' },
      reports: summaries,
    }
  }

  async function execute({ command_id, arguments: args }: ClientRequest) {
    const group = deps.active()
    const token = deps.token()
    const url = deps.baseUrl()
    if (owner.token !== token || owner.url !== url) {
      reports.clear()
      owner = { token, url }
    }
    if (!group || deps.signal.aborted || !token) return stale()
    const schema = definitions.find((d) => d.id === command_id)?.input_schema
    if (
      !schema ||
      schema.required.some((k) => !Object.hasOwn(args, k)) ||
      Object.entries(args).some(([key, value]) => {
        if (!Object.hasOwn(schema.properties, key)) return true
        switch (schema.properties[key].type) {
          case 'string':
            return (
              typeof value !== 'string' || !value.trim() || value.length > 128
            )
          case 'number':
            return (
              typeof value !== 'number' || !Number.isFinite(value) || value <= 0
            )
          case 'integer':
            return (
              typeof value !== 'number' ||
              !Number.isSafeInteger(value) ||
              value < 0
            )
        }
      })
    )
      return invalid()
    if (command_id === 'fruit_loops.analyze') {
      if (running) return new ClientCommandError('A review is already running.')
      running = true
      try {
        return await analyze(
          group,
          typeof args.cutter_diameter_mm === 'number'
            ? args.cutter_diameter_mm
            : undefined
        )
      } finally {
        running = false
      }
    }
    const ruleId = typeof args.rule_id === 'string' ? args.rule_id : undefined
    if (command_id === 'fruit_loops.query') {
      const report = reports.get(String(args.report_id))
      if (!report?.current()) return stale()
      if (args.kind !== 'features' && args.kind !== 'findings') return invalid()
      const result = queryReport(report.index, report.data, report.locate, {
        kind: args.kind,
        ruleId,
        id: typeof args.id === 'string' ? args.id : undefined,
        offset: Number(args.offset ?? 0),
        limit: 8,
      })
      return result instanceof Error
        ? new ClientCommandError(result.message)
        : { report_id: report.id, ...result }
    }
    const before = reports.get(String(args.before_report_id))
    const after = reports.get(String(args.after_report_id))
    if (!before || !after?.current()) return stale()
    if (
      before.path !== after.path ||
      before.cutter !== after.cutter ||
      before.revision >= after.revision
    )
      return new ClientCommandError(
        'Use an earlier and a current report for the same file and cutter.'
      )
    if (args.scope !== undefined && args.scope !== 'all') return invalid()
    if (before.solidCount > 1 || after.solidCount > 1) {
      if (args.scope !== 'all')
        return new ClientCommandError(
          'Use scope all to compare multi-solid files. Body IDs can change or be reused after edits.'
        )
      const byRevision = (report: SavedReport) =>
        [...reports.values()].filter(
          (item) => item.revision === report.revision
        )
      const baseline = byRevision(before)
      const revised = byRevision(after)
      if (
        baseline.length !== before.solidCount ||
        revised.length !== after.solidCount
      )
        return new ClientCommandError(
          'All solids must be reviewed successfully before comparing files.'
        )
      return {
        scope: 'all',
        before_solid_count: baseline.length,
        after_solid_count: revised.length,
        rules: compareReports(
          { findings: baseline.flatMap((r) => r.index.findings) },
          { findings: revised.flatMap((r) => r.index.findings) },
          ruleId
        ),
      }
    }
    return {
      before: summary(before),
      after: summary(after),
      rules: compareReports(before.index, after.index, ruleId),
    }
  }
  return { definitions, execute }
}
