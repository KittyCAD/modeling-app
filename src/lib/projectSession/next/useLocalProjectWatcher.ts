import { PROJECT_SETTINGS_FILE_NAME } from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import { normalizeFilesystemPathForComparison } from '@src/lib/paths'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { PATHS } from '@src/lib/routePaths'
import { uuidv4 } from '@src/lib/utils'
import type { RouterRegistryService } from '@src/registry/contracts/router'
import { useEffect } from 'react'

/** Keep watching the open project even when the Files pane is closed. */
export function useLocalProjectWatcher(
  session: OpenProjectSession,
  router?: RouterRegistryService,
  settings?: SettingsRegistryService
) {
  useEffect(() => {
    const electron = window.electron
    const project = session.project.peek()
    if (!electron?.watchFileOn || project.storage?.type === 'cloud') return
    const root = project.contents.path
    const settingsPath = fsZds.join(root, PROJECT_SETTINGS_FILE_NAME)
    const key = uuidv4()
    electron.watchFileOn(
      root,
      key,
      (event, path) => {
        if (session.signal.aborted) return
        const changed = normalizeFilesystemPathForComparison(path)
        if (
          event === 'unlinkDir' &&
          changed === normalizeFilesystemPathForComparison(root)
        )
          void router?.navigate(PATHS.HOME)
        if (
          event === 'change' &&
          changed === normalizeFilesystemPathForComparison(settingsPath)
        )
          settings?.send({ type: 'reload.settings' })
      },
      { depth: 0 }
    )
    return () => electron.watchFileOff(root, key)
  }, [session, router, settings])
}
