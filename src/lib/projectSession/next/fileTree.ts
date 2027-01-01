import fsZds from '@src/lib/fs-zds'
import {
  FILE_EXT,
  PROJECT_ENTRYPOINT,
  PROJECT_SETTINGS_FILE_NAME,
  SETTINGS_FILE_NAME,
} from '@src/lib/constants'
import { getContainedRelativePath } from '@src/lib/fileSystem/pathContainment'
import type { FileEntry } from '@src/lib/project'
import type { ProjectFileMutation } from '@src/lib/projectSession/next/contract'
import type {
  Project,
  ProjectDirectory,
} from '@src/lib/projectSession/next/types'

const paths = {
  relative: (from: string, to: string) => fsZds.relative(from, to),
  get sep() {
    return fsZds.sep
  },
}

/** A reveal may include one hidden file and its ancestors without exposing siblings. */
export function visibleEntries(
  entries: FileEntry[],
  reveal?: string
): FileEntry[] {
  function visit(entries: FileEntry[], hidden: boolean): FileEntry[] {
    const visible: FileEntry[] = []
    for (const entry of entries) {
      const { name, children, path } = entry
      const filtered = hidden || name.startsWith('.')
      if (children) {
        if (filtered && !reveal) continue
        const nested = visit(children, filtered)
        if (!filtered || nested.length)
          visible.push({ ...entry, children: nested })
      } else if (
        path === reveal ||
        (!filtered &&
          name !== PROJECT_SETTINGS_FILE_NAME &&
          name !== SETTINGS_FILE_NAME)
      ) {
        visible.push(entry)
      }
    }
    return visible
  }
  return visit(entries, false)
}

export function hasFile(project: Project, path: string) {
  return containsFile(project.contents.children, path)
}

function containsFile(entries: readonly FileEntry[], path: string): boolean {
  return entries.some((entry) =>
    entry.children === null
      ? entry.path === path
      : containsFile(entry.children, path)
  )
}

export function listProjectFiles(entries: readonly FileEntry[]): FileEntry[] {
  const files: FileEntry[] = []
  const visit = (children: readonly FileEntry[]) => {
    for (const entry of children) {
      if (entry.children === null) files.push(entry)
      else visit(entry.children)
    }
  }
  visit(entries)
  return files
}

export function resolveProjectEntrypoint(
  { contents, metadata }: Project,
  requestedFile?: string | null,
  retainedFile?: string
) {
  const files = listProjectFiles(contents.children)
  // A deep link may only select a file discovered in this opening.
  const requested = requestedFile
    ? fsZds.join(contents.path, requestedFile)
    : undefined
  const retained = retainedFile
    ? fsZds.join(contents.path, retainedFile)
    : undefined
  const configured = metadata.defaultFile
    ? fsZds.join(contents.path, metadata.defaultFile)
    : undefined
  const main = fsZds.join(contents.path, PROJECT_ENTRYPOINT)
  return (
    files.find((file) => file.path === requested) ??
    files.find((file) => file.path === retained) ??
    files.find((file) => file.path === configured) ??
    files.find((file) => file.path === main) ??
    files
      .filter((file) => fsZds.extname(file.path).toLowerCase() === FILE_EXT)
      .sort((a, b) => a.path.localeCompare(b.path))[0]
  )
}

/** Apply confirmed file membership changes while retaining unaffected entries and directory metadata. */
export function applyProjectFileMutation(
  root: ProjectDirectory,
  mutation: ProjectFileMutation,
  caseSensitive = false
): ProjectDirectory | Error {
  // Cloud entries remain case-sensitive even when Windows supplies path syntax.
  const samePath = (left: string, right: string) =>
    caseSensitive
      ? fsZds.resolve(left) === fsZds.resolve(right)
      : fsZds.relative(left, right) === ''
  const destination =
    mutation.type === 'renamed' ? mutation.destination : mutation.path
  const relative = getContainedRelativePath(paths, root.path, destination)
  if (!relative) return new Error('Expected a file path within the project')
  const path = fsZds.join(root.path, relative)
  const parents: string[] = []
  for (
    let parent = fsZds.dirname(relative);
    parent !== '.';
    parent = fsZds.dirname(parent)
  ) {
    parents.unshift(fsZds.join(root.path, parent))
  }
  let previous: FileEntry | undefined
  function remove(
    directory: ProjectDirectory,
    source: string
  ): ProjectDirectory {
    const children = directory.children
      .map((entry) => {
        if (samePath(entry.path, source)) {
          previous = entry
          return undefined
        }
        if (
          entry.children &&
          getContainedRelativePath(paths, entry.path, source) !== undefined
        ) {
          const updated = remove({ ...entry, children: entry.children }, source)
          return updated.children === entry.children ? entry : updated
        }
        return entry
      })
      .filter((entry): entry is FileEntry => entry !== undefined)
    return children.every(
      (entry, index) => entry === directory.children[index]
    ) && children.length === directory.children.length
      ? directory
      : { ...directory, children }
  }
  if (mutation.type === 'deleted') return remove(root, path)
  const tree =
    mutation.type === 'renamed' ? remove(root, mutation.source) : root
  function rebase(entry: FileEntry, path: string): FileEntry {
    return {
      ...entry,
      name: fsZds.basename(path),
      path,
      children:
        entry.children?.map((child) =>
          rebase(
            child,
            fsZds.join(path, fsZds.relative(entry.path, child.path))
          )
        ) ?? null,
    }
  }
  const movedEntry: FileEntry = previous
    ? rebase(previous, path)
    : { name: fsZds.basename(path), path, children: null }
  function insert(
    directory: ProjectDirectory,
    depth: number
  ): ProjectDirectory {
    const parent = parents[depth]
    if (parent === undefined) {
      const index = directory.children.findIndex((entry) =>
        samePath(entry.path, destination)
      )
      const children = [...directory.children]
      if (index === -1) children.push(movedEntry)
      else children[index] = movedEntry
      return { ...directory, children }
    }
    const index = directory.children.findIndex((entry) =>
      samePath(entry.path, parent)
    )
    const existing = directory.children[index]
    // Successful creation or rename confirms these ancestors exist even if the snapshot missed them.
    const child = insert(
      existing?.children
        ? { ...existing, children: existing.children }
        : { name: fsZds.basename(parent), path: parent, children: [] },
      depth + 1
    )
    const children = [...directory.children]
    if (index === -1) children.push(child)
    else children[index] = child
    return { ...directory, children }
  }
  return insert(tree, 0)
}
