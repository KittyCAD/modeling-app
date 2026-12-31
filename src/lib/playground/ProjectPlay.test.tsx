import ProjectPlay from '@src/lib/playground/ProjectPlay'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@src/lib/playground/Playground', () => ({
  default: () => <div>Active game</div>,
}))

afterEach(() => vi.unstubAllGlobals())

it('offers Modeling without opening a game or chat in a CAD project', async () => {
  const playgroundCodex = vi
    .fn()
    .mockResolvedValue({ ok: true, type: 'hasWorld', exists: false })
  vi.stubGlobal('electron', { playgroundCodex })
  const openModeling = vi.fn()
  render(
    <ProjectPlay
      bridge={{
        projectRoot: '/part',
        projectId: 'part',
        attach: vi.fn(),
        openModeling,
      }}
    />
  )
  fireEvent.click(
    await screen.findByRole('button', { name: 'Switch to Modeling' })
  )
  expect(openModeling).toHaveBeenCalledOnce()
  expect(playgroundCodex).toHaveBeenCalledExactlyOnceWith({
    type: 'project',
    projectRoot: '/part',
    request: { type: 'hasWorld' },
  })
  expect(screen.queryByText('Active game')).toBeNull()
})

it('opens the saved world without a chooser', async () => {
  const playgroundCodex = vi
    .fn()
    .mockResolvedValue({ ok: true, type: 'hasWorld', exists: true })
  vi.stubGlobal('electron', { playgroundCodex })
  render(
    <ProjectPlay
      bridge={{ projectRoot: '/lake', projectId: 'lake', attach: vi.fn() }}
    />
  )
  expect(await screen.findByText('Active game')).toBeVisible()
  expect(screen.queryByRole('button')).toBeNull()
})
