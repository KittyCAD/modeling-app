import { matchesChatProject } from '@src/lib/zookeeper/registry/chatNavigation'
import { homeProjectEntriesFacet } from '@src/registry/contracts/homeProjects'
import { useState } from 'react'
import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { chatService } from '@src/lib/zookeeper/next/registry/contract'
import { groupChats, type Recent } from '@src/lib/zookeeper/chats'
export function RecentChats() {
  useSignals()
  const registry = useApp().registry
  const service = registry.optional(chatService)?.value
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
  const opening = service.opening.value
  const project = opening?.project.value
  const chat = opening && service.directory.existing(opening)
  const catalog = service.catalog
  const names = new Map<string, string>()
  if (!project) {
    for (const entry of registry.observe(homeProjectEntriesFacet).value) {
      const key =
        entry.remoteProjectId ?? entry.localProjectPath ?? entry.projectPath
      const name = entry.title || entry.name
      if (key && name !== entry.remoteProjectId) names.set(key, name)
    }
  }
  for (const [id, row] of rows) {
    if (project && !matchesChatProject(project, row.project)) {
      rows.delete(id)
      continue
    }
    const remote = catalog.entries.value.get(id)
    const ref = row.project
    const key = ref.kind === 'cloud' ? ref.id : ref.path
    rows.set(id, {
      ...row,
      projectName:
        project?.metadata.title ||
        names.get(key) ||
        (ref.kind === 'cloud' && row.projectName === ref.id
          ? undefined
          : row.projectName),
      title: remote?.summary || row.title,
      updated: remote?.updatedAt || row.updated,
    })
  }
  const groups = groupChats(rows.values(), query)
  return (
    <div className="flex h-full min-h-0 flex-col gap-1 px-2.5 py-1.5">
      {(error || service.problem.value) && (
        <p role="alert">{error || service.problem.value}</p>
      )}
      <input
        type="search"
        aria-label="Search chats"
        placeholder={
          project?.metadata.title
            ? `Search chats in ${project.metadata.title}`
            : 'Search chats'
        }
        className="w-full shrink-0 text-sm rounded-lg p-2 bg-transparent border border-solid border-chalkboard-30"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <div className="min-h-0 overflow-auto [scrollbar-width:thin] [scrollbar-gutter:stable_both-edges]">
        {rows.size > 0 && !groups.size && <p>No matching chats.</p>}
        {!rows.size && <p>No recent chats yet.</p>}
        {[...groups].map(([key, group]) => (
          <section key={key} className="grid gap-1">
            {!project && (
              <h3 className="truncate px-2 py-1 text-sm font-medium">
                {group.name}
              </h3>
            )}
            {group.items.map((row) => {
              const selected = row.id === chat?.id.value
              return (
                <button
                  type="button"
                  aria-current={selected || undefined}
                  key={row.id}
                  className={`flex min-w-0 items-center gap-2 rounded-lg border-0 px-2 py-1.5 text-left text-sm ${selected ? 'bg-chat/10 font-medium' : 'bg-transparent hover:bg-2'}`}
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
                  {selected && (
                    <span
                      aria-hidden
                      className="size-2 shrink-0 rounded-full bg-chat"
                    />
                  )}
                  <span className="flex-1 truncate">{row.title}</span>
                  <span className="shrink-0 text-xs text-2">
                    {selected && chat?.loadingChat.value
                      ? 'Loading…'
                      : row.updated
                        ? new Date(row.updated).toLocaleDateString()
                        : ''}
                  </span>
                </button>
              )
            })}
          </section>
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
    </div>
  )
}
