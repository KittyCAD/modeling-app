import { computed } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { lazy, Suspense } from 'react'
import { contribute, factory } from 'plankton'
import { listProjectFileEntries } from '@src/lib/projectSession/listProjectFileEntries'
import fsZds from '@src/lib/fs-zds'
import { toWebSafePath } from '@src/lib/paths'
import {
  defineEngineSceneViewExtension,
  engineSceneViewExtensionsFacet,
} from '@src/registry/contracts/engineScene'
import { projectSession } from '@src/registry/contracts/projectSession'
import { routerService } from '@src/registry/contracts/router'
import { observeService } from '@src/registry/inputs'

const Guide = lazy(() => import('../LegacyGuide'))

export default factory({
  dependencies: {
    session: observeService(projectSession),
    router: observeService(routerService),
  },
  create: ({ session, router }) => {
    const projectTree = computed(
      () => session.current.value?.project.value?.projectIORefSignal.value
    )
    const files = computed(() =>
      listProjectFileEntries(projectTree.value?.children ?? [])
    )
    const manifests = computed(() => {
      const root = projectTree.value?.path
      return root
        ? files.value
            .filter(({ path }) =>
              /(?:^|[\\/])instructions[\\/][^\\/]+[\\/]guide\.json$/i.test(path)
            )
            .map(({ path }) => ({
              path,
              relative: toWebSafePath(fsZds.relative(root, path)),
            }))
        : []
    })
    const selection = computed(() => {
      const hash = router.current.value?.location.value.hash ?? ''
      const wanted = new URLSearchParams(hash.slice(1)).get('guide')
      return manifests.value.find((guide) => guide.relative === wanted)
    })
    function LegacyGuideView() {
      useSignals()
      const project = session.current.value?.project.value
      const navigation = router.current.value
      const guides = manifests.value
      const selected = selection.value
      if (!navigation || !guides.length) return null
      const changeView = (relative: string) => {
        const { pathname, search } = navigation.location.peek()
        void navigation.navigate({
          pathname,
          search,
          hash: relative
            ? new URLSearchParams({ guide: relative }).toString()
            : 'model',
        })
      }
      return (
        <>
          <div className={selected ? 'flex items-center px-3 py-1' : undefined}>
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
                files={files.value}
                manifest={selected.path}
              />
            </Suspense>
          )}
        </>
      )
    }
    return {
      items: [
        contribute(engineSceneViewExtensionsFacet, () => {
          const available = !!router.current.value && manifests.value.length > 0
          return defineEngineSceneViewExtension({
            id: 'assembly-instructions.legacy-view',
            zone: 'overlay',
            replacesScene: !!selection.value,
            wrapperClassName: 'absolute bottom-2 left-2 z-20',
            shouldRegister: () => available,
            Component: LegacyGuideView,
          })
        }),
      ],
    }
  },
})
