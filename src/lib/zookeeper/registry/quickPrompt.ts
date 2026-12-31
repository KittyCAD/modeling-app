import { factory, provide } from 'plankton'
import { observeService } from '@src/registry/inputs'
import { workspaceVisibilityService } from '@src/lib/workspaces/registry/visibility'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import {
  chatService,
  zookeeperQuickPromptService,
} from '@src/lib/zookeeper/next/registry/contract'

/** A shortcut can offer a prompt only to the project that supplied its context. */
export const quickPrompt = factory({
  dependencies: {
    chats: observeService(chatService),
    workspace: observeService(workspaceVisibilityService),
    projects: observeService(projectSessionService),
  },
  create({ chats, workspace, projects }) {
    return {
      items: [
        provide(zookeeperQuickPromptService, {
          forProject(opening) {
            const view = workspace.current.value
            const layout = view?.active.value
            const owner = chats.current.value?.value
            const eligible = () =>
              !opening.signal.aborted &&
              opening.project.value.metadata.readWriteAccess &&
              projects.current.value?.currentSession.value === opening
            if (!view || !layout || !owner?.drafts.ready.value || !eligible())
              return
            function reveal() {
              if (
                !eligible() ||
                owner !== chats.current.value?.value ||
                layout !== workspace.current.value?.active.value
              )
                return new Error(
                  'Return to the original project and try again.'
                )
              view?.setOpen({ id: 'ttc', scope: 'project' }, true)
              return undefined
            }
            return {
              visible: view.isOpen('ttc'),
              reveal,
              ask(prompt) {
                const issue = reveal()
                if (issue) return issue
                const skill =
                  typeof prompt === 'string' ? { instructions: prompt } : prompt
                if (!skill.instructions.trim())
                  return new Error('Enter a prompt first.')
                return owner.directory.ask(opening, skill.instructions, skill)
              },
            }
          },
        }),
      ],
    }
  },
})
