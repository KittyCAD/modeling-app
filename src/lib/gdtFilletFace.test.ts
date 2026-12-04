import type { Point3d } from '@kittycad/lib'
import { describe, expect, it } from 'vitest'
import {
  getCircularFrameGeometry,
  type CircularFaceBoundary,
} from '@src/lib/gdtCircularFrame'
import { getFilletProfileGeometry } from '@src/lib/gdtFilletFace'

describe('fillet-face radius', () => {
  it('uses a circular seam or matching end arcs and rejects ambiguous profiles', () => {
    const arc = (
      radius: number,
      seam = false,
      closed = false
    ): CircularFaceBoundary => ({
      ...getCircularFrameGeometry([
        { x: radius, y: 0, z: 0 },
        { x: radius, y: radius, z: 0 },
        { x: 0, y: radius, z: 0 },
      ])!,
      id: 'profile',
      parentId: 'body',
      sideFaces: [],
      seam,
      closed,
    })
    expect(
      getFilletProfileGeometry([arc(2, true), arc(8), arc(10)])?.radius
    ).toBeCloseTo(2)
    expect(
      getFilletProfileGeometry([arc(2), arc(8), arc(2), arc(10)])?.radius
    ).toBeCloseTo(2)
    expect(getFilletProfileGeometry([arc(2)])).toBeUndefined()
    expect(
      getFilletProfileGeometry([arc(2), arc(2), arc(8), arc(8)])
    ).toBeUndefined()
    expect(
      getFilletProfileGeometry([arc(2, true), arc(3, true)])
    ).toBeUndefined()
    expect(
      getFilletProfileGeometry([arc(8, false, true), arc(8, false, true)])
    ).toBeUndefined()
  })
  it('measures scaled and rotated profile geometry and rejects ellipses', () => {
    const points = [
      { x: 2, y: 0, z: 0 },
      { x: 2, y: 2, z: 0 },
      { x: 0, y: 2, z: 0 },
    ]
    const transform = (p: Point3d): Point3d => ({
      x: 100 + 3 * p.z,
      y: -20 + 3 * p.x,
      z: 10 + 3 * p.y,
    })
    const geometry = getCircularFrameGeometry(points.map(transform))!
    expect(
      getFilletProfileGeometry([
        {
          ...geometry,
          id: 'profile',
          parentId: 'body',
          sideFaces: [],
          closed: false,
          seam: true,
        },
      ])?.radius
    ).toBeCloseTo(6)
    expect(
      getCircularFrameGeometry(points.map((p) => ({ ...p, y: p.y * 2 })))
    ).toBeUndefined()
  })
  it('places a fillet label on the selected profile edge side', () => {
    const profile = getCircularFrameGeometry([
      { x: 10, y: 0, z: 8 },
      { x: 10, y: 0, z: 10 },
      { x: 8, y: 0, z: 10 },
    ])!
    expect(profile.framePlane).toBe('XZ')
    expect(profile.radius).toBeCloseTo(2)
    expect(profile.radial.x).toBeGreaterThan(0)
    expect(profile.radial.z).toBeGreaterThan(0)
  })
})
