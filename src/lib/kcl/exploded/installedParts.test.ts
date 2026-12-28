import { expect, it } from 'vitest'
import { installedParts } from '@src/lib/kcl/exploded/installedParts'

it('uses the installed bolts of the selected subassembly when both import the same factory', () => {
  const root = 'main.kcl'
  const tree: Record<string, string[]> = {
    [root]: ['front', 'rear'],
    front: ['bolt'],
    rear: ['bolt'],
    bolt: [],
  }
  const modules = new Map(
    Object.entries(tree).map(([path, imports]) => [
      path,
      { path, name: path, imports },
    ])
  )
  const assembly = installedParts(
    { root, modules },
    new Set(['a', 'b', 'c']),
    new Map([
      ['front', ['a', 'c']],
      ['rear', ['b']],
      ['bolt', ['a', 'b', 'consumed']],
    ])
  )
  const [front, rear] = assembly.children
  expect(front.children[0].bodies).toEqual(['a'])
  expect(rear.children[0].bodies).toEqual(['b'])
  expect(front.children[0].module).not.toBe(rear.children[0].module)
})
