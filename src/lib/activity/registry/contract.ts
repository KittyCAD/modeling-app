import { Facet } from 'plankton'
import { createElement, type ComponentType, type ReactNode } from 'react'
import { signal } from '@preact/signals-core'

/** A feature pairs a fact with its presentation before sharing it with other surfaces. */
export interface ActivityItem {
  readonly id: string
  readonly summary: string
  readonly scope?: object
  readonly present: () => ReactNode
}
export function activityType<Props extends object>(
  kind: string,
  View: ComponentType<Props>
) {
  return (
    id: string,
    summary: string,
    props: Props,
    scope?: object
  ): ActivityItem => ({
    id: kind + ':' + id,
    summary,
    scope,
    present: () => createElement(View, props),
  })
}

export const liveActivitiesFacet = new Facet<
  readonly ActivityItem[],
  readonly ActivityItem[]
>('activity.live', (entries) => entries.flat())

/** The owner ends an interaction even if all its presentations have unmounted. */
export function liveActivities() {
  const entries = signal<readonly ActivityItem[]>([])
  function publish(item: ActivityItem, lifetime: AbortSignal) {
    if (lifetime.aborted) return
    lifetime.addEventListener(
      'abort',
      () => {
        entries.value = entries.peek().filter((entry) => entry !== item)
      },
      { once: true }
    )
    entries.value = [item, ...entries.peek()]
  }
  return { publish, items: () => entries.value }
}
