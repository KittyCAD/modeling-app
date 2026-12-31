import { fsZdsConstants } from '@src/lib/fs-zds/constants'
import type {
  IStat as BackingFileStat,
  IZooDesignStudioFS,
  ReadFileOptions,
  StatOptions,
} from '@src/lib/fs-zds/interface'
import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'

export type FileKind = 'file' | 'directory' | 'symlink'
export type { ReadFileOptions, StatOptions } from '@src/lib/fs-zds/interface'

declare const ownedFileContentsBrand: unique symbol

/**
 * A private snapshot of caller-provided bytes that may safely cross an Effect
 * scheduling boundary without later mutations changing the pending write.
 */
export type OwnedFileContents = Uint8Array<ArrayBuffer> & {
  readonly [ownedFileContentsBrand]: true
}

export function ownFileContents(contents: Uint8Array): OwnedFileContents {
  return new Uint8Array(contents) as OwnedFileContents
}

export interface FileStat {
  readonly kind: FileKind
  readonly device: number
  readonly inode: number
  readonly size: number
  readonly accessedAt: number
  readonly modifiedAt: number
  readonly changedAt: number
  readonly createdAt: number
}

export type FileSystemOperation =
  | 'access'
  | 'copy'
  | 'create-directory'
  | 'create-file'
  | 'read-directory'
  | 'read-file'
  | 'remove'
  | 'rename'
  | 'stat'
  | 'write-file'
  | 'validate-mutation'

interface FileSystemErrorDetails {
  readonly operation: FileSystemOperation
  readonly path: string
  readonly destination?: string
  readonly cause: unknown
  readonly message: string
}

/** A requested filesystem path does not exist. */
export class FileNotFound extends Data.TaggedError(
  'FileNotFound'
)<FileSystemErrorDetails> {}

/** A filesystem mutation would overwrite an existing entry. */
export class FileAlreadyExists extends Data.TaggedError(
  'FileAlreadyExists'
)<FileSystemErrorDetails> {}

/** The current process or browser grant does not permit this operation. */
export class FilePermissionDenied extends Data.TaggedError(
  'FilePermissionDenied'
)<FileSystemErrorDetails> {}

/** The active platform does not implement this filesystem operation. */
export class FileOperationUnsupported extends Data.TaggedError(
  'FileOperationUnsupported'
)<FileSystemErrorDetails> {}

/** An unclassified platform I/O failure. */
export class FileIoFailure extends Data.TaggedError(
  'FileIoFailure'
)<FileSystemErrorDetails> {}

export type FileSystemError =
  | FileNotFound
  | FileAlreadyExists
  | FilePermissionDenied
  | FileOperationUnsupported
  | FileIoFailure

/**
 * Platform-independent filesystem effects.
 *
 * The service deliberately contains no navigation, notifications, or project
 * policy. Those concerns belong to callers and to the coordinated storage
 * service built above this capability.
 */
export interface FileSystemService {
  readonly isSameEntry?: (
    source: string,
    destination: string
  ) => Effect.Effect<boolean, FileSystemError>
  readonly stat: (
    path: string,
    options?: StatOptions
  ) => Effect.Effect<FileStat, FileSystemError>
  readonly canReadWrite: (
    path: string
  ) => Effect.Effect<boolean, FileSystemError>
  readonly exists: (path: string) => Effect.Effect<boolean, FileSystemError>
  readonly readDirectory: (
    path: string
  ) => Effect.Effect<readonly string[], FileSystemError>
  readonly readFile: (
    path: string,
    options?: ReadFileOptions
  ) => Effect.Effect<Uint8Array, FileSystemError>
  readonly copy: (
    source: string,
    destination: string,
    overwrite?: boolean,
    excludePrivateProjectFiles?: boolean
  ) => Effect.Effect<void, FileSystemError>
  /** Write a file only when its parent directory already exists. */
  readonly writeFile: (
    path: string,
    contents: OwnedFileContents
  ) => Effect.Effect<void, FileSystemError>
  /** Atomically create a file without replacing an existing entry. */
  readonly createFile: (
    path: string,
    contents: OwnedFileContents
  ) => Effect.Effect<void, FileSystemError>
  readonly makeDirectory: (path: string) => Effect.Effect<void, FileSystemError>
  readonly remove: (path: string) => Effect.Effect<void, FileSystemError>
  readonly rename: (
    source: string,
    destination: string
  ) => Effect.Effect<void, FileSystemError>
}

