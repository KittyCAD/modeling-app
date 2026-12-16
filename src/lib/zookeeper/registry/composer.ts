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

type HomePrompt = { text: string; mode?: string; attachments: File[] }
export const homeComposerPrompts = service<{
  store(path: string, prompt: HomePrompt): () => void
  take(path: string): HomePrompt | undefined
}>('zookeeper.home-composer-prompts')

export const homeComposerHandoff = factory({
  create: () => {
    const pending = new Map<string, HomePrompt>()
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
