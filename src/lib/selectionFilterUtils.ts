import type { EntityType } from '@kittycad/lib'
import type { Signal } from '@preact/signals-core'
import { reportRejection } from '@src/lib/trap'
import { uuidv4 } from '@src/lib/utils'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'

export const defaultSelectionFilter: EntityType[] = [
  'face',
  'edge',
  'solid2d',
  'curve',
  'object',
  'path',
  'region',
]

/** Local picking and streamed picking must use the same filter for this view. */
export interface SelectionFilterTarget {
  selectionFilter: Signal<EntityType[]>
  engineCommandManager: Pick<ConnectionManager, 'sendSceneCommand'>
}

export function setSelectionFilter(
  target: SelectionFilterTarget,
  filter: EntityType[] = defaultSelectionFilter
) {
  target.selectionFilter.value = filter
  target.engineCommandManager
    .sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: uuidv4(),
      cmd: { type: 'set_selection_filter', filter },
    })
    .catch(reportRejection)
}
