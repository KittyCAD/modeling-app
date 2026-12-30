type Bounds = Pick<DOMRectReadOnly, 'left' | 'top' | 'right' | 'bottom'>

// Squared edge travel accounts for resizing as well as translation and
// penalizes sending one tile across the screen to save several short moves.
function travel(a: Bounds, b: Bounds) {
  return (
    (a.left - b.left) ** 2 +
    (a.right - b.right) ** 2 +
    (a.top - b.top) ** 2 +
    (a.bottom - b.bottom) ** 2
  )
}

/** Pair the smaller layout with a subset of the larger one at minimum total
 * cost. Unpaired tiles enter or exit. Neither content nor tree order defines
 * identity across Workspaces. */
export function matchLayout(before: Bounds[], after: Bounds[]) {
  const reversed = before.length > after.length
  const rows = reversed ? after : before
  const columns = reversed ? before : after
  const pairs = new Map<number, number>()

  // Rectangular Hungarian algorithm. Column zero starts each augmenting path.
  const rowPrice = new Array<number>(rows.length + 1).fill(0)
  const columnPrice = new Array<number>(columns.length + 1).fill(0)
  const assigned = new Array<number>(columns.length + 1).fill(0)
  const predecessor = new Array<number>(columns.length + 1).fill(0)
  for (let row = 1; row <= rows.length; row++) {
    assigned[0] = row
    let column = 0
    const distance = new Array<number>(columns.length + 1).fill(Infinity)
    const visited = new Set<number>()
    do {
      visited.add(column)
      const source = assigned[column]
      let delta = Infinity
      let nearest = 0
      for (let j = 1; j <= columns.length; j++) {
        if (visited.has(j)) continue
        const cost =
          travel(rows[source - 1], columns[j - 1]) -
          rowPrice[source] -
          columnPrice[j]
        if (cost < distance[j]) {
          distance[j] = cost
          predecessor[j] = column
        }
        if (distance[j] < delta) {
          delta = distance[j]
          nearest = j
        }
      }
      for (let j = 0; j <= columns.length; j++) {
        if (visited.has(j)) {
          rowPrice[assigned[j]] += delta
          columnPrice[j] -= delta
        } else distance[j] -= delta
      }
      column = nearest
    } while (assigned[column] !== 0)

    // Reassign earlier pairs when that shortens the layout's total travel.
    while (column !== 0) {
      const previous = predecessor[column]
      assigned[column] = assigned[previous]
      column = previous
    }
  }
  for (let column = 1; column <= columns.length; column++) {
    const row = assigned[column]
    if (!row) continue
    if (reversed) pairs.set(row - 1, column - 1)
    else pairs.set(column - 1, row - 1)
  }
  return pairs
}
