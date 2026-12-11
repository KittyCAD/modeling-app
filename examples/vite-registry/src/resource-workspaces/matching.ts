import { selectMatcher } from '../core/matching.ts'
import { FileTooLarge } from '../file-system/contract.ts'
import type { FileOperations, FolderResource, Resource } from '../file-system/contract.ts'
import type { FileWorkspaceType, FolderMatchContext, FolderWorkspaceType } from './contract.ts'

export function folderContext(resource: FolderResource, operations: FileOperations, signal: AbortSignal): FolderMatchContext {
  return {
    title: resource.name,
    signal,
    origin: resource.origin,
    list: (path = []) => operations.list(resource, path, signal),
    readText: (path) => operations.readText(resource, path, signal),
  }
}

export function matchResource(
  resource: Resource,
  definitions: { folders: readonly FolderWorkspaceType[]; files: readonly FileWorkspaceType[] },
  operations: FileOperations,
  signal: AbortSignal,
  ascribed?: string,
) {
  if (resource.kind === 'folder') {
    const source = folderContext(resource, operations, signal)
    return selectMatcher(definitions.folders, ({ matches }) => matches === '*' || matches(source), signal, ascribed)
  }

  const offset = resource.name.lastIndexOf('.')
  const suffix = offset > 0 ? resource.name.slice(offset).toLowerCase() : ''
  let text: Promise<string | undefined> | undefined
  return selectMatcher(definitions.files, async ({ matches }) => {
    if (typeof matches !== 'function') return matches === '*' || matches.toLowerCase() === suffix
    text ??= operations.readText(resource, [], signal).catch((error) => {
      if (error instanceof FileTooLarge) return undefined
      throw error
    })
    const contents = await text
    return contents !== undefined && matches({
      src: resource.path.join('/'), mediaType: resource.mediaType, contents,
    })
  }, signal, ascribed)
}
