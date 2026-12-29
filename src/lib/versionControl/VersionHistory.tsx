import { ActionButton } from '@src/components/ActionButton'
import type {
  RevisionPage,
  VersionHistorySource,
  VersionHistoryContribution,
} from '@src/lib/versionControl/registry/contract'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import {
  projectWorkspaceHref,
  newWorkspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import { useEffect, useState } from 'react'
import { Link } from '@src/lib/navigation/NavigationView'

const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'medium',
})

export function VersionHistory({
  sources,
}: {
  sources: readonly {
    provider: Pick<VersionHistoryContribution, 'id' | 'label'>
    source: VersionHistorySource
  }[]
}) {
  const [selected, setSelected] = useState<string>()
  const active =
    sources.find((item) => item.provider.id === selected) ?? sources[0]
  if (!active)
    return (
      <p className="p-3 text-xs text-2">
        No version history available for this project.
      </p>
    )
  return (
    <>
      {sources.length > 1 ? (
        <select
          aria-label="History source"
          className="studio-field mx-2 mb-2 mt-1 min-h-7 min-w-0 px-2 text-xs"
          value={active.provider.id}
          onChange={(event) => setSelected(event.target.value)}
        >
          {sources.map(({ provider }) => (
            <option key={provider.id} value={provider.id}>
              {provider.label}
            </option>
          ))}
        </select>
      ) : (
        <AreaMenu persistent>
          <span className="mr-1 text-xs text-2" title="History source">
            {active.provider.label}
          </span>
        </AreaMenu>
      )}
      <HistoryPage
        key={JSON.stringify([active.provider.id, active.source.owner])}
        source={active.source}
      />
    </>
  )
}

function HistoryPage({ source }: { source: VersionHistorySource }) {
  const { viewing } = source
  const [history, setHistory] = useState<RevisionPage>({ items: [] })
  const [request, setRequest] = useState<{ cursor?: string }>({})
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  useEffect(() => {
    const controller = new AbortController()
    const { cursor } = request
    void source.list(cursor, controller.signal).then(
      (page) => {
        if (controller.signal.aborted) return
        setHistory((previous) => {
          const merged = new Map(
            (cursor ? previous.items : []).map((v) => [v.id, v])
          )
          for (const version of page.items) merged.set(version.id, version)
          return {
            ...page,
            branchLabel: cursor ? previous.branchLabel : page.branchLabel,
            items: [...merged.values()],
          }
        })
        setStatus('ready')
      },
      () => {
        if (!controller.signal.aborted) setStatus('error')
      }
    )
    return () => controller.abort()
  }, [source, request])

  function load(cursor?: string) {
    setStatus('loading')
    setRequest({ cursor })
  }

  return (
    <>
      <AreaMenu>
        <ActionButton
          Element="button"
          variant="ghost"
          size="sm"
          iconOnly
          tabIndex={-1}
          iconStart={{ icon: 'refresh' }}
          aria-label="Refresh version history"
          disabled={status === 'loading'}
          onClick={() => load()}
        />
      </AreaMenu>
      {history.branchLabel && (
        <div className="flex shrink-0 items-center gap-2 border-b b-4 px-3 py-1.5 text-xs">
          <span className="text-2">Branch</span>
          {source.switchBranch ? (
            <ActionButton
              Element="button"
              variant="ghost"
              size="sm"
              className="min-w-0"
              aria-label={`Switch branch, current branch ${history.branchLabel}`}
              iconEnd={{ icon: 'caretDown' }}
              onClick={source.switchBranch}
            >
              <span className="truncate" title={history.branchLabel}>
                {history.branchLabel}
              </span>
            </ActionButton>
          ) : (
            <span className="truncate font-medium" title={history.branchLabel}>
              {history.branchLabel}
            </span>
          )}
        </div>
      )}
      <div className="min-h-0 overflow-auto text-xs">
        <ol className="m-0 list-none p-0">
          {history.items.map((version) => {
            const date = Date.parse(version.createdAt)
            const selected = version.id === viewing
            return (
              <li key={version.id}>
                <Link
                  to={projectWorkspaceHref(source.destination(version.id))}
                  state={newWorkspaceTabHistory}
                  aria-current={selected || undefined}
                  title={`Open version ${version.id} view-only in a new tab`}
                  className="flex flex-col gap-1 border-b b-4 px-3 py-2 text-default no-underline hover:bg-2 aria-[current=true]:bg-3 aria-[current=true]:hover:bg-3 focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary"
                >
                  <span className="flex justify-between gap-2 font-medium">
                    <span className="truncate">
                      {version.title || 'Untitled'}
                    </span>
                    {selected ? (
                      <span>Viewing</span>
                    ) : (
                      version.current && <span>Current</span>
                    )}
                  </span>
                  <span className="flex flex-wrap justify-between gap-x-2 text-2">
                    <time dateTime={version.createdAt}>
                      {Number.isNaN(date)
                        ? version.createdAt
                        : dateFormat.format(date)}
                    </time>
                    <code>{version.label}</code>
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
          <div className="flex flex-col items-start gap-2 p-2">
            <p role="alert">Could not load version history.</p>
            <ActionButton
              Element="button"
              variant="primary"
              size="sm"
              tabIndex={-1}
              onClick={() => load(request.cursor)}
            >
              Retry
            </ActionButton>
          </div>
        )}
        {status === 'ready' && !history.items.length && (
          <div className="flex flex-col items-start gap-2 p-2">
            <p>{history.emptyMessage ?? 'No saved versions.'}</p>
            {history.emptyLink && (
              <ActionButton
                Element="externalLink"
                to={history.emptyLink.href}
                aria-label={history.emptyLink.label}
                rel="noreferrer"
                variant="secondary"
                size="md"
                iconEnd={{ icon: 'link' }}
              >
                {history.emptyLink.label}
              </ActionButton>
            )}
          </div>
        )}
        {status === 'ready' && history.nextCursor && (
          <ActionButton
            Element="button"
            variant="primary"
            size="sm"
            tabIndex={-1}
            className="!m-2"
            onClick={() => load(history.nextCursor)}
          >
            Load more
          </ActionButton>
        )}
      </div>
    </>
  )
}
