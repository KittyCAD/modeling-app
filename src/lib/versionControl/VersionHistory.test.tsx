import { VersionHistory } from '@src/lib/versionControl/VersionHistory'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(cleanup)

it('keeps the first page on failure and retries the same cursor without duplicate rows', async () => {
  const current = {
    id: 'latest',
    title: 'Bracket',
    created_at: '2026-12-16T14:00:00Z',
    is_current: true,
  }
  const previous = { ...current, id: 'older', is_current: false }
  const list = vi
    .fn()
    .mockResolvedValueOnce({ items: [current], next_page: 'next' })
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({ items: [current, previous] })
  render(
    <MemoryRouter>
      <VersionHistory
        projectId="one"
        list={list}
        viewing="older"
        href={(id) => '/version/' + id}
      />
    </MemoryRouter>
  )
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Load more' }))
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.getByText('Current')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByRole('link', { name: /Viewing/ })).toHaveAttribute(
    'href',
    '/version/older'
  )
  expect(screen.getAllByRole('link')).toHaveLength(2)
  expect(list.mock.calls.map(([, cursor]) => cursor)).toEqual([
    undefined,
    'next',
    'next',
  ])
})
