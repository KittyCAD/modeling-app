import { deepEqual, equal } from 'node:assert/strict'
import { test } from 'node:test'
import { closeArea, splitArea, starterWorkspace, updateNode } from './model.ts'

test('splitting and closing the active area keeps its containing tabs valid', () => {
  const { root } = starterWorkspace('test', 'Test')
  const split = splitArea(root, 'info', 'vertical', 'detail', 'second-info')
  if (split.kind !== 'split' || split.second.kind !== 'tabs') throw new Error('Expected starter tabs')
  equal(split.second.active, 'detail')
  deepEqual(split.second.children.map(({ id }) => id), ['detail', 'preview'])

  const closed = closeArea(split, 'info')
  if (closed?.kind !== 'split' || closed.second.kind !== 'tabs') throw new Error('Expected remaining tabs')
  equal(closed.second.active, 'second-info')
  deepEqual(closed.second.children.map(({ id }) => id), ['second-info', 'preview'])
  deepEqual(closeArea(closed, 'second-info')?.kind, 'split')
})

test('collapse retains the split ratio and closing its sibling promotes the remaining subtree', () => {
  const { root } = starterWorkspace('test', 'Test')
  if (root.kind !== 'split') throw new Error('Expected a split')
  const resized = updateNode(root, 'main', (node) =>
    node.kind === 'split' ? { ...node, ratio: .61, collapsed: 'first' } : node,
  )
  if (resized.kind !== 'split') throw new Error('Expected a split')
  equal(resized.ratio, .61)
  equal(resized.collapsed, 'first')
  deepEqual(closeArea(resized, 'canvas'), root.second)
})
