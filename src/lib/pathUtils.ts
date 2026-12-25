/**
 * Use this for only web related paths not paths in OS or on disk
 * e.g. document.location.pathname
 * WARNING (lee): THIS IS TRULY FOR ALL WEB USES, EVEN IN ELECTRON RENDERER!
 * I got bit hard by this.
 */
export function webSafePathSplit(targetPath: string): string[] {
  // eslint-disable-next-line no-restricted-syntax
  return targetPath.split('/')
}

export function webSafeJoin(paths: string[]): string {
  // eslint-disable-next-line no-restricted-syntax
  return paths.join('/')
}

/** Serialized project paths use forward slashes on every platform.
 * Reject ambiguous segments before filesystem normalization can erase them.
 */
export function projectFilePathParts(path: string): string[] | undefined {
  if (/[:\\\0]/.test(path)) return undefined
  const parts = webSafePathSplit(path)
  if (parts.some((part) => !part || part === '.' || part === '..'))
    return undefined
  return parts
}
