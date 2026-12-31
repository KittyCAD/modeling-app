import { service } from 'plankton'
import type { createMiniHistory } from '@src/lib/localModeling/history'

export const miniHistoryService = service<ReturnType<typeof createMiniHistory>>(
  'local-modeling.history'
)
