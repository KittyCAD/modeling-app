import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { DfmArea, type DfmSource } from './DfmArea'
import type { ReportRow, ReviewReports } from './reports'

const pocket: ReportRow = {
  id: 'pocket',
  title: 'Pocket on face 1',
  category: 'Pocket',
  color: '#009E73',
  detail: 'Round pocket',
  measurements: ['Depth 7 mm'],
  faceIds: ['face-1'],
}

const finding: ReportRow = {
  ...pocket,
  id: 'corner',
  title: 'Rule 29 · Pocket corner radius',
  category: 'Error',
  detail: 'The cutter does not fit the corner.',
  dfm: { rule: '29', bucket: 'review', summaryOnly: false },
}

const report: ReviewReports = {
  featureReport: {},
  dfmReport: {},
  faceMap: new Map([[1, 'face-1']]),
  rows: { features: [pocket], dfm: [finding] },
  summary: { features: '1 recognized', dfm: '1 finding' },
  partCoverage: 'Complete',
}

test('reviews each body, keeps per-body failures, and focuses the chosen row', async () => {
  const source: DfmSource = {
    async review(_, publish) {
      publish([
        { id: 'success', name: 'Solid 1', state: 'complete', report },
        {
          id: 'failure',
          name: 'Solid 2',
          state: 'failed',
          message: 'Cannot export solid.',
        },
      ])
    },
    focus: vi.fn(async () => {}),
    clearFocus: vi.fn(),
  }
  render(<DfmArea source={source} />)
  fireEvent.click(screen.getByRole('button', { name: 'Run review' }))
  const first = await screen.findByRole('region', { name: 'Solid 1' })
  const second = screen.getByRole('region', { name: 'Solid 2' })
  expect(within(second).getByRole('alert')).toHaveTextContent(
    'Cannot export solid.'
  )
  expect(within(first).getByText('Depth 7 mm')).toBeVisible()
  fireEvent.click(
    within(first).getByRole('button', { name: /Pocket on face 1/ })
  )
  expect(source.focus).toHaveBeenCalledWith(['face-1'])

  fireEvent.click(screen.getByRole('button', { name: 'DfM' }))
  expect(source.clearFocus).toHaveBeenCalled()
  expect(
    within(first).getByText(/Rule 29 · Pocket corner radius/)
  ).toBeVisible()
  expect(
    within(first).getByText('The cutter does not fit the corner.')
  ).toBeVisible()
})

test('cancels a pending review when the Area closes', () => {
  let signal: AbortSignal | undefined
  const source: DfmSource = {
    review: (active) => {
      signal = active
      return new Promise(() => {})
    },
    focus: vi.fn(async () => {}),
    clearFocus: vi.fn(),
  }
  const { unmount } = render(<DfmArea source={source} />)
  fireEvent.click(screen.getByRole('button', { name: 'Run review' }))
  expect(signal?.aborted).toBe(false)
  unmount()
  expect(signal?.aborted).toBe(true)
})
