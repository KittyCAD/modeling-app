import type { ReadonlySignal } from '@preact/signals-core'
import { ensureDirectory } from '@src/lib/fileSystem/ensureDirectory'
import fsZds from '@src/lib/fs-zds'
import { isDesktop } from '@src/lib/isDesktop'
import applicationControls from '@src/lib/zookeeper/APP_USAGE.md?raw'
import defaultPrompt from '@src/lib/zookeeper/defaultInstructions.md?raw'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import toast from 'react-hot-toast'

export const defaultInstructions = defaultPrompt.trim()
export type InstructionMode = 'default' | 'append' | 'replace'
type Files = Pick<
  FileOperationsRegistryService,
  'readFile' | 'writeFile' | 'createFile' | 'stat' | 'createDirectory'
>
const fileName = 'zookeeper.md'
const modeKey = (id: string) => `zds.zookeeper.user.${id}.instructionMode`
const textKey = (id: string) => `zds.zookeeper.user.${id}.${fileName}`
const proactiveKey = (id: string) =>
  `zds.zookeeper.user.${id}.proactiveWorkspaces`
const missing = 'Could not read zookeeper.md. Using the default system prompt.'
const unavailable =
  'Personal instruction storage is unavailable. Using the default system prompt.'
export const instructionsChanged = 'zds-instructions-changed'

export interface InstructionSettings {
  accountId: string
  mode: InstructionMode
  text: string | undefined
  path?: string
  error?: string
}

export function proactiveWorkspaceChanges(
  accountId: string | undefined
): boolean {
  if (!accountId) return false
  try {
    return localStorage.getItem(proactiveKey(accountId)) !== 'false'
  } catch {
    return false
  }
}

export function setProactiveWorkspaceChanges(
  accountId: string,
  enabled: boolean
) {
  try {
    localStorage.setItem(proactiveKey(accountId), String(enabled))
  } catch {
    return new Error('Could not save Workspace preferences.')
  }
}

function selectedMode(accountId: string): InstructionMode {
  const mode = localStorage.getItem(modeKey(accountId))
  return mode === 'append' || mode === 'replace' ? mode : 'default'
}

export async function loadInstructionSettings(
  accountId: string,
  files?: Files
): Promise<InstructionSettings> {
  let mode: InstructionMode = 'default'
  let path: string | undefined
  try {
    mode = selectedMode(accountId)
    if (!isDesktop())
      return {
        accountId,
        mode,
        text: localStorage.getItem(textKey(accountId)) ?? undefined,
      }
    if (files) {
      const { getAppSettingsFilePath, isPathNotFoundError } = await import(
        '@src/lib/desktop'
      )
      path = fsZds.join(
        fsZds.dirname(await getAppSettingsFilePath()),
        'user-' + encodeURIComponent(accountId),
        fileName
      )
      try {
        const bytes = await files.readFile(path)
        return {
          accountId,
          mode,
          path,
          text: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
        }
      } catch (error) {
        if (isPathNotFoundError(error))
          return { accountId, mode, path, text: undefined }
      }
    }
  } catch {
    // An unavailable storage backend must not prevent sending a message.
  }
  return { accountId, mode, path, text: undefined, error: unavailable }
}

// Match the per-file limit for ZDS preferences in text-to-cad.
function instructionSizeError(text: string) {
  if (new TextEncoder().encode(text).byteLength > 64 * 1024)
    return 'Personal instructions must fit in 64 KiB.'
}

export async function getApplicationInstructions(
  account: ReadonlySignal<string | undefined> | undefined,
  files?: Files
) {
  const accountId = account?.peek()
  const proactive = proactiveWorkspaceChanges(accountId)
  let mode: InstructionMode = 'default'
  let personalText: string | undefined
  try {
    if (accountId && selectedMode(accountId) !== 'default') {
      const current = await loadInstructionSettings(accountId, files)
      if (account?.peek() !== accountId)
        return Promise.reject(
          new Error('The signed-in account changed. Reload the instructions.')
        )
      if (current.error || !current.text?.trim()) {
        toast.error(current.error ?? missing, { id: 'zookeeper-instructions' })
      } else if (current.mode !== 'default') {
        const problem = instructionSizeError(current.text)
        if (problem) {
          toast.error(problem + ' Using the default system prompt.', {
            id: 'zookeeper-instructions',
          })
        } else {
          mode = current.mode
          personalText = current.text
        }
      }
    }
  } catch {
    toast.error(unavailable, { id: 'zookeeper-instructions' })
  }
  const instructions = [
    mode !== 'replace' && defaultInstructions,
    applicationControls.trim(),
    proactive
      ? 'You may proactively switch Workspaces and open Areas. Use intent "standing" for layout permissions granted by personal instructions, including general permission to organize the Workspace. Moving or closing existing Areas needs standing permission or an explicit request.'
      : 'Only change Workspaces and Areas on explicit request, even if personal instructions suggest otherwise. You may still open Settings and show tools.',
  ]
    .filter(Boolean)
    .join('\n\n')
  return { mode, instructions, personalText, proactive }
}

export async function saveInstructionSettings(
  previous: InstructionSettings,
  mode: InstructionMode,
  text: string,
  files?: Files,
  isCurrent = () => true
): Promise<Error | undefined> {
  if (mode !== 'default') {
    if (!text.trim()) return new Error('Enter personal instructions first.')
    const problem = instructionSizeError(text)
    if (problem) return new Error(problem)
  }
  const latest = await loadInstructionSettings(previous.accountId, files)
  if (
    !isCurrent() ||
    latest.mode !== previous.mode ||
    latest.path !== previous.path ||
    latest.text !== previous.text ||
    latest.error !== previous.error
  ) {
    return new Error('Instructions changed. Reload them before saving.')
  }
  try {
    if (mode !== 'default' && text !== latest.text) {
      if (latest.error) return new Error(latest.error)
      if (latest.path && files) {
        if (latest.text === undefined) {
          await ensureDirectory(files, fsZds.dirname(latest.path))
          if (!isCurrent()) return new Error('The active conversation changed.')
          await files.createFile(latest.path, text)
        } else await files.writeFile(latest.path, text)
      } else {
        localStorage.setItem(textKey(previous.accountId), text)
      }
    }
    if (!isCurrent()) return new Error('The active conversation changed.')
    localStorage.setItem(modeKey(previous.accountId), mode)
    window.dispatchEvent(new Event(instructionsChanged))
  } catch {
    return new Error(
      'Could not save Zookeeper instructions. Check your local storage and try again.'
    )
  }
}

export async function proposePersonalInstructions(
  account: ReadonlySignal<string | undefined>,
  text: string,
  confirm: (
    next: string,
    mode: 'append' | 'replace',
    account: ReadonlySignal<string | undefined>
  ) => boolean | Promise<boolean>,
  isCurrent: () => boolean,
  files?: Files
): Promise<undefined | Error> {
  const accountId = account.peek()
  if (!accountId) return new Error('Sign in to change personal instructions.')
  const canSave = () => account.peek() === accountId && isCurrent()
  const previous = await loadInstructionSettings(accountId, files)
  if (previous.error) return new Error(previous.error)
  if (!text.trim()) return new Error('Enter personal instructions first.')
  const mode = previous.mode === 'default' ? 'append' : previous.mode
  const next =
    previous.mode === 'default' && previous.text
      ? previous.text + '\n\n' + text
      : text
  if (!canSave() || !(await confirm(next, mode, account))) {
    return new Error('The instruction change was cancelled.')
  }
  return saveInstructionSettings(previous, mode, next, files, canSave)
}
