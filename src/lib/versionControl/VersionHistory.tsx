import { ActionButton } from '@src/components/ActionButton'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import { newWorkspaceTabHistory } from '@src/lib/workspaces/tabs'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

type ListVersions = CloudStorageService['versions']['list']
type Page = Awaited<ReturnType<ListVersions>>

const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'medium',
})

export function VersionHistory({
  list,
  projectId,
  viewing,
  href,
}: {
  list: ListVersions
  projectId: string
  viewing?: string
  href: (versionId: string) => string
}) {
  const [history, setHistory] = useState<Page>({ items: [] })
  const [request, setRequest] = useState<{ cursor?: string }>({})
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  useEffect(() => {
    const controller = new AbortController()
    const { cursor } = request
    void list(projectId, cursor, controller.signal).then(
      ({ items, next_page }) => {
        if (controller.signal.aborted) return
        setHistory((previous) => {
          const merged = new Map(
            (cursor ? previous.items : []).map((v) => [v.id, v])
          )
          for (const version of items) merged.set(version.id, version)
          return { items: [...merged.values()], next_page }
        })
        setStatus('ready')
      },
      () => {
        if (!controller.signal.aborted) setStatus('error')
      }
    )
    return () => controller.abort()
  }, [list, projectId, request])

  function load(cursor?: string) {
    setStatus('loading')
    setRequest({ cursor })
  }

  return (
    <>
      <AreaMenu>
        <ActionButton
          Element="button"
          iconStart={{ icon: 'refresh' }}
          aria-label="Refresh version history"
          disabled={status === 'loading'}
          onClick={() => load()}
        />
      </AreaMenu>
      <div className="min-h-0 overflow-auto text-xs">
        <ol className="m-0 list-none p-0">
          {history.items.map((version) => {
            const date = Date.parse(version.created_at)
            const selected = version.id === viewing
            return (
              <li key={version.id}>
                <Link
                  to={href(version.id)}
                  state={newWorkspaceTabHistory}
                  aria-current={selected || undefined}
                  title={`Open version ${version.id} view-only in a new tab`}
                  className="flex flex-col gap-1 border-b b-4 px-3 py-2 text-default no-underline hover:bg-2 aria-[current=true]:bg-3"
                >
                  <span className="flex justify-between gap-2 font-medium">
                    <span className="truncate">
                      {version.title || 'Untitled'}
                    </span>
                    {selected ? (
                      <span>Viewing</span>
                    ) : (
                      version.is_current && <span>Current</span>
                    )}
                  </span>
                  <span className="flex flex-wrap justify-between gap-x-2 text-2">
                    <time dateTime={version.created_at}>
                      {Number.isNaN(date)
                        ? version.created_at
                        : dateFormat.format(date)}
                    </time>
                    <code>{version.id.slice(-8)}</code>
                  </span>
                </Link>
              </li>
            )
          })}
        </ol>
        {status === 'loading' && (
          <p role="status" className="p-2">
            Loading versions...
          </p>
        )}
        {status === 'error' && (
          <div className="p-2">
            <p role="alert">Could not load version history.</p>
            <ActionButton Element="button" onClick={() => load(request.cursor)}>
              Retry
            </ActionButton>
          </div>
        )}
        {status === 'ready' && !history.items.length && (
          <p className="p-2">No saved versions.</p>
        )}
        {status === 'ready' && history.next_page && (
          <ActionButton
            Element="button"
            className="m-2"
            onClick={() => load(history.next_page)}
          >
            Load more
          </ActionButton>
        )}
      </div>
    </>
  )
}
