import { useSignals } from '@preact/signals-react/runtime'
import { lazy, Suspense, useMemo, type ReactNode } from 'react'
import { useApp } from '@src/lib/boot'
import { listProjectFileEntries } from '@src/lib/projectSession/listProjectFileEntries'
import fsZds from '@src/lib/fs-zds'
import { toWebSafePath } from '@src/lib/paths'
import { routerService } from '@src/registry/contracts/router'

const Guide = lazy(() => import('./LegacyGuide'))

/** Keep the modeling session and its Zookeeper context alive while reading a guide. */
export function LegacyGuideArea({ children }: { children: ReactNode }) {
  useSignals()
  const app = useApp()
  const project = app.projectSignal.value
  const tree = project?.projectIORefSignal.value
  const root = tree?.path
  const files = useMemo(
    () => listProjectFileEntries(tree?.children ?? []),
    [tree?.children]
  )
  const guides = useMemo(
    () =>
      root
        ? files
            .filter(({ path }) =>
              /(?:^|[\\/])instructions[\\/][^\\/]+[\\/]guide\.json$/i.test(path)
            )
            .map(({ path }) => ({
              path,
              relative: toWebSafePath(fsZds.relative(root, path)),
            }))
        : [],
    [files, root]
  )
  const router = app.registry.required(routerService)
  const { pathname, search, hash } = router.location.value
  const wanted = new URLSearchParams(hash.slice(1)).get('guide')
  const selected = guides.find((guide) => guide.relative === wanted)
  const changeView = (relative: string) => {
    void router.navigate({
      pathname,
      search,
      hash: relative
        ? new URLSearchParams({ guide: relative }).toString()
        : 'model',
    })
  }
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div
        className={'absolute inset-0 flex ' + (selected ? 'invisible' : '')}
        inert={!!selected}
      >
        {children}
      </div>
      {!!guides.length && (
        <div
          className={
            selected
              ? 'flex items-center px-3 py-1'
              : 'absolute bottom-2 left-2 z-20'
          }
        >
          {guides.length === 1 ? (
            <button
              className="bg-default px-2 py-1 rounded text-sm hover:underline"
              onClick={() => changeView(selected ? '' : guides[0].relative)}
            >
              {selected ? 'Back to model' : 'Assembly instructions'}
            </button>
          ) : (
            <select
              aria-label="Project view"
              className="bg-default text-sm"
              value={selected?.relative ?? ''}
              onChange={(e) => changeView(e.target.value)}
            >
              <option value="">Model</option>
              {guides.map((guide) => (
                <option key={guide.path} value={guide.relative}>
                  Assembly instructions /{' '}
                  {fsZds.basename(fsZds.dirname(guide.path))}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      {project && selected && (
        <Suspense
          fallback={
            <div role="status" className="p-5">
              Opening assembly…
            </div>
          }
        >
          <Guide
            key={selected.path}
            project={project}
            files={files}
            manifest={selected.path}
          />
        </Suspense>
      )}
    </div>
  )
}
