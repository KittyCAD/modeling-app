import { renameEntry } from '@src/lib/fileSystem/renameEntry'
import {
  captureDeletion,
  replayDeletion,
  type MemoryFileDeletion,
} from '@src/lib/fileSystem/deletionHistory'
import {
  type FileNameParts,
  fileNameCandidate,
} from '@src/lib/fileSystem/fileNames'
import {
  type FileStat,
  type ReadFileOptions,
  type StatOptions,
  FileSystem,
  type FileSystemError,
  fileSystemError,
  type OwnedFileContents,
  ownFileContents,
} from '@src/lib/fileSystem/fileSystem'
import {
  comparePathLockKeys,
  conservativePathLockKey,
  type PathLockRequirement,
  pathLockRequirements,
} from '@src/lib/fileSystem/pathLocking'
import type { IZooDesignStudioFS } from '@src/lib/fs-zds/interface'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as FiberRef from 'effect/FiberRef'
import * as Layer from 'effect/Layer'
import * as Stream from 'effect/Stream'
import * as SubscriptionRef from 'effect/SubscriptionRef'
import * as SynchronizedRef from 'effect/SynchronizedRef'

const SHARED_LOCK_PERMITS = 1
const EXCLUSIVE_LOCK_PERMITS = 1_000_000

interface PathLockEntry {
  readonly semaphore: Effect.Semaphore
  readonly users: number
}

/**
 * Contents accepted by file-writing operations.
 *
 * Strings are encoded as UTF-8. Mutable byte arrays are copied before the
 * operation enters the coordination queue, so later caller mutation cannot
 * change the submitted write.
 */
export type FileContents = string | Uint8Array

export interface CopyOptions {
  /** Whether an existing destination entry may be replaced. */
  readonly overwrite?: boolean
}

export interface CreateDirectoryOptions {
  /** Create missing ancestors by default. Set false to require an existing parent. */
  readonly createParents?: boolean
}

const textEncoder = new TextEncoder()

function snapshotFileContents(contents: FileContents): OwnedFileContents {
  return typeof contents === 'string'
    ? ownFileContents(textEncoder.encode(contents))
    : ownFileContents(contents)
}

/**
 * The coordinated workspace storage boundary above the raw filesystem.
 *
 * This boundary covers both project directories and the files within them.
 * By default, reads take shared path locks while mutations take exclusive
 * target locks, allowing unrelated paths to proceed concurrently without
 * exposing a file during a coordinated mutation. Backends that guarantee
 * complete file snapshots may opt out of file-read locking below.
 * Locks coordinate only operations through this scheduler; they cannot exclude
 * external programs or other schedulers accessing the same backing storage.
 */
