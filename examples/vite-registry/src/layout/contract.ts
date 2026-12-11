import { facet } from '../core/architecture.ts'

export interface AreaType {
  readonly id: string
  readonly label: string
  readonly scope?: 'global'
  readonly mount: (host: HTMLElement) => void | (() => void)
}

export const areaTypes = facet((items: readonly AreaType[]): ReadonlyMap<string, AreaType> => {
  const types = new Map<string, AreaType>()
  for (const item of items) {
    if (types.has(item.id)) throw new Error(`Duplicate area type: ${item.id}`)
    types.set(item.id, item)
  }
  return types
})
