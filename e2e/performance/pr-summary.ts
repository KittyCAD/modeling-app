import type { ComparisonRunReport } from '@e2e/performance/comparison-report'

const verdicts = {
  'no-regression': 'No regression detected',
  regressed: 'Regression detected',
  inconclusive: 'Inconclusive comparison',
  invalid: 'Invalid collection',
}

const labels = {
  open: 'Open (Code)',
  reload: 'Reload (Files)',
  switch: 'Switch tabs (Files)',
}

function change(ms: number) {
  const rounded = Math.round(ms)
  return rounded > 0 ? `+${rounded}` : String(rounded)
}

/** Keep the PR focused on the decision and the three project timelines.
 * Run directly with Node after Playwright, even when the comparison failed.
 */
export function pullRequestSummary(report: ComparisonRunReport) {
  const { status, strata, navigation } = report
  const lines = [`**${verdicts[status]}**`, '']
  const unavailable = strata.filter((row) => row.status === 'unavailable')
  const regressions = strata
    .filter((row) => row.status === 'regressed')
    .sort((a, b) => (b.medianDeltaMs ?? 0) - (a.medianDeltaMs ?? 0))
  if (status === 'invalid') {
    lines.push(
      'Collection failed. Any timings below are partial and cannot establish a verdict.'
    )
  } else {
    const baseBreaches = report.targetBreaches.filter(
      (item) => item.variant === 'base'
    ).length
    lines.push(
      `Of ${strata.length} control checks, ${regressions.length} regressed and ${unavailable.length} were unavailable. Tests cover first and repeated clicks on the palette, panes, tree, Transform and Extrude.`,
      `The separate 150 ms target was missed by ${baseBreaches} base measurements and ${report.targetBreaches.length - baseBreaches} PR measurements.`
    )
    for (const row of [...regressions, ...unavailable].slice(0, 3)) {
      const result =
        row.medianDeltaMs === null
          ? `unavailable (${row.completePairs}/${row.pairs.length} pairs)`
          : `${change(row.medianDeltaMs)} ms (${row.positivePairs}/${row.pairs.length} slower)`
      lines.push(
        `- ${row.context} / ${row.id.replace(/^zds\./, '')} / ${row.phase} / ${row.metric} / ${result}`
      )
    }
  }

  if (navigation.some((row) => row.completePairs > 0)) {
    lines.push(
      '',
      'Project timings are diagnostic. Each cell shows the PR median in ms (median paired change from base). Positive means slower.',
      '',
      '| Project | Usable UI | WASM ready | KCL start | KCL finish | Extrude enabled | Pairs |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: |'
    )
    for (const row of navigation.filter(
      (item) => item.metric === 'contentMs'
    )) {
      const cell = (
        metric: ComparisonRunReport['navigation'][number]['metric']
      ) => {
        const value = navigation.find(
          (item) => item.journey === row.journey && item.metric === metric
        )
        if (
          !value ||
          value.candidateMedianMs === null ||
          value.medianDeltaMs === null
        ) {
          return 'n/a'
        }
        return `${Math.round(value.candidateMedianMs)} (${change(value.medianDeltaMs)})`
      }
      const wasm = row.journey === 'reload' ? cell('wasmReadyMs') : 'Reused'
      lines.push(
        `| ${labels[row.journey]} | ${cell('contentMs')} | ${wasm} | ${cell('executionStartMs')} | ${cell('executionDoneMs')} | ${cell('toolbarMs')} | ${row.completePairs} |`
      )
    }
  }
  return lines.join('\n')
}
