import { statusSchema } from '@src/lib/workspaces/status'
import { effect, signal } from '@preact/signals-core'
import * as Schema from 'effect/Schema'
import type {
  OpenProjectSession,
  ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import type { ProjectStorage } from '@src/lib/projectSession/storage'
import fsZds from '@src/lib/fs-zds'
import {
  layoutSchema,
  validLayout,
  type Workspace,
} from '@src/lib/workspaces/layout'
import {
  WorkspaceFileRule,
  type WorkspaceCandidate,
} from '@src/lib/workspaces/matching'

const document = Schema.Struct({
  standaloneOutline: Schema.optional(Schema.Boolean),
  version: Schema.Literal(1),
  id: Schema.String.pipe(Schema.pattern(/^[a-zA-Z0-9_-]{1,80}$/)),
  label: Schema.NonEmptyTrimmedString,
  defaultScope: Schema.Literal('file', 'project'),
  scopes: Schema.optional(Schema.Array(Schema.Literal('file', 'project'))),
  defaultVersion: Schema.Positive.pipe(Schema.int()),
  fileRules: Schema.optional(Schema.Array(WorkspaceFileRule)),
  layout: layoutSchema,
  statusBar: Schema.optional(statusSchema),
})
export function parseDefinition(text: string): Workspace | undefined {
  try {
    const {
      id,
      version: _,
      ...item
    } = Schema.decodeUnknownSync(document)(JSON.parse(text))
    if (
      !validLayout(item.layout) ||
      (item.defaultScope === 'project' && item.fileRules)
    )
      return
    return { ...item, id: 'shared.' + item.defaultScope + '.' + id }
  } catch {
    return
  }
}

export function projectKey(session: OpenProjectSession) {
  const project = session.project.peek()
  return project.storage
    ? 'cloud:' + project.storage.projectId
    : 'local:' + project.contents.path
}

/** Only the selected opening publishes definitions. A retired read cannot publish into its successor. */
export function projectDefinitions(
  current: () => OpenProjectSession | undefined
) {
  const candidates = signal<readonly WorkspaceCandidate[]>([])
  const problem = signal<string>()
  let owner: OpenProjectSession | undefined
  const start = () =>
    effect(() => {
      const session = current()
      if (owner !== session) candidates.value = []
      owner = session
      problem.value = undefined
      if (!session || session.signal.aborted) return
      const contents = session.project.value.contents
      const paths = contents.children
        .filter(
          (f) =>
            f.children === null &&
            f.name.endsWith('.workspace.json') &&
            f.metadata?.type !== 'symlink' &&
            !/[\\/]/.test(f.name)
        )
        .map((f) => f.name)
      const folder = contents.children
        .find((f) => f.name === '.zoo')
        ?.children?.find((f) => f.name === 'workspaces')
      for (const f of folder?.children ?? [])
        if (
          f.children === null &&
          f.name.endsWith('.json') &&
          !/[\\/]/.test(f.name) &&
          f.metadata?.type !== 'symlink'
        )
          paths.push('.zoo/workspaces/' + f.name)
      if (!paths.length) {
        candidates.value = []
        return
      }
      let stale = false
      void Promise.all(
        paths.sort().map(async (path) => {
          try {
            return parseDefinition(await session.files.read(path))
          } catch {
            return undefined
          }
        })
      ).then((results) => {
        if (stale || session.signal.aborted) return
        const seen = new Set<string>()
        const invalid: string[] = []
        const key = projectKey(session)
        candidates.value = results.flatMap((workspace, i) => {
          if (!workspace || seen.has(workspace.id)) {
            invalid.push(paths[i])
            return []
          }
          seen.add(workspace.id)
          return [
            {
              workspace,
              priority: workspace.fileRules?.length ? 1 : -1,
              matches: ({ tab }) => {
                if (tab.scope === 'global') return false
                const project =
                  tab.scope === 'file' ? tab.file.project : tab.project
                return (
                  key ===
                  (project.kind === 'cloud'
                    ? 'cloud:' + project.id
                    : 'local:' + project.path)
                )
              },
            },
          ]
        })
        if (invalid.length)
          problem.value =
            'Skipped invalid or duplicate Workspaces in ' + invalid.join(', ')
      })
      return () => {
        stale = true
      }
    })
  return { start, candidates, problem }
}

/** Sharing always creates a fresh definition. Personal edits never write back to the project. */
export async function saveToProject(
  session: OpenProjectSession,
  projects: ProjectSessionService,
  storage: ProjectStorage | undefined,
  item: Workspace
) {
  const project = session.project.peek()
  if (session.signal.aborted || session !== projects.currentSession.peek())
    return new Error('The Project changed.')
  if (!project.metadata.readWriteAccess)
    return new Error('The Project is read-only.')
  const available = storage?.writeAvailability.peek()
  if (available && !available.writable) return new Error(available.reason)
  const id = crypto.randomUUID()
  const file = id + '.workspace.json'
  const text = JSON.stringify({ ...item, version: 1, id }, null, 2) + '\n'
  const definition = parseDefinition(text)
  if (!definition)
    return new Error('Check the Workspace name and file matching rule.')
  await session.files.write(file, text)
  if (session.signal.aborted) return
  const error = projects.applyFileMutation(session, {
    type: 'created',
    path: fsZds.join(project.contents.path, file),
  })
  if (error) return error
  return definition.id
}
