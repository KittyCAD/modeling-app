import { useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { chatService } from '@src/lib/zookeeper/next/registry/contract'
import { groupChats, type Recent } from '@src/lib/zookeeper/chats'
export function RecentChats() {
  useSignals()
  const service = useApp().registry.optional(chatService)?.value
  const [other, setOther] = useState<{
    owner: typeof service
    rows: Recent[]
  }>()
  const [query, search] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, show] = useState('')
  if (!service) return <p className="p-4">Sign in to see recent chats.</p>
  const rows = new Map(service.recent.rows.value.map((item) => [item.id, item]))
  if (other?.owner === service)
    for (const item of other.rows)
      if (!rows.has(item.id)) rows.set(item.id, item)
  // Only project metadata can tell us where a server conversation belongs.
  const catalog = service.catalog
  for (const [id, row] of rows) {
    const remote = catalog.entries.value.get(id)
    if (remote)
      rows.set(id, {
        ...row,
        title: remote.summary || row.title,
        updated: remote.updatedAt || row.updated,
      })
  }
  const groups = groupChats(rows.values(), query)
  return (
    <div className="p-3 h-full overflow-auto">
      {(error || service.problem.value) && (
        <p role="alert">{error || service.problem.value}</p>
      )}
      <input
        type="search"
        aria-label="Search chats"
        placeholder="Search chats"
        className="w-full mb-3 rounded-lg p-2 bg-transparent border border-solid border-chalkboard-30"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {rows.size > 0 && !groups.size && <p>No matching chats.</p>}
      {!rows.size && <p>No recent chats yet.</p>}
      {[...groups].map(([key, group]) => (
        <details key={key} open>
          <summary className="cursor-pointer font-medium py-1">
            {group.name}
          </summary>
          {group.items.map((row) => (
            <button
              key={row.id}
              className="block w-full text-left rounded-lg p-2 hover:bg-chalkboard-10 dark:hover:bg-chalkboard-90"
              onClick={() => {
                show('')
                void service
                  .visit(row)
                  .catch((reason) =>
                    show(
                      reason instanceof Error
                        ? reason.message
                        : 'Could not open this conversation.'
                    )
                  )
              }}
            >
              <span className="block truncate">{row.title}</span>
              <span className="text-xs opacity-70">
                {row.updated ? new Date(row.updated).toLocaleDateString() : ''}
              </span>
            </button>
          ))}
        </details>
      ))}
      {other?.owner === service &&
        (catalog.hasMore.value || service.problem.value) && (
          <button
            disabled={catalog.loading.value}
            onClick={() => void service.loadCatalog()}
          >
            {catalog.loading.value ? 'Loading…' : 'Load more chat summaries'}
          </button>
        )}
      {other?.owner !== service && (
        <button
          className="text-sm p-2 underline"
          disabled={loading}
          onClick={() => {
            void service.loadCatalog()
            setLoading(true)
            void service
              .older()
              .then((rows) => setOther({ owner: service, rows }))
              .catch(() => show('Could not read project history.'))
              .finally(() => setLoading(false))
          }}
        >
          {loading ? 'Loading…' : 'Find chats in projects'}
        </button>
      )}
    </div>
  )
}
