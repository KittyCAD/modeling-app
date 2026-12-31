export type Point = { x: number; y: number }
export type Region = Point & { width: number; height: number }

/** All crop and pen coordinates use pixels of the frozen image. */
export function region(a: Point, b: Point): Region {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  }
}

export function imagePoint(
  point: Point,
  bounds: Region,
  image: Pick<Region, 'width' | 'height'>
): Point {
  const scale = (n: number, size: number, pixels: number) =>
    Math.round(Math.max(0, Math.min(1, n / size)) * pixels)
  return {
    x: scale(point.x - bounds.x, bounds.width, image.width),
    y: scale(point.y - bounds.y, bounds.height, image.height),
  }
}

export function contains(box: Region, point: Point) {
  return (
    point.x >= box.x &&
    point.x < box.x + box.width &&
    point.y >= box.y &&
    point.y < box.y + box.height
  )
}
