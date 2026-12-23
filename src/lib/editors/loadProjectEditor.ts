import {
  readEditorText,
  rememberLineEndings,
} from '@src/lib/editors/textSource'
import type { Editor, EditorsService } from '@src/lib/editors/registry/contract'
import { markAdoptedCloudSource } from '@src/lib/cloudProjects/next/session'
import { isErr } from '@src/lib/trap'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { hasFile } from '@src/lib/projectSession/next/fileTree'
import type {
  OpenProjectSession,
  ProjectSessionService,
} from '@src/lib/projectSession/next/contract'

/** Load before synchronous editor creation, retaining ownership of the selected project. */
export async function loadProjectEditor(
  src: string,
  editors: EditorsService,
  getProjectSession: () => ProjectSessionService | undefined,
  getFileOperations: () => Pick<FileOperationsRegistryService, 'readFile'>,
  {
    signal,
    owner,
    reuseExisting = false,
    approvedBytes,
  }: {
    signal?: AbortSignal
    /** Navigation may prepare a still-inactive opening. */
    owner?: OpenProjectSession
    reuseExisting?: boolean
    approvedBytes?: number
  } = {}
): Promise<Editor | Error> {
  if (signal?.aborted) return new Error('Opening the editor was cancelled')
  const projects = getProjectSession()
  const selected = projects?.currentSession.value
  const session = owner ?? selected
  const available = () =>
    owner
      ? !owner.signal.aborted && hasFile(owner.project.peek(), src)
      : projects?.listFiles().some((file) => file.path === src)
  if (!projects || !session || !available()) {
    return new Error('The selected file is no longer available')
  }
  const existing = () =>
    reuseExisting
      ? editors.editors
          .peek()
          .find(
            (editor) =>
              editors.openingFor(editor) === session &&
              editor.src.peek() === src
          )
      : undefined
  const opened = existing()
  if (opened) return opened
  try {
    const bytes = await getFileOperations().readFile(src)
    if (signal?.aborted) return new Error('Opening the editor was cancelled')
    if (
      getProjectSession() !== projects ||
      projects.currentSession.peek() !== selected
    ) {
      return new Error('The project changed before the file finished loading')
    }
    if (!available()) {
      return new Error('The selected file is no longer available')
    }
    const reusable = existing()
    if (reusable) return reusable
    const text = readEditorText(bytes, approvedBytes)
    if (isErr(text)) return text
    const editor = editors.openEditor(src, text, session)
    if (!isErr(editor)) rememberLineEndings(editor, text)
    if (!isErr(editor) && session.project.peek().storage?.type === 'cloud')
      markAdoptedCloudSource(editor)
    return editor
  } catch (error) {
    return isErr(error)
      ? error
      : new Error('Unable to load the file', { cause: error })
  }
}
