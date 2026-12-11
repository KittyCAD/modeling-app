import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { COMMAND_PALETTE_USAGE_STORAGE_KEY } from '@src/lib/commandPaletteUsage'
import type { Command } from '@src/lib/commandTypes'
import type { LocalModelingResult } from '@src/lib/localModelingCommand'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  suggest: vi.fn(),
}))

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ commands: { send: mocks.send } }),
}))
vi.mock('@src/lib/isDesktop', () => ({ isDesktop: () => true }))
vi.mock('@src/lib/localModelingCommand', () => ({
  suggestLocalModelingCommand: mocks.suggest,
}))

import CommandComboBox from '@src/components/CommandComboBox'

function command(id: string, displayName: string): Command {
  return {
    id,
    name: id,
    groupId: 'test',
    displayName,
    scopes: GLOBAL_COMMAND_SCOPES,
    needsReview: false,
    onSubmit: () => {},
  }
}

function searchForReset() {
  fireEvent.change(screen.getByTestId('cmd-bar-search'), {
    target: { value: 'reset' },
  })
}

beforeEach(() => {
  vi.stubEnv('MODE', 'development')
  mocks.send.mockClear()
  mocks.suggest.mockReset()
  globalThis.localStorage.removeItem(COMMAND_PALETTE_USAGE_STORAGE_KEY)
})

afterEach(() => vi.unstubAllEnvs())

