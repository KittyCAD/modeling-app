import {
  projectBehaviorsFacet,
  replyInterpretersFacet,
} from '@src/lib/zookeeper/next/registry/contract'
import { notificationsService } from '@src/lib/notifications/registry/contract'
import { computed } from '@preact/signals-core'
import { factory } from 'plankton'
import { observe, observeService } from '@src/registry/inputs'
import { projectStorageProvidersFacet } from '@src/lib/projectSession/storage'
import { projectEditing } from '@src/lib/projectSession/registry/projectEditing'
import {
  projectSessionService,
  projectSourcesService,
  type OpenProjectSession,
} from '@src/lib/projectSession/next/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { projectConversation } from '@src/lib/zookeeper/project'
import { tools } from '@src/lib/zookeeper/registry/tools'
import type { ConversationInputs } from '@src/lib/zookeeper/conversation'

/** Changing the focused document does not replace a project binding. Only
 * replacing a dependency or releasing the opening retires its resources. */
export const projectBindings = factory({
  dependencies: {
    interpreters: observe(replyInterpretersFacet),
    behaviors: observe(projectBehaviorsFacet),
    notifications: observeService(notificationsService),
    tools,
    providers: observe(projectStorageProvidersFacet),
    editing: projectEditing,
    projects: observeService(projectSessionService),
    sources: observeService(projectSourcesService),
    editors: observeService(editorsService),
    saving: observeService(editorSaveService),
    files: observeService(fileOperationsService),
    auth: observeService(authService),
  },
  create({
    interpreters,
    behaviors,
    notifications,
    tools: connectTools,
    providers,
    editing,
    projects,
    sources,
    editors,
    saving,
    files,
    auth,
  }) {
    return {
      exports: computed(() => {
        const bind = editing.value,
          storage = files.current.value,
          sessions = projects.current.value,
          capture = sources.current.value,
          buffers = editors.current.value,
          save = saving.current.value,
          account = auth.current.value
        if (
          !bind ||
          !storage ||
          !sessions ||
          !capture ||
          !buffers ||
          !save ||
          !account
        )
          return
        return {
          storage,
          current: sessions.currentSession,
          bind(
            opening: OpenProjectSession,
            options: Pick<
              Parameters<typeof projectConversation>[0],
              'store' | 'recent' | 'environment'
            > &
              Pick<ConversationInputs, 'activity'>
          ): ConversationInputs {
            return {
              activity: options.activity,
              interpret: (payload) => interpreters.peek()(payload),
              ...projectConversation({
                opening,
                ...options,
                bind,
                storage,
                sessions,
                capture,
                buffers,
                buffersSaved: () =>
                  buffers.editors.peek().every((editor) => {
                    if (buffers.openingFor(editor) !== opening || editor.binary)
                      return true
                    const state = save.state(editor).peek()
                    return !state.dirty && !state.saving
                  }),
                account,
                providers: () => providers.peek(),
              }),
              sent(...args) {
                for (const behavior of behaviors.peek())
                  behavior.sent?.(opening, ...args)
              },
              replyFinished(result) {
                const service = notifications.current.peek()
                if (!service || opening.signal.aborted) return
                const project =
                  opening.project.peek().metadata.title ||
                  opening.project.peek().contents.name
                const body =
                  'error' in result
                    ? 'Open the chat for details.'
                    : result.reply.trim().slice(0, 160)
                const options = {
                  toast: false,
                  push: { desktop: { title: 'Zookeeper', body } },
                }
                if ('error' in result)
                  service.error(
                    `Zookeeper prompt failed in ${project}.`,
                    options
                  )
                else if (/\?\s*$/m.test(result.reply))
                  service.info(
                    `Zookeeper requested input in ${project}.`,
                    options
                  )
                else
                  service.success(
                    `Zookeeper finished a prompt in ${project}.`,
                    options
                  )
              },
              tools: (id, live) => connectTools(opening, id, live),
            }
          },
        }
      }),
    }
  },
})