export interface FileOperationsService {
  readonly pending: Effect.Effect<number>
  readonly pendingChanges: Stream.Stream<number>
  /** Observe one path while coordinated mutations of it are excluded. */
  readonly stat: (
    path: string,
    options?: StatOptions
  ) => Effect.Effect<FileStat, FileSystemError>
  /** Check read/write access while coordinated mutations of this path wait. */
  readonly canReadWrite: (
    path: string
  ) => Effect.Effect<boolean, FileSystemError>
  /**
   * Observe whether one path currently exists.
   *
   * Call a strict or unique creation operation instead of using this result
   * to choose a name; the observation is not a reservation.
   */
  readonly exists: (path: string) => Effect.Effect<boolean, FileSystemError>
  /** Read a stable snapshot of a directory's immediate membership. */
  readonly readDirectory: (
    path: string
  ) => Effect.Effect<readonly string[], FileSystemError>
  /** Read one complete version of a file coordinated with path mutations. */
  readonly readFile: (
    path: string,
    options?: ReadFileOptions
  ) => Effect.Effect<Uint8Array, FileSystemError>
  readonly copy: (
    source: string,
    destination: string,
    options?: CopyOptions
  ) => Effect.Effect<void, FileSystemError>
  /**
   * Move a file or directory, falling back to copy-and-remove when the
   * backing cannot rename across the source and destination locations.
   */
  readonly move: (
    source: string,
    destination: string
  ) => Effect.Effect<void, FileSystemError>
  /** Write bytes or a UTF-8 string to a path. */
  readonly writeFile: (
    path: string,
    contents: OwnedFileContents
  ) => Effect.Effect<void, FileSystemError>
  /**
   * Create exactly this path from bytes or a UTF-8 string without
   * overwriting an existing entry.
   */
  readonly createFile: (
    path: string,
    contents: OwnedFileContents
  ) => Effect.Effect<void, FileSystemError>
  /**
   * Create the preferred filename or a numbered variant from bytes or a UTF-8
   * string, then return its path.
   */
  readonly createUniqueFile: (
    parent: string,
    name: FileNameParts,
    contents: OwnedFileContents
  ) => Effect.Effect<string, FileSystemError>
  /** Create exactly this path, rejecting any existing file or directory. */
  readonly createDirectory: (
    path: string,
    options?: CreateDirectoryOptions
  ) => Effect.Effect<void, FileSystemError>
  /** Create the preferred name or a numbered variant and return its path. */
  readonly createUniqueDirectory: (
    parent: string,
    preferredName: string
  ) => Effect.Effect<string, FileSystemError>
  /** Capture bytes and folders in memory before removing the subtree. */
  readonly removeWithSnapshot: (
    path: string
  ) => Effect.Effect<MemoryFileDeletion, FileSystemError>
  readonly replayDeletion: (
    deletion: MemoryFileDeletion,
    restore: boolean
  ) => Effect.Effect<void, FileSystemError>
  readonly remove: (path: string) => Effect.Effect<void, FileSystemError>
  /** Rename without replacing a distinct entry; filesystem spelling aliases are allowed. */
  readonly rename: (
    source: string,
    destination: string
  ) => Effect.Effect<void, FileSystemError>
}

export class FileOperations extends Context.Tag('zds/FileOperations')<
  FileOperations,
  FileOperationsService
>() {}

export interface FileOperationsOptions {
  /** Override conservative local alias folding for an exact-name virtual backing. */
  readonly pathLockKey?: (absolutePath: string) => string
  /**
   * Allow cloud file reads while an upload waits for remote acknowledgement.
   * The cloud backing replaces the complete in-memory byte array before awaiting
   * the upload, so reads can see those bytes without waiting for the network.
   * Enable only for backends that guarantee complete file versions during
   * concurrent mutations.
   * This declares a backend guarantee; it does not make underlying reads atomic.
   * Directory reads and all mutations remain coordinated. Disk and browser
   * storage retain coordinated file reads by default.
   */
  readonly atomicFileReads?: boolean
  /** Capture the backing snapshot before waiting for locks; reject superseded mutations. */
  readonly captureMutationGuard?: (
    paths: readonly string[]
  ) => () => Error | undefined
}

