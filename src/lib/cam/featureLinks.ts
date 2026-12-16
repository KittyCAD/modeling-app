import type { CamDfmReview, CamFaceLink } from '@src/lib/cam/types'

export const camFaceLinkLabels = {
  'depth-target': 'Depth target',
  'drill-wall': 'Drill wall',
  'pocket-overlap': 'Pocket overlap',
} as const

export function camPocketFloorIds(review: CamDfmReview) {
  return [
    ...new Set(
      review.features.flatMap((feature) =>
        feature.category === 'Pocket' ? (feature.targetFaceIds ?? []) : []
      )
    ),
  ]
}

export function linkTargetsToDfm(
  targets: CamFaceLink[],
  review: CamDfmReview | null
) {
  return targets.map((target) => ({
    ...target,
    ids:
      review?.features
        .filter((feature) =>
          feature.targetFaceIds?.includes(target.faceId ?? '')
        )
        .map(({ id }) => id) ?? [],
  }))
}
