import { Component, createRef } from 'react'
import type { ReactNode } from 'react'
import { LayoutType } from '@src/lib/layout/types'
import type { Layout } from '@src/lib/layout/types'

const timing = { duration: 100, easing: 'ease-out' }
const reducedMotion = '(prefers-reduced-motion: reduce)'
const paneSelector = '[data-pane-motion-id]'

type PaneFrame = {
  element: HTMLElement
  bounds: DOMRect
  kind: string
}

type Snapshot = Map<string, PaneFrame>

function readFrames(root: HTMLElement | null) {
  const frames = new Map<string, PaneFrame>()
  for (const element of root?.querySelectorAll<HTMLElement>(paneSelector) ??
    []) {
    const { paneMotionId: id, paneMotionKind: kind } = element.dataset
    if (!id || !kind) continue
    const bounds = element.getBoundingClientRect()
    if (bounds.width && bounds.height) frames.set(id, { element, bounds, kind })
  }
  return frames
}

function layoutShape(layout: Layout): unknown {
  if (layout.type === LayoutType.Simple) return layout.id
  const children = layout.children.map(layoutShape)
  if (layout.type === LayoutType.Splits) {
    return [layout.id, layout.orientation, children]
  }
  const slots = layout.activeIndices.map((index) => {
    const child = layout.children[index]
    return (
      layout.tabGroups?.find((tabs) => tabs.includes(child?.id))?.[0] ??
      child?.id
    )
  })
  return [
    layout.id,
    layout.side,
    layout.splitOrientation,
    children,
    slots,
    layout.tabGroups,
    layout.minimizedPaneIds,
  ]
}

type Props = { layout: Layout; focusExpanded?: boolean; children: ReactNode }

export class PaneLayoutMotion extends Component<Props> {
  private root = createRef<HTMLDivElement>()
  private animations = new Set<Animation>()

  getSnapshotBeforeUpdate(previous: Props): Snapshot | null {
    if (
      previous.layout === this.props.layout ||
      typeof Element.prototype.animate !== 'function' ||
      window.matchMedia(reducedMotion).matches ||
      JSON.stringify(layoutShape(previous.layout)) ===
        JSON.stringify(layoutShape(this.props.layout))
    )
      return null

    return readFrames(this.root.current)
  }

  componentDidUpdate(
    _previous: Props,
    _state: unknown,
    snapshot: Snapshot | null
  ) {
    if (!snapshot) return
    this.stopAnimations()
    const current = readFrames(this.root.current)
    for (const [id, { element, bounds, kind }] of current) {
      const before = snapshot.get(id)
      if (!before || before.element !== element || before.kind !== kind)
        continue
      if (
        before.bounds.right <= bounds.left ||
        before.bounds.left >= bounds.right ||
        before.bounds.bottom <= bounds.top ||
        before.bounds.top >= bounds.bottom
      )
        continue

      const x = before.bounds.left - bounds.left
      const y = before.bounds.top - bounds.top
      const revealRight = Math.max(0, bounds.width - before.bounds.width)
      const revealBottom = Math.max(0, bounds.height - before.bounds.height)
      if (Math.abs(x) + Math.abs(y) + revealRight + revealBottom < 1) continue
      this.animate(element, [
        {
          transform: `translate(${x}px, ${y}px)`,
          clipPath: `inset(0 ${revealRight}px ${revealBottom}px 0)`,
        },
        { transform: 'none', clipPath: 'inset(0)' },
      ])
    }
  }

  componentWillUnmount() {
    this.stopAnimations()
  }

  private animate(element: HTMLElement, frames: Keyframe[]) {
    const animation = element.animate(frames, timing)
    this.animations.add(animation)
    const finish = () => {
      this.animations.delete(animation)
    }
    void animation.finished.then(finish, finish)
  }

  private stopAnimations() {
    for (const animation of this.animations) animation.cancel()
    this.animations.clear()
  }

  render() {
    return (
      <div
        className="contents"
        ref={this.root}
        data-pane-focus-expanded={this.props.focusExpanded || undefined}
      >
        {this.props.children}
      </div>
    )
  }
}