const makeFileOperations = (
  backing: IZooDesignStudioFS,
  options: FileOperationsOptions
) =>
  Effect.gen(function* () {
    const backingFileSystem = yield* FileSystem
    const pathLockKey = options.pathLockKey ?? conservativePathLockKey
    const lockPaths = {
      dirname: backing.dirname,
      resolve: (...parts: string[]) => {
        const absolute = backing.resolve(...parts)
        return pathLockKey(absolute)
      },
    }
    const mutationGuard = yield* FiberRef.make<
      (() => Error | undefined) | undefined
    >(undefined)
    const validateMutation = (
      path: string,
      operation: Effect.Effect<void, FileSystemError>
    ) =>
      FiberRef.get(mutationGuard).pipe(
        Effect.flatMap((check) => {
          const error = check?.()
          return error
            ? Effect.fail(fileSystemError('validate-mutation', path, error))
            : operation
        })
      )
    // Keep the operation's captured snapshot through every lock wait and primitive.
    const fileSystem = {
      ...backingFileSystem,
      writeFile: (path: string, contents: OwnedFileContents) =>
        validateMutation(path, backingFileSystem.writeFile(path, contents)),
      createFile: (path: string, contents: OwnedFileContents) =>
        validateMutation(path, backingFileSystem.createFile(path, contents)),
      makeDirectory: (path: string, recursive?: boolean) =>
        validateMutation(
          path,
          backingFileSystem.makeDirectory(path, recursive)
        ),
      remove: (path: string) =>
        validateMutation(path, backingFileSystem.remove(path)),
      rename: (source: string, destination: string) =>
        validateMutation(source, backingFileSystem.rename(source, destination)),
      copy: (source: string, destination: string, overwrite?: boolean) =>
        validateMutation(
          destination,
          backingFileSystem.copy(source, destination, overwrite)
        ),
    }
    const pending = yield* SubscriptionRef.make(0)
    const pathLocks = yield* SynchronizedRef.make(
      new Map<string, PathLockEntry>()
    )
    const directoryMembershipLocks = yield* SynchronizedRef.make(
      new Map<string, PathLockEntry>()
    )

    const reserveLock = (locks: typeof pathLocks, path: string) =>
      SynchronizedRef.modifyEffect(locks, (entries) => {
        const existing = entries.get(path)
        if (existing) {
          const next = new Map(entries)
          next.set(path, { ...existing, users: existing.users + 1 })
          return Effect.succeed([existing.semaphore, next] as const)
        }

        return Effect.makeSemaphore(EXCLUSIVE_LOCK_PERMITS).pipe(
          Effect.map((semaphore) => {
            const next = new Map(entries)
            next.set(path, { semaphore, users: 1 })
            return [semaphore, next] as const
          })
        )
      })

    const releaseLock = (locks: typeof pathLocks, path: string) =>
      SynchronizedRef.update(locks, (entries) => {
        const existing = entries.get(path)
        if (!existing) {
          return entries
        }

        const next = new Map(entries)
        if (existing.users === 1) {
          next.delete(path)
        } else {
          next.set(path, { ...existing, users: existing.users - 1 })
        }
        return next
      })

    const withLocks = <A, E, R>(
      locks: typeof pathLocks,
      requirements: readonly PathLockRequirement[],
      operation: Effect.Effect<A, E, R>,
      index = 0
    ): Effect.Effect<A, E, R> => {
      const requirement = requirements[index]
      if (!requirement) {
        return operation
      }

      return Effect.acquireUseRelease(
        reserveLock(locks, requirement.path),
        (semaphore) =>
          semaphore.withPermits(
            requirement.mode === 'exclusive'
              ? EXCLUSIVE_LOCK_PERMITS
              : SHARED_LOCK_PERMITS
          )(withLocks(locks, requirements, operation, index + 1)),
        () => releaseLock(locks, requirement.path)
      )
    }

    const withPathLocks = <A, E, R>(
      requirements: readonly PathLockRequirement[],
      operation: Effect.Effect<A, E, R>
    ) => withLocks(pathLocks, requirements, operation)

    const withDirectoryMembershipLocks = <A, E, R>(
      paths: readonly string[],
      mode: PathLockRequirement['mode'],
      operation: Effect.Effect<A, E, R>
    ) =>
      withLocks(
        directoryMembershipLocks,
        [...new Set(paths.map((path) => lockPaths.resolve(path)))]
          .sort(comparePathLockKeys)
          .map((path) => ({ path, mode })),
        operation
      )

    const coordinateRead = <A, E, R>(
      path: string,
      operation: Effect.Effect<A, E, R>
    ) =>
      options.atomicFileReads
        ? operation
        : withPathLocks(
            pathLockRequirements(lockPaths, [path], 'shared'),
            operation
          )

    const coordinateDirectoryRead = <A, E, R>(
      path: string,
      operation: Effect.Effect<A, E, R>
    ) =>
      withPathLocks(
        pathLockRequirements(lockPaths, [path], 'shared'),
        withDirectoryMembershipLocks([path], 'shared', operation)
      )

    const trackMutation = <A, E, R>(operation: Effect.Effect<A, E, R>) =>
      SubscriptionRef.update(pending, (count) => count + 1).pipe(
        Effect.zipRight(operation),
        Effect.ensuring(SubscriptionRef.update(pending, (count) => count - 1))
      )

    const guardMutation = <A, E, R>(
      paths: readonly string[],
      operation: Effect.Effect<A, E, R>
    ) => {
      const check = options.captureMutationGuard?.(paths)
      return operation.pipe(Effect.locally(mutationGuard, check))
    }

    const coordinatePathMutation = <A, E, R>(
      paths: readonly string[],
      operation: Effect.Effect<A, E, R>
    ) =>
      trackMutation(
        withPathLocks(pathLockRequirements(lockPaths, paths), operation)
      )

    const coordinateMutation = <A, E, R>(
      paths: readonly string[],
      operation: Effect.Effect<A, E, R>,
      membershipPaths = paths.map((path) => backing.dirname(path))
    ) =>
      coordinatePathMutation(
        paths,
        withDirectoryMembershipLocks(
          membershipPaths,
          'exclusive',
          guardMutation(paths, operation)
        )
      )

    const coordinateWrite = (path: string, contents: OwnedFileContents) =>
      coordinatePathMutation(
        [path],
        guardMutation(
          [path],
          fileSystem
            .exists(path)
            .pipe(
              Effect.flatMap((exists) =>
                exists
                  ? fileSystem.writeFile(path, contents)
                  : withDirectoryMembershipLocks(
                      [backing.dirname(path)],
                      'exclusive',
                      fileSystem.writeFile(path, contents)
                    )
              )
            )
        )
      )

    const directoryLineage = (path: string): readonly string[] => {
      const lineage: string[] = []
      let current = backing.resolve(path)

      while (true) {
        const parent = backing.dirname(current)
        if (parent === current) {
          return lineage.reverse()
        }
        lineage.push(current)
        current = parent
      }
    }

    /**
     * Ensure each directory one segment at a time while excluding readers of
     * the immediate parent's membership during that segment's creation.
     */
    const ensureDirectoryPath = (path: string) =>
      Effect.forEach(
        directoryLineage(path),
        (directory) =>
          withDirectoryMembershipLocks(
            [backing.dirname(directory)],
            'exclusive',
            fileSystem
              .exists(directory)
              .pipe(
                Effect.flatMap((exists) =>
                  exists ? Effect.void : fileSystem.makeDirectory(directory)
                )
              )
          ),
        { discard: true }
      )

    const createDirectoryAt = (path: string, recursive: boolean) =>
      fileSystem.exists(path).pipe(
        Effect.flatMap((exists) =>
          exists
            ? Effect.fail(
                fileSystemError(
                  'create-directory',
                  path,
                  Object.assign(new Error(`Path ${path} already exists`), {
                    code: 'EEXIST',
                  })
                )
              )
            : fileSystem.makeDirectory(path, recursive)
        )
      )

    const createUniqueFileAt = (
      parent: string,
      name: FileNameParts,
      contents: OwnedFileContents
    ) =>
      Effect.gen(function* () {
        let suffix = 0

        while (true) {
          const path = backing.join(parent, fileNameCandidate(name, suffix))
          const created = yield* fileSystem.createFile(path, contents).pipe(
            Effect.as(true),
            Effect.catchTag('FileAlreadyExists', () => Effect.succeed(false))
          )
          if (created) {
            return path
          }
          suffix += 1
        }
      })

    const createUniqueDirectoryAt = (parent: string, preferredName: string) =>
      Effect.gen(function* () {
        const baseName = preferredName.replace(/-\d+$/, '')
        let suffix = 0

        while (true) {
          const name = suffix === 0 ? preferredName : `${baseName}-${suffix}`
          const path = backing.join(parent, name)
          if (!(yield* fileSystem.exists(path))) {
            yield* fileSystem.makeDirectory(path)
            return path
          }
          suffix += 1
        }
      })

    const moveEntry = (source: string, destination: string) =>
      Effect.gen(function* () {
        const sourceStat = yield* fileSystem.stat(source)
        const destinationExists = yield* fileSystem.exists(destination)

        if (!destinationExists) {
          yield* fileSystem.makeDirectory(backing.dirname(destination))
          const renamed = yield* fileSystem.rename(source, destination).pipe(
            Effect.as(true),
            Effect.catchAll(() => Effect.succeed(false))
          )
          if (renamed) {
            return
          }
        }

        yield* fileSystem.makeDirectory(
          sourceStat.kind === 'directory'
            ? destination
            : backing.dirname(destination)
        )
        yield* fileSystem.copy(source, destination)
        yield* fileSystem.remove(source)
      })

    return FileOperations.of({
      pending: SubscriptionRef.get(pending),
      pendingChanges: pending.changes,
      stat: (path, options) =>
        coordinateRead(path, fileSystem.stat(path, options)),
      canReadWrite: (path) =>
        coordinateRead(path, fileSystem.canReadWrite(path)),
      exists: (path) => coordinateRead(path, fileSystem.exists(path)),
      readDirectory: (path) =>
        coordinateDirectoryRead(path, fileSystem.readDirectory(path)),
      readFile: (path, options) =>
        coordinateRead(path, fileSystem.readFile(path, options)),
      copy: (source, destination, options) =>
        coordinateMutation(
          [source, destination],
          fileSystem.copy(source, destination, options?.overwrite)
        ),
      move: (source, destination) =>
        coordinateMutation(
          [source, destination],
          moveEntry(source, destination)
        ),
      writeFile: (path, contents) => coordinateWrite(path, contents),
      createFile: (path, contents) =>
        coordinateMutation([path], fileSystem.createFile(path, contents)),
      // As with unique directories, an exclusive parent lock makes candidate
      // selection and creation one coordinated operation.
      createUniqueFile: (parent, name, contents) =>
        coordinateMutation(
          [parent],
          createUniqueFileAt(parent, name, contents),
          [parent]
        ),
      createDirectory: (path, { createParents = true } = {}) =>
        coordinatePathMutation(
          [path],
          guardMutation(
            [path],
            (createParents
              ? ensureDirectoryPath(backing.dirname(path))
              : Effect.void
            ).pipe(
              Effect.zipRight(
                withDirectoryMembershipLocks(
                  [backing.dirname(path)],
                  'exclusive',
                  createDirectoryAt(path, createParents)
                )
              )
            )
          )
        ),
      // Lock the parent exclusively while selecting and creating the name.
      // Child mutations take a shared parent lock, so no coordinated caller
      // can claim the same candidate between the existence check and creation.
      createUniqueDirectory: (parent, preferredName) =>
        coordinatePathMutation(
          [parent],
          guardMutation(
            [parent],
            ensureDirectoryPath(parent).pipe(
              Effect.zipRight(
                withDirectoryMembershipLocks(
                  [parent],
                  'exclusive',
                  createUniqueDirectoryAt(parent, preferredName)
                )
              )
            )
          )
        ),
      removeWithSnapshot: (path) =>
        coordinateMutation(
          [path],
          captureDeletion(fileSystem, backing, path).pipe(
            Effect.tap(() => fileSystem.remove(path))
          )
        ),
      replayDeletion: (deletion, restore) =>
        coordinateMutation(
          [deletion.path],
          replayDeletion(fileSystem, backing, deletion, restore)
        ),
      remove: (path) => coordinateMutation([path], fileSystem.remove(path)),
      rename: (source, destination) =>
        coordinateMutation(
          [source, destination],
          renameEntry(fileSystem, backing, source, destination)
        ),
    })
  })

