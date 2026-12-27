import {
  selectedResource,
  type createWorkspaceTabs,
} from '@src/lib/workspaces/tabs'
import { reportRejection } from '@src/lib/trap'
import { selectionEntry } from '@src/lib/navigation/selection'
import { settingsLink } from '@src/lib/settings/navigation'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'

/** Library Areas outside Home keep their own sort and selection. */
export function libraryNavigation(
  router: RouterRegistryService,
  tabs: ReturnType<typeof createWorkspaceTabs>
) {
  const selected = router.selection.value
  const entry = selectionEntry(selected)
  const shell = selected.shell
  const resource = selectedResource(tabs)
  const libraryId =
    resource?.kind === 'library' ? (resource.id ?? undefined) : undefined
  return {
    onHome: shell.kind === 'home',
    dashboard: shell.kind === 'home' && !resource && !shell.dialog,
    libraryId,
    focusProjectId: entry.state?.focusProjectId,
    directorySettings: settingsLink(entry, {
      tab: 'user',
      target: 'libraries',
    }),
    sort: new URLSearchParams(entry.search).get('sort_by') ?? 'modified:desc',
    setSort(sort: string) {
      const params = new URLSearchParams(entry.search)
      params.set('sort_by', sort)
      void Promise.resolve(
        router.navigate(
          { ...entry, search: params.toString() },
          { state: entry.state, replace: true }
        )
      ).catch(reportRejection)
    },
  }
}
