import Fuse from 'fuse.js'

export type SearchableProject = {
  name?: string
  title?: string
}

export function createProjectSearch<T extends SearchableProject>(
  projects: readonly T[]
) {
  return new Fuse(projects, {
    keys: [
      { name: 'title', weight: 0.8 },
      { name: 'name', weight: 0.2 },
    ],
    includeScore: true,
  })
}
