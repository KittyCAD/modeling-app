import type { Project } from '@src/lib/project'

/**
 * Users should interact with projects by their title first,
 * which is a metadata field in their project.toml,
 * falling back to their directory in storage.
 */
export function getProjectDisplayName(
  project: Pick<Project, 'name' | 'title'>
) {
  return project.title?.trim() || project.name || 'project'
}

export function getProjectDirectoryOptions(
  projects: readonly Project[] | undefined,
  {
    defaultValue,
  }: {
    defaultValue?: string
  } = {}
) {
  return (
    projects?.map((project) => ({
      name: getProjectDisplayName(project),
      value: project.name,
      isCurrent: project.name === defaultValue,
    })) ?? []
  )
}

export function getProjectOptionNameFromDirectoryName({
  projects,
  directoryName,
}: {
  projects: readonly Project[] | undefined
  directoryName: string
}) {
  const project = projects?.find((folder) => folder.name === directoryName)
  return project ? getProjectDisplayName(project) : directoryName
}

type ProjectLabelEntry = { label: string; cloudId?: string }

/** Prefix ambiguous cloud titles so the distinction survives truncation. */
export function projectLabels(entries: readonly ProjectLabelEntry[]) {
  const ids = projectLabelIds(entries)
  return entries.map(({ label }, i) =>
    ids[i] ? `${ids[i]} · ${label}` : label
  )
}

export function projectLabelIds(entries: readonly ProjectLabelEntry[]) {
  const names = new Map<string, Set<string | undefined>>()
  const shortLabels = new Map<string, Set<string>>()
  const shortLabel = (id: string, name: string) => `${id.slice(-8)} · ${name}`
  for (const { label, cloudId } of entries) {
    const name = label.normalize()
    const ids = names.get(name) ?? new Set<string | undefined>()
    ids.add(cloudId)
    names.set(name, ids)
    if (!cloudId) continue
    const short = shortLabel(cloudId, name)
    const matches = shortLabels.get(short) ?? new Set<string>()
    matches.add(cloudId)
    shortLabels.set(short, matches)
  }
  return entries.map(({ label, cloudId }) => {
    const name = label.normalize()
    if (!cloudId || names.get(name)?.size === 1) return undefined
    const short = shortLabel(cloudId, name)
    if (!names.has(short) && shortLabels.get(short)?.size === 1)
      return cloudId.slice(-8)

    // A literal project title can look exactly like a generated label.
    let prefix = cloudId
    for (let i = 2; names.has(`${prefix} · ${name}`); i++)
      prefix = `${cloudId} (${i})`
    return prefix
  })
}
