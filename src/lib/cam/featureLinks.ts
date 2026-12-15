import type { CamDfmReview, CamFaceLink } from '@src/lib/cam/types'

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
