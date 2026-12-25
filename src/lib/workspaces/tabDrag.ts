import { prepareDrag, type Rect, type Point } from '@src/lib/dragging/gesture'

export type TabDrop = { index: number; offsets: ReadonlyMap<string, number> }

/** Predict the whole strip for each destination, preserving variable Tab widths. */
export function tabCandidates(
  tabs: readonly { id: string; box: Rect; home: boolean }[],
  from: number,
  strip: Rect,
  pointerX: number
) {
  const source = tabs[from]
  if (tabs.length < 2 || !source) return () => []
  const gap = tabs[1].box.x - tabs[0].box.x - tabs[0].box.width
  const grab = pointerX - source.box.x
  const positions = prepareDrag({
    actions: tabs.map((_, index) => index),
    project(index) {
      if (tabs[index].home !== source.home) return
      const order = tabs.slice()
      order.splice(index, 0, ...order.splice(from, 1))
      let x = tabs[0].box.x
      const offsets = new Map<string, number>()
      for (const tab of order) {
        offsets.set(tab.id, x - tab.box.x)
        x += tab.box.width + gap
      }
      const { y, width, height } = source.box
      return {
        key: tabs[index].id,
        value: { index, offsets },
        landing: {
          x: source.box.x + (offsets.get(source.id) ?? 0),
          y,
          width,
          height,
        },
      }
    },
    distance: (point, { landing }) => Math.abs(landing.x + grab - point.x),
  })
  return (point: Point) =>
    point.y < strip.y - 24 || point.y > strip.y + strip.height + 24
      ? []
      : positions(point)
}