export class FileSystem extends Context.Tag('zds/FileSystem')<
  FileSystem,
  FileSystemService
>() {}

function errorCode(cause: unknown): string | undefined {
  if (typeof cause === 'string') {
    return cause.match(/^([A-Z]+):/)?.[1] ?? cause
  }
  if (typeof cause !== 'object' || cause === null) {
    return undefined
  }

  const code = 'code' in cause ? cause.code : undefined
  if (typeof code === 'string') {
    return code
  }

  const name = 'name' in cause ? cause.name : undefined
  if (typeof name === 'string' && name !== 'Error') {
    return name
  }

  const message = 'message' in cause ? cause.message : undefined
  return typeof message === 'string'
    ? message.match(/^([A-Z]+):/)?.[1]
    : undefined
}

function describeOperation(
  operation: FileSystemOperation,
  path: string,
  destination?: string
): string {
  const target = destination ? `${path} -> ${destination}` : path
  return `Unable to ${operation} ${target}`
}

export function fileSystemError(
  operation: FileSystemOperation,
  path: string,
  cause: unknown,
  destination?: string
): FileSystemError {
  const details: FileSystemErrorDetails = {
    operation,
    path,
    destination,
    cause,
    message: describeOperation(operation, path, destination),
  }

  switch (errorCode(cause)) {
    case 'ENOENT':
    case 'NotFoundError':
      return new FileNotFound(details)
    case 'EEXIST':
    case 'PathExistsError':
      return new FileAlreadyExists(details)
    case 'EACCES':
    case 'EPERM':
    case 'NotAllowedError':
    case 'SecurityError':
      return new FilePermissionDenied(details)
    case 'ENOTSUP':
    case 'EOPNOTSUPP':
    case 'NotSupportedError':
      return new FileOperationUnsupported(details)
    case undefined:
    default:
      return new FileIoFailure(details)
  }
}

function tryBacking<A>(
  operation: FileSystemOperation,
  path: string,
  attempt: () => A | PromiseLike<A>,
  destination?: string
): Effect.Effect<A, FileSystemError> {
  return Effect.tryPromise({
    try: async () => await attempt(),
    catch: (cause) => fileSystemError(operation, path, cause, destination),
  })
}

function toFileStat(stat: BackingFileStat): FileStat {
  return {
    kind:
      (stat.mode & fsZdsConstants.S_IFMT) === fsZdsConstants.S_IFLNK
        ? 'symlink'
        : (stat.mode & fsZdsConstants.S_IFMT) === fsZdsConstants.S_IFDIR
          ? 'directory'
          : 'file',
    device: stat.dev,
    inode: stat.ino,
    size: stat.size,
    accessedAt: stat.atimeMs,
    modifiedAt: stat.mtimeMs,
    changedAt: stat.ctimeMs,
    createdAt: stat.birthtimeMs,
  }
}

/**
 * Adapt an `fsZds` backing to the Effect capability.
 *
 * The adapter is intentionally the only module where Effect programs know
 * about the combined path/filesystem backing interface. `fsZds` remains
 * responsible for selecting the platform backing.
 */
