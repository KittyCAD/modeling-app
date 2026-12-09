import { createAiCadWorkspace } from '@src/lib/layout/configs/aiCad'
import {
  createCodeCadWorkspace,
  createHybridCadWorkspace,
} from '@src/lib/layout/configs/cadWorkspaces'
import { defaultLayoutConfig } from '@src/lib/layout/configs/default'
import type { Layout, WorkspacePreset } from '@src/lib/layout/types'
import {
  applyPaneOpenBehavior,
  findLayoutParentNode,
  getOpenPanes,
  togglePaneLayoutNode,
} from '@src/lib/layout/utils'
import { handleLayoutMenuAction } from '@src/menu/layoutMenu'
import type { ZooMenuItemConstructorOptions } from '@src/menu/roles'
import { modelingViewRole } from '@src/menu/viewRole'
import type { BrowserWindow, MenuItem } from 'electron'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { name: 'Zoo Design Studio' } }))

describe('View layout menu', () => {
  it('sends pane and workspace entries to the window that opened the menu', () => {
    const send = vi.fn()
    const window = { webContents: { send } } as unknown as BrowserWindow
    const submenus = modelingViewRole(window)
      .submenu as ZooMenuItemConstructorOptions[]
    const panes = submenus.find(({ label }) => label === 'Panes')
      ?.submenu as ZooMenuItemConstructorOptions[]
    const workspaces = submenus.find(({ label }) => label === 'Workspace')
      ?.submenu as ZooMenuItemConstructorOptions[]
    expect(workspaces.map(({ label }) => label)).toEqual([
      'Hybrid CAD',
      'AI CAD',
      'Code CAD',
    ])
    for (const item of [
      panes.find(({ label }) => label === 'Code Editor'),
      ...workspaces,
    ]) {
      item?.click?.({} as MenuItem, window, {})
    }
    expect(send.mock.calls).toEqual([
      ['menu-action-clicked', { menuLabel: 'View.Panes.KCL code' }],
      ['menu-action-clicked', { menuLabel: 'View.Workspace.Hybrid CAD' }],
      ['menu-action-clicked', { menuLabel: 'View.Workspace.AI CAD' }],
      ['menu-action-clicked', { menuLabel: 'View.Workspace.Code CAD' }],
    ])
  })

  it('toggles panes in either direction and replaces rearranged layouts with a preset', () => {
    let root: Layout = structuredClone(defaultLayoutConfig)
    const service = {
      togglePane: (targetNodeId: string) => {
        root = togglePaneLayoutNode({
          rootLayout: root,
          targetNodeId,
          paneOpenBehavior: 'multiple',
        })
        return root
      },
      reset: vi.fn((preset?: WorkspacePreset) => {
        switch (preset) {
          case 'ai-cad':
            root = createAiCadWorkspace()
            break
          case 'code-cad':
            root = createCodeCadWorkspace()
            break
          case 'hybrid-cad':
            root = createHybridCadWorkspace()
            break
          case undefined:
            root = structuredClone(defaultLayoutConfig)
        }
      }),
    }
    const open = () => getOpenPanes({ rootLayout: root })
    const codeWasOpen = open().includes('code')
    handleLayoutMenuAction(service, 'View.Panes.KCL code')
    expect(open().includes('code')).toBe(!codeWasOpen)
    handleLayoutMenuAction(service, 'View.Panes.KCL code')
    expect(open().includes('code')).toBe(codeWasOpen)
    handleLayoutMenuAction(service, 'View.Panes.Modeling scene')
    expect(
      findLayoutParentNode({ rootLayout: root, targetNodeId: 'modeling-scene' })
    ).toMatchObject({ activeIndices: [] })
    handleLayoutMenuAction(service, 'View.Panes.Modeling scene')
    expect(open()).toContain('modeling-scene')
    handleLayoutMenuAction(service, 'View.Workspace.AI CAD')
    expect(root).toMatchObject({ orientation: 'inline', sizes: [0, 50, 50] })
    expect(open()).toEqual(['ttc'])
    handleLayoutMenuAction(service, 'View.Panes.Views')
    expect(open()).toContain('named-views')
    handleLayoutMenuAction(service, 'View.Workspace.Code CAD')
    expect(root).toMatchObject({ orientation: 'inline', sizes: [0, 50, 50] })
    expect(open()).toEqual(['code'])
    expect(
      findLayoutParentNode({ rootLayout: root, targetNodeId: 'ttc' })
    ).toMatchObject({ id: 'left-toolbar' })
    handleLayoutMenuAction(service, 'View.Workspace.Hybrid CAD')
    root = applyPaneOpenBehavior(root, 'single')
    expect(open()).toEqual([
      'feature-tree',
      'code',
      'files',
      'named-views',
      'modeling-scene',
      'logs',
      'ttc',
    ])
    expect(root).toMatchObject({
      sizes: [20, 50, 30],
      children: [
        { id: 'left-toolbar', minimizedPaneIds: ['variables'] },
        {
          id: 'hybrid-cad-modeling',
          splitOrientation: 'block',
          sizes: [90, 10],
          children: [{ id: 'modeling-scene' }, { id: 'logs' }],
        },
        { id: 'right-toolbar', children: [{ id: 'ttc' }] },
      ],
    })
    expect(
      findLayoutParentNode({ rootLayout: root, targetNodeId: 'debug' })
    ).toBeUndefined()
  })
})
