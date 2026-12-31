import type { createMiniHistory } from '@src/lib/localModeling/history'
import type { LocalModelingModel } from '@src/lib/localModeling/model'
import { service } from 'plankton'

export const miniModelService = service<LocalModelingModel>(
  'local-modeling.model'
)

export const miniHistoryService = service<ReturnType<typeof createMiniHistory>>(
  'local-modeling.history'
)
