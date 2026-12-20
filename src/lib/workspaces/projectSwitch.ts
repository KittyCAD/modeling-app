import { getProjectShellBasePath } from '@src/lib/projectSession/next/routePaths'

/** A feature reports unsaved work, or an error if it cannot leave safely. */
export type ProjectSwitchCheck = () => boolean | string | Error

export function switchWarnings(checks: readonly ProjectSwitchCheck[]) {
  const messages = new Set<string>()
  for (const check of checks) {
    const result = check()
    if (result instanceof Error) return result
    if (result)
      messages.add(result === true ? 'You have unsaved work.' : result)
  }
  return [...messages]
}

export function changesProject(current: string, next: string) {
  const project = getProjectShellBasePath(next)
  return !!project && project !== getProjectShellBasePath(current)
}
