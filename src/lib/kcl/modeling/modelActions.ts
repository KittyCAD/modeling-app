import type { Command } from '@src/lib/commandTypes'
import { EXPORT_MODEL_ICON, EXPORT_MODEL_LABEL } from '@src/lib/constants'

export const modelActions = ['Export', 'Make'] as const
export type ModelAction = (typeof modelActions)[number]

export const modelActionMetadata = {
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

export interface ModelingActionTarget {
  canRun: (action: ModelAction) => boolean
  prepare: (action: ModelAction) => Command | undefined
}