export const fileOperationsLayer = (
  backing: IZooDesignStudioFS,
  options: FileOperationsOptions = {}
) => Layer.scoped(FileOperations, makeFileOperations(backing, options))

export const pendingFileOperations = FileOperations.pipe(
  Effect.flatMap((operations) => operations.pending)
)

export const fileOperationChanges = FileOperations.pipe(
  Effect.map((operations) => operations.pendingChanges),
  Stream.unwrap
)

export const stat = (path: string, options?: StatOptions) =>
  FileOperations.pipe(
    Effect.flatMap((operations) => operations.stat(path, options))
  )

export const canReadWrite = (path: string) =>
  FileOperations.pipe(
    Effect.flatMap((operations) => operations.canReadWrite(path))
  )

export const exists = (path: string) =>
  FileOperations.pipe(Effect.flatMap((operations) => operations.exists(path)))

export const readDirectory = (path: string) =>
  FileOperations.pipe(
    Effect.flatMap((operations) => operations.readDirectory(path))
  )

export const readFile = (path: string, options?: ReadFileOptions) =>
  FileOperations.pipe(
    Effect.flatMap((operations) => operations.readFile(path, options))
  )

export const copy = (
  source: string,
  destination: string,
  options?: CopyOptions
) =>
  FileOperations.pipe(
    Effect.flatMap((operations) =>
      operations.copy(source, destination, options)
    )
  )

