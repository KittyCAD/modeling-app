import { COMPARISON_BLOCK_COUNT, median } from '@e2e/performance/comparison'
import type { ComparisonSessionIdentity } from '@e2e/performance/comparison'
import { isRecord } from '@src/lib/utils'

export const journeys = ['open', 'reload', 'switch'] as const
export type Journey = (typeof journeys)[number]

const projectMilestones = [
  'tabMs',
  'contentMs',
  'connectedMs',
  'executionStartMs',
  'executionDoneMs',
  'toolbarMs',
  'modelMs',
] as const
const milestones = ['wasmStartMs', 'wasmReadyMs', ...projectMilestones] as const

/** All milestones share one origin. WASM times can precede a warm click. */
export type NavigationTiming = { journey: Journey } & Record<
  (typeof milestones)[number],
  number
>

function isTiming(value: unknown, journey: Journey): value is NavigationTiming {
  return (
    isRecord(value) &&
    value.journey === journey &&
    value.interrupted === undefined &&
    milestones.every((key) => {
      const time = value[key]
      if (typeof time !== 'number' || !Number.isFinite(time)) return false
      return (key === 'wasmStartMs' || key === 'wasmReadyMs') &&
        journey !== 'reload'
        ? time <= 0
        : time >= 0
    })
  )
}

export function parseNavigation(
  raw: string | null,
  journey: Journey
): NavigationTiming | null {
  if (!raw || raw.length > 4096) return null
  try {
    const timing: unknown = JSON.parse(raw)
    if (
      !isTiming(timing, journey) ||
      timing.wasmStartMs > timing.wasmReadyMs ||
      timing.wasmReadyMs > timing.executionStartMs ||
      timing.executionStartMs > timing.executionDoneMs ||
      timing.executionDoneMs > timing.modelMs
    )
      return null
    return timing
  } catch {
    return null
  }
}

function measurements(times: NavigationTiming) {
  return {
    ...times,
    contentMinusWasmReadyMs: times.contentMs - times.wasmReadyMs,
    contentMinusExecutionStartMs: times.contentMs - times.executionStartMs,
    contentMinusExecutionDoneMs: times.contentMs - times.executionDoneMs,
  }
}

/** Compare like journeys in the same block. A missing side cannot shift later pairs. */
export function summarizeNavigation(
  captures: readonly {
    comparison: ComparisonSessionIdentity | null
    navigation: NavigationTiming[]
  }[]
) {
  return journeys.flatMap((journey) => {
    type Measurements = ReturnType<typeof measurements>
    const pairs: { base: Measurements; candidate: Measurements }[] = []
    for (let block = 0; block < COMPARISON_BLOCK_COUNT; block++) {
      const lookup = (variant: 'base' | 'candidate') =>
        captures
          .find(
            ({ comparison }) =>
              comparison?.context === 'modeling' &&
              comparison.block === block &&
              comparison.variant === variant
          )
          ?.navigation.find((row) => row.journey === journey)
      const base = lookup('base')
      const candidate = lookup('candidate')
      if (base && candidate)
        pairs.push({
          base: measurements(base),
          candidate: measurements(candidate),
        })
    }
    const metrics = [
      ...(journey === 'reload' ? milestones : projectMilestones),
      ...(journey === 'reload' ? ['contentMinusWasmReadyMs' as const] : []),
      'contentMinusExecutionStartMs',
      'contentMinusExecutionDoneMs',
    ] as const
    return metrics.map((metric) => ({
      journey,
      metric,
      completePairs: pairs.length,
      baseMedianMs: pairs.length
        ? median(pairs.map((pair) => pair.base[metric]))
        : null,
      candidateMedianMs: pairs.length
        ? median(pairs.map((pair) => pair.candidate[metric]))
        : null,
      medianDeltaMs: pairs.length
        ? median(
            pairs.map((pair) => pair.candidate[metric] - pair.base[metric])
          )
        : null,
    }))
  })
}
