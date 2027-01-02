import type { NewProjectDestination } from '@src/lib/homeProjects/registry/contract'
import type { ChatService } from '@src/lib/zookeeper/next/registry/contract'
import type { ChatProject } from '@src/lib/zookeeper/registry/chatNavigation'
import { newChatProject } from '@src/lib/zookeeper/newChatProject'

/** Resolve the project before handing the first prompt to its opening. */
export async function startChat(
  owner: Pick<ChatService, 'visit'>,
  current: () => boolean,
  prompt: string,
  files: File[] = [],
  destination?: NewProjectDestination,
  selected?: ChatProject,
  prepared?: string
) {
  if (!current()) return false
  let initialTitle: string | undefined
  let project = selected
  if (!project) {
    const details = newChatProject(prompt)
    const created = await destination?.create(details)
    initialTitle = details.name
    if (!current()) return false
    if (!created)
      return Promise.reject(
        new Error('Could not create a project. Choose a writable library.')
      )
    const address = created.address
    project =
      address.type === 'cloud'
        ? { kind: 'cloud', id: address.projectId }
        : { kind: 'local', path: address.path }
  }
  await owner.visit({ project, prompt, files, initialTitle, prepared })
  return true
}
