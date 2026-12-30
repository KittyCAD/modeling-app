import { Divider } from '@src/lib/workspaces/Divider'
import { area } from '@src/lib/workspaces/presets'
import { fireEvent, render, screen } from '@testing-library/react'
import { createRef, useImperativeHandle } from 'react'
import type { ImperativePanelGroupHandle } from 'react-resizable-panels'
import { expect, it, vi } from 'vitest'

it('restores a divider drag on Escape but skips a detached panel group', () => {
  const group = createRef<ImperativePanelGroupHandle>()
  const setLayout = vi.fn()
  const track = vi.fn()
  function Split() {
    useImperativeHandle(group, () => ({
      getId: () => 'split',
      getLayout: () => [40, 60],
      setLayout,
    }))
    return (
      <div data-layout-surface="">
        <div data-panel="" />
        <Divider
          group={group}
          horizontal
          index={1}
          arranging={false}
          minimums={[5, 5]}
          model={area('welcome', 'global')}
          track={track}
          commit={vi.fn()}
        />
        <div data-panel="" />
      </div>
    )
  }

  const view = render(<Split />)
  for (const panel of view.container.querySelectorAll('[data-panel]')) {
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 400, 600)
    )
  }
  const divider = screen.getByRole('slider', { name: 'Resize Areas' })
  divider.setPointerCapture = vi.fn()
  divider.hasPointerCapture = () => false
  const pointer = { pointerId: 1, button: 0, isPrimary: true }
  function drag() {
    fireEvent.pointerDown(divider, { ...pointer, clientX: 320 })
    fireEvent.pointerMove(divider, { ...pointer, clientX: 400 })
    expect(setLayout).toHaveBeenLastCalledWith([50, 50])
  }

  drag()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(setLayout).toHaveBeenLastCalledWith([40, 60])

  drag()
  setLayout.mockClear()
  view.unmount()
  expect(track).toHaveBeenLastCalledWith()
  expect(setLayout).not.toHaveBeenCalled()
})
