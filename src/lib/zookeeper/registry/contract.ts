import { service } from 'plankton'

export const zookeeperQuickPromptService = service<{
  openWithPrompt: (file: string, prompt: string) => Promise<void>
}>('zookeeper.quickPrompt')
