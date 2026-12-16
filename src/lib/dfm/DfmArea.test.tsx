import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { signal } from '@preact/signals-core'
import { expect, test, vi } from 'vitest'
import { DfmArea, type DfmSource } from '@src/lib/dfm/DfmArea'
import type { ReportRow, ReviewReports } from '@src/lib/dfm/reports'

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
    focus: vi
      .fn(async () => {})
      .mockRejectedValueOnce(new Error('dialog open')),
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
  const pocketRow = within(first).getByRole('button', {
    name: /Pocket on face 1/,
  })
  fireEvent.click(pocketRow)
  expect(await screen.findByText(/Could not highlight/)).toBeVisible()
  expect(pocketRow).toHaveAttribute('aria-pressed', 'false')
  fireEvent.click(pocketRow)
  expect(pocketRow).toHaveAttribute('aria-pressed', 'true')
  expect(source.focus).toHaveBeenCalledTimes(2)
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

test('locates the picked face in its body and opens the finding group', async () => {
  const picked = signal<readonly string[]>([])
  const unchecked: ReportRow = {
    ...finding,
    id: 'unchecked',
    detail: 'Supply a drill catalog.',
    faceIds: ['face-2'],
    dfm: { rule: '46', bucket: 'not-evaluated', summaryOnly: false },
  }
  const source: DfmSource = {
    cachedReview: () => [
      { id: 'first', name: 'Solid 1', state: 'complete', report },
      {
        id: 'second',
        name: 'Solid 2',
        state: 'complete',
        report: {
          ...report,
          rows: { features: [], dfm: [unchecked] },
        },
      },
    ],
    subscribeFaces: (listener) => picked.subscribe(listener),
    review: vi.fn(async () => undefined),
    focus: vi.fn(async () => {}),
    clearFocus: vi.fn(),
  }
  const { unmount } = render(<DfmArea source={source} />)
  expect(source.review).not.toHaveBeenCalled()
  act(() => {
    picked.value = ['face-2']
  })
  fireEvent.click(screen.getByRole('button', { name: 'DfM' }))
  const second = screen.getByRole('region', { name: 'Solid 2' })
  const row = within(second).getByRole('button', {
    name: /Supply a drill catalog/,
  })
  expect(row).toBeVisible()
  expect(row).toHaveAttribute('aria-pressed', 'true')
  expect(source.focus).not.toHaveBeenCalled()
  act(() => {
    picked.value = []
  })
  expect(row).toHaveAttribute('aria-pressed', 'false')
  const first = screen.getByRole('region', { name: 'Solid 1' })
  const disclosures = first.querySelectorAll('details')
  expect(disclosures).toHaveLength(2)
  disclosures.forEach((item) => {
    item.open = false
  })
  act(() => {
    picked.value = ['face-1']
  })
  disclosures.forEach((item) => expect(item.open).toBe(true))
  act(() => {
    picked.value = []
  })
  unmount()
  expect(picked.value).toEqual([])
})
