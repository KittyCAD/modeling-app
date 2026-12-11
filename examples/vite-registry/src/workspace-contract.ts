import { contract, facet } from './architecture.ts'

interface OrderedItem {
  readonly id: string
  readonly label: string
  readonly order?: number
}

export interface HeaderItem extends OrderedItem {
  readonly appearance?: 'brand'
  readonly action?: 'toggle-demo'
}

export interface StatusItem extends OrderedItem {
  readonly appearance?: 'active'
}

function ordered<Item extends OrderedItem>(items: readonly Item[]): readonly Item[] {
  const ids = new Set<string>()
  for (const item of items) {
    if (ids.has(item.id)) throw new Error(`Duplicate workspace item: ${item.id}`)
    ids.add(item.id)
  }
  return [...items].sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
}

export const workspace = contract({
  header: facet(ordered<HeaderItem>),
  status: facet(ordered<StatusItem>),
})
