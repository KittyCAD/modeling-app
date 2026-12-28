import { CustomIcon } from '@src/components/CustomIcon'
import { noAutofillInputProps } from '@src/lib/autofill'
import { useProjectSearchFocus } from '@src/lib/homeProjects/useProjectSearchFocus'
import Fuse from 'fuse.js'
import { useMemo } from 'react'

type SearchableProject = {
  name?: string
  title?: string
}

export function useProjectSearch<T extends SearchableProject>(
  projects: T[] | undefined,
  query: string
) {
  const currentProjects = projects ?? []
  const searchableProjects =
    query.length === 0
      ? undefined
      : currentProjects.map(({ name, title }) => ({
          name,
          title,
        }))
  const searchKey = searchableProjects && JSON.stringify(searchableProjects)
  // biome-ignore lint/correctness/useExhaustiveDependencies: searchKey contains the ordered fields Fuse indexes, excluding metadata-only changes.
  const fuse = useMemo(
    () =>
      searchableProjects &&
      new Fuse(searchableProjects, {
        keys: [
          { name: 'title', weight: 0.8 },
          { name: 'name', weight: 0.2 },
        ],
        includeScore: true,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- searchKey contains the ordered fields Fuse indexes.
    [searchKey]
  )
  const matchingIndices = useMemo(
    () => (!fuse ? [] : fuse.search(query).map((result) => result.refIndex)),
    [fuse, query]
  )
  // Matching depends on text; cards and sorting need the current metadata.
  const searchResults =
    query.length === 0
      ? currentProjects
      : matchingIndices.map((index) => currentProjects[index])

  return searchResults
}

export function ProjectSearchBar({
  query,
  setQuery,
  keybinding,
}: {
  query?: string
  setQuery: (query: string) => void
  keybinding?: string
}) {
  const inputRef = useProjectSearchFocus()
  return (
    <div className="relative min-w-0 flex-1 basis-20">
      <div className="studio-field flex h-7 items-center gap-1.5 px-1.5">
        <CustomIcon name="search" className="h-5 w-5 shrink-0 text-2" />
        <input
          {...noAutofillInputProps}
          ref={inputRef}
          data-project-search=""
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="w-full min-w-0 text-ellipsis bg-transparent text-sm text-default placeholder:text-2 focus:outline-none selection:bg-primary/20 dark:selection:bg-primary/40"
          placeholder={
            keybinding ? `Search projects (${keybinding})` : 'Search projects'
          }
        />
      </div>
    </div>
  )
}
