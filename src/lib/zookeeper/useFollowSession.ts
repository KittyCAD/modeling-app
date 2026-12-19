import { useApp } from '@src/lib/boot'
import { zookeeperFollowService } from '@src/lib/zookeeper/registry/contract'

export function useFollowSession() {
  const { registry } = useApp()
  const service = registry.observe(zookeeperFollowService).value
  return service.kind === 'ready' ? service.value.current.value : undefined
}

export function useIsFollowingZooKeeper() {
  const follow = useFollowSession()
  return follow?.running.value === true && follow.following.value
}
