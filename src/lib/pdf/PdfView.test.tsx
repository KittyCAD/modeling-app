import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { RenderParameters } from 'pdfjs-dist/types/src/display/api'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { getDocument } = vi.hoisted(() => ({ getDocument: vi.fn() }))
vi.mock('pdfjs-dist', () => ({ getDocument, GlobalWorkerOptions: {} }))

import { PdfDocument } from '@src/lib/pdf/PdfView'

function documentWithPages(numPages = 2) {
  const cancel = vi.fn()
  const renderPage = vi.fn((_options: RenderParameters) => ({
    promise: Promise.resolve(),
    cancel,
  }))
  const page = {
    cleanup: vi.fn(),
    getViewport: ({ scale }: { scale: number }) => ({
      width: 600 * scale,
      height: 800 * scale,
    }),
    render: renderPage,
  }
  return {
    numPages,
    getPage: vi.fn(async () => page),
    page,
    renderPage,
    cancel,
  }
}

function loading(document = documentWithPages()) {
  const task = {
    promise: Promise.resolve(document),
    destroy: vi.fn(async () => undefined),
  }
  getDocument.mockReturnValueOnce(task)
  return { document, task }
}

let resize: () => void

beforeEach(() => {
  getDocument.mockReset()
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe() {}
      disconnect() {}
    }
  )
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('renders page navigation and zoom, transfers only a copy, and releases the worker on close', async () => {
  const { document, task } = loading()
  const bytes = new Uint8Array([0, 0xff, 1])
  const view = render(<PdfDocument bytes={bytes} name="drawing.pdf" />)
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'PDF page 1' })).toHaveAttribute(
      'aria-busy',
      'false'
    )
  )
  const input: { data: Uint8Array } = getDocument.mock.calls[0][0]
  expect(input.data).toEqual(bytes)
  expect(input.data.buffer).not.toBe(bytes.buffer)
  structuredClone(input.data, { transfer: [input.data.buffer] })
  expect(bytes).toEqual(new Uint8Array([0, 0xff, 1]))
  expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled()
  expect(document.page.cleanup).toHaveBeenCalled()
  expect(document.renderPage.mock.calls[0][0]).toMatchObject({
    viewport: { width: 768 },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
  await waitFor(() => expect(document.getPage).toHaveBeenLastCalledWith(2))
  expect(screen.getByText('Page 2 of 2')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()
  fireEvent.change(screen.getByRole('combobox', { name: 'Zoom' }), {
    target: { value: '2' },
  })
  await waitFor(() =>
    expect(document.renderPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ viewport: { width: 1200, height: 1600 } })
    )
  )
  document.renderPage.mockClear()
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
  await act(async () => resize())
  expect(document.renderPage).not.toHaveBeenCalled()

  view.rerender(<PdfDocument bytes={bytes} name="renamed.pdf" />)
  expect(getDocument).toHaveBeenCalledOnce()
  expect(screen.getByText('Page 2 of 2')).toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: 'Zoom' })).toHaveValue('2')

  view.unmount()
  expect(task.destroy).toHaveBeenCalledOnce()
  expect(document.cancel).toHaveBeenCalled()
})

it('discards late document loads after a storage refresh and resets navigation for the new PDF', async () => {
  const old = loading(documentWithPages(4))
  const first = new Uint8Array([1])
  const view = render(<PdfDocument bytes={first} name="drawing.pdf" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Next page' }))
  expect(screen.getByText('Page 2 of 4')).toBeInTheDocument()
  const pending = Promise.withResolvers<ReturnType<typeof documentWithPages>>()
  const destroy = vi.fn(async () => undefined)
  getDocument.mockReturnValueOnce({ promise: pending.promise, destroy })
  view.rerender(<PdfDocument bytes={new Uint8Array([2])} name="drawing.pdf" />)
  expect(screen.getByText('Loading PDF...')).toBeInTheDocument()
  expect(old.task.destroy).toHaveBeenCalledOnce()
  const latest = loading(documentWithPages(1))
  view.rerender(<PdfDocument bytes={new Uint8Array([3])} name="drawing.pdf" />)
  expect(await screen.findByText('Page 1 of 1')).toBeInTheDocument()
  const stale = documentWithPages(9)
  await act(async () => pending.resolve(stale))
  expect(destroy).toHaveBeenCalledOnce()
  expect(stale.getPage).not.toHaveBeenCalled()
  expect(screen.getByText('Page 1 of 1')).toBeInTheDocument()
  view.unmount()
  expect(latest.task.destroy).toHaveBeenCalledOnce()
})

it('does not render a late page after navigation or after unmount', async () => {
  const { document } = loading()
  const pending = Promise.withResolvers<typeof document.page>()
  document.getPage.mockReturnValueOnce(pending.promise)
  const view = render(
    <PdfDocument bytes={new Uint8Array([1])} name="drawing.pdf" />
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Next page' }))
  await waitFor(() => expect(document.getPage).toHaveBeenCalledWith(2))
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'PDF page 2' })).toHaveAttribute(
      'aria-busy',
      'false'
    )
  )
  const staleRender = vi.fn()
  await act(async () =>
    pending.resolve({ ...document.page, render: staleRender })
  )
  expect(staleRender).not.toHaveBeenCalled()
  const closing = Promise.withResolvers<typeof document.page>()
  document.getPage.mockReturnValueOnce(closing.promise)
  fireEvent.click(screen.getByRole('button', { name: 'Previous page' }))
  view.unmount()
  await act(async () =>
    closing.resolve({ ...document.page, render: staleRender })
  )
  expect(staleRender).not.toHaveBeenCalled()
})

it('releases decoded page resources after a canceled render settles', async () => {
  const { document } = loading()
  const pending = Promise.withResolvers<undefined>()
  document.renderPage.mockReturnValueOnce({
    promise: pending.promise,
    cancel: document.cancel,
  })
  render(<PdfDocument bytes={new Uint8Array([1])} name="drawing.pdf" />)
  await waitFor(() => expect(document.renderPage).toHaveBeenCalledOnce())
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'PDF page 2' })).toHaveAttribute(
      'aria-busy',
      'false'
    )
  )
  expect(document.cancel).toHaveBeenCalledOnce()
  expect(document.page.cleanup).toHaveBeenCalledOnce()
  await act(async () => pending.reject(new Error('Rendering cancelled')))
  expect(document.page.cleanup).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it.each([
  [new Error('bad bytes'), 'Unable to display drawing.pdf as a PDF.'],
  [
    Object.assign(new Error('password'), { name: 'PasswordException' }),
    'This PDF is password-protected.',
  ],
])(
  'reports an unreadable PDF and can load a replacement',
  async (error, message) => {
    getDocument.mockReturnValueOnce({
      promise: Promise.reject(error),
      destroy: vi.fn(async () => undefined),
    })
    const view = render(
      <PdfDocument bytes={new Uint8Array([1])} name="drawing.pdf" />
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    loading()
    view.rerender(
      <PdfDocument bytes={new Uint8Array([2])} name="drawing.pdf" />
    )
    expect(await screen.findByText('Page 1 of 2')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  }
)

it('reports page-render failures without discarding navigation', async () => {
  const { document } = loading()
  document.getPage.mockRejectedValueOnce(new Error('broken page'))
  render(<PdfDocument bytes={new Uint8Array([1])} name="drawing.pdf" />)
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Unable to display page 1.'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
  await waitFor(() =>
    expect(screen.getByRole('img', { name: 'PDF page 2' })).toHaveAttribute(
      'aria-busy',
      'false'
    )
  )
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
