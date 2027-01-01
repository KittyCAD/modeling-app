import { arch, cpus, platform, release, totalmem } from 'node:os'
import type { ElectronZoo } from '@e2e/playwright/fixtures/fixtureSetup'
import type { Page, TestInfo } from '@playwright/test'
import { expect } from '@playwright/test'
import { reportInteractions } from '@src/lib/interactionPerformance/report'
import type { InteractionReport } from '@src/lib/interactionPerformance/report'
import type { ComparisonSessionIdentity } from '@e2e/performance/comparison'

const POLL_INTERVAL_MS = 10
const EVENT_TIMING_REPORTING_WINDOW_MS = 1000

export async function startCapture(page: Page) {
  await page.evaluate(() => {
    const recorder = window.app.interactionPerformance
    if (!recorder) {
      throw new Error('Build the app with VITE_INTERACTION_PERFORMANCE=1.')
    }
    return recorder.start()
  })
}

export function readCapture() {
  const recorder = window.app.interactionPerformance
  if (!recorder) {
    throw new Error('Build the app with VITE_INTERACTION_PERFORMANCE=1.')
  }
  return recorder.snapshot()
}

export async function waitForSample(page: Page, id: string, count: number) {
  await page.waitForFunction(
    ({ id, count }) =>
      window.app.interactionPerformance
        ?.snapshot()
        .samples.filter(
          (sample) => sample.id === id && sample.status === 'complete'
        ).length === count,
    { id, count },
    { timeout: 10_000, polling: POLL_INTERVAL_MS }
  )
}

export async function finishCapture(
  page: Page,
  testInfo: TestInfo,
  scenario: string,
  expected: Readonly<Record<string, number>>,
  tronApp: ElectronZoo | undefined,
  comparison?: Readonly<ComparisonSessionIdentity>
): Promise<InteractionReport> {
  const [snapshot, frames] = await page.evaluate(async (reportingWindowMs) => {
    const recorder = window.app.interactionPerformance
    if (!recorder) {
      throw new Error('Build the app with VITE_INTERACTION_PERFORMANCE=1.')
    }
    // GPU presentation feedback can arrive after the final DOM outcome. Keep
    // collecting without changing completed durations or exercising more inputs.
    await new Promise((resolve) => setTimeout(resolve, reportingWindowMs))
    const snapshot = recorder.stop()
    const frames = performance
      .getEntriesByType('long-animation-frame')
      .map(({ startTime, duration }) => ({ startTime, duration }))
    return [snapshot, frames] as const
  }, EVENT_TIMING_REPORTING_WINDOW_MS)
  const report = reportInteractions(snapshot, expected)
  if (!tronApp) throw new Error('Interaction measurements require Electron.')
  const runtime = await tronApp.electron.evaluate(async ({ app }) => ({
    browser: process.versions.chrome,
    electron: process.versions.electron,
    gpu: await app.getGPUInfo('basic'),
    gpuFeatures: app.getGPUFeatureStatus(),
  }))
  const metadata = {
    scenario,
    comparison,
    calibrationFault: process.env.INTERACTION_CALIBRATION_FAULT ?? 'none',
    repeatIndex: testInfo.repeatEachIndex,
    commit: process.env.GITHUB_SHA ?? null,
    runId: process.env.GITHUB_RUN_ID ?? null,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
    runner: process.env.RUNNER_NAME ?? 'local',
    platform: platform(),
    architecture: arch(),
    osRelease: release(),
    cpu: cpus()[0]?.model ?? null,
    logicalCpus: cpus().length,
    memoryBytes: totalmem(),
    node: process.version,
    ...runtime,
    longAnimationFrames: frames,
    viewport: page.viewportSize(),
    motion: 'no-preference',
    timing: 'pointerdown-to-outcome-observed-after-render',
    eventTimingReportingWindowMs: EVENT_TIMING_REPORTING_WINDOW_MS,
  }
  // Preserve raw records before assertions so a failed collection is inspectable.
  await testInfo.attach('interaction-measurements', {
    body: JSON.stringify({ metadata, snapshot, report }, null, 2),
    contentType: 'application/json',
  })
  const duration = (value: number | null) =>
    value === null ? 'unreported' : `${value.toFixed(1)} ms`
  await testInfo.attach('interaction-summary', {
    body: [
      `Scenario: ${scenario}`,
      `Collection errors: ${report.errors.length}`,
      `Observed budget breaches: ${report.violations.length}`,
      `Unattributed clicks: ${report.unattributed}`,
      ...report.coverage.map(
        (row) =>
          `${row.id}: expectation under ${row.budgetMs} ms, measured ${row.measured}/${row.expected ?? 'not scheduled'}, outcome maximum ${duration(row.maximumMs)}, p50 ${duration(row.p50Ms)}, p95 ${duration(row.p95Ms)}, Event Timing reported ${row.eventTimingMeasured}/${row.exercised}, responsiveness maximum ${duration(row.responsivenessMaximumMs)}`
      ),
      ...report.errors,
    ].join('\n'),
    contentType: 'text/plain',
  })
  return report
}

export function expectInteractionBudget(report: InteractionReport) {
  expect(
    report.errors,
    'Invalid collection is not a passing measurement'
  ).toEqual([])
  expect(report.violations, 'Interaction latency budget exceeded').toEqual([])
}
