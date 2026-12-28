import { vi } from 'vitest'

export function droppedDirectory(
  name: string,
  children: FileSystemEntry[]
): FileSystemDirectoryEntry {
  return {
    ...entry(name),
    isDirectory: true,
    isFile: false,
    getDirectory: vi.fn(),
    getFile: vi.fn(),
    createReader: () => {
      const remaining = [...children]
      return { readEntries: (resolve) => resolve(remaining.splice(0, 100)) }
    },
  }
}

function entry(name: string) {
  return {
    name,
    fullPath: `/${name}`,
    getParent: vi.fn(),
    filesystem: {
      name: 'drop',
      get root() {
        return droppedDirectory('root', [])
      },
    },
  }
}

export function droppedFile(name: string, text: string): FileSystemFileEntry {
  return {
    ...entry(name),
    isDirectory: false,
    isFile: true,
    file: (resolve) => resolve(new File([text], name)),
  }
}

export function dropItem(entry: FileSystemEntry) {
  return { kind: 'file', webkitGetAsEntry: () => entry, getAsFile: () => null }
}

// Keep the total bytes and directory structure fixed as the file count changes.
export function droppedKclFolders(count: 3 | 225) {
  const bytesPerFile = 1_800_000 / count
  const source =
    '@settings(kclVersion = 3.0)\nimport size from "sizes.kcl"\n'.padEnd(
      bytesPerFile
    )
  const folder = (name: string, length: number) =>
    droppedDirectory(name, [
      droppedFile(
        'sizes.kcl',
        '@settings(kclVersion = 3.0)\nexport size = 10mm\n'.padEnd(bytesPerFile)
      ),
      ...Array.from({ length: length - 1 }, (_, i) =>
        droppedFile(`part${i + 1}.kcl`, source)
      ),
    ])
  const items = [
    folder('Parts', count === 3 ? 1 : 150),
    droppedDirectory('Assemblies', [folder('nested', count === 3 ? 1 : 60)]),
    folder('Shared', count === 3 ? 1 : 15),
  ].map(dropItem)
  return { items, source }
}
