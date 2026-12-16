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

export const homeComposerPrompts = service<{
  store(path: string, prompt: { text: string; attachments: File[] }): () => void
  take(path: string): { text: string; attachments: File[] } | undefined
}>('zookeeper.home-composer-prompts')

export const homeComposerHandoff = factory({
  create: () => {
    const pending = new Map<string, { text: string; attachments: File[] }>()
    return {
      items: [
        provide(homeComposerPrompts, {
          store(path, prompt) {
            pending.set(path, prompt)
            return () => {
              if (pending.get(path) === prompt) pending.delete(path)
            }
          },
          take(path) {
            const prompt = pending.get(path)
            pending.delete(path)
            return prompt
          },
        }),
      ],
    }
  },
})
