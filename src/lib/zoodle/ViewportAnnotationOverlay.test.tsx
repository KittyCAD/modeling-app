import { ViewportAnnotationOverlay } from '@src/components/ViewportAnnotationOverlay'
import { createZoodleService } from '@src/lib/zoodle/tools'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, assert, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each(['pointerUp', 'pointerCancel', 'lostPointerCapture'] as const)(
  'only the starting pointer can draw or end a Zoodle stroke with %s',
  async (end) => {
    vi.stubGlobal(
      'Image',
      class {
        complete = true
        width = 300
        height = 150
      }
    )
    render(
      <ViewportAnnotationOverlay
        imageDataUrl="data:image/png,"
        captureImageRef={null}
        onAttach={vi.fn()}
        onCancel={vi.fn()}
        zoodle={createZoodleService()}
      />
    )
    const attach = screen.getByRole('button', { name: 'Attach to chat' })
    await waitFor(() => expect(attach).toBeEnabled())
    const canvas = screen.getByTestId<HTMLCanvasElement>(
      'viewport-annotation-canvas'
    )
    canvas.setPointerCapture = vi.fn()
    canvas.releasePointerCapture = vi.fn()
    const context = canvas.getContext('2d')
    assert(context)
    const moveTo = vi.spyOn(context, 'moveTo')
    const lineTo = vi.spyOn(context, 'lineTo')

    const first = { pointerId: 0, pointerType: 'touch', isPrimary: true }
    const second = { pointerId: 2, pointerType: 'touch' }
    const pen = { pointerId: 3, pointerType: 'pen', isPrimary: true }
    fireEvent.pointerDown(canvas, { ...first, clientX: 5 })
    fireEvent.pointerMove(canvas, { ...first, clientX: 10 })
    fireEvent.pointerMove(canvas, { ...pen, clientX: 90 })
    fireEvent.pointerDown(canvas, { ...second, clientX: 100 })
    fireEvent.pointerMove(canvas, { ...second, clientX: 110 })
    fireEvent[end](canvas, { ...second, clientX: 115 })
    fireEvent.pointerMove(canvas, { ...first, clientX: 20 })
    fireEvent[end](canvas, { ...first, clientX: 25 })
    fireEvent.pointerMove(canvas, { ...first, clientX: 30 })

    expect(moveTo).toHaveBeenNthCalledWith(2, 10, 0)
    const endpoints = lineTo.mock.calls.map(([x]) => x)
    expect(endpoints).toEqual(end === 'pointerUp' ? [10, 20, 25] : [10, 20])
  }
)
