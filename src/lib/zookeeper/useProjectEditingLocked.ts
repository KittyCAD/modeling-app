import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { getUserEditAvailability } from '@src/lib/zookeeper/projectEditAvailability'
import { isZooKeeperEditingLocked } from '@src/lib/zookeeper/zookeeperPromptState'

export function useProjectEditingLocked() {
  useSignals()
  return isZooKeeperEditingLocked(useApp().projectSignal.value?.path)
}

export function useProjectEditorReadOnly() {
  useSignals()
  const { projectSignal, projectSession } = useApp()
  const path = projectSignal.value?.path
  if (!path) return false
  return !getUserEditAvailability(
    projectSession.storageFor(path).writeAvailability.value,
    path
  ).writable
}
