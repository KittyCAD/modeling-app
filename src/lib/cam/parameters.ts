import { isRecord } from '@src/lib/utils'

export const camParameterDefinitions = {
  mill_feed_mm_min: { env: 'MILL_FEED', label: 'Milling feed', unit: 'mm/min' },
  mill_plunge_mm_min: {
    env: 'MILL_PLUNGE',
    label: 'Plunge feed',
    unit: 'mm/min',
  },
  mill_spindle_rpm: { env: 'MILL_RPM', label: 'Milling spindle', unit: 'rpm' },
  drill_feed_mm_min: {
    env: 'DRILL_FEED',
    label: 'Drilling feed',
    unit: 'mm/min',
  },
  drill_spindle_rpm: {
    env: 'DRILL_RPM',
    label: 'Drilling spindle',
    unit: 'rpm',
  },
  drill_peck_mm: {
    env: 'DRILL_PECK_MM',
    label: 'Drill peck depth',
    unit: 'mm',
  },
  cutter_diameter_mm: {
    env: 'FINISH_DIAMETER_MM',
    label: 'Cutter diameter',
    unit: 'mm',
  },
  rough_stepdown_mm: {
    env: 'ROUGH_STEPDOWN_MM',
    label: 'Roughing stepdown',
    unit: 'mm',
  },
  finish_stepdown_mm: {
    env: 'FINISH_STEPDOWN_MM',
    label: 'Finishing stepdown',
    unit: 'mm',
  },
  rough_stepover_percent: {
    env: 'ROUGH_STEPOVER_PERCENT',
    label: 'Roughing stepover',
    unit: '%',
  },
  finish_stepover_percent: {
    env: 'FINISH_STEPOVER_PERCENT',
    label: 'Finishing stepover',
    unit: '%',
  },
} as const

export type CamParameter = keyof typeof camParameterDefinitions
export type CamParameters = Partial<Record<CamParameter, number>>

export function parseCamParameters(
  input: unknown
): CamParameters | Error | undefined {
  if (input === undefined) return
  if (!isRecord(input))
    return new Error('CAM parameters must be a set of named numbers.')
  const parameters: CamParameters = {}
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(camParameterDefinitions, key))
      return new Error('Unknown CAM parameter.')
    const name = key as CamParameter
    const { label, unit } = camParameterDefinitions[name]
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value <= 0 ||
      (unit === '%' && (!Number.isInteger(value) || value > 100))
    ) {
      return new Error(
        unit === '%'
          ? `${label} must be a whole percent between 1 and 100.`
          : `${label} must be a positive number in ${unit}.`
      )
    }
    parameters[name] = value
  }
  return parameters
}

export function describeCamParameters(parameters: CamParameters): string[] {
  return (Object.keys(parameters) as CamParameter[]).map((key) => {
    const { label, unit } = camParameterDefinitions[key]
    return `${label} ${parameters[key]}${unit === '%' ? '' : ' '}${unit}`
  })
}
