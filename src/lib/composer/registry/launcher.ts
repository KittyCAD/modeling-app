import { commandLauncherService } from '@src/lib/commands/launcher'
import { factory, provide, service } from 'plankton'

export interface ComposerTarget {
  visible(): boolean
  focus(): boolean
}

export const composerLauncherService = service<{
  attach: (target: ComposerTarget) => () => void
}>('composer.launcher')

/** A shortcut shouldn't choose between drafts based on React mount order. */
export const composerLauncher = factory({
  create() {
    const targets = new Set<ComposerTarget>()
    return {
      items: [
        provide(composerLauncherService, {
          attach(target) {
            targets.add(target)
            return () => {
              targets.delete(target)
            }
          },
        }),
        provide(commandLauncherService, {
          open() {
            const visible = [...targets].filter((target) => target.visible())
            return visible.length === 1 && visible[0].focus()
          },
        }),
      ],
      dispose: () => targets.clear(),
    }
  },
})
