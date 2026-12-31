import { computed, type ReadonlySignal } from '@preact/signals-core'
import { factory } from 'plankton'
import { observeService } from '@src/registry/inputs'
import { observations as storage } from '@src/registry/contracts/fileOperations'
import { editorsService } from '@src/lib/editors/registry/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import {
  observations as sessions,
  type OpenProjectSession,
} from '@src/lib/projectSession/next/contract'
import { projectHistoryObservation } from '@src/lib/projectSession/next/history'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import { undoableProjectEdits } from '@src/lib/projectSession/projectEdits'
import { isErr } from '@src/lib/trap'

export type ProjectEditing = ReadonlySignal<
  | undefined
  | ((opening: OpenProjectSession) => {
      projectOperations: ReturnType<typeof undoableProjectEdits>
      refreshOpening: () => Promise<void>
    })
>

/** A provider change invalidates the bound writer. Switching the active view
 * leaves the opening's writer and its history intact. */
export const projectEditing = factory({
  dependencies: {
    storage,
    sessions,
    history: projectHistoryObservation,
    editors: observeService(editorsService),
    saving: observeService(editorSaveService),
  },
  create: ({ storage, sessions, history, editors, saving }) => {
    const writers = computed(() => {
      const operations = storage.projectOperationsService.current.value
      const buffers = editors.current.value
      const save = saving.current.value
      const projects = sessions.projectSessionService.current.value
      if (operations && buffers && save && projects)
        return { operations, editors: buffers, saving: save, projects }
    })
    const forSession: ProjectEditing = computed(() => {
      const services = writers.value
      const files = storage.fileOperationsService.current.value
      const histories = history.current.value
      if (!services || !files || !histories) return
      return (opening: OpenProjectSession) => {
        const path = opening.project.peek().contents.path
        const refreshOpening = async () => {
          if (opening.signal.aborted) return
          const contents = await getProjectContents(files, path, opening.signal)
          if (
            opening.signal.aborted ||
            opening.project.peek().contents.path !== path
          )
            return
          const error = services.projects.updateProject(opening, {
            ...opening.project.peek(),
            contents,
          })
          if (isErr(error)) return Promise.reject(error)
        }
        return {
          projectOperations: undoableProjectEdits({
            ...services,
            opening,
            history: histories.forSession(opening),
            files,
            refresh: refreshOpening,
          }),
          refreshOpening,
        }
      }
    })
    return { exports: forSession }
  },
})
