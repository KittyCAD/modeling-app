import { ReasoningControl } from '@src/lib/zookeeper/components/ReasoningControl'
import { factory, contribute } from 'plankton'
import { observeService } from '@src/registry/inputs'
import {
  composerControlsFacet,
  composerBehaviorsFacet,
  type ComposerBehavior,
} from '@src/lib/composer/registry/contract'
import {
  chatService,
  zookeeperQuickPromptService,
} from '@src/lib/zookeeper/next/registry/contract'
import { newProjectService } from '@src/lib/homeProjects/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import {
  fileContributions,
  previewFile,
} from '@src/lib/zookeeper/registry/attachments'
import { startChat } from '@src/lib/zookeeper/startChat'

export const chatBehavior = factory({
  dependencies: {
    chats: observeService(chatService),
    sessions: observeService(projectSessionService),
    projects: observeService(newProjectService),
    quick: observeService(zookeeperQuickPromptService),
  },
  create({ chats, sessions, projects, quick }) {
    const behavior: ComposerBehavior = {
      id: 'zookeeper',
      preview: previewFile,
      fallback({ text, hasFiles, surface }) {
        if (
          surface === 'conversation' ||
          text.trim().startsWith('/') ||
          (!text.trim() && !hasFiles)
        )
          return []
        const owner = chats.current.value?.value
        if (!owner?.drafts.ready.value) return []
        const current = () => sessions.current.value?.currentSession.value
        const opening = current()
        const shortcut = opening && quick.current.value?.forProject(opening)
        const destination = opening
          ? undefined
          : projects.current.value?.destination()
        if (!destination && !shortcut) return []
        return [
          {
            id: 'ask-zookeeper',
            message: true,
            label: opening ? 'Ask Zookeeper' : 'Ask Zookeeper in a new project',
            async run(message, attachments) {
              const valid = () =>
                chats.current.peek()?.peek() === owner && current() === opening
              if (!valid()) return false
              const prompt = message.trim() || 'Review the attached files.'
              if (shortcut) {
                const issue = shortcut.ask({
                  instructions: prompt,
                  files: attachments?.files,
                  references: attachments?.references,
                })
                if (issue) return Promise.reject(issue)
                return true
              }
              return startChat(
                owner,
                valid,
                prompt,
                attachments?.files,
                destination
              )
            },
          },
        ]
      },
    }
    return {
      items: [
        contribute(composerBehaviorsFacet, () => behavior),
        contribute(composerControlsFacet, () => ({
          id: 'zookeeper.reasoning',
          Component: ReasoningControl,
        })),
        ...fileContributions,
      ],
    }
  },
})
