import { batch } from '@preact/signals-core'
import { Transaction } from '@codemirror/state'
import { PROJECT_SETTINGS_FILE_NAME } from '@src/lib/constants'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import fsZds from '@src/lib/fs-zds'
import { buildMinimalDocumentChange } from '@src/lib/minimalDocumentChange'
import type {
  OpenProjectSession,
  ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import {
  getProjectDefaultFileFromProjectTomlContents,
  readProjectMetadataFromToml,
  setProjectDefaultFileInProjectTomlContents,
} from '@src/lib/projectTomlMetadata'
import type { EditorSave } from '@src/lib/save/registry/contract'
import { isErr, trap } from '@src/lib/trap'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

/** Persist the entrypoint change after a confirmed rename, under the settings file's save lock. */
export async function renameDefaultFile({
  session,
  projects,
  source,
  destination,
  files,
  editors,
  saving,
}: {
  session: OpenProjectSession
  projects: ProjectSessionService
  source: string
  destination: string
  files: FileOperationsRegistryService
  editors: EditorsService
  saving: EditorSave
}): Promise<undefined | Error> {
  const project = session.project.peek()
  const root = project.contents.path
  const path = fsZds.join(root, PROJECT_SETTINGS_FILE_NAME)
  await assertProjectPathWithoutSymlinks(files, root, path)
  const stored = await readTextFile(files, path)
  const metadata = readProjectMetadataFromToml(stored)
  if (isErr(metadata)) return metadata
  const samePath = (left: string, right: string) =>
    project.storage?.type === 'cloud'
      ? fsZds.resolve(left) === fsZds.resolve(right)
      : fsZds.relative(left, right) === ''
  if (
    !metadata.defaultFile ||
    !samePath(fsZds.resolve(root, metadata.defaultFile), source)
  )
    return
  const defaultFile = fsZds.relative(root, destination).replaceAll('\\', '/')
  const persisted = setProjectDefaultFileInProjectTomlContents(
    stored,
    defaultFile
  )
  await files.writeFile(path, persisted)
  const confirmed = await readTextFile(files, path)
  if (getProjectDefaultFileFromProjectTomlContents(confirmed) !== defaultFile)
    return new Error('project.toml changed while updating its default file')
  // The file move already completed. Finish its captured metadata write even if
  // the opening closes; `updateMetadata` ignores a retired project session.
  return batch(() => {
    projects.updateMetadata(session, {
      title: session.project.peek().metadata.title,
      defaultFile,
    })
    if (session.signal.aborted) return
    for (const editor of editors.editors.peek()) {
      if (editors.openingFor(editor) !== session) continue
      const src = editor.src.peek()
      if (editor.signal.aborted || !src || !samePath(src, path)) continue
      const text = editor.contents.peek()
      const draft = readProjectMetadataFromToml(text)
      if (isErr(draft)) {
        trap(
          new Error(
            'project.toml was updated, but its invalid unsaved text could not be merged',
            { cause: draft }
          )
        )
        continue
      }
      const next = setProjectDefaultFileInProjectTomlContents(text, defaultFile)
      const changes = buildMinimalDocumentChange(text, next)
      if (changes)
        editor.dispatch({
          changes,
          annotations: Transaction.addToHistory.of(false),
        })
      const adopted = saving.adopt(editor, confirmed)
      if (isErr(adopted)) return adopted
    }
  })
}
