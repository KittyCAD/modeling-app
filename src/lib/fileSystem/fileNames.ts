/** Naming parts used to place a uniqueness suffix before the full extension. */
export interface FileNameParts {
  readonly stem: string
  readonly extension: string
  /** Optional stem for collisions, e.g. "part" when importing "part-2.kcl". */
  readonly numberedStem?: string
}

/** Build the preferred filename or its numbered collision variant. */
export function fileNameCandidate(name: FileNameParts, suffix: number): string {
  if (suffix === 0) return name.stem + name.extension
  return `${name.numberedStem ?? name.stem}-${suffix}${name.extension}`
}

/** Windows reserves device names for files and directories, even with extensions. */
export function isReservedWindowsDeviceName(name: string): boolean {
  return /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i.test(name)
}
