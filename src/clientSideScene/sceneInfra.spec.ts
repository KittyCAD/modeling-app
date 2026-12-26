import { Object3D, Vector2, Vector3 } from 'three'
import { describe, expect, it, vi } from 'vitest'

import { SceneInfra } from '@src/clientSideScene/sceneInfra'

function makeSceneInfraForCallbacksTest() {
  return new SceneInfra(
    {
      streamDimensions: { width: 1, height: 1 },
      sendSceneCommand: vi.fn(),
      subscribeTo: vi.fn(),
      subscribeToUnreliable: vi.fn(),
    } as any,
    Promise.resolve({} as any),
    () => ({}) as any
  )
}

describe('SceneInfra callback resets', () => {
  it('clears solver-only mouse down selection callback when listeners reset', () => {
    const sceneInfra = makeSceneInfraForCallbacksTest()
    const solverMouseDownSelection = vi.fn(() => false)

    sceneInfra.setCallbacks({
      onMouseDownSelection: solverMouseDownSelection,
    })
    expect(sceneInfra.onMouseDownSelection).toBe(solverMouseDownSelection)

    sceneInfra.resetMouseListeners()

    expect(sceneInfra.onMouseDownSelection).toBeUndefined()
  })
})

describe('SceneInfra sketch drags', () => {
  it('picks the ring only if a drag callback reads intersections', async () => {
    const sceneInfra = makeSceneInfraForCallbacksTest()
    const object = new Object3D()
    const point = new Vector3(1, 2, 0)
    const hits = [{ object, point, distance: 1 }]
    const raycast = vi.spyOn(sceneInfra, 'raycastRing').mockReturnValue(hits)
    vi.spyOn(sceneInfra, 'getPlaneIntersectPoint').mockReturnValue({
      intersection: hits[0],
      twoD: new Vector2(1, 2),
      threeD: point,
    })
    const positions: Vector3[] = []
    const event = new MouseEvent('mousemove', { buttons: 1 })
    sceneInfra.setCallbacks({
      onMouseDownSelection: () => true,
      onDrag: ({ intersectionPoint }) => {
        positions.push(intersectionPoint.threeD)
      },
    })
    sceneInfra.selected = {
      object,
      mouseDownVector: new Vector2(),
      hasBeenDragged: true,
    }
    await sceneInfra.onMouseMove(event)
    expect(positions).toEqual([point])
    expect(raycast).not.toHaveBeenCalled()

    sceneInfra.onDragCallback = (args) => {
      const firstRead = args.intersects
      expect(firstRead).toBe(hits)
      expect(args.intersects).toBe(firstRead)
    }
    await sceneInfra.onMouseMove(event)
    expect(raycast).toHaveBeenCalledTimes(1)
  })
})

describe('SceneInfra non-primary mouse buttons', () => {
  it('does not start sketch selection or area selection on middle mouse down', () => {
    const sceneInfra = makeSceneInfraForCallbacksTest()
    const solverMouseDownSelection = vi.fn(() => true)

    sceneInfra.setCallbacks({
      onMouseDownSelection: solverMouseDownSelection,
    })

    sceneInfra.onMouseDown(
      new MouseEvent('mousedown', { button: 1, buttons: 4 })
    )

    expect(solverMouseDownSelection).not.toHaveBeenCalled()
    expect(sceneInfra.selected).toBeNull()
    expect(sceneInfra.areaSelect).toBeNull()
  })

  it('does not send a sketch click on middle mouse up', async () => {
    const sceneInfra = makeSceneInfraForCallbacksTest()
    const onClick = vi.fn()

    sceneInfra.setCallbacks({
      onClick,
    })

    await sceneInfra.onMouseUp(
      new MouseEvent('mouseup', { button: 1, buttons: 0 })
    )

    expect(onClick).not.toHaveBeenCalled()
  })
})
