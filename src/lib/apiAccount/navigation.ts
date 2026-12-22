import type { RouterRegistryService } from '@src/registry/contracts/router'
import { reportRejection } from '@src/lib/trap'

export function apiShortcut(router: RouterRegistryService) {
  const entry = router.location.value
  const params = new URLSearchParams(entry.search)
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
  const entry = router.location.peek()
  if (entry.key !== key) return
  const params = new URLSearchParams(entry.search)
  params.delete('action')
  const state = { ...entry.state }
  if (state.revealArea?.areaId === 'api.tokens') delete state.revealArea
  void Promise.resolve(
    router.navigate(
      { ...entry, search: params.toString() },
      { replace: true, state }
    )
  ).catch(reportRejection)
}
