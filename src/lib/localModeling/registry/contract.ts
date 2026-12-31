import type { LocalModelingModel } from '@src/lib/localModeling/model'
import { service } from 'plankton'

export const miniModelService = service<LocalModelingModel>(
  'local-modeling.model'
)
