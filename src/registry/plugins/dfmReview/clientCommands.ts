import type { KclManager } from '@src/lang/KclManager'
import { getContainedRelativePath } from '@src/lib/fileSystem/pathContainment'
import fsZds from '@src/lib/fs-zds'
import { toWebSafePath } from '@src/lib/paths'
import { uuidv4 } from '@src/lib/utils'
import {
  type LocalClientCommand,
  hasOnlyLocalCommandArguments,
} from '@src/lib/zookeeper/localClientCommands'
import {
  compareReports,
  createReportSourceResolver,
  indexReports,
  queryReport,
  summarizeReport,
} from './clientCommandReports'
import {
  DFM_CANCEL_CHANNEL,
  DFM_RUN_CHANNEL,
  type DfmRunRequest,
  type DfmRunResult,
} from './ipc'
import { parseReviewReports } from './reports'
import {
  captureReviewScene,
  exportReviewBody,
  isReviewSceneCurrent,
  listBodyIds,
  liveBodyChildren,
  selectedBodyId,
} from './scene'

type Scene = NonNullable<ReturnType<typeof captureReviewScene>>
type Snapshot = {
  scene: Scene
  code: string
  sourcePath: string
  revision: number
  entrypointSha256: Promise<string>
  bodies: Map<string, Promise<Report>>
}
type Report = {
  snapshot: Snapshot
  id: string
  bodyId: string
  cutter?: number
  archiveSha256?: string
  data: Exclude<ReturnType<typeof parseReviewReports>, Error>
  index: ReturnType<typeof indexReports>
  locateSource: ReturnType<typeof createReportSourceResolver>
}

function validText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128
}

function validPageNumber(
  value: unknown,
  min: number,
  max: number
): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= max
  )
}

function schema(properties: Record<string, object>, required: string[] = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}
const idSchema = { type: 'string', minLength: 1, maxLength: 128 }
const maxRetainedReports = 24
const maxBodiesPerRequest = 8

async function sha256(code: string) {
  const bytes = new TextEncoder().encode(code)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
}

