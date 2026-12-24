// Workspace automation permissions belong to the signed-in account, independently
// of whether personal instructions are enabled or stored on disk.
const proactiveKey = (id: string) =>
  `zds.zookeeper.user.${id}.proactiveWorkspaces`

export function proactiveWorkspaceChanges(
  accountId: string | undefined
): boolean {
  if (!accountId) return false
  try {
    return localStorage.getItem(proactiveKey(accountId)) !== 'false'
  } catch {
    return false
  }
}

export function setProactiveWorkspaceChanges(
  accountId: string,
  enabled: boolean
) {
  try {
    localStorage.setItem(proactiveKey(accountId), String(enabled))
  } catch {
    return new Error('Could not save Workspace preferences.')
  }
}
