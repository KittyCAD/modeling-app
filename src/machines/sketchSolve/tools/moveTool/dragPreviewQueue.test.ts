import { createDragPreviewQueue } from '@src/machines/sketchSolve/tools/moveTool/dragPreviewQueue'
import { Object3D, Vector2, Vector3 } from 'three'
import { describe, expect, it, vi } from 'vitest'

function pointer(x: number) {
  return {
    selected: new Object3D(),
    intersectionPoint: {
      twoD: new Vector2(x, 0),
      threeD: new Vector3(x, 0, 0),
    },
    mouseEvent: new MouseEvent('mousemove'),
    intersects: [],
  }
}

function latch() {
  let resolve!: () => void
  const promise = new Promise<void>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}

describe('drag preview queue', () => {
  it('coalesces a pointer burst without concurrent solves or mutable-vector drift', async () => {
    const gate = latch()
    const queue = createDragPreviewQueue({
      isActive: () => true,
      getSessionId: () => 1,
    })
    const positions: number[] = []
    let active = 0
    let maxActive = 0
    const onDrag = queue.wrapPreview(async (args) => {
      active++
      maxActive = Math.max(active, maxActive)
      positions.push(args.intersectionPoint.twoD.x)
      if (positions.length === 1) await gate.promise
      active--
    })
    const first = onDrag(pointer(1))
    const second = onDrag(pointer(2))
    const newest = pointer(3)
    const third = onDrag(newest)
    newest.intersectionPoint.twoD.setX(99)
    expect(positions).toEqual([1])
    gate.resolve()
    await Promise.all([first, second, third])
    expect(positions).toEqual([1, 3])
    expect(maxActive).toBe(1)
  })

  it('solves the final release position before committing', async () => {
    const gate = latch()
    const queue = createDragPreviewQueue({
      isActive: () => true,
      getSessionId: () => 1,
    })
    const events: string[] = []
    const onDrag = queue.wrapPreview(async (args) => {
      events.push(`preview ${args.intersectionPoint.twoD.x}`)
      if (events.length === 1) await gate.promise
    })
    const onEnd = queue.wrapEnd(() => {
      events.push('commit')
    })
    const first = onDrag(pointer(1))
    void onDrag(pointer(2))
    const end = onEnd(pointer(3))
    expect(events).toEqual(['preview 1'])
    gate.resolve()
    await Promise.all([first, end])
    expect(events).toEqual(['preview 1', 'preview 3', 'commit'])
  })

  it('does not solve the same pointer twice on release', async () => {
    const queue = createDragPreviewQueue({
      isActive: () => true,
      getSessionId: () => 1,
    })
    const preview = vi.fn()
    const commit = vi.fn()
    await queue.wrapPreview(preview)(pointer(2))
    await queue.wrapEnd(commit)(pointer(2))
    expect(preview).toHaveBeenCalledTimes(1)
    expect(commit).toHaveBeenCalledOnce()
  })

  it('drops queued movement and the commit after cancellation', async () => {
    const gate = latch()
    let active = true
    let sessionId = 1
    const queue = createDragPreviewQueue({
      isActive: () => active,
      getSessionId: () => sessionId,
    })
    const positions: number[] = []
    const onDrag = queue.wrapPreview(async (args) => {
      positions.push(args.intersectionPoint.twoD.x)
      await gate.promise
    })
    const commit = vi.fn()
    const first = onDrag(pointer(1))
    const second = onDrag(pointer(2))
    active = false
    sessionId++
    gate.resolve()
    await Promise.all([first, second])
    await queue.wrapEnd(commit)(pointer(2))
    expect(positions).toEqual([1])
    expect(commit).not.toHaveBeenCalled()
  })

  it('does not finalize an old gesture after a new drag starts', async () => {
    const gate = latch()
    let sessionId = 1
    const queue = createDragPreviewQueue({
      isActive: () => true,
      getSessionId: () => sessionId,
    })
    const positions: number[] = []
    const onDrag = queue.wrapPreview(async (args) => {
      positions.push(args.intersectionPoint.twoD.x)
      if (positions.length === 1) await gate.promise
    })
    const commit = vi.fn()
    const onEnd = queue.wrapEnd(commit)
    const first = onDrag(pointer(1))
    const oldEnd = onEnd(pointer(2))
    sessionId++
    const next = onDrag(pointer(3))
    gate.resolve()
    await Promise.all([first, oldEnd, next])
    expect(positions).toEqual([1, 3])
    expect(commit).not.toHaveBeenCalled()
    await onEnd(pointer(3))
    expect(commit).toHaveBeenCalledOnce()
  })

  it.each([false, true])(
    'waits for an issued final commit before newer previews (cancelled: %s)',
    async (cancelled) => {
      const commitStarted = latch()
      const commitGate = latch()
      let active = true
      let sessionId = 1
      let commits = 0
      const queue = createDragPreviewQueue({
        isActive: () => active,
        getSessionId: () => sessionId,
      })
      const events: string[] = []
      const onDrag = queue.wrapPreview((args) => {
        events.push(`preview ${args.intersectionPoint.twoD.x}`)
      })
      const onEnd = queue.wrapEnd(async () => {
        const commit = ++commits
        events.push(`commit ${commit} start`)
        if (commit === 1) {
          commitStarted.resolve()
          await commitGate.promise
        }
        events.push(`commit ${commit} end`)
      })
      await onDrag(pointer(1))
      const oldEnd = onEnd(pointer(1))
      await commitStarted.promise
      sessionId++
      const second = onDrag(pointer(2))
      const third = onDrag(pointer(3))
      const nextEnd = onEnd(pointer(4))
      expect(events).toEqual(['preview 1', 'commit 1 start'])
      if (cancelled) {
        active = false
        sessionId++
      }
      commitGate.resolve()
      await Promise.all([oldEnd, second, third, nextEnd])
      expect(events).toEqual(
        cancelled
          ? ['preview 1', 'commit 1 start', 'commit 1 end']
          : [
              'preview 1',
              'commit 1 start',
              'commit 1 end',
              'preview 4',
              'commit 2 start',
              'commit 2 end',
            ]
      )
    }
  )
})
