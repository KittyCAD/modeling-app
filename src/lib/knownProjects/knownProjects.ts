import { isArray } from '@src/lib/utils'
import {
  parseResourceName,
  type ResourceDirectory,
} from '@src/lib/resources/directory'
import { normalizeFilesystemPathForComparison } from '@src/lib/paths'
import * as Schema from 'effect/Schema'

/** Membership follows the current library roots. A discovery is not a visit.
 * Titles and permissions are read from the known folder, never used as keys. */
const KnownProject = Schema.Struct({
  address: Schema.Struct({
    type: Schema.Literal('local'),
    path: Schema.NonEmptyString,
  }),
  lastOpenedAt: Schema.optional(Schema.Number),
})
type KnownProject = typeof KnownProject.Type
const isKnownProject = Schema.is(KnownProject)

const file = parseResourceName('projects-v1.json')
const key = normalizeFilesystemPathForComparison

interface Scope {
  accountId: string
  environment: string
  directory: Pick<ResourceDirectory, 'read' | 'write'>
}

// Web Locks coordinate windows. Without them, serialize within this renderer.
let pending = Promise.resolve()
function exclusive<T>(name: string, work: () => Promise<T>): Promise<T> {
  if (globalThis.navigator?.locks) return navigator.locks.request(name, work)
  const result = pending.then(work)
  pending = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

/** Each instance belongs to one personal directory or one signed-out session.
 * Capture it before starting asynchronous work so late writes keep their owner. */
export function createKnownProjects(scope?: Scope) {
  const session = new Map<string, KnownProject>()
  async function access<T>(
    run: (rows: Map<string, KnownProject>) => { result: T; changed?: boolean }
  ) {
    if (!scope) return run(session).result
    const { directory, environment, accountId } = scope
    return exclusive(
      JSON.stringify(['known-projects', environment, accountId]),
      async () => {
        if (file instanceof Error) return Promise.reject(file)
        const rows = new Map<string, KnownProject>()
        const text = await directory.read(file)
        if (text) {
          let saved: unknown
          try {
            saved = JSON.parse(text)
          } catch {
            /* Explicit discovery can rebuild a damaged index. */
          }
          if (isArray(saved))
            for (const row of saved) {
              if (isKnownProject(row)) rows.set(key(row.address.path), row)
            }
        }
        const { result, changed } = run(rows)
        if (changed)
          await directory.write(file, JSON.stringify([...rows.values()]))
        return result
      }
    )
  }
  return {
    inDirectory(directory: string) {
      const prefix = key(directory) + '/'
      return access((rows) => ({
        result: [...rows.values()].filter((row) =>
          key(row.address.path).startsWith(prefix)
        ),
      }))
    },
    remember(paths: readonly string[], lastOpenedAt?: number) {
      if (!paths.length) return Promise.resolve(false)
      return access((rows) => {
        let added = false
        let changed = false
        for (const path of paths) {
          const id = key(path)
          const previous = rows.get(id)
          if (
            previous &&
            (lastOpenedAt === undefined ||
              (previous.lastOpenedAt ?? 0) >= lastOpenedAt)
          )
            continue
          if (!previous) added = true
          changed = true
          rows.set(id, { address: { type: 'local', path }, lastOpenedAt })
        }
        return { result: added, changed }
      })
    },
    forget(path: string): Promise<void> {
      return access((rows) => ({
        result: undefined,
        changed: rows.delete(key(path)),
      }))
    },
  }
}

export type KnownProjects = ReturnType<typeof createKnownProjects>
