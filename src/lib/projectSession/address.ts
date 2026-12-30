/** A project can be opened before its files are mounted. Only local addresses identify a directory. */
export type ProjectAddress = LocalProjectAddress | CloudProjectAddress
export type LocalProjectAddress = { type: 'local'; path: string }
export type CloudProjectAddress = { type: 'cloud'; projectId: string }

/** A cloud revision and the working copy can be open at the same time. */
export type ProjectSource =
  | LocalProjectAddress
  | (CloudProjectAddress & { versionId?: string })

/** A project can be selected without opening an editor, even if it has an entrypoint. */
export type ProjectTarget =
  | { kind: 'project' }
  | {
      kind: 'entrypoint'
      preferredFile?: string
      retainedFile?: () => string | undefined
    }
  | { kind: 'file'; path: string }
