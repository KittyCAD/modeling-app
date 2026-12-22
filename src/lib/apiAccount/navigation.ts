import { selectionEntry } from '@src/lib/navigation/selection'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import { reportRejection } from '@src/lib/trap'

export function apiShortcut(router: RouterRegistryService) {
  const entry = router.selection.value
  const params = new URLSearchParams(entry.options)
  const revealTokens = entry.state?.revealArea?.areaId === 'api.tokens'
  return {
    key: entry.key,
    guide: params.get('guide'),
    createToken: params.get('action') === 'new-token',
    revealTokens,
  }
}

export function consumeTokenShortcut(
  router: RouterRegistryService,
  key: string
) {
  const entry = router.selection.peek()
  if (entry.key !== key) return
  const params = new URLSearchParams(entry.options)
  params.delete('action')
  const state = { ...entry.state }
  if (state.revealArea?.areaId === 'api.tokens') delete state.revealArea
  void Promise.resolve(
    router.navigate(
      { ...selectionEntry(entry), search: params.toString() },
      { replace: true, state }
    )
  ).catch(reportRejection)
}