export function createFruitLoopsClientCommands({
  projectRoot,
  getEditor,
}: {
  projectRoot: string
  getEditor: () => KclManager | null | undefined
}): readonly LocalClientCommand[] {
  let current: Snapshot | undefined
  let revision = 0
  const reports = new Map<string, Report>()

  function isCurrent(snapshot: Snapshot) {
    const editor = getEditor()
    return (
      editor === snapshot.scene.editor &&
      editor.code === snapshot.code &&
      isReviewSceneCurrent(snapshot.scene)
    )
  }

  async function requireCurrent(snapshot: Snapshot, signal: AbortSignal) {
    signal.throwIfAborted()
    if (!isCurrent(snapshot)) {
      return Promise.reject(
        new Error(
          'The model changed or is still executing. Run a fresh analysis once it is ready.'
        )
      )
    }
  }

  function getSnapshot() {
    const editor = getEditor()
    if (current && isCurrent(current)) return current
    if (!editor) return
    const sourcePath = getContainedRelativePath(
      { relative: fsZds.relative, sep: fsZds.sep },
      projectRoot,
      editor.path
    )
    const scene = captureReviewScene(editor, editor.engineCommandManager)
    if (!scene || !sourcePath) return
    // Completed older reports are retained only by ID for explicit comparisons.
    current?.bodies.clear()
    current = {
      scene,
      code: editor.code,
      sourcePath: toWebSafePath(sourcePath),
      revision: ++revision,
      entrypointSha256: sha256(editor.code),
      bodies: new Map(),
    }
    return current
  }

  async function waitForSnapshot(signal: AbortSignal) {
    const deadline = Date.now() + 8_000
    do {
      signal.throwIfAborted()
      const snapshot = getSnapshot()
      if (snapshot) return snapshot
      await new Promise((resolve) => setTimeout(resolve, 100))
    } while (Date.now() < deadline)
    return Promise.reject(
      new Error(
        'Open the KCL project and wait for its valid model to finish executing.'
      )
    )
  }

  async function buildReport(
    snapshot: Snapshot,
    bodyId: string,
    cutter: number | undefined,
    signal: AbortSignal
  ): Promise<Report> {
    const ipc = window.electron?.pluginIpc
    if (!ipc)
      return Promise.reject(
        new Error('The local Fruit Loops worker is unavailable.')
      )
    const editor = getEditor()
    if (!editor) return Promise.reject(new Error('Open the KCL project first.'))
    const engine = editor.engineCommandManager
    const archive = await exportReviewBody(engine, bodyId)
    await requireCurrent(snapshot, signal)
    if (archive instanceof Error) return Promise.reject(archive)
    const requestId = uuidv4()
    const request: DfmRunRequest = {
      requestId,
      archive,
      cutterDiameterMm: cutter,
    }
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(60_000)])
    const cancel = () =>
      void ipc.invoke(DFM_CANCEL_CHANNEL, { requestId }).catch(() => {})
    deadline.addEventListener('abort', cancel, { once: true })
    let response: DfmRunResult
    try {
      response = await ipc.invoke<DfmRunResult>(DFM_RUN_CHANNEL, request)
    } finally {
      deadline.removeEventListener('abort', cancel)
    }
    if (deadline.aborted && !signal.aborted)
      return Promise.reject(new Error('Fruit Loops analysis timed out.'))
    await requireCurrent(snapshot, signal)
    if (!response.ok) return Promise.reject(new Error(response.error))
    const children = await liveBodyChildren(engine, bodyId)
    await requireCurrent(snapshot, signal)
    if (children instanceof Error) return Promise.reject(children)
    const data = parseReviewReports(response, children)
    if (data instanceof Error) return Promise.reject(data)
    if (data.dfmReport.scenario_cutter_diameter_mm !== (cutter ?? null)) {
      return Promise.reject(
        new Error('The report cutter diameter does not match the request.')
      )
    }
    return {
      snapshot,
      id: requestId,
      bodyId,
      cutter,
      archiveSha256: response.archiveSha256,
      data,
      index: indexReports(data),
      locateSource: createReportSourceResolver(
        snapshot.scene.revision,
        projectRoot,
        snapshot.scene.path,
        snapshot.code,
        bodyId
      ),
    }
  }

  async function analyzeBody(
    snapshot: Snapshot,
    bodyId: string,
    cutter: number | undefined,
    signal: AbortSignal
  ) {
    const key = JSON.stringify([bodyId, cutter ?? null])
    let task = snapshot.bodies.get(key)
    const cached = task !== undefined
    if (!task) {
      task = buildReport(snapshot, bodyId, cutter, signal)
      snapshot.bodies.set(key, task)
    }
    try {
      const report = await task
      await requireCurrent(snapshot, signal)
      reports.set(report.id, report)
      if (reports.size > maxRetainedReports) {
        const oldest = reports.keys().next().value
        if (oldest) {
          const expired = reports.get(oldest)
          expired?.snapshot.bodies.delete(
            JSON.stringify([expired.bodyId, expired.cutter ?? null])
          )
          reports.delete(oldest)
        }
      }
      return {
        report_id: report.id,
        body_id: bodyId,
        archive_sha256: report.archiveSha256,
        cached,
        ...summarizeReport(report.index, report.data.partCoverage),
      }
    } catch (error) {
      if (snapshot.bodies.get(key) === task) snapshot.bodies.delete(key)
      return Promise.reject(error)
    }
  }

  function readReport(value: unknown) {
    return validText(value) ? reports.get(value) : undefined
  }

  return [
    {
      definition: {
        id: 'fruit_loops.analyze',
        title: 'Analyze the current KCL model for CNC machining',
        description:
          'Run local feature recognition and CNC DFM for the project or selected body. Omit cutter_diameter_mm for a general review. Supply it to evaluate a specific tool. Returns report IDs and coverage. Rerun after edits.',
        input_schema: schema({
          scope: { type: 'string', enum: ['project', 'selected'] },
          body_id: idSchema,
          cutter_diameter_mm: { type: 'number', exclusiveMinimum: 0 },
        }),
      },
      async execute(args, signal) {
        if (
          !hasOnlyLocalCommandArguments(args, [
            'scope',
            'body_id',
            'cutter_diameter_mm',
          ])
        ) {
          return Promise.reject(new Error('Unexpected analysis argument.'))
        }
        const cutter = args.cutter_diameter_mm
        if (
          cutter !== undefined &&
          (typeof cutter !== 'number' ||
            !Number.isFinite(cutter) ||
            cutter <= 0)
        ) {
          return Promise.reject(
            new Error('Cutter diameter must be positive millimeters.')
          )
        }
        const scope = args.scope ?? 'project'
        if (scope !== 'project' && scope !== 'selected')
          return Promise.reject(new Error('Use project or selected scope.'))
        const requestedBody = args.body_id
        if (requestedBody !== undefined && !validText(requestedBody)) {
          return Promise.reject(new Error('Provide a valid body_id.'))
        }
        if (scope === 'selected' && requestedBody)
          return Promise.reject(
            new Error('Specify either selected scope or body_id.')
          )
        const snapshot = await waitForSnapshot(signal)
        const editor = getEditor()
        if (!editor)
          return Promise.reject(new Error('Open the KCL project first.'))
        const engine = editor.engineCommandManager
        const selection = editor.modelingState?.context.selectionRanges ?? {
          graphSelections: [],
          otherSelections: [],
        }
        const ids = await listBodyIds(
          engine,
          () => isCurrent(snapshot) && !signal.aborted
        )
        await requireCurrent(snapshot, signal)
        if (!ids?.length)
          return Promise.reject(
            new Error('No solid bodies are available in the current model.')
          )
        let targets = ids
        if (requestedBody) {
          if (!ids.includes(requestedBody))
            return Promise.reject(
              new Error('That solid is unavailable in the current model.')
            )
          targets = [requestedBody]
        } else if (scope === 'selected') {
          const selected = await selectedBodyId(
            engine,
            ids,
            selection,
            snapshot.scene.revision.artifactGraph
          )
          await requireCurrent(snapshot, signal)
          if (!selected)
            return Promise.reject(
              new Error('Select one solid body or a face on that body.')
            )
          targets = [selected]
        }
        if (targets.length > maxBodiesPerRequest) {
          return Promise.reject(
            new Error(
              'Project analysis supports up to eight solids. Select a single body.'
            )
          )
        }
        const summaries = []
        for (const id of targets) {
          summaries.push(await analyzeBody(snapshot, id, cutter, signal))
        }
        const entrypointSha256 = await snapshot.entrypointSha256
        await requireCurrent(snapshot, signal)
        return {
          revision: snapshot.revision,
          source_path: snapshot.sourcePath,
          entrypoint_sha256: entrypointSha256,
          cutter_diameter_mm: cutter ?? null,
          units: { length: 'mm', angle: 'rad' },
          reports: summaries,
        }
      },
    },
    {
      definition: {
        id: 'fruit_loops.query',
        title: 'Read CNC features, findings, measurements and KCL evidence',
        description:
          'List features or findings from a current report. Filter findings by rule_id. With id, return measurements and verified face UUIDs with KCL source spans where available. Follow next_offset for records or faces.',
        input_schema: schema(
          {
            report_id: idSchema,
            kind: { type: 'string', enum: ['features', 'findings'] },
            id: idSchema,
            rule_id: idSchema,
            offset: { type: 'integer', minimum: 0 },
            limit: { type: 'integer', minimum: 1, maximum: 8 },
          },
          ['report_id', 'kind']
        ),
      },
      async execute(args, signal) {
        if (
          !hasOnlyLocalCommandArguments(args, [
            'report_id',
            'kind',
            'id',
            'rule_id',
            'offset',
            'limit',
          ])
        ) {
          return Promise.reject(new Error('Unexpected query argument.'))
        }
        const report = readReport(args.report_id)
        if (!report)
          return Promise.reject(
            new Error('That report is unavailable. Run a fresh analysis.')
          )
        await requireCurrent(report.snapshot, signal)
        const kind = args.kind
        if (kind !== 'features' && kind !== 'findings')
          return Promise.reject(new Error('Use features or findings.'))
        if (args.rule_id !== undefined && kind !== 'findings')
          return Promise.reject(new Error('rule_id filters findings.'))
        const { id, rule_id: rule } = args
        const offset = args.offset ?? 0
        const limit = args.limit ?? 6
        if (
          (id !== undefined && !validText(id)) ||
          (rule !== undefined && !validText(rule)) ||
          !validPageNumber(offset, 0, Number.MAX_SAFE_INTEGER) ||
          !validPageNumber(limit, 1, 8)
        ) {
          return Promise.reject(
            new Error('Provide valid record IDs and page bounds.')
          )
        }
        const page = queryReport(
          report.index,
          report.data,
          report.locateSource,
          {
            kind,
            id,
            ruleId: rule,
            offset,
            limit,
          }
        )
        if (page instanceof Error) return Promise.reject(page)
        return {
          report_id: report.id,
          revision: report.snapshot.revision,
          ...page,
        }
      },
    },
    {
      definition: {
        id: 'fruit_loops.compare',
        title: 'Compare original and revised CNC analysis',
        description:
          'Compare the same intended body before and after an edit. Use the same cutter setting in both reports, including when omitted. The after report must match the live model. Use rule_id for measurement ranges. Record and geometry IDs are revision-scoped.',
        input_schema: schema(
          {
            before_report_id: idSchema,
            after_report_id: idSchema,
            rule_id: idSchema,
          },
          ['before_report_id', 'after_report_id']
        ),
      },
      async execute(args, signal) {
        if (
          !hasOnlyLocalCommandArguments(args, [
            'before_report_id',
            'after_report_id',
            'rule_id',
          ])
        ) {
          return Promise.reject(new Error('Unexpected comparison argument.'))
        }
        const before = readReport(args.before_report_id)
        const after = readReport(args.after_report_id)
        if (!before || !after)
          return Promise.reject(
            new Error('Both report IDs must be available in this session.')
          )
        await requireCurrent(after.snapshot, signal)
        if (
          before.snapshot.revision >= after.snapshot.revision ||
          before.snapshot.sourcePath !== after.snapshot.sourcePath ||
          before.cutter !== after.cutter
        ) {
          return Promise.reject(
            new Error(
              'Use an earlier baseline and a current report for the same KCL entrypoint. Use the same cutter setting in both, or omit it in both.'
            )
          )
        }
        const rule = args.rule_id
        if (rule !== undefined && !validText(rule)) {
          return Promise.reject(new Error('Provide a valid rule_id.'))
        }
        return {
          source_path: after.snapshot.sourcePath,
          cutter_diameter_mm: after.cutter ?? null,
          before: {
            report_id: before.id,
            body_id: before.bodyId,
            revision: before.snapshot.revision,
            ...summarizeReport(before.index, before.data.partCoverage),
          },
          after: {
            report_id: after.id,
            body_id: after.bodyId,
            revision: after.snapshot.revision,
            ...summarizeReport(after.index, after.data.partCoverage),
          },
          rules: compareReports(before.index, after.index, rule),
        }
      },
    },
  ]
}
