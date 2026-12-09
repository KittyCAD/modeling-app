import { defaultLayoutConfig } from '@src/lib/layout/configs/default'
import { createAiCadWorkspace } from '@src/lib/layout/configs/aiCad'
import { createHybridCadWorkspace } from '@src/lib/layout/configs/cadWorkspaces'
import {
  canDockAtWorkspaceDivider,
  dockPane,
  dockPaneAtWorkspaceDivider,
  dockPaneInRail,
} from '@src/lib/layout/docking'
import { parseLayoutInner } from '@src/lib/layout/parse'
import { LayoutType } from '@src/lib/layout/types'
import type { Layout, PaneLayout } from '@src/lib/layout/types'
import {
  findLayoutParentNode,
  getOpenPanes,
  togglePaneLayoutNode,
} from '@src/lib/layout/utils'
import { describe, expect, it } from 'vitest'

function parent(rootLayout: Layout, targetNodeId: string) {
  return findLayoutParentNode({ rootLayout, targetNodeId })
}

function open(rootLayout: Layout, targetNodeId: string) {
  return togglePaneLayoutNode({
    rootLayout,
    targetNodeId,
    shouldExpand: true,
    paneOpenBehavior: 'multiple',
  })
}

describe('workspace pane docking', () => {
  it('moves a collapsed tab next to its former stack and keeps both slots collapsed', () => {
    const original = createAiCadWorkspace()
    const group = parent(original, 'code') as PaneLayout
    group.minimizedPaneIds = ['code', 'variables']
    group.tabGroups = [['code', 'files']]

    const next = dockPaneInRail(original, 'code', 'code', false)
    const reordered = parent(next, 'code') as PaneLayout
    const ids = reordered.children.map(({ id }) => id)
    expect(ids.indexOf('code')).toBe(ids.indexOf('files') + 1)
    expect(reordered.tabGroups).toEqual([])
    expect(reordered.activeIndices).toEqual([])
    expect(reordered.minimizedPaneIds).toEqual(['files', 'variables', 'code'])
  })

  it('inserts a full-width split between expanded cross-stacks', () => {
    const original = createHybridCadWorkspace()
    if (original.type !== LayoutType.Splits) throw new Error('Expected splits')
    const [before, after, right] = original.children
    if (before.type !== LayoutType.Panes || after.type !== LayoutType.Panes)
      throw new Error('Expected two stacks')
    original.orientation = 'block'
    before.side = after.side = 'block-start'
    before.splitOrientation = after.splitOrientation = 'inline'
    const divider = { splitId: original.id, beforeId: before.id }
    const next = dockPaneAtWorkspaceDivider(original, 'code', divider)
    if (next.type !== LayoutType.Splits) throw new Error('Expected splits')
    expect(next.id).toBe(original.id)
    expect(next.children).toMatchObject([
      { id: before.id },
      {
        children: [{ id: 'code' }],
        activeIndices: [0],
        splitOrientation: before.splitOrientation,
      },
      { id: after.id },
      { id: right.id },
    ])
    expect(next.sizes.reduce((sum, size) => sum + size, 0)).toBe(100)
    expect(parent(next, 'code')).toBe(next.children[1])
    expect(parent(original, 'code')).toBe(before)

    const singleton = structuredClone(original)
    togglePaneLayoutNode({
      rootLayout: singleton,
      targetNodeId: 'logs',
      shouldExpand: false,
      paneOpenBehavior: 'multiple',
    })
    expect(canDockAtWorkspaceDivider(singleton, 'code', divider)).toBe(false)
    expect(dockPaneAtWorkspaceDivider(singleton, 'code', divider)).toBe(
      singleton
    )
  })

  it('stacks two panes without closing another open pane and restores the stack slot on selection', () => {
    const original = open(
      open(structuredClone(defaultLayoutConfig), 'code'),
      'variables'
    )
    const next = dockPane(original, 'code', 'feature-tree', 'stack')
    const group = parent(next, 'code') as PaneLayout
    const openIds = () => getOpenPanes({ rootLayout: next })
    expect(openIds()).toContain('code')
    expect(openIds()).toContain('variables')
    expect(openIds()).not.toContain('feature-tree')
    const sizes = [...group.sizes]
    open(next, 'feature-tree')
    expect(openIds()).toContain('feature-tree')
    expect(openIds()).toContain('variables')
    expect(openIds()).not.toContain('code')
    expect(group.sizes).toEqual(sizes)
    const parsed = parseLayoutInner(next) as Layout
    expect(getOpenPanes({ rootLayout: parsed })).toEqual(openIds())
    expect(parent(parsed, 'feature-tree')).toMatchObject({
      tabGroups: [['feature-tree', 'code']],
      sizes,
    })
  })
})
