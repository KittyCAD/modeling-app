import type { Command } from '@src/lib/commandTypes'
import { getActorNextEvents } from '@src/lib/utils'
export function disabled(option: Command) {
  return !!(
    option.disabled ||
    ('machineActor' in option &&
      option.machineActor !== undefined &&
      (!getActorNextEvents(option.machineActor.getSnapshot()).includes(
        option.name
      ) ||
        !option.machineActor.getSnapshot().can({ type: option.name })))
  )
}
