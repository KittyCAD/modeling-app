import type {
  PickerGroup,
  PickerOption,
} from '@src/lib/searchablePicker/SearchablePicker'

// Include both live Areas and their Home starters. The host supplies only compatible options.
const sections = {
  Universal: [
    'activity',
    'docs',
    'interface',
    'home.libraries',
    'cad',
    'zookeeper.recent',
    'home.welcome',
    'home.composer',
    'ttc',
  ],
  Design: [
    'factory.viewer',
    'home.viewer',
    'kcl.bodies',
    'editors.code',
    'home.code',
    'kcl.debug',
    'drawings.sheet',
    'kcl.feature-tree',
    'home.feature-tree',
    'javascript-page',
    'kcl.logs',
    'markdown.preview',
    'kcl.modeling',
    'kcl.named-views',
    'home.named-views',
    'files',
    'factory.files',
    'home.files',
    'kcl.variables',
  ],
  Manufacture: [
    'manufacturing',
    'factory.projects',
    'factory.job-list',
    'factory.part',
    'factory.jobs',
  ],
  Interface: [
    'api.analytics',
    'api.playground',
    'api.tokens',
    'api.usage',
    'api.integrations',
  ],
  Account: ['account.profile', 'account.billing'],
}

// Retired shortcuts can still appear in older layouts.
const hiddenAreaTypes = new Set([
  'analysis',
  'home.analysis',
  'factory.make',
  'home.manufacture',
  'assembly-guide',
  'assembly-guide.start',
  'assembly-instructions',
  'assembly-instructions.guide',
])

export function showInAreaPicker({ id }: PickerOption) {
  return !hiddenAreaTypes.has(id)
}

export function areaPickerGroups(
  options: readonly PickerOption[]
): PickerGroup[] {
  const remaining = new Map(options.map((option) => [option.id, option]))
  const groups: PickerGroup[] = []
  for (const [label, ids] of Object.entries(sections)) {
    const items: PickerOption[] = []
    for (const id of ids) {
      const option = remaining.get(id)
      if (!option) continue
      items.push(option)
      remaining.delete(id)
    }
    if (items.length) groups.push({ label, options: items })
  }
  if (remaining.size)
    groups.push({ label: 'Other', options: [...remaining.values()] })
  return groups
}
