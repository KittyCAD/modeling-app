import {
  activeTextFileSignal,
  clearActiveTextFile,
  hasPendingActiveTextFileWrite,
  openActiveTextFile,
} from '@src/lib/activeTextFile'
import { getRelativePathIfContained } from '@src/lib/paths'
import type { ZDSProject } from '@src/lib/projectSession'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ProjectSessionService } from '@src/registry/contracts/projectSession'

export const projectBuffersAreSaved = (project: ZDSProject) =>
  !hasPendingActiveTextFileWrite(project.path) &&
  [...project.editors.values()].every(
    (editor) =>
      !editor.hasUnsavedLocalChanges() &&
      !editor.writingPromise.peek() &&
      !project.files.some(
        (file) => editor.getPendingFileCode(file.path) !== undefined
      )
  )

/** Rebuild the model and keep the selected editor aligned with the cloud snapshot. */
export async function reloadCloudProjectEditors(
  project: ZDSProject,
  fileOperations: FileOperationsRegistryService,
  session: Pick<ProjectSessionService, 'openFile'>,
  isCurrent: () => boolean
) {
  if (!isCurrent()) return
  await project.reloadFilesFromStorage(isCurrent)
  if (!isCurrent()) return
  const editorPath = project.executingPath
  const activeText = activeTextFileSignal.peek()
  const text =
    activeText && getRelativePathIfContained(project.path, activeText.path)
      ? activeText
      : undefined
  const selectedPath = text?.path ?? editorPath
  const stillSelected = () =>
    isCurrent() &&
    project.executingPath === editorPath &&
    activeTextFileSignal.peek() === activeText
  if (selectedPath && !(await fileOperations.exists(selectedPath))) {
    const entrypoint = project.projectIORefSignal.peek().default_file
    const exists = await fileOperations.exists(entrypoint)
    if (stillSelected() && exists) {
      if (text) clearActiveTextFile()
      await session.openFile(entrypoint, { projectPath: project.path })
    }
  } else if (text && stillSelected()) {
    await openActiveTextFile(fileOperations, text.path)
  }
}
