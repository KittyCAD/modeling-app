import type { Profile } from '@src/lib/printing/orca'
import type { Settings } from '@src/lib/printing/slicing'
import { isArray } from '@src/lib/utils'

export const materials = {
  pla: {
    label: 'Bambu PLA Basic',
    source: 'x1c',
    type: 'PLA',
    color: '#FAFAFA',
  },
  petg: {
    label: 'Bambu PETG HF',
    source: 'p1s',
    type: 'PETG',
    color: '#4499CC',
  },
} as const

// The two included native projects contain full machine, process and
// filament presets. Only transfer filament properties between printers.
// Leave all machine macros, machine limits and the selected process intact.
const thermalSettings = [
  'additional_cooling_fan_speed',
  'close_additional_fan_first_x_layers',
  'close_fan_the_first_x_layers',
  'fan_cooling_layer_time',
  'fan_max_speed',
  'fan_min_speed',
  'overhang_fan_threshold',
  'slow_down_layer_time',
  'temperature_vitrification',
  'nozzle_temperature',
  'nozzle_temperature_initial_layer',
  'nozzle_temperature_range_high',
  'nozzle_temperature_range_low',
  ...['cool', 'eng', 'hot', 'supertack', 'textured'].flatMap((plate) => [
    plate + '_plate_temp',
    plate + '_plate_temp_initial_layer',
  ]),
]

export function withFilament(
  machine: Profile,
  spool: Profile,
  { printer, material }: Settings
): Profile | Error {
  const choice = materials[material]
  if (
    !choice ||
    !isArray(spool.filament_type) ||
    spool.filament_type[0] !== choice.type ||
    !isArray(machine.inherits_group) ||
    machine.inherits_group.length !== 3
  )
    return new Error(
      'Could not verify the filament profile. Reload Studio and try again.'
    )
  if (choice.source === printer) return machine
  const profile = { ...machine }
  for (const key of Object.keys(spool)) {
    if (key.startsWith('filament_') || thermalSettings.includes(key))
      profile[key] = spool[key]
  }
  // OrcaSlicer v2.5.4, resources/profiles/BBL/filament. The 0.4 mm P1S
  // PLA Basic preset (GFSA00_34) has three different overrides from X1C.
  // The PETG HF pair (GFSG02_00, GFSG02_36) uses identical process values.
  if (printer === 'p1s' && material === 'pla') {
    profile.filament_flow_ratio = ['0.98', '0.985']
    profile.filament_retraction_speed = ['nil', '50']
    profile.filament_deretraction_speed = ['nil', '50']
  }
  profile.inherits_group = [
    machine.inherits_group[0],
    choice.label + (printer === 'p1s' ? ' @BBL P1S 0.4 nozzle' : ' @BBL X1C'),
    machine.inherits_group[2],
  ]
  return profile
}
