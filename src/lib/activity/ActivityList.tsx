import { Suspense } from 'react'
import type { ActivityItem } from '@src/lib/activity/registry/contract'
export function ActivityList({ items }: { items: readonly ActivityItem[] }) {
  return (
    <>
      {items.map((item) => (
        <Suspense key={item.id} fallback={item.summary}>
          {item.present()}
        </Suspense>
      ))}
    </>
  )
}
