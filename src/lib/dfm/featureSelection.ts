export const dfmFeatureGroups = {
  Pocket: 'Pockets and recesses',
  Boss: 'Bosses',
  'Blind hole': 'Blind holes',
  'Through hole': 'Through holes',
  Opening: 'Openings',
  Wall: 'Walls',
  'Unclassified region': 'Unclassified regions',
} as const

export type DfmFeatureCategory = keyof typeof dfmFeatureGroups

export type DfmFeatureSelector =
  | { category: DfmFeatureCategory }
  | { ids: string[] }

export type DfmFeatureResult =
  | { status: 'opened' }
  | { status: 'selected'; ids: string[] }
  | { status: 'unavailable'; message: string }

export type DfmFeatureRequest = {
  selector?: DfmFeatureSelector
  isCurrent: () => boolean
  finish: (result: DfmFeatureResult) => void
}

export function dfmFeatureGroupLabel(category: string) {
  return dfmFeatureGroups[category as DfmFeatureCategory] ?? category
}
