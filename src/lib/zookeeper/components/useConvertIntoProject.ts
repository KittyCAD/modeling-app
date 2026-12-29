import { useApp } from '@src/lib/boot'
import { routerService } from '@src/lib/navigation/registry/contract'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { conversationProjectPath } from '@src/lib/zookeeper/registry/projectConversations'
import { useStepConverter } from '@src/lib/zookeeper/stepConversion'
import {
  type HomeProjectEntry,
  homeProjectActionsService,
} from '@src/registry/contracts/homeProjects'

export function useConvertIntoProject() {
  const { auth, registry, settings } = useApp()
  const convert = useStepConverter(() => auth)
  const navigation = useRecentChatNavigation()
  return (project: HomeProjectEntry) => {
    const router = registry.required(routerService)
    const from = router.selection.peek()
    const actions = registry.required(homeProjectActionsService)
    const projectPath = conversationProjectPath(project)
    const isCurrent = () =>
      router.selection.peek() === from &&
      project.readWriteAccess &&
      !actions.pendingActions.peek().has(project.id) &&
      actions.canOpen(project)
    if (!projectPath || !isCurrent()) return
    convert({
      isCurrent,
      start: (text, file) =>
        navigation.open(project, {
          kind: 'send',
          prompt: {
            text,
            projectPath,
            mode: settings.current.peek().app.zookeeperMode.user,
            attachments: [file],
          },
        }),
    })
  }
}
