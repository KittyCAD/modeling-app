export async function* readDroppedDirectoryEntries(
  directory: FileSystemDirectoryEntry
): AsyncGenerator<FileSystemEntry> {
  const reader = directory.createReader()
  while (true) {
    const entries = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject)
    )
    if (entries.length === 0) return
    yield* entries
  }
}
