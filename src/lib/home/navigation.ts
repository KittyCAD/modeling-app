import { reportRejection } from '@src/lib/trap'
import { selectionEntry } from '@src/lib/navigation/selection'
import { settingsLink } from '@src/lib/settings/navigation'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'

/** Library Areas outside Home keep their own sort and selection. */
export function libraryNavigation(router: RouterRegistryService) {
  const selected = router.selection.value
  const entry = selectionEntry(selected)
  const shell = selected.shell
  return {
    onHome: shell.kind === 'home' || shell.kind === 'library',
    dashboard: shell.kind === 'home' && !shell.dialog,
    libraryId: shell.libraryId?.replace(/%2F/gi, '/'),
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
