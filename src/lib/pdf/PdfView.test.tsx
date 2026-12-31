import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import type { RenderParameters } from 'pdfjs-dist/types/src/display/api'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'

const { getDocument } = vi.hoisted(() => ({ getDocument: vi.fn() }))
vi.mock('pdfjs-dist', () => ({ getDocument, GlobalWorkerOptions: {} }))

import { Registry } from 'plankton'
import { Suspense } from 'react'
import { EditorArea } from '@src/lib/editors/EditorArea'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import executorsExtension from '@src/lib/executors/registry'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import pdfs from '@src/lib/pdf/registry'

let registry: Registry

function openPdf(bytes = new Uint8Array([1])) {
  const editors = registry.required(editorsService)
  const editor = requireSuccess(editors.openEditor('/drawing.pdf', { bytes }))
  function openPane() {
    const instance = requireSuccess(editors.createAreaGroup(editor))
    const view = render(
      <Suspense>
        <EditorArea editors={editors} instance={instance} />
      </Suspense>
    )
    return {
      ...within(view.container),
      detach: view.unmount,
      close() {
        view.unmount()
        editors.closeAreaGroup(instance.id)
      },
    }
  }
  return {
    ...openPane(),
    openPane,
    rename: () => act(() => editors.setSource(editor.id, '/renamed.pdf')),
    refresh: (value: number) =>
      act(async () => {
        editor.binary!.value = new Uint8Array([value])
      }),
  }
}

let documentId = 0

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
    loadingTask: { docId: String(++documentId) },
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

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

beforeEach(async () => {
  registry = new Registry()
  await registry.configure([editorsExtension, executorsExtension, pdfs])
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
afterEach(async () => {
  cleanup()
  await registry.dispose()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('transfers a copy and preserves navigation and zoom across renames', async () => {
  const { document } = loading()
  const bytes = new Uint8Array([0, 0xff, 1])
  const view = openPdf(bytes)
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

  await view.rename()
  expect(getDocument).toHaveBeenCalledOnce()
  expect(screen.getByText('Page 2 of 2')).toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: 'Zoom' })).toHaveValue('2')

  view.close()
  expect(document.cancel).toHaveBeenCalled()
})

it('shares one worker until the last pane detaches and keeps navigation local', async () => {
  const { task } = loading()
  const view = openPdf()
  const second = view.openPane()
  fireEvent.click(await view.findByRole('button', { name: 'Next page' }))
  fireEvent.change(view.getByRole('combobox', { name: 'Zoom' }), {
    target: { value: '2' },
  })
  expect(await second.findByText('Page 1 of 2')).toBeInTheDocument()
  expect(second.getByRole('combobox', { name: 'Zoom' })).toHaveValue('fit')
  expect(view.getByText('Page 2 of 2')).toBeInTheDocument()
  expect(getDocument).toHaveBeenCalledOnce()
  view.close()
  expect(task.destroy).not.toHaveBeenCalled()
  fireEvent.click(second.getByRole('button', { name: 'Next page' }))
  expect(second.getByText('Page 2 of 2')).toBeInTheDocument()
  second.detach()
  await waitFor(() => expect(task.destroy).toHaveBeenCalledOnce())
})

it('discards late document loads after a storage refresh and resets navigation for the new PDF', async () => {
  const old = loading(documentWithPages(4))
  const view = openPdf()
  fireEvent.click(await screen.findByRole('button', { name: 'Next page' }))
  expect(screen.getByText('Page 2 of 4')).toBeInTheDocument()
  const pending = Promise.withResolvers<ReturnType<typeof documentWithPages>>()
  const destroy = vi.fn(async () => undefined)
  getDocument.mockReturnValueOnce({ promise: pending.promise, destroy })
  await view.refresh(2)
  await waitFor(() => expect(getDocument).toHaveBeenCalledTimes(2))
  expect(screen.getByText('Loading PDF...')).toBeInTheDocument()
  expect(old.task.destroy).toHaveBeenCalledOnce()
  const latest = loading(documentWithPages(1))
  await view.refresh(3)
  expect(await screen.findByText('Page 1 of 1')).toBeInTheDocument()
  expect(destroy).toHaveBeenCalledOnce()
  const stale = documentWithPages(9)
  await act(async () => pending.resolve(stale))
  expect(stale.getPage).not.toHaveBeenCalled()
  expect(screen.getByText('Page 1 of 1')).toBeInTheDocument()
  view.close()
  await waitFor(() => expect(latest.task.destroy).toHaveBeenCalledOnce())
})

it('does not render a late page after navigation or after unmount', async () => {
  const { document } = loading()
  const pending = Promise.withResolvers<typeof document.page>()
  document.getPage.mockReturnValueOnce(pending.promise)
  const view = openPdf()
  await waitFor(() => expect(document.getPage).toHaveBeenCalledWith(1))
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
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
  view.close()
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
  openPdf()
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
    const destroy = vi.fn(async () => undefined)
    getDocument.mockImplementationOnce(() => ({
      promise: Promise.reject(error),
      destroy,
    }))
    const view = openPdf()
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(destroy).toHaveBeenCalledOnce()
    loading()
    await view.refresh(2)
    expect(await screen.findByText('Page 1 of 2')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  }
)

it('reports page-render failures without discarding navigation', async () => {
  const { document } = loading()
  document.getPage.mockRejectedValueOnce(new Error('broken page'))
  openPdf()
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