export const move = (source: string, destination: string) =>
  FileOperations.pipe(
    Effect.flatMap((operations) => operations.move(source, destination))
  )

export const writeFile = (path: string, contents: FileContents) => {
  const ownedContents = snapshotFileContents(contents)
  return FileOperations.pipe(
    Effect.flatMap((operations) => operations.writeFile(path, ownedContents))
  )
}

export const createFile = (path: string, contents: FileContents) => {
  const ownedContents = snapshotFileContents(contents)
  return FileOperations.pipe(
    Effect.flatMap((operations) => operations.createFile(path, ownedContents))
  )
}

export const createUniqueFile = (
  parent: string,
  name: FileNameParts,
  contents: FileContents
) => {
  const ownedContents = snapshotFileContents(contents)
  return FileOperations.pipe(
    Effect.flatMap((operations) =>
      operations.createUniqueFile(parent, name, ownedContents)
    )
  )
}

export const createDirectory = (
  path: string,
  options?: CreateDirectoryOptions
) =>
  FileOperations.pipe(
    Effect.flatMap((operations) => operations.createDirectory(path, options))
  )

export const createUniqueDirectory = (parent: string, preferredName: string) =>
  FileOperations.pipe(
    Effect.flatMap((operations) =>
      operations.createUniqueDirectory(parent, preferredName)
    )
  )

export const removeWithSnapshot = (path: string) =>
  FileOperations.pipe(
    Effect.flatMap((operations) => operations.removeWithSnapshot(path))
  )

export const replayFileDeletion = (
  deletion: MemoryFileDeletion,
  restore: boolean
) =>
  FileOperations.pipe(
    Effect.flatMap((operations) => operations.replayDeletion(deletion, restore))
  )

export const remove = (path: string) =>
  FileOperations.pipe(Effect.flatMap((operations) => operations.remove(path)))

export const rename = (source: string, destination: string) =>
  FileOperations.pipe(
    Effect.flatMap((operations) => operations.rename(source, destination))
  )

// Keep one canonical definition for filesystem values and failures while
// exposing them through the application-facing capability.
export {
  FileAlreadyExists,
  FileIoFailure,
  type FileKind,
  FileNotFound,
  FileOperationUnsupported,
  FilePermissionDenied,
  type FileStat,
  type ReadFileOptions,
  type StatOptions,
  type FileSystemError,
  type FileSystemOperation,
} from '@src/lib/fileSystem/fileSystem'
