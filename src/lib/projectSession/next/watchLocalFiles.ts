import type { EditorsService } from '@src/lib/editors/registry/contract'
import { refreshEditorSource } from '@src/lib/editors/refreshEditorSource'
import { PROJECT_SETTINGS_FILE_NAME } from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import { normalizeFilesystemPathForComparison } from '@src/lib/paths'
import type {
  OpenProjectSession,
  ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import type { EditorSave } from '@src/lib/save/registry/contract'
import { reportRejection } from '@src/lib/trap'
import { uuidv4 } from '@src/lib/utils'

/** Follow changes to known files even when the Files pane is closed. Open documents
 * own their contents. A closed import is read from disk on the next source capture. */
export function watchLocalFiles(
  electron: Pick<
    NonNullable<Window['electron']>,
    'watchFileOn' | 'watchFileOff'
  >,
  session: OpenProjectSession,
  projects: ProjectSessionService,
  editors: Pick<EditorsService, 'editors'>,
  saving: Pick<EditorSave, 'state' | 'adopt'>,
  reloadSettings: () => void
) {
  const root = session.project.peek().contents.path
  const key = uuidv4()
  const normalize = normalizeFilesystemPathForComparison
  const settings = normalize(fsZds.join(root, PROJECT_SETTINGS_FILE_NAME))
  const pending = new Map<string, AbortController>()
  const stop = () => {
    session.signal.removeEventListener('abort', stop)
    for (const read of pending.values()) read.abort()
    electron.watchFileOff(root, key)
  }
  electron.watchFileOn(
    root,
    key,
    (event, path) => {
      if (session.signal.aborted || projects.currentSession.peek() !== session)
        return
      const name = normalize(path)
      if (name === settings) {
        if (event === 'change' || event === 'add' || event === 'unlink')
          reloadSettings()
        return
      }
      if (event !== 'change' && event !== 'add') return
      const relative = fsZds.relative(root, path)
      if (relative.split(fsZds.sep).some((part) => part.startsWith('.'))) return
      const editor = editors.editors.peek().find((editor) => {
        const src = editor.src.peek()
        return src && normalize(src) === name
      })
      if (editor) {
        pending.get(name)?.abort()
        const read = new AbortController()
        pending.set(name, read)
        void refreshEditorSource(editor, read.signal, saving, () =>
          session.files.readBytes(relative)
        )
          .catch((error: unknown) => {
            if (!read.signal.aborted) reportRejection(error)
          })
          .finally(() => {
            if (pending.get(name) === read) pending.delete(name)
          })
        return
      }
      if (
        event === 'change' &&
        projects.listFiles().some((file) => normalize(file.path) === name)
      ) {
        const project = session.project.peek()
        projects.updateProject(session, {
          ...project,
          contents: { ...project.contents },
        })
      }
    },
    { depth: Infinity }
  )
  session.signal.addEventListener('abort', stop, { once: true })
  return () => {
    if (!session.signal.aborted) stop()
  }
}
