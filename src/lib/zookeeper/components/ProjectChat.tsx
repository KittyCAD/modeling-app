import { lazy, type ComponentProps } from 'react'
import type * as ProjectZookeeper from '@src/lib/zookeeper/components/ProjectZookeeper'

const load = () => import('@src/lib/zookeeper/components/ProjectZookeeper')
const Connection = lazy(async () => ({
  default: (await load()).ProjectZookeeperConnection,
}))
const Area = lazy(async () => ({
  default: (await load()).ProjectZookeeperArea,
}))

// A first send from Home needs both components on the first project paint.
// Other routes can still load them lazily under their own Suspense boundaries.
let prepared: typeof ProjectZookeeper | undefined
export async function loadProjectChat() {
  prepared = await load()
}

export function ProjectChatConnection(
  props: ComponentProps<typeof ProjectZookeeper.ProjectZookeeperConnection>
) {
  const Component = prepared?.ProjectZookeeperConnection ?? Connection
  return <Component {...props} />
}

export function ProjectChatArea() {
  const Component = prepared?.ProjectZookeeperArea ?? Area
  return <Component />
}
