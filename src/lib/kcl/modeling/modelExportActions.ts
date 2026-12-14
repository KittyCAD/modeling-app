import type { Command } from '@src/lib/commandTypes'
import { EXPORT_MODEL_ICON, EXPORT_MODEL_LABEL } from '@src/lib/constants'

export const modelExportActions = ['Export', 'Make'] as const
export type ModelExportAction = (typeof modelExportActions)[number]

export const modelExportActionMetadata = {
  Export: {
    displayName: EXPORT_MODEL_LABEL,
    description: 'Export the current model.',
    icon: EXPORT_MODEL_ICON,
  },
  Make: {
    displayName: 'Make',
    description:
      'Export the current part and send to a 3D printer on the network.',
    icon: 'printer3d',
  },
} as const

export interface ModelExportTarget {
  disabledReason: (action: ModelExportAction) => string | undefined
  prepare: (action: ModelExportAction) => Command | undefined
}
