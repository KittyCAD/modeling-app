import { PaneLayoutMotion } from '@src/lib/layout/PaneLayoutMotion'
import { LayoutType } from '@src/lib/layout/types'
import type { Layout } from '@src/lib/layout/types'
import { act, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

function layout(firstOpen: boolean): Layout {
  return {
    id: 'root',
    label: 'Workspace',
    type: LayoutType.Panes,
    side: 'inline-start',
    splitOrientation: 'block',
    children: [
      {
        id: 'first',
        label: 'First',
        type: LayoutType.Simple,
        areaType: 'first',
        icon: 'model',
      },
      {
        id: 'second',
        label: 'Second',
        type: LayoutType.Simple,
        areaType: 'second',
        icon: 'model',
      },
    ],
    activeIndices: firstOpen ? [0, 1] : [1],
    sizes: firstOpen ? [50, 50] : [100],
    minimizedPaneIds: firstOpen ? [] : ['first'],
  }
}

it('animates stable panes without fading, skipping remounts and reduced motion', async () => {
  type DeferredAnimation = {
    finished: Promise<undefined>
    finish: () => void
    cancel: () => void
  }
  const animations: DeferredAnimation[] = []
  const animate = vi.fn<
    (frames: Keyframe[], timing: KeyframeAnimationOptions) => DeferredAnimation
  >(() => {
    const promise = Promise.withResolvers<undefined>()
    const animation = {
      finished: promise.promise,
      finish: () => promise.resolve(undefined),
      cancel: () => promise.reject(),
    }
    animations.push(animation)
    return animation
  })
  const animateDescriptor = Object.getOwnPropertyDescriptor(
    Element.prototype,
    'animate'
  )
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: animate,
  })
  const motion = vi
    .spyOn(window, 'matchMedia')
    .mockReturnValue({ matches: false } as MediaQueryList)
  const bounds = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      return new DOMRect(
        Number(this.dataset.testX),
        0,
        Number(this.dataset.testWidth ?? 100),
        100
      )
    })

  function Fixture({
    firstOpen,
    sizes,
    remount = false,
  }: {
    firstOpen: boolean
    sizes?: number[]
    remount?: boolean
  }) {
    const current = layout(firstOpen)
    if (sizes && current.type === LayoutType.Panes) current.sizes = sizes
    return (
      <PaneLayoutMotion layout={current}>
        <div
          data-testid="first-pane"
          data-pane-motion-id="first"
          data-pane-motion-kind={firstOpen ? 'expanded' : 'rail'}
          data-test-x="0"
        >
          <button id="pane-action" type="button">
            Pane action
          </button>
        </div>
        <div
          key={remount ? 'remounted' : 'stable'}
          data-pane-motion-id="second"
          data-pane-motion-kind="expanded"
          data-test-x={firstOpen ? '100' : '30'}
          data-test-width={firstOpen ? '100' : '170'}
        />
      </PaneLayoutMotion>
    )
  }

  try {
    const { rerender } = render(<Fixture firstOpen />)
    rerender(<Fixture firstOpen sizes={[40, 60]} />)
    expect(animate).not.toHaveBeenCalled()

    rerender(<Fixture firstOpen={false} />)
    expect(animate).toHaveBeenCalledTimes(1)
    expect(animate).toHaveBeenCalledWith(
      [
        { transform: 'translate(70px, 0px)', clipPath: 'inset(0 70px 0px 0)' },
        { transform: 'none', clipPath: 'inset(0)' },
      ],
      { duration: 100, easing: 'ease-out' }
    )
    for (const [, timing] of animate.mock.calls) {
      expect(timing).toEqual({ duration: 100, easing: 'ease-out' })
    }
    expect(screen.getAllByTestId('first-pane')).toHaveLength(1)
    expect(document.querySelector('[inert][aria-hidden="true"]')).toBeNull()
    await act(async () => {
      for (const animation of animations) animation.finish()
    })

    rerender(<Fixture firstOpen remount />)
    expect(animate).toHaveBeenCalledTimes(1)

    motion.mockReturnValue({ matches: true } as MediaQueryList)
    rerender(<Fixture firstOpen={false} remount />)
    expect(animate).toHaveBeenCalledTimes(1)
  } finally {
    if (animateDescriptor)
      Object.defineProperty(Element.prototype, 'animate', animateDescriptor)
    else Reflect.deleteProperty(Element.prototype, 'animate')
    motion.mockRestore()
    bounds.mockRestore()
  }
})
