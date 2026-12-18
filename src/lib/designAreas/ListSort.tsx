import { useRef, useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { getSortFunction } from '@src/lib/sorting'

export function useListSort<T extends { name: string; modified?: number }>(
  items: readonly T[],
  jobNumber?: (item: T) => number
) {
  const [sort, setSort] = useState('recent')
  const [reversed, setReversed] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  const compare =
    sort === 'job' && jobNumber
      ? (a: T, b: T) => jobNumber(b) - jobNumber(a)
      : getSortFunction<T>(sort === 'name' ? 'name:desc' : 'modified:desc')
  const sorted = items.toSorted(compare)
  if (reversed) sorted.reverse()
  function resetScroll() {
    if (list.current) list.current.scrollTop = 0
  }
  const controls = (
    <ListSortControls
      sort={sort}
      reversed={reversed}
      includeJob={!!jobNumber}
      onChange={(next, reverse) => {
        setSort(next)
        setReversed(reverse)
        resetScroll()
      }}
    />
  )
  return { list, sorted, controls, resetScroll }
}

export function ListSortControls({
  sort,
  reversed,
  includeJob,
  onChange,
}: {
  sort: string
  reversed: boolean
  includeJob?: boolean
  onChange: (sort: string, reversed: boolean) => void
}) {
  const ascending = (sort === 'name') !== reversed
  const action = ascending ? 'Sort descending' : 'Sort ascending'
  return (
    <div className="flex min-w-0 items-center">
      <ActionButton
        Element="button"
        type="button"
        variant="ghost"
        size="sm"
        iconOnly
        aria-label={action}
        title={action}
        onClick={() => {
          onChange(sort, !reversed)
        }}
      >
        <CustomIcon
          aria-hidden="true"
          name={ascending ? 'arrowUp' : 'arrowDown'}
        />
      </ActionButton>
      <select
        aria-label="Sort by"
        className="min-w-0 cursor-pointer h-7 rounded !bg-transparent px-1 text-xs font-medium text-default hover:!bg-2"
        value={sort}
        onChange={(event) => {
          onChange(event.target.value, false)
        }}
      >
        <option value="recent">Recent</option>
        <option value="name">Alphabetical</option>
        {includeJob && <option value="job">Job #</option>}
      </select>
    </div>
  )
}
