const databaseName = 'zoo-file-scene-cache'
const databaseVersion = 1
const revisionStore = 'revisions'
const metadataStore = 'metadata'

interface RevisionMetadata {
  key: string
  sizeBytes: number
  lastUsed: number
}

interface CacheLimits {
  maxBytes: number
  maxRevisions: number
}

const defaultLimits: CacheLimits = {
  maxBytes: 250 * 1024 * 1024,
  maxRevisions: 100,
}

export class PersistentFileSceneCache<T> {
  private database?: Promise<IDBDatabase>

  constructor(private readonly limits: CacheLimits = defaultLimits) {}

  async get(key: string): Promise<T | undefined> {
    try {
      const transaction = await this.openTransaction()
      const result = transaction.objectStore(revisionStore).get(key)
      const metadata = transaction.objectStore(metadataStore)
      const records = metadata.getAll()
      records.onsuccess = () => {
        if (result.result === undefined) return
        const record = (records.result as RevisionMetadata[]).find(
          (entry) => entry.key === key
        )
        if (record) {
          metadata.put({
            ...record,
            lastUsed: this.lastUsedAfter(records.result),
          } satisfies RevisionMetadata)
        }
      }
      await this.finished(transaction)
      return result.result as T | undefined
    } catch {
      return undefined
    }
  }

  async put(key: string, value: T, sizeBytes: number): Promise<void> {
    if (
      !Number.isSafeInteger(sizeBytes) ||
      sizeBytes < 0 ||
      sizeBytes > this.limits.maxBytes ||
      this.limits.maxRevisions < 1
    )
      return

    try {
      const transaction = await this.openTransaction()
      const revisions = transaction.objectStore(revisionStore)
      const metadata = transaction.objectStore(metadataStore)
      const records = metadata.getAll()
      records.onsuccess = () => {
        const entries = records.result as RevisionMetadata[]
        const candidates = entries
          .filter((entry) => entry.key !== key)
          .sort((a, b) => a.lastUsed - b.lastUsed)
        let totalBytes = candidates.reduce(
          (total, entry) => total + entry.sizeBytes,
          sizeBytes
        )
        let count = candidates.length + 1
        for (const entry of candidates) {
          if (
            totalBytes <= this.limits.maxBytes &&
            count <= this.limits.maxRevisions
          )
            break
          revisions.delete(entry.key)
          metadata.delete(entry.key)
          totalBytes -= entry.sizeBytes
          count--
        }
        revisions.put(value, key)
        metadata.put({
          key,
          sizeBytes,
          lastUsed: this.lastUsedAfter(entries),
        } satisfies RevisionMetadata)
      }
      await this.finished(transaction)
    } catch {
      // Execution and the in-memory cache still work if persistence fails.
    }
  }

  async touch(key: string): Promise<void> {
    try {
      const transaction = await this.openTransaction()
      const metadata = transaction.objectStore(metadataStore)
      const records = metadata.getAll()
      records.onsuccess = () => {
        const entries = records.result as RevisionMetadata[]
        const entry = entries.find((value) => value.key === key)
        if (entry)
          metadata.put({ ...entry, lastUsed: this.lastUsedAfter(entries) })
      }
      await this.finished(transaction)
    } catch {
      // A memory hit can still be used if storage is unavailable.
    }
  }

  async delete(key: string): Promise<void> {
    try {
      const transaction = await this.openTransaction()
      transaction.objectStore(revisionStore).delete(key)
      transaction.objectStore(metadataStore).delete(key)
      await this.finished(transaction)
    } catch {
      // A subsequent cache read can still fall back to execution.
    }
  }

  private lastUsedAfter(entries: RevisionMetadata[]) {
    // Read the clock in the write transaction so access order is stable across
    // tabs, simultaneous reads, and wall clock adjustments.
    return entries.reduce(
      (time, entry) => Math.max(time, entry.lastUsed + 1),
      Date.now()
    )
  }

  private async openTransaction() {
    const database = await this.openDatabase()
    return database.transaction([revisionStore, metadataStore], 'readwrite')
  }

  private openDatabase() {
    if (!this.database) {
      this.database = new Promise<IDBDatabase>((resolve, reject) => {
        const request = globalThis.indexedDB.open(databaseName, databaseVersion)
        let blocked = false
        request.onupgradeneeded = () => {
          request.result.createObjectStore(revisionStore)
          request.result.createObjectStore(metadataStore, { keyPath: 'key' })
        }
        request.onblocked = () => {
          blocked = true
          reject(new Error('File scene cache database is blocked'))
        }
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const database = request.result
          if (blocked) {
            database.close()
            return
          }
          database.onversionchange = () => {
            database.close()
            this.database = undefined
          }
          database.onclose = () => {
            this.database = undefined
          }
          resolve(database)
        }
      }).catch((error: unknown) => {
        this.database = undefined
        throw error
      })
    }
    return this.database
  }

  private finished(transaction: IDBTransaction) {
    return new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error)
    })
  }
}
