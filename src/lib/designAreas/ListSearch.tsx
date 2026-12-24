import type { Ref } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import styles from './DesignAreas.module.css'

export function ListSearch({
  label,
  query,
  projectSearchRef,
  placeholder = 'Search…',
  onChange,
}: {
  label: string
  query: string
  placeholder?: string
  projectSearchRef?: Ref<HTMLInputElement>
  onChange: (value: string) => void
}) {
  return (
    <div className={`${styles.listSearch} relative min-w-0 flex-1`}>
      <CustomIcon
        name="search"
        aria-hidden="true"
        className="pointer-events-none absolute left-1.5 top-1 w-5 text-2"
      />
      <input
        type="search"
        ref={projectSearchRef}
        data-project-search={projectSearchRef ? '' : undefined}
        aria-label={label}
        placeholder={placeholder}
        className="h-7 w-full text-ellipsis rounded-md bg-2 pl-7 pr-2 text-sm text-default placeholder:text-2"
        value={query}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && query) {
            event.preventDefault()
            event.stopPropagation()
            onChange('')
          }
        }}
      />
    </div>
  )
}
