import { useEffect, useRef } from 'react'

import { CustomIcon } from '@src/components/CustomIcon'
import type {
  ProjectImportLocation,
  ProjectImportSource,
} from '@src/lib/homeProjects/importProject'

export function ProjectImportSourceList({
  location,
  onSelect,
}: {
  location: ProjectImportLocation
  onSelect: (source: ProjectImportSource) => void
}) {
  const listRef = useRef<HTMLUListElement>(null)
  useEffect(() => {
    listRef.current?.focus()
  }, [location])

  return (
    <fieldset className="mx-4 min-w-0 rounded-sm border b-4">
      <legend className="max-w-full truncate px-2 text-sm">
        {location.folder.name}
      </legend>
      <ul
        ref={listRef}
        tabIndex={-1}
        aria-label={`Project sources in ${location.folder.name}`}
        className="max-h-48 overflow-y-auto p-1"
      >
        {[location.folder, ...location.entries].map((source, index) => (
          <li key={index === 0 ? 'location' : `${source.kind}/${source.name}`}>
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-sm hover:bg-3 focus-visible:bg-3"
              onClick={() => onSelect(source)}
            >
              <CustomIcon
                aria-hidden="true"
                className="h-4 w-4 shrink-0"
                name={source.kind === 'zip' ? 'file' : 'folder'}
              />
              <span className="truncate">
                {index === 0 ? 'Use this folder' : source.name}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </fieldset>
  )
}
