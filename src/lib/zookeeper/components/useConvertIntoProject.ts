import { useApp } from '@src/lib/boot'
import { routerService } from '@src/lib/navigation/registry/contract'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { conversationProjectPath } from '@src/lib/zookeeper/registry/projectConversations'
import { stepConversionService } from '@src/lib/zookeeper/registry/contract'
import {
  type HomeProjectEntry,
  homeProjectActionsService,
  homeProjectEntriesFacet,
} from '@src/registry/contracts/homeProjects'

export function useConvertIntoProject() {
  const { registry, settings } = useApp()
  const conversion = registry.optional(stepConversionService)
  const navigation = useRecentChatNavigation()
  if (!conversion) return
  return (project: HomeProjectEntry) => {
    const router = registry.required(routerService)
    const from = router.selection.peek()
    const actions = registry.required(homeProjectActionsService)
    const projectPath = conversationProjectPath(project)
    const currentProject = () => {
      const entry = registry
        .get(homeProjectEntriesFacet)
        .find((item) => item.id === project.id)
      if (
        entry?.readWriteAccess &&
        conversationProjectPath(entry) === projectPath &&
        router.selection.peek() === from &&
        registry.optional(homeProjectActionsService) === actions &&
        !actions.pendingActions.peek().has(entry.id) &&
        actions.canOpen(entry)
      )
        return entry
    }
    const isCurrent = () => !!currentProject()
    if (!projectPath || !isCurrent()) return
    conversion.convert({
      isCurrent,
      start: async (text, file) => {
        const target = currentProject()
        if (!target) return false
        return navigation.open(target, {
          kind: 'send',
          prompt: {
            text,
            projectPath,
            mode: settings.current.peek().app.zookeeperMode.user,
            attachments: [file],
          },
        })
      },
    })
  }
}