test('opens a native modeling dialog with the local suggestion prefilled', async () => {
  const fillet = {
    ...command('Fillet', 'Fillet'),
    groupId: 'modeling',
    useModelingDialog: true,
  }
  mocks.suggest.mockResolvedValue({
    status: 'suggested',
    suggestion: { command: 'Fillet', argument: 'radius', expression: '2mm' },
  })
  render(<CommandComboBox options={[fillet]} />)
  fireEvent.change(screen.getByTestId('cmd-bar-search'), {
    target: { value: 'Round these edges by 2 mm' },
  })
  fireEvent.click(
    screen.getByRole('button', { name: 'Suggest modeling command' })
  )
  expect(await screen.findByText(/Fillet: radius 2mm/)).toBeInTheDocument()
  expect(mocks.send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Open command' }))
  expect(mocks.send).toHaveBeenCalledWith({
    type: 'Select command',
    data: { command: fillet, argDefaultValues: { radius: '2mm' } },
  })
})

test('does not open a disabled command from a model suggestion', async () => {
  const fillet = {
    ...command('Fillet', 'Fillet'),
    groupId: 'modeling',
    useModelingDialog: true,
    disabled: true,
  }
  mocks.suggest.mockResolvedValue({
    status: 'suggested',
    suggestion: { command: 'Fillet', argument: 'radius', expression: '2mm' },
  })
  render(<CommandComboBox options={[fillet]} />)
  fireEvent.change(screen.getByTestId('cmd-bar-search'), {
    target: { value: 'Round these edges by 2 mm' },
  })
  fireEvent.click(
    screen.getByRole('button', { name: 'Suggest modeling command' })
  )
  expect(
    await screen.findByText(
      'That command is unavailable in the current context.'
    )
  ).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Open command' })).toBeNull()
  expect(mocks.send).not.toHaveBeenCalled()
})

test('shows model download progress before a suggestion is ready', async () => {
  let resolveSuggestion: (result: LocalModelingResult) => void = () => {}
  mocks.suggest.mockImplementationOnce(
    (
      _input: string,
      _signal: AbortSignal,
      onProgress: (percent: number) => void
    ) => {
      onProgress(42)
      return new Promise<LocalModelingResult>((resolve) => {
        resolveSuggestion = resolve
      })
    }
  )
  render(<CommandComboBox options={[command('Fillet', 'Fillet')]} />)
  fireEvent.change(screen.getByTestId('cmd-bar-search'), {
    target: { value: 'Round these edges by 2 mm' },
  })
  fireEvent.click(
    screen.getByRole('button', { name: 'Suggest modeling command' })
  )
  expect(
    await screen.findByRole('button', { name: 'Loading model 42%' })
  ).toBeDisabled()
  await act(async () => {
    resolveSuggestion({ status: 'unsupported', reason: 'Unsupported request.' })
  })
  expect(
    screen.getByRole('button', { name: 'Suggest modeling command' })
  ).toBeEnabled()
})

test('discards a suggestion after the request text changes', async () => {
  let resolveSuggestion: (result: LocalModelingResult) => void = () => {}
  mocks.suggest.mockImplementationOnce(
    () =>
      new Promise<LocalModelingResult>((resolve) => {
        resolveSuggestion = resolve
      })
  )
  render(<CommandComboBox options={[command('Fillet', 'Fillet')]} />)
  fireEvent.change(screen.getByTestId('cmd-bar-search'), {
    target: { value: 'Round these edges by 2 mm' },
  })
  fireEvent.click(
    screen.getByRole('button', { name: 'Suggest modeling command' })
  )
  await waitFor(() => expect(mocks.suggest).toHaveBeenCalledOnce())
  fireEvent.change(screen.getByTestId('cmd-bar-search'), {
    target: { value: 'Extrude this sketch 20 mm' },
  })
  await act(async () => {
    resolveSuggestion({
      status: 'suggested',
      suggestion: { command: 'Fillet', argument: 'radius', expression: '2mm' },
    })
  })
  expect(screen.queryByRole('button', { name: 'Open command' })).toBeNull()
  expect(mocks.send).not.toHaveBeenCalled()
})

test('promotes a selected search result after remounting, including keyboard order', async () => {
  const resetLayout = command('reset-layout', 'Reset layout')
  const resetView = command('reset-view', 'Reset view')
  const options = [resetLayout, resetView]

  const firstRender = render(<CommandComboBox options={options} />)
  searchForReset()

  expect(screen.getAllByRole('option')[0]).toHaveTextContent('Reset layout')

  fireEvent.click(screen.getByRole('option', { name: 'Reset view' }))

  expect(mocks.send).toHaveBeenCalledWith({
    type: 'Select command',
    data: { command: resetView },
  })
  expect(
    globalThis.localStorage.getItem(COMMAND_PALETTE_USAGE_STORAGE_KEY)
  ).not.toBeNull()

  firstRender.unmount()

  render(<CommandComboBox options={options} />)
  searchForReset()

  expect(screen.getAllByRole('option')[0]).toHaveTextContent('Reset view')
  const input = screen.getByTestId('cmd-bar-search')
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.keyDown(input, { key: 'End' })
  await waitFor(() =>
    expect(
      screen.getByRole('option', { name: 'Reset layout' })
    ).toHaveAttribute('id', input.getAttribute('aria-activedescendant'))
  )
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(mocks.send).toHaveBeenLastCalledWith({
    type: 'Select command',
    data: { command: resetLayout },
  })
})

test('keyboard selection follows filtered order and skips disabled commands', async () => {
  const options = Array.from({ length: 100 }, (_, index) =>
    command(`command-${index}`, `Command ${String(index).padStart(3, '0')}`)
  )
  const resetView = command('reset-view', 'Reset view')
  const resetLayout = command('reset-layout', 'Reset layout')
  resetLayout.disabled = true
  options.push(resetView, resetLayout)
  render(<CommandComboBox options={options} />)
  const input = screen.getByTestId('cmd-bar-search')
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.keyDown(input, { key: 'End' })
  await waitFor(() =>
    expect(screen.getByRole('option', { name: 'Reset view' })).toHaveAttribute(
      'id',
      input.getAttribute('aria-activedescendant')
    )
  )

  searchForReset()
  expect(screen.getAllByRole('option')).toHaveLength(2)
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(mocks.send).toHaveBeenCalledWith({
    type: 'Select command',
    data: { command: resetView },
  })
})
