import * as T from 'three'
import { expect, it, vi } from 'vitest'
import {
  applyPatch,
  type LiveScene,
  liveLayers,
  type Replacements,
} from '@src/lib/playground/standalone/liveLayers'

function setup() {
  const live: LiveScene = {
    scene: new T.Scene(),
    camera: new T.PerspectiveCamera(),
    walls: [],
    changed: vi.fn(),
  }
  const canvas = document.createElement('canvas')
  const hud = document.createElement('div')
  return { live, canvas, hud, ...liveLayers(live, canvas, hud) }
}

it('replaces just one layer, keeps its state and retires its resources and handlers', () => {
  const { live, canvas, hud, replace, close } = setup()
  const key = vi.fn()
  const clear = vi.fn()
  const disposed = vi.fn()
  const edits: Replacements = new Map()
  edits.set('timer', (styles, data) => {
    styles.set('clock.css', 'span {color:red}')
    data.set('times.json', '[3,8]')
    data.set('tint.json', '{"color":"red"}')
    return {
      mount({ root, signal, hud, state, walls }) {
        const shape = new T.BoxGeometry()
        shape.addEventListener('dispose', disposed)
        root.add(new T.Mesh(shape), new T.Mesh(shape))
        hud.append('clock')
        canvas.addEventListener('keydown', key, { signal })
        walls.push({ minX: 0, maxX: 1, minZ: 0, maxZ: 1 })
        state.score ??= 2
        return {
          tick(dt) {
            state.score = Number(state.score) + dt
          },
          dispose: clear,
        }
      },
    }
  })
  const first: Replacements = new Map(edits)
  first.set('other', () => ({
    mount({ root }) {
      root.name = 'other'
    },
  }))
  expect(replace(first)).toBe(true)
  const [timer, other] = live.scene.children
  expect(timer.userData.edits).toEqual([
    { file: 'times.json', path: [0], before: 3 },
    { file: 'times.json', path: [1], before: 8 },
    { file: 'tint.json', path: ['color'], before: 'red' },
  ])
  expect(hud.querySelectorAll('style')).toHaveLength(1)
  live.tick?.(3, 8)
  const score = vi.fn()
  const next: Replacements = new Map()
  next.set('timer', () => ({
    mount({ state }) {
      score(state.score)
    },
  }))
  expect(replace(next)).toBe(true)
  expect(score).toHaveBeenCalledWith(5)
  expect(live.scene.children[0]).toBe(other)
  expect(live.walls).toHaveLength(0)
  expect(disposed).toHaveBeenCalledTimes(1)
  expect(clear).toHaveBeenCalledTimes(1)
  expect(hud.querySelector('style')).toBeNull()
  canvas.dispatchEvent(new Event('keydown'))
  expect(key).not.toHaveBeenCalled()
  expect(replace(edits)).toBe(true)
  canvas.dispatchEvent(new Event('keydown'))
  expect(key).toHaveBeenCalledTimes(1)
  expect(replace(new Map([['timer', null]]))).toBe(true)
  expect(live.scene.children).toEqual([other])
  expect(live.walls).toHaveLength(0)
  close()
  close()
  expect(hud.children).toHaveLength(0)
  expect(live.tick).toBeUndefined()
  expect(replace(edits)).toBe(false)
})

it('discards every staged replacement on a bad mount or declined core edit', () => {
  const { live, canvas, hud, replace, close } = setup()
  const cleanup = vi.fn()
  const key = vi.fn()
  const saved = vi.fn()
  const original: Replacements = new Map()
  original.set('a', () => ({
    mount({ state, hud }) {
      state.scores ??= [1]
      saved(state.scores)
      hud.append('old')
    },
  }))
  replace(original)
  const old = live.scene.children[0]
  const next: Replacements = new Map()
  next.set('a', () => ({
    mount({ state, hud, signal }) {
      const scores = state.scores as number[]
      scores.push(2)
      canvas.addEventListener('keydown', key, { signal })
      hud.append('new')
      return { dispose: cleanup }
    },
  }))
  expect(replace(next, () => false)).toBe(false)
  next.set('b', () => ({
    mount() {
      return {
        tick() {
          throw Error('broken')
        },
      }
    },
  }))
  expect(() => replace(next)).toThrow('broken')
  expect(cleanup).toHaveBeenCalledTimes(2)
  next.set('b', () => ({
    mount({ walls }) {
      walls.push({ minX: 2, maxX: 1, minZ: 0, maxZ: 1 })
    },
  }))
  expect(replace(next)).toEqual(
    new Error('b supplied an invalid collision box.')
  )
  expect(cleanup).toHaveBeenCalledTimes(3)
  expect(live.scene.children).toEqual([old])
  expect(hud.textContent).toBe('old')
  expect(live.changed).toHaveBeenCalledTimes(1)
  canvas.dispatchEvent(new Event('keydown'))
  expect(key).not.toHaveBeenCalled()
  replace(original)
  expect(saved).toHaveBeenLastCalledWith([1])
  close()
})

it('keeps the old styles until every dependency accepts the patch', async () => {
  const style = document.createElement('style')
  style.dataset.worldFile = 'game.css'
  style.textContent = 'div{}'
  document.head.append(style)
  try {
    const patch = {
      base: 1,
      json: { 'a.json': 3 },
      styles: { 'game.css': 'span{}' },
    }
    expect(await applyPatch(patch, undefined, () => false)).toBe(false)
    expect(style.textContent).toBe('div{}')
    expect(
      await applyPatch({ ...patch, layers: 'unused' }, undefined, () => true)
    ).toBe(false)
    expect(await applyPatch(patch, undefined, () => true)).toBe(true)
    expect(style.textContent).toBe('span{}')
  } finally {
    style.remove()
  }
})
