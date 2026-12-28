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

const storeName = 'projects'
const key = normalizeFilesystemPathForComparison

/** One transaction per change keeps concurrent windows from replacing each
 * other's visits when a discovery or import finishes later. */
export function createKnownProjects(storage: IDBFactory) {
  let database: Promise<IDBDatabase> | undefined
  function connect() {
    database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = storage.open('zoo.knownLocalProjects', 1)
      request.onupgradeneeded = () =>
        request.result.createObjectStore(storeName)
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => {
          database = undefined
          db.close()
        }
        resolve(db)
      }
      request.onerror = () => {
        database = undefined
        reject(request.error)
      }
    })
    return database
  }

  async function transaction(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => void
  ) {
    const db = await connect()
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, mode)
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      run(tx.objectStore(storeName))
    })
  }

  return {
    async inDirectory(directory: string) {
      const prefix = key(directory).replace(/\/$/, '') + '/'
      const rows: KnownProject[] = []
      await transaction('readonly', (store) => {
        const request = store.openCursor(IDBKeyRange.lowerBound(prefix))
        request.onsuccess = () => {
          const cursor = request.result
          if (
            !cursor ||
            typeof cursor.key !== 'string' ||
            !cursor.key.startsWith(prefix)
          )
            return
          const row: unknown = cursor.value
          if (isKnownProject(row) && key(row.address.path) === cursor.key)
            rows.push(row)
          cursor.continue()
        }
      })
      return rows
    },
    async remember(paths: readonly string[], lastOpenedAt?: number) {
      if (!paths.length) return false
      let added = false
      await transaction('readwrite', (store) => {
        for (const path of new Set(paths)) {
          const id = key(path)
          const read = store.get(id)
          read.onsuccess = () => {
            const previous = isKnownProject(read.result)
              ? read.result
              : undefined
            if (!previous) added = true
            if (
              previous &&
              (lastOpenedAt === undefined ||
                (previous.lastOpenedAt ?? 0) >= lastOpenedAt)
            )
              return
            store.put(
              {
                address: { type: 'local', path },
                lastOpenedAt,
              } satisfies KnownProject,
              id
            )
          }
        }
      })
      return added
    },
    forget: (path: string) =>
      transaction('readwrite', (store) => {
        store.delete(key(path))
      }),
    async dispose() {
      const db = await database?.catch(() => undefined)
      db?.close()
    },
  }
}

export type KnownProjects = ReturnType<typeof createKnownProjects>
