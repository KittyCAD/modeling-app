import { TestNavigation } from '@src/test-setup/navigation'
import { VersionHistory } from '@src/lib/versionControl/VersionHistory'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(cleanup)

it('keeps the first page on failure and retries the same cursor without duplicate rows', async () => {
  const current = {
    id: 'latest',
    title: 'Bracket',
    label: 'latest',
    createdAt: '2026-12-16T14:00:00Z',
    current: true,
  }
  const previous = { ...current, id: 'older', current: false }
  const list = vi
    .fn()
    .mockResolvedValueOnce({
      items: [current],
      branchLabel: 'parts/bracket',
      nextCursor: 'next',
    })
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({ items: [current, previous] })
  render(
    <TestNavigation>
      <VersionHistory
        sources={[
          {
            provider: { id: 'git', label: 'Git' },
            source: {
              list,
              open: vi.fn(),
              viewing: 'older',
              destination: (id) => ({
                scope: 'project',
                project: { kind: 'local', path: '/repo', versionId: id },
              }),
            },
          },
        ]}
      />
    </TestNavigation>
  )
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Load more' }))
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.getByTitle('History source')).toHaveTextContent('Git')
  expect(screen.getByText('Current')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByRole('link', { name: /Viewing/ })).toHaveAttribute(
    'href',
    '/local/%2Frepo?version=older'
  )
  expect(screen.getAllByRole('link')).toHaveLength(2)
  expect(screen.getByText('parts/bracket')).toBeVisible()
  expect(list.mock.calls.map(([cursor]) => cursor)).toEqual([
    undefined,
    'next',
    'next',
  ])
})

it('keeps cursors and pending results separate when switching history sources', async () => {
  const first = vi
    .fn()
    .mockResolvedValueOnce({
      items: [],
      nextCursor: 'cloud-page',
      emptyLink: { label: 'Setup guide', href: 'https://example.com/setup' },
    })
    .mockImplementationOnce(() => new Promise(() => {}))
  const second = vi.fn().mockResolvedValue({ items: [] })
  const destination = (id: string) => ({
    scope: 'project' as const,
    project: { kind: 'cloud' as const, id: 'one', versionId: id },
  })
  render(
    <TestNavigation>
      <VersionHistory
        sources={[
          {
            provider: { id: 'cloud', label: 'Cloud' },
            source: { list: first, destination, open: vi.fn() },
          },
          {
            provider: { id: 'other', label: 'Other' },
            source: { list: second, destination, open: vi.fn() },
          },
        ]}
      />
    </TestNavigation>
  )
  const user = userEvent.setup()
  expect(
    await screen.findByRole('link', { name: 'Setup guide' })
  ).toHaveAttribute('href', 'https://example.com/setup')
  await user.click(screen.getByRole('button', { name: 'Load more' }))
  await user.selectOptions(screen.getByRole('combobox'), 'other')
  expect(first.mock.calls[1][1].aborted).toBe(true)
  expect(second).toHaveBeenCalledWith(undefined, expect.any(AbortSignal))
  expect(await screen.findByText('No saved versions.')).toBeVisible()
  expect(screen.queryByText('Branch')).toBeNull()
  expect(screen.queryByRole('link')).toBeNull()
})
