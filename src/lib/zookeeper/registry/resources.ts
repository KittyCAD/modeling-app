import { projectCommandsFacet } from '@src/lib/zookeeper/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { skillCommands } from '@src/lib/zookeeper/skillCommand'
import { factory, contribute } from 'plankton'
import { effect, signal } from '@preact/signals-core'
import { personalStorage } from '@src/lib/resources/registry/personal'
import { observeService } from '@src/registry/inputs'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import {
  personalCollection,
  personalCollectionsFacet,
} from '@src/lib/resources/registry/contract'
import { projectDirectory } from '@src/lib/resources/directory'
import {
  composerBehaviorsFacet,
  type ComposerBehavior,
} from '@src/lib/composer/registry/contract'
import { conversationsNamespace } from '@src/lib/zookeeper/personalHistory'
import { skillsNamespace, skillBehavior } from '@src/lib/zookeeper/skills'
import { reportRejection } from '@src/lib/trap'

export const personalResources = factory({
  key: 'zookeeper.personalResources',
  dependencies: {
    collection: personalStorage,
    files: observeService(fileOperationsService),
    projects: observeService(projectSessionService),
  },
  create({ collection, files, projects }) {
    const skills = personalCollection(
      collection,
      skillsNamespace,
      'Personal skills'
    )
    const conversations = personalCollection(
      collection,
      conversationsNamespace,
      'Conversations'
    )
    const current = signal<ComposerBehavior>({ id: skillsNamespace })
    const revision = signal(0)
    let stop: (() => void) | undefined
    return {
      start() {
        stop = effect(() => {
          const generation = revision.value
          const directory = skills.directory()
          const root =
            projects.current.value?.currentSession.value?.project.value.contents
              .path
          const storage = files.current.value
          const project =
            root && storage
              ? projectDirectory(storage, root, skillsNamespace)
              : undefined
          current.value = { id: skillsNamespace }
          if (!directory) return
          let request = 0
          const refresh = () => {
            const version = ++request
            void Promise.all([
              directory.list().catch(() => []),
              project?.list().catch(() => []) ?? [],
            ])
              .then(([personal, local]) => {
                if (version !== request || generation !== revision.peek())
                  return
                const names = (files: readonly string[]) =>
                  files
                    .filter((name) => /^[a-zA-Z0-9_-]+\.md$/.test(name))
                    .map((name) => name.slice(0, -3))
                    .sort()
                current.value = skillBehavior(
                  names(personal),
                  directory,
                  project
                    ? { names: names(local), directory: project }
                    : undefined
                )
              })
              .catch(reportRejection)
          }
          refresh()
          window.addEventListener('focus', refresh)
          return () => {
            request++
            window.removeEventListener('focus', refresh)
          }
        })
      },
      dispose() {
        stop?.()
      },
      items: [
        contribute(
          projectCommandsFacet,
          () => (context) =>
            skillCommands(
              context,
              (scope) => {
                if (
                  projects.current.peek()?.currentSession.peek() !==
                  context.opening
                )
                  return
                const user = skills.directory()
                if (!user || scope === 'user') return user
                const storage = files.current.peek()
                if (storage)
                  return projectDirectory(
                    storage,
                    context.opening.project.peek().contents.path,
                    skillsNamespace
                  )
              },
              () => {
                revision.value = revision.peek() + 1
              }
            )
        ),
        contribute(personalCollectionsFacet, () => skills),
        contribute(personalCollectionsFacet, () => conversations),
        contribute(composerBehaviorsFacet, () => current.value),
      ],
    }
  },
})
