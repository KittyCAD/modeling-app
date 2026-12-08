import { BackgroundExportStatus } from '@src/components/StatusBar/BackgroundExportStatus'
import { EXPORT_TOAST_MESSAGES } from '@src/lib/constants'
import { startBackgroundExport } from '@src/lib/backgroundExport'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import toast from 'react-hot-toast'
import { beforeEach, expect, test, vi } from 'vitest'

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}))

beforeEach(() => vi.clearAllMocks())

test('chooses the destination synchronously, shows each phase, and reports a completed write', async () => {
  const destination = Promise.withResolvers<undefined>()
  const rebuild = Promise.withResolvers<undefined>()
  const generate = Promise.withResolvers<undefined>()
  const save = Promise.withResolvers<undefined>()
  const chooseDestination = vi.fn(() => destination.promise)
  render(<BackgroundExportStatus />)

  act(() => {
    expect(
      startBackgroundExport(async ({ setPhase }) => {
        await chooseDestination()
        setPhase('rebuilding')
        await rebuild.promise
        setPhase('generating')
        await generate.promise
        setPhase('saving')
        await save.promise
      })
    ).toBe(true)
    expect(chooseDestination).toHaveBeenCalledOnce()
    expect(startBackgroundExport(vi.fn())).toBe(false)
  })

  expect(screen.getByRole('status')).toHaveTextContent(
    'Choose export destination'
  )
  await act(async () => {
    destination.resolve(undefined)
  })
  expect(screen.getByRole('status')).toHaveTextContent('Rebuilding model')
  await act(async () => {
    rebuild.resolve(undefined)
  })
  expect(screen.getByRole('status')).toHaveTextContent('Generating export')
  await act(async () => {
    generate.resolve(undefined)
  })
  expect(screen.getByRole('status')).toHaveTextContent('Saving file')
  expect(
    screen.queryByRole('button', { name: 'Cancel export' })
  ).not.toBeInTheDocument()
  expect(toast.success).not.toHaveBeenCalled()
  await act(async () => {
    save.resolve(undefined)
  })
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  expect(toast.success).toHaveBeenCalledWith(EXPORT_TOAST_MESSAGES.SUCCESS)
})

test('cancellation aborts work and keeps the slot reserved until cleanup finishes', async () => {
  const cleanup = Promise.withResolvers<undefined>()
  const onAbort = vi.fn()
  const setDestination = vi.fn()
  render(<BackgroundExportStatus />)

  act(() => {
    startBackgroundExport(async ({ signal, setPhase }) => {
      setPhase('rebuilding')
      signal.addEventListener('abort', onAbort)
      await cleanup.promise
      signal.throwIfAborted()
      setDestination()
    })
  })
  fireEvent.click(screen.getByRole('button', { name: 'Cancel export' }))
  expect(onAbort).toHaveBeenCalledOnce()
  expect(screen.getByRole('status')).toHaveTextContent('Canceling export')
  expect(startBackgroundExport(vi.fn())).toBe(false)
  await act(async () => {
    cleanup.resolve(undefined)
  })
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  expect(setDestination).not.toHaveBeenCalled()
  expect(toast.success).not.toHaveBeenCalled()
  expect(toast.error).not.toHaveBeenCalled()
})

test('dismissal of the destination picker finishes without an error toast', async () => {
  render(<BackgroundExportStatus />)
  act(() => {
    startBackgroundExport(async () => {
      throw new DOMException('Canceled', 'AbortError')
    })
  })
  await waitFor(() =>
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  )
  expect(toast.success).not.toHaveBeenCalled()
  expect(toast.error).not.toHaveBeenCalled()
})

test('reports the specific error when the export fails', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    render(<BackgroundExportStatus />)
    act(() => {
      startBackgroundExport(async () => {
        throw new Error('The chosen file could not be written.')
      })
    })
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'The chosen file could not be written.'
      )
    )
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  } finally {
    log.mockRestore()
  }
})
