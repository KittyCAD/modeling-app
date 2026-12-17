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
  const ascending = (sort === 'name') !== reversed
  const action = ascending ? 'Sort descending' : 'Sort ascending'
  function resetScroll() {
    if (list.current) list.current.scrollTop = 0
  }
  const controls = (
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
          setReversed(!reversed)
          resetScroll()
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
          setSort(event.target.value)
          setReversed(false)
          resetScroll()
        }}
      >
        <option value="recent">Recent</option>
        <option value="name">Alphabetical</option>
        {jobNumber && <option value="job">Job #</option>}
      </select>
    </div>
  )
  return { list, sorted, controls, resetScroll }
}
