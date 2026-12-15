import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { isZooKeeperEditingLocked } from '@src/lib/zookeeper/zookeeperPromptState'

export function useProjectEditingLocked() {
  useSignals()
  return isZooKeeperEditingLocked(useApp().projectSignal.value?.path)
}
