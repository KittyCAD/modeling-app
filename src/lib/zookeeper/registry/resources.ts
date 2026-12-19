import { factory, contribute } from 'plankton'
import { effect, signal } from '@preact/signals-core'
import env, {
  getEnvironmentNameFromEnv,
  onEnvironmentDomainChange,
} from '@src/env'
import { observeService } from '@src/registry/inputs'
import { authService } from '@src/lib/auth/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { personalCollectionsFacet } from '@src/lib/resources/registry/contract'
import { personalDirectory } from '@src/lib/resources/directory'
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
    auth: observeService(authService),
    files: observeService(fileOperationsService),
  },
  create({ auth, files }) {
    const environment = signal(getEnvironmentNameFromEnv(env()))
    function collection(id: string, label: string) {
      return {
        id,
        label,
        directory() {
          const user = auth.current.value
          const account = user?.isLoggedIn.value && user.user.value?.id
          const storage = files.current.value
          return account && environment.value && storage
            ? personalDirectory(storage, id, [environment.value, account])
            : undefined
        },
      }
    }
    const skills = collection(skillsNamespace, 'Personal skills')
    const conversations = collection(conversationsNamespace, 'Conversations')
    const current = signal<ComposerBehavior>({ id: skillsNamespace })
    let stop: (() => void) | undefined
    let unsubscribe: (() => void) | undefined
    return {
      start() {
        unsubscribe = onEnvironmentDomainChange(() => {
          environment.value = getEnvironmentNameFromEnv(env())
        })
        stop = effect(() => {
          const directory = skills.directory()
          current.value = { id: skillsNamespace }
          if (!directory) return
          let request = 0
          const refresh = () => {
            const version = ++request
            void directory
              .list()
              .then((files) => {
                if (version !== request) return
                const names = files
                  .filter((name) => /^[a-zA-Z0-9_-]+\.md$/.test(name))
                  .map((name) => name.slice(0, -3))
                  .sort()
                current.value = skillBehavior(names, directory)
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
        unsubscribe?.()
      },
      items: [
        contribute(personalCollectionsFacet, () => skills),
        contribute(personalCollectionsFacet, () => conversations),
        contribute(composerBehaviorsFacet, () => current.value),
      ],
    }
  },
})
