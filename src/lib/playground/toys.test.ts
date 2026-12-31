import { makeToy, type ToyKind } from '@src/lib/playground/toys'
import { Scene } from 'three'
import { describe, expect, it, vi } from 'vitest'

describe('Playground trials', () => {
  const goals: [ToyKind, string][] = [
    ['ramp', 'landed on the mark'],
    ['target', 'Bullseye!'],
    ['hoop', 'Basket!'],
    ['pins', 'Strike!'],
    ['spring', '1.85 m'],
  ]
  it.each(goals)(
    'replays %s with the same result at different frame rates',
    (kind, goal) => {
      const toy = makeToy(kind)
      const reports: string[] = []
      for (const fps of [12, 60]) {
        toy.test((report) => reports.push(report))
        for (let i = 0; i < 5 * fps; i++) toy.tick(1 / fps)
      }
      expect(reports).toHaveLength(2)
      expect(reports[0]).toContain(goal)
      expect(reports[1]).toBe(reports[0])
      toy.dispose()
    }
  )

  it.each(goals)('responds to a weaker launch for %s', (kind, goal) => {
    const toy = makeToy(kind)
    const report = vi.fn()
    toy.test(report, 0.65)
    toy.tick(5)
    expect(report).toHaveBeenCalledTimes(1)
    expect(report.mock.calls[0][0]).not.toContain(goal)
    toy.dispose()
  })

  it('measures spring travel from the moving ball', () => {
    const toy = makeToy('spring')
    const ball = toy.group.getObjectByName('Ball')
    if (!ball) throw new Error('Missing ball')
    const start = ball.position.y
    const report = vi.fn()
    toy.test(report, 1.1)
    let rise = 0
    for (let i = 0; i < 500; i++) {
      toy.tick(0.01)
      rise = Math.max(rise, ball.position.y - start)
    }
    expect(rise).toBeGreaterThan(2)
    expect(report).toHaveBeenCalledWith(
      expect.stringContaining(rise.toFixed(2))
    )
    toy.dispose()
  })

  it('cancels pending reports on restart or disposal and detaches the model', () => {
    const toy = makeToy('pins')
    const scene = new Scene()
    scene.add(toy.group)
    const stale = vi.fn()
    const current = vi.fn()
    toy.test(stale)
    toy.tick(1)
    toy.test(current)
    toy.tick(3)
    expect(current).not.toHaveBeenCalled()
    toy.tick(1)
    expect(current).toHaveBeenCalledTimes(1)
    toy.test(stale)
    toy.dispose()
    toy.tick(5)
    expect(stale).not.toHaveBeenCalled()
    expect(scene.children).toHaveLength(0)
  })
})
