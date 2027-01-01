import { computed } from '@preact/signals-core'
import { factory, contribute } from 'plankton'
import { projectBehaviorsFacet } from '@src/lib/zookeeper/next/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import { personalStorage } from '@src/lib/resources/registry/personal'
import { projectEditing } from '@src/lib/projectSession/registry/projectEditing'
import { observeService } from '@src/registry/inputs'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { readKclVersion } from '@src/lib/kcl/execution/nativeInputs'
import {
  legacyOriginal,
  retireLegacyOriginal,
  restoreOriginal,
} from '@src/lib/kclMigration/restore'

import {
  migration,
  migrationPrompt,
  originals,
} from '@src/lib/kclMigration/migration'

export default factory({
  dependencies: {
    collection: personalStorage,
    auth: observeService(authService),
    editing: projectEditing,
    views: observeService(modelingViewContextsService),
  },
  create({ collection, auth, editing, views }) {
    const scope = collection('kcl.migrations')
    const history = computed(() => {
      const owner = scope.value
      return owner && originals(owner.directory)
    })
    const restoring = new Set<string>()
    return {
      items: [
        contribute(projectBehaviorsFacet, () => ({
          id: 'kcl.migrate',
          label: 'Migrate to KCL 3.0',
          sent(opening, conversationId, projectId, requestId, type) {
            retireLegacyOriginal(opening.project.peek().contents.path)
            history
              .peek()
              ?.record(
                projectId,
                type === 'migrate_kcl'
                  ? { conversationId, projectId, requestId }
                  : undefined
              )
          },
          forProject(_opening, chat, active) {
            const view = active && views.current.value?.value.get(active)
            const editor = view?.document?.value?.editor
            if (view && editor?.programVersion === '2.0' && history.value)
              return {
                suggestion: { target: editor.path, priority: 60 },
                run: () =>
                  chat.submitRequest(
                    migration((code) => readKclVersion(code, view.wasm)),
                    editor.path
                  ),
              }
          },
        })),
        contribute(projectBehaviorsFacet, () => ({
          id: 'kcl.restore',
          label: 'Restore original files',
          afterPrompt: true,
          forProject(opening, chat) {
            const id = chat.id.value
            const archive = history.value
            const root = opening.project.value.contents.path
            const last = chat.messages.value.findLast((m) => m.role === 'user')
            if (!id || last?.text !== migrationPrompt) return
            const find = () =>
              archive?.find(id) ??
              (last.replayProject
                ? legacyOriginal(root, id, last.replayProject)
                : undefined)
            const candidate = find()
            const token = auth.current.value?.token.value
            const bind = editing.value
            if (
              !candidate ||
              !archive ||
              !token ||
              !bind ||
              chat.history.interrupted.value
            )
              return
            const { requestId, projectId } = candidate

            const current = () =>
              !opening.signal.aborted &&
              opening.project.peek().metadata.readWriteAccess &&
              opening.project.peek().contents.path === root &&
              chat.id.peek() === id &&
              !chat.busy.peek() &&
              history.peek() === archive &&
              find()?.requestId === requestId &&
              auth.current.peek()?.token.peek() === token &&
              editing.peek() === bind
            return {
              suggestion: { target: requestId, priority: 100 },
              run: () => {
                if (
                  !current() ||
                  restoring.has(projectId) ||
                  !window.confirm(
                    'Restore the files from before migration? This replaces later edits to those files.'
                  )
                )
                  return
                restoring.add(projectId)
                const restore = async () => {
                  const { projectOperations, refreshOpening } = bind(opening)
                  const failure = await restoreOriginal(
                    opening,
                    projectId,
                    requestId,
                    token,
                    current,
                    projectOperations.beginGroup
                  )
                  if (failure) return Promise.reject(failure)
                  if (find()?.requestId === requestId) {
                    retireLegacyOriginal(root)
                    archive.record(projectId)
                  }
                  await refreshOpening()
                }
                void restore()
                  .catch((reason: unknown) => {
                    if (current())
                      chat.error.value =
                        reason instanceof Error
                          ? reason.message
                          : 'Restore failed.'
                  })
                  .finally(() => restoring.delete(projectId))
              },
            }
          },
        })),
      ],
    }
  },
})
