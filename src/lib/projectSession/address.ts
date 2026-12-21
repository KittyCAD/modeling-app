/** A project can be opened before its files are mounted. Only local addresses identify a directory. */
export type ProjectAddress = LocalProjectAddress | CloudProjectAddress
export type LocalProjectAddress = { type: 'local'; path: string }
export type CloudProjectAddress = { type: 'cloud'; projectId: string }
