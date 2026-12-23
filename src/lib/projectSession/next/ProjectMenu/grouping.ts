/** Contributions describe an action's purpose; the view separates the nonempty groups in this order. */
const projectMenuGroups = [
  'settings',
  'project',
  'files',
  'navigation',
] as const
export type ProjectMenuGroup = (typeof projectMenuGroups)[number]

/** Item order is preserved within each group, including order supplied by a registry facet. */
export function groupProjectMenuItems<T extends { group: ProjectMenuGroup }>(
  items: readonly T[]
): T[][] {
  return projectMenuGroups
    .map((group) => items.filter((item) => item.group === group))
    .filter((group) => group.length > 0)
}
