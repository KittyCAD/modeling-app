import { factory, provide, service } from 'plankton'
import { commandLauncherService } from '@src/lib/commands/launcher'

export const composerLauncherService = service<{
  attach(open: () => void): () => void
}>('zookeeper.composer-launcher')

export const composerLauncher = factory({
  create: () => {
    let current: (() => void) | undefined
    return {
      items: [
        provide(composerLauncherService, {
          attach(open) {
            current = open
            return () => {
              if (current === open) current = undefined
            }
          },
        }),
        provide(commandLauncherService, {
          open() {
            if (!current) return false
            current()
            return true
          },
        }),
      ],
    }
  },
})
