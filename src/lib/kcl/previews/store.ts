const stores = ['assets', 'usage']
const maxEntries = 512

type Usage = { key: string; size: number; used: number }

/** Keep the eviction index separate so pruning never reads other models into memory. */
export function createPreviewStore(
  factory?: IDBFactory,
  budget = 256 * 1024 * 1024
) {
  let database: Promise<IDBDatabase | undefined> | undefined
  let closed = false

  function open() {
    if (closed) return
    database ??= new Promise<IDBDatabase | undefined>((resolve) => {
      const request = (factory ?? globalThis.indexedDB).open(
        'zoo-kcl-previews',
        1
      )
      request.onupgradeneeded = () => {
        for (const name of stores) request.result.createObjectStore(name)
      }
      request.onerror = () => resolve(undefined)
      request.onblocked = () => {
        closed = true
        resolve(undefined)
      }
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => db.close()
        if (closed) db.close()
        resolve(db)
      }
    })
    return database
  }

  return {
    async read(key: string): Promise<unknown> {
      const db = await open()
      if (!db || closed) return
      return new Promise((resolve) => {
        const tx = db.transaction(stores, 'readwrite')
        const usage = tx.objectStore('usage')
        const metadata: IDBRequest<Usage | undefined> = usage.get(key)
        const asset = tx.objectStore('assets').get(key)
        metadata.onsuccess = () => {
          if (metadata.result)
            usage.put({ ...metadata.result, used: Date.now() }, key)
        }
        tx.oncomplete = () => resolve(asset.result)
        tx.onabort = () => resolve(undefined)
      })
    },
    async write(key: string, value: unknown, size: number) {
      if (size > budget) return
      const db = await open()
      if (!db || closed) return
      return new Promise<void>((resolve) => {
        const tx = db.transaction(stores, 'readwrite')
        const assets = tx.objectStore('assets')
        const usage = tx.objectStore('usage')
        tx.oncomplete = tx.onabort = () => resolve()
        assets.put(value, key)
        usage.put({ key, size, used: Date.now() }, key)
        const entries: IDBRequest<Usage[]> = usage.getAll()
        entries.onsuccess = () => {
          let bytes = 0
          let count = 0
          const newest = entries.result.sort((a, b) => b.used - a.used)
          for (const item of newest) {
            if (bytes + item.size <= budget && count < maxEntries) {
              bytes += item.size
              count++
            } else {
              assets.delete(item.key)
              usage.delete(item.key)
            }
          }
        }
      })
    },
    close() {
      closed = true
      void database?.then((db) => db?.close()).catch(() => {})
    },
  }
}
