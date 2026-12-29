import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import {
  createMemoryFileSystem,
  type MemoryPaths,
} from '@src/lib/fs-zds/memory'
import { reportRejection } from '@src/lib/trap'

/** Every opened version gets a private tree, isolated from the working copy and save queue. */
export function createVersionMount(paths: MemoryPaths, directory: string) {
  const root = paths.resolve(directory)
  const memory = createMemoryFileSystem(paths)
  const scheduler = createFileOperationsScheduler(memory, {
    pathLockKey: (path) => path,
    atomicFileReads: true,
    captureMutationGuard: () => () =>
      new Error('Saved versions are read-only.'),
  })
  const mount = {
    root,
    operations: { ...scheduler.operations, canReadWrite: async () => false },
  }

  async function open(
    signal: AbortSignal,
    lifetime: AbortSignal,
    hydrate: (fs: typeof memory, path: string) => void | Promise<void>
  ) {
    signal.throwIfAborted()
    lifetime.throwIfAborted()
    const path = paths.join(root, crypto.randomUUID())
    let released = false
    const release = () => {
      if (released) return
      released = true
      lifetime.removeEventListener('abort', release)
      void memory
        .rm(path, { recursive: true, force: true })
        .catch(reportRejection)
    }
    try {
      await hydrate(memory, path)
      signal.throwIfAborted()
      lifetime.throwIfAborted()
    } catch (error) {
      release()
      return Promise.reject(error)
    }
    lifetime.addEventListener('abort', release, { once: true })
    return { path, signal: lifetime, caseSensitive: true, release }
  }

  return { mount, open, dispose: scheduler.dispose }
}
