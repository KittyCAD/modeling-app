import { parse } from 'smol-toml'
import type { TomlTable, TomlValue } from 'smol-toml'
import { factory } from '../../core/architecture.ts'
import { checkedPath, FileTooLarge } from '../../file-system/contract.ts'
import type { Entry, RelativePath } from '../../file-system/contract.ts'
import type { FolderMatchContext } from '../../resource-workspaces/contract.ts'

export interface ProjectMetadata {
  readonly title?: string
  readonly defaultFile?: RelativePath
  readonly settings?: Readonly<TomlTable>
}

export function projectManifest(entries: readonly Entry[]) {
  return entries.find(({ kind, name }) => kind === 'file' && name.toLowerCase() === 'project.toml')
}

function relativeFile(value: unknown): RelativePath | undefined {
  if (typeof value !== 'string') return
  const file = value.trim().replaceAll('\\', '/')
  if (file.startsWith('/')) return
  const path: string[] = []
  for (const part of file.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (path.pop() === undefined) return
    } else path.push(part)
  }
  try {
    return path.length ? checkedPath(path) : undefined
  } catch {
    return undefined
  }
}

function settingsTable(value: TomlValue | undefined): TomlTable | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const prototype = Object.getPrototypeOf(value)
  if (prototype === Object.prototype || prototype === null) return value as TomlTable
}

function parseProjectMetadata(text: string): ProjectMetadata {
  try {
    const { title, default_file, settings } = parse(text)
    return {
      title: typeof title === 'string' ? title.trim() || undefined : undefined,
      defaultFile: relativeFile(default_file),
      settings: settingsTable(settings),
    }
  } catch {
    return {}
  }
}

export const projectMetadata = factory({
  create: () => ({
    exports: {
      async read(folder: FolderMatchContext, entries: readonly Entry[]): Promise<ProjectMetadata> {
        const manifest = projectManifest(entries)
        if (!manifest) return {}
        try {
          return parseProjectMetadata(await folder.readText([manifest.name]))
        } catch (error) {
          if (error instanceof FileTooLarge) return {}
          throw error
        }
      },
    },
  }),
})
