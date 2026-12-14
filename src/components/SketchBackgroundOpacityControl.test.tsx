import { useState, type ComponentProps } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SketchBackgroundOpacityControl } from '@src/components/SketchBackgroundOpacityControl'
import { SketchBackgroundOpacityViewExtension } from '@src/registry/extensions/engineScene/viewExtensionControls'

type Props = ComponentProps<typeof SketchBackgroundOpacityControl>

const consumers = [
  {
    name: 'shared control',
    Control: SketchBackgroundOpacityControl,
  },
  {
    name: 'legacy scene extension',
    Control: ({ dimming, onDimmingChange }: Props) => (
      <SketchBackgroundOpacityViewExtension
        sketchSolveDimming={dimming}
        setSketchSolveDimming={onDimmingChange}
      />
    ),
  },
]

describe.each(consumers)('$name', ({ Control }) => {
  it('displays rounded background visibility and follows changes from its owner', () => {
    const onDimmingChange = vi.fn()
    const { rerender } = render(
      <Control dimming={0.876} onDimmingChange={onDimmingChange} />
    )
    const slider = screen.getByRole('slider', {
      name: 'Sketch background opacity',
    })
    expect(slider).toHaveValue('12')
    rerender(<Control dimming={0.8} onDimmingChange={onDimmingChange} />)
    expect(slider).toHaveValue('20')
    expect(onDimmingChange).not.toHaveBeenCalled()
  })

  it('reports partial, full, and hidden background visibility as dimming to its owner', () => {
    function Owner() {
      const [dimming, setDimming] = useState(0.8)
      return (
        <>
          <Control dimming={dimming} onDimmingChange={setDimming} />
          <output aria-label="Scene dimming">{dimming}</output>
        </>
      )
    }
    render(<Owner />)
    const slider = screen.getByRole('slider', {
      name: 'Sketch background opacity',
    })
    const dimming = screen.getByLabelText('Scene dimming')

    fireEvent.change(slider, { target: { value: '35' } })
    expect(dimming).toHaveTextContent('0.65')
    expect(slider).toHaveValue('35')

    fireEvent.change(slider, { target: { value: '100' } })
    expect(dimming).toHaveTextContent(/^0$/)
    expect(slider).toHaveValue('100')

    fireEvent.change(slider, { target: { value: '0' } })
    expect(dimming).toHaveTextContent(/^1$/)
    expect(slider).toHaveValue('0')
  })
})
