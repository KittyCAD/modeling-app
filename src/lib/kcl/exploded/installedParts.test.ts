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
  expect(front.children[1]).toMatchObject({
    module: { path: 'front', imports: [] },
    bodies: ['c'],
    children: [],
  })
  expect(rear.children[0].bodies).toEqual(['b'])
  expect(front.children[0].module).not.toBe(rear.children[0].module)
})

it('partitions installed solids once across shared factory results and local geometry', () => {
  const root = 'main.kcl'
  const modules = new Map(
    [root, 'factory', 'helper'].map((path) => [
      path,
      { path, name: path, imports: path === root ? ['factory', 'helper'] : [] },
    ])
  )
  const assembly = installedParts(
    { root, modules },
    new Set(['a', 'b', 'c', '']),
    new Map([
      ['factory', ['a', 'b']],
      ['helper', ['b']],
    ])
  )
  expect(assembly.children.map((part) => part.bodies)).toEqual([
    ['a', 'b'],
    ['c', ''],
  ])
  expect(assembly.children[1].module).not.toBe(assembly.module)
})
