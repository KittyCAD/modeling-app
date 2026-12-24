export type Point = { x: number; y: number; alt: boolean }
export type Rect = { x: number; y: number; width: number; height: number }
export type Candidate<T> = { value: T; distance: number; key: string }

/** The current target keeps a small lead so tiny pointer movements don't flip a preview. */
export function closest<T>(
  options: readonly Candidate<T>[],
  previous?: string,
  resistance = 6
) {
  let best: Candidate<T> | undefined
  const score = (c: Candidate<T>) =>
    c.distance - (c.key === previous ? resistance : 0)
  for (const candidate of options)
    if (!best || score(candidate) < score(best)) best = candidate
  return best
}
export function snap(
  value: number,
  stops: readonly number[],
  radius: number,
  previous?: number
) {
  if (
    previous !== undefined &&
    stops.includes(previous) &&
    Math.abs(value - previous) < radius * 1.6
  )
    return previous
  const nearest = closest(
    stops.map((stop) => ({
      key: String(stop),
      value: stop,
      distance: Math.abs(value - stop),
    }))
  )
  return nearest && nearest.distance <= radius ? nearest.value : value
}

export type Drag<T> = {
  candidates: (point: Point) => readonly Candidate<T>[]
  preview: (next: T | undefined, point: Point) => void
  commit: (result: T) => void
  clear: () => void
}

export type Outcome<T> = { key: string; value: T; landing: Rect }

/**
 * Adapted from the model-driven approach in Horowitz, Blinn, and Heer,
 * “Declarative Dragging” (UIST ’26). https://doi.org/10.1145/3830398.3830556
 *
 * Measure each legal future once. Two actions can put the item in the same
 * rectangle, so the domain scores the action as well as its landing position.
 */
export function prepareDrag<Action, Result>({
  actions,
  project,
  distance,
}: {
  actions: readonly Action[]
  project: (action: Action) => Outcome<Result> | undefined
  distance: (point: Point, outcome: Outcome<Result>) => number
}) {
  const outcomes = actions.flatMap((action) => {
    const outcome = project(action)
    return outcome ? [outcome] : []
  })
  return (point: Point): Candidate<Result>[] =>
    outcomes.map((outcome) => ({
      key: outcome.key,
      value: outcome.value,
      distance: distance(point, outcome),
    }))
}

/** A gesture owns its preview. Only the final position can authorize a drop. */
export function createGesture<T>(start: Pick<Point, 'x' | 'y'>, drag: Drag<T>) {
  let moved = false
  let finished = false
  let choice: Candidate<T> | undefined

  function move(point: Point) {
    if (
      finished ||
      (!moved && Math.hypot(point.x - start.x, point.y - start.y) < 5)
    )
      return
    moved = true
    choice = closest(drag.candidates(point), choice?.key)
    drag.preview(choice?.value, point)
  }
  function cancel() {
    if (finished) return
    finished = true
    if (moved) drag.clear()
  }
  return {
    move,
    cancel,
    get moved() {
      return moved
    },
    release(point: Point) {
      move(point)
      if (finished) return
      cancel()
      if (choice) drag.commit(choice.value)
    },
  }
}
