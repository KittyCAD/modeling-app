import { defaultLayoutConfig } from '@src/lib/layout/configs/default'
import { createAiCadWorkspace } from '@src/lib/layout/configs/aiCad'
import { createHybridCadWorkspace } from '@src/lib/layout/configs/cadWorkspaces'
import {
  canDockAtWorkspaceDivider,
  dockPane,
  dockPaneAtWorkspaceDivider,
  dockPaneAtWorkspaceEdge,
  dockPaneInRail,
  paneDockAt,
  planWorkspaceEdgeDock,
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
  it('inserts an expanded pane as its own slot in a collapsed rail', () => {
    const original = createAiCadWorkspace()
    const group = parent(original, 'code') as PaneLayout
    group.minimizedPaneIds = ['code', 'variables']
    group.tabGroups = [['code', 'files']]

    const next = dockPaneInRail(original, 'ttc', 'code', false)
    const inserted = parent(next, 'ttc') as PaneLayout
    const ids = inserted.children.map(({ id }) => id)
    expect(inserted.id).toBe(group.id)
    expect(ids.indexOf('ttc')).toBe(ids.indexOf('files') + 1)
    expect(inserted.tabGroups).toEqual([['code', 'files']])
    expect(inserted.activeIndices.map((index) => ids[index])).toEqual(['ttc'])
    expect(inserted.minimizedPaneIds).toEqual(['code', 'variables'])
  })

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

  it.each([
    ['left', 'inline', true],
    ['right', 'inline', false],
    ['top', 'block', true],
    ['bottom', 'block', false],
  ] as const)(
    'inserts a full-span split beside a stack at the %s edge',
    (edge, orientation, first) => {
      const initial = createHybridCadWorkspace()
      if (initial.type !== LayoutType.Splits) throw new Error('Expected splits')
      const left = initial.children[0]
      const right = initial.children.at(-1)
      if (left.type !== LayoutType.Panes || right?.type !== LayoutType.Panes) {
        throw new Error('Expected outer pane groups')
      }
      initial.orientation = orientation
      left.side = `${orientation}-start`
      right.side = `${orientation}-end`
      left.splitOrientation = right.splitOrientation =
        orientation === 'inline' ? 'block' : 'inline'
      const layout = first
        ? initial
        : dockPane(
            initial,
            'logs',
            'ttc',
            orientation === 'inline' ? 'bottom' : 'right'
          )
      if (layout.type !== LayoutType.Splits) throw new Error('Expected splits')
      const before = layout.children.map(({ id }) => id)
      expect(planWorkspaceEdgeDock(layout, 'code', edge)).toEqual({
        dock: edge,
      })
      const next = dockPaneAtWorkspaceEdge(layout, 'code', edge)
      if (next.type !== LayoutType.Splits) throw new Error('Expected splits')
      const inserted = next.children.at(first ? 0 : -1)
      expect(inserted).toMatchObject({
        children: [{ id: 'code' }],
        activeIndices: [0],
      })
      expect(next.id).toBe(layout.id)
      expect(
        next.children.filter((child) => child !== inserted).map(({ id }) => id)
      ).toEqual(before)
      expect(next.sizes.at(first ? 0 : -1)).toBe(25)
    }
  )

  it('counts collapsed slots at the edge and treats tabbed panes as one slot', () => {
    const original = createAiCadWorkspace()
    const stack = open(open(original, 'code'), 'files')
    const group = parent(stack, 'code') as PaneLayout
    group.minimizedPaneIds = ['files']
    togglePaneLayoutNode({
      rootLayout: stack,
      targetNodeId: 'files',
      shouldExpand: false,
      paneOpenBehavior: 'multiple',
    })
    expect(planWorkspaceEdgeDock(stack, 'ttc', 'left')).toEqual({
      dock: 'left',
    })

    const tabbed = dockPane(stack, 'files', 'code', 'stack')
    expect(planWorkspaceEdgeDock(tabbed, 'ttc', 'left')).toEqual({
      targetId: 'files',
      dock: 'top',
    })
  })

  it.each(['inline', 'block'] as const)(
    'inserts a full-span %s split between expanded cross-stacks',
    (orientation) => {
      const original = createHybridCadWorkspace()
      if (original.type !== LayoutType.Splits)
        throw new Error('Expected splits')
      const [before, after, right] = original.children
      if (before.type !== LayoutType.Panes || after.type !== LayoutType.Panes)
        throw new Error('Expected two stacks')
      original.orientation = orientation
      before.side = after.side = `${orientation}-start`
      before.splitOrientation = after.splitOrientation =
        orientation === 'inline' ? 'block' : 'inline'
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
    }
  )

  it.each([
    ['left', 'inline'],
    ['bottom', 'block'],
  ] as const)(
    'subdivides only the targeted slot for an interior %s drop',
    (edge, orientation) => {
      const initial = createHybridCadWorkspace()
      const layout =
        orientation === 'inline'
          ? initial
          : dockPaneAtWorkspaceEdge(initial, 'logs', 'top')
      const targetId = orientation === 'inline' ? 'code' : 'logs'
      const sourceId = orientation === 'inline' ? 'logs' : 'code'
      const before = parent(layout, targetId)!
      const next = dockPane(layout, sourceId, targetId, edge)
      const targetGroup = parent(next, targetId)!
      const sourceGroup = parent(next, sourceId)!
      const nested = parent(next, targetGroup.id)
      expect(next.id).toBe(layout.id)
      expect(parent(next, nested!.id)?.id).toBe(before.id)
      expect(parent(next, sourceGroup.id)).toBe(nested)
      const updated = parent(next, nested!.id) as PaneLayout
      expect(updated.sizes).toEqual((before as PaneLayout).sizes)
      expect(updated.children.map(({ id }) => id)).toEqual(
        (before as PaneLayout).children.map(({ id }) =>
          id === targetId ? nested!.id : id
        )
      )
      expect(nested).toMatchObject({
        type: LayoutType.Splits,
        orientation,
        children:
          edge === 'left'
            ? [{ id: sourceGroup.id }, { id: targetGroup.id }]
            : [{ id: targetGroup.id }, { id: sourceGroup.id }],
      })
    }
  )

  it('keeps the target tab stack together inside a new nested split', () => {
    const original = createHybridCadWorkspace()
    const stacked = dockPane(original, 'code', 'feature-tree', 'stack')
    const next = dockPane(stacked, 'logs', 'code', 'left')
    const targetGroup = parent(next, 'code')!
    expect(parent(next, 'feature-tree')).toBe(targetGroup)
    expect(targetGroup).toMatchObject({
      children: [{ id: 'feature-tree' }, { id: 'code' }],
      tabGroups: [['feature-tree', 'code']],
      activeIndices: [1],
    })
    expect(parent(next, 'files')?.id).toBe('left-toolbar')
    const parsed = parseLayoutInner(next) as Layout
    expect(parent(parsed, 'code')).toMatchObject({
      tabGroups: [['feature-tree', 'code']],
    })

    const moved = dockPane(parsed, 'logs', 'ttc', 'stack')
    expect(parent(moved, 'code')).toMatchObject({
      tabGroups: [['feature-tree', 'code']],
    })
    expect(parent(moved, parent(moved, 'code')!.id)?.id).toBe('left-toolbar')
  })

  it('joins the remaining pane if moving the source leaves only one band', () => {
    const layout = createAiCadWorkspace()
    expect(planWorkspaceEdgeDock(layout, 'ttc', 'top')).toEqual({
      targetId: 'modeling-scene',
      dock: 'left',
    })
    expect(planWorkspaceEdgeDock(layout, 'ttc', 'right')).toBeUndefined()

    const stacked = dockPane(layout, 'logs', 'ttc', 'stack')
    expect(planWorkspaceEdgeDock(stacked, 'logs', 'top')).toEqual({
      dock: 'top',
    })
  })

  it.each(['left', 'right'] as const)(
    'creates a full-height column at the %s edge beside a full-width layout',
    (edge) => {
      const original = dockPaneAtWorkspaceEdge(
        createHybridCadWorkspace(),
        'logs',
        'bottom'
      )
      const next = dockPaneAtWorkspaceEdge(original, 'code', edge)
      if (next.type !== LayoutType.Splits) throw new Error('Expected splits')
      const [column, rest] =
        edge === 'left' ? next.children : [...next.children].reverse()
      expect(next.orientation).toBe('inline')
      expect(column).toMatchObject({
        type: LayoutType.Panes,
        children: [{ id: 'code' }],
        activeIndices: [0],
      })
      expect(rest).toMatchObject({
        type: LayoutType.Splits,
        orientation: 'block',
      })
      expect(parent(next, 'code')).toBe(column)
      expect(parent(rest, 'code')).toBeUndefined()

      const joined = dockPaneAtWorkspaceEdge(next, 'variables', edge)
      expect(joined.type === LayoutType.Splits && joined.children).toHaveLength(
        2
      )
      const joinedColumn = parent(joined, 'variables')
      expect(parent(joined, 'code')).toBe(joinedColumn)
      expect(joinedColumn).toMatchObject({
        id: column.id,
        splitOrientation: 'block',
        children:
          edge === 'left'
            ? [{ id: 'variables' }, { id: 'code' }]
            : [{ id: 'code' }, { id: 'variables' }],
      })
    }
  )

  it.each(['top', 'bottom'] as const)(
    'creates a full-width row at the %s edge of Hybrid CAD',
    (edge) => {
      const original = createHybridCadWorkspace()
      const next = dockPaneAtWorkspaceEdge(original, 'logs', edge)
      if (next.type !== LayoutType.Splits) throw new Error('Expected splits')
      const [row, rest] =
        edge === 'top' ? next.children : [...next.children].reverse()
      expect(next.orientation).toBe('block')
      expect(row).toMatchObject({
        type: LayoutType.Panes,
        children: [{ id: 'logs' }],
        activeIndices: [0],
      })
      expect(rest).toMatchObject({
        type: LayoutType.Splits,
        orientation: 'inline',
      })
      expect(parent(next, 'logs')).toBe(row)
      expect(parent(rest, 'logs')).toBeUndefined()
      expect(parent(original, 'logs')).toBe(parent(original, 'modeling-scene'))
      expect(parent(next, 'modeling-scene')).toBe(parent(next, 'ttc'))

      const joined = dockPaneAtWorkspaceEdge(next, 'code', edge)
      expect(joined.type === LayoutType.Splits && joined.children).toHaveLength(
        2
      )
      const joinedRow = parent(joined, 'code')
      expect(parent(joined, 'logs')).toBe(joinedRow)
      expect(joinedRow).toMatchObject({
        id: row.id,
        splitOrientation: 'inline',
        children:
          edge === 'top'
            ? [{ id: 'code' }, { id: 'logs' }]
            : [{ id: 'logs' }, { id: 'code' }],
      })
    }
  )
  it('picks only one target based on pointer position', () => {
    expect(paneDockAt(0.5, 0.5)).toBe('stack')
    expect(paneDockAt(0.1, 0.3)).toBe('left')
    expect(paneDockAt(0.9, 0.3)).toBe('right')
    expect(paneDockAt(0.5, 0.1)).toBe('top')
    expect(paneDockAt(0.5, 0.9)).toBe('bottom')
    expect(paneDockAt(0.28, 0.4)).toBe('left')
    expect(paneDockAt(0.57, 0.3)).toBe('top')
  })

  it.each([
    ['inline', 'right'],
    ['block', 'bottom'],
  ] as const)(
    'combines newly aligned single-pane splits along the %s axis',
    (orientation, edge) => {
      const original = createHybridCadWorkspace()
      if (original.type !== LayoutType.Splits)
        throw new Error('Expected a workspace split')
      original.orientation = orientation
      const [, center, right] = original.children
      if (center.type !== LayoutType.Panes || right.type !== LayoutType.Panes) {
        throw new Error('Expected Modeling Scene and Zookeeper groups')
      }
      center.side = `${orientation}-start`
      right.side = `${orientation}-end`
      center.splitOrientation = right.splitOrientation =
        orientation === 'inline' ? 'block' : 'inline'
      const docked = dockPane(original, 'logs', 'code', 'right')
      const merged = parent(docked, 'modeling-scene')
      expect(parent(docked, 'ttc')).toBe(merged)
      expect(docked).toMatchObject({ sizes: [20, 80] })
      expect(merged).toMatchObject({
        type: LayoutType.Panes,
        splitOrientation: orientation,
        allowMultipleOpen: true,
        children: [{ id: 'modeling-scene' }, { id: 'ttc' }],
        activeIndices: [0, 1],
        sizes: [62.5, 37.5],
      })
      expect(parent(original, 'modeling-scene')).toBe(center)
      expect(center.children.map(({ id }) => id)).toEqual([
        'modeling-scene',
        'logs',
      ])
      // The drop only split the Code Editor slot. Its sub-panes share part of
      // an edge with the scene and must keep their own groups.
      const local = parent(docked, parent(docked, 'code')!.id)
      expect(local).toMatchObject({
        type: LayoutType.Splits,
        orientation: 'inline',
      })
      expect(parent(docked, parent(docked, 'logs')!.id)).toBe(local)
      expect(parent(docked, local!.id)).toMatchObject({ id: 'left-toolbar' })

      const saved = parseLayoutInner(docked) as Layout
      expect(parent(saved, 'modeling-scene')).toBe(parent(saved, 'ttc'))
      expect(parent(saved, 'ttc')).toMatchObject({
        collapsedRailOrientation: orientation,
      })
      const joined = dockPaneAtWorkspaceEdge(saved, 'logs', edge)
      expect(parent(joined, 'modeling-scene')).toBe(parent(joined, 'logs'))
      expect(parent(joined, 'logs')).toMatchObject({
        splitOrientation: orientation,
        children: [{ id: 'modeling-scene' }, { id: 'ttc' }, { id: 'logs' }],
      })
    }
  )

  it('combines an unwrapped Modeling Scene with a newly single-pane neighbor', () => {
    const original = dockPane(createAiCadWorkspace(), 'logs', 'ttc', 'bottom')
    expect(parent(original, 'modeling-scene')).toBe(original)
    const next = dockPane(original, 'logs', 'code', 'stack')
    const merged = parent(next, 'modeling-scene')
    expect(parent(next, 'ttc')).toBe(merged)
    expect(merged).toMatchObject({
      splitOrientation: 'inline',
      children: [{ id: 'modeling-scene', icon: 'model' }, { id: 'ttc' }],
      activeIndices: [0, 1],
    })
  })

  it('reorders open panes in a column without duplicating them or changing the starting layout', () => {
    const original = open(structuredClone(defaultLayoutConfig), 'code')
    const saved = structuredClone(original)
    const next = dockPane(original, 'code', 'feature-tree', 'top')
    const group = parent(next, 'code') as PaneLayout
    expect(
      group.activeIndices.map((index) => group.children[index].id).slice(0, 2)
    ).toEqual(['code', 'feature-tree'])
    expect(group.sizes.reduce((sum, size) => sum + size, 0)).toBe(100)
    expect(original).toEqual(saved)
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

  it('joins the scene column for a rectangle drop in the column direction', () => {
    const original = createAiCadWorkspace()
    const next = dockPane(original, 'code', 'modeling-scene', 'bottom')
    const group = parent(next, 'modeling-scene')
    expect(parent(next, 'code')).toBe(group)
    expect(group).toMatchObject({
      type: LayoutType.Panes,
      splitOrientation: 'block',
      children: [{ id: 'modeling-scene' }, { id: 'code' }],
      activeIndices: [0, 1],
    })
    expect(parent(next, group!.id)).toBe(next)
  })

  it('nests a perpendicular rectangle drop in the scene column', () => {
    const original = createAiCadWorkspace()
    const next = dockPane(original, 'feature-tree', 'modeling-scene', 'right')
    const sourceGroup = parent(next, 'feature-tree')!
    const sceneGroup = parent(next, 'modeling-scene')!
    const nested = parent(next, sceneGroup.id)!
    expect(nested).toMatchObject({
      type: LayoutType.Splits,
      orientation: 'inline',
      sizes: [50, 50],
      children: [{ id: sceneGroup.id }, { id: sourceGroup.id }],
    })
    const column = parent(next, nested.id)!
    expect(column).toMatchObject({
      type: LayoutType.Panes,
      splitOrientation: 'block',
    })
    expect(parent(next, column.id)).toBe(next)

    const stacked = dockPane(next, 'feature-tree', 'modeling-scene', 'stack')
    expect(parent(stacked, 'feature-tree')).toBe(
      parent(stacked, 'modeling-scene')
    )
    expect(parent(stacked, sourceGroup.id)).toBeUndefined()
    expect(
      parent(parseLayoutInner(stacked) as Layout, 'modeling-scene')
    ).toMatchObject({
      tabGroups: [['modeling-scene', 'feature-tree']],
    })
  })

  it('does not drop onto itself, its descendants, or an unavailable pane', () => {
    const original = structuredClone(defaultLayoutConfig)
    expect(dockPane(original, 'feature-tree', 'feature-tree', 'stack')).toBe(
      original
    )
    expect(dockPane(original, 'feature-tree', 'operations-list', 'right')).toBe(
      original
    )
    expect(dockPane(original, 'feature-tree', 'missing', 'left')).toBe(original)
  })
})
