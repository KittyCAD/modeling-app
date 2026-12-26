import { createNavigationService } from '@src/lib/navigation/registry/service'
import {
  openSettingsFromMenu,
  settingsMenuSections,
} from '@src/lib/settings/menu'
import * as trap from '@src/lib/trap'
import { expect, it, vi } from 'vitest'

it('reports a rejected Settings menu navigation and keeps the current file', async () => {
  const router = createNavigationService({
    pathname: '/project/123',
    search: '?file=part.kcl',
    hash: '',
    key: 'original',
  })
  const failure = new Error('Settings navigation failed')
  const navigate = vi.fn().mockRejectedValue(failure)
  router.connect(navigate)
  using report = vi.spyOn(trap, 'reportRejection').mockReturnValue(undefined)
  openSettingsFromMenu(
    router,
    settingsMenuSections['File.Preferences.User default units']!
  )
  expect(navigate).toHaveBeenCalledWith(
    '/project/123?file=part.kcl&settings=user#defaultUnit',
    expect.anything()
  )
  await vi.waitFor(() =>
    expect(report).toHaveBeenCalledExactlyOnceWith(failure)
  )
  expect(router.selection.peek().key).toBe('original')
})