export function makeFileSystem(backing: IZooDesignStudioFS): FileSystemService {
  const isSameEntry = backing.isSameEntry
  const stat = (path: string, options?: StatOptions) =>
    tryBacking('stat', path, () =>
      options ? backing.stat(path, options) : backing.stat(path)
    ).pipe(Effect.map(toFileStat))

  const exists = (path: string) =>
    stat(path).pipe(
      Effect.as(true),
      Effect.catchTag('FileNotFound', () => Effect.succeed(false))
    )

  const canReadWrite = (path: string) =>
    tryBacking('access', path, () =>
      backing.access(path, fsZdsConstants.R_OK | fsZdsConstants.W_OK)
    ).pipe(
      Effect.as(true),
      Effect.catchTag('FilePermissionDenied', () => Effect.succeed(false))
    )

  const readFile = (path: string, options?: ReadFileOptions) =>
    tryBacking('read-file', path, () => {
      if (!options) return backing.readFile(path)
      if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 0) {
        return Promise.reject('EINVAL')
      }
      return (
        backing.readFileBounded?.(path, options.maxBytes) ??
        Promise.reject('ENOTSUP')
      )
    })

  const makeDirectory = (path: string) =>
    tryBacking('create-directory', path, () =>
      backing.mkdir(path, { recursive: true })
    ).pipe(Effect.asVoid)

  const writeFile = (path: string, contents: OwnedFileContents) =>
    tryBacking('write-file', path, () =>
      backing.writeFile(path, contents)
    ).pipe(Effect.asVoid)

  const createFile = (path: string, contents: OwnedFileContents) =>
    tryBacking('create-file', path, () =>
      backing.writeFile(path, contents, { flag: 'wx' })
    ).pipe(Effect.asVoid)

  const service: FileSystemService = {
    ...(isSameEntry
      ? {
          isSameEntry: (source: string, destination: string) =>
            tryBacking(
              'stat',
              source,
              () => isSameEntry(source, destination),
              destination
            ),
        }
      : {}),
    stat,
    canReadWrite,
    exists,
    readFile,
    makeDirectory,
    readDirectory: (path) =>
      tryBacking('read-directory', path, () => backing.readdir(path)),
    copy: (source, destination, overwrite, excludePrivateProjectFiles) =>
      tryBacking(
        'copy',
        source,
        () =>
          backing.cp(source, destination, {
            recursive: true,
            ...(overwrite === undefined ? {} : { force: overwrite }),
            ...(excludePrivateProjectFiles && { excludePrivateProjectFiles }),
          }),
        destination
      ).pipe(Effect.asVoid),
    writeFile,
    createFile,
    remove: (path) =>
      tryBacking('remove', path, () =>
        backing.rm(path, { recursive: true })
      ).pipe(Effect.asVoid),
    rename: (source, destination) =>
      tryBacking(
        'rename',
        source,
        () => backing.rename(source, destination),
        destination
      ).pipe(Effect.asVoid),
  }

  return service
}

export const fileSystemLayer = (backing: IZooDesignStudioFS) =>
  Layer.succeed(FileSystem, makeFileSystem(backing))

export const stat = (path: string, options?: StatOptions) =>
  FileSystem.pipe(
    Effect.flatMap((fileSystem) => fileSystem.stat(path, options))
  )

export const canReadWrite = (path: string) =>
  FileSystem.pipe(Effect.flatMap((fileSystem) => fileSystem.canReadWrite(path)))

export const exists = (path: string) =>
  FileSystem.pipe(Effect.flatMap((fileSystem) => fileSystem.exists(path)))

export const readDirectory = (path: string) =>
  FileSystem.pipe(
    Effect.flatMap((fileSystem) => fileSystem.readDirectory(path))
  )

export const readFile = (path: string, options?: ReadFileOptions) =>
  FileSystem.pipe(
    Effect.flatMap((fileSystem) => fileSystem.readFile(path, options))
  )

export const copy = (
  source: string,
  destination: string,
  overwrite?: boolean
) =>
  FileSystem.pipe(
    Effect.flatMap((fileSystem) =>
      fileSystem.copy(source, destination, overwrite)
    )
  )

export const writeFile = (path: string, contents: Uint8Array) => {
  const bytes = ownFileContents(contents)
  return FileSystem.pipe(
    Effect.flatMap((fileSystem) => fileSystem.writeFile(path, bytes))
  )
}

export const createFile = (path: string, contents: Uint8Array) => {
  const bytes = ownFileContents(contents)
  return FileSystem.pipe(
    Effect.flatMap((fileSystem) => fileSystem.createFile(path, bytes))
  )
}

export const makeDirectory = (path: string) =>
  FileSystem.pipe(
    Effect.flatMap((fileSystem) => fileSystem.makeDirectory(path))
  )

export const remove = (path: string) =>
  FileSystem.pipe(Effect.flatMap((fileSystem) => fileSystem.remove(path)))

export const rename = (source: string, destination: string) =>
  FileSystem.pipe(
    Effect.flatMap((fileSystem) => fileSystem.rename(source, destination))
  )
