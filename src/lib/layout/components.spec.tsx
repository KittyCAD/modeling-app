import { LayoutPanelHeader } from '@src/components/layout/Panel'
import { LayoutRootNode, ViewLayoutControls } from '@src/lib/layout/components'
import { createAiCadWorkspace } from '@src/lib/layout/configs/aiCad'
import {
  createCodeCadWorkspace,
  createHybridCadWorkspace,
} from '@src/lib/layout/configs/cadWorkspaces'
import { defaultLayoutConfig } from '@src/lib/layout/configs/default'
import { dockPane, dockPaneAtWorkspaceEdge } from '@src/lib/layout/docking'
import { AreaType, LayoutType } from '@src/lib/layout/types'
import type { ActionLibrary, AreaLibrary, Layout } from '@src/lib/layout/types'
import {
  findLayoutParentNode,
  togglePaneLayoutNode,
  wrapModelingSceneInPane,
} from '@src/lib/layout/utils'
import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-resizable-panels', async () => {
  // The node export omits the layout effects that register panels.
  const browserEntry = new URL(
    'react-resizable-panels.browser.development.js',
    import.meta.resolve('react-resizable-panels')
  )
  return import(/* @vite-ignore */ browserEntry.href)
})

function usePluginActionDisabled() {
  const [disabledReason] = useState<string | undefined>(undefined)
  return disabledReason
}

describe('LayoutRootNode', () => {
  it('switches CAD workspaces in place', () => {
    const areaLibrary: AreaLibrary = Object.fromEntries(
      Object.values(AreaType).map((type) => [
        type,
        {
          hide: () => type === AreaType.Debug,
          Component: () => <div>{type} content</div>,
        },
      ])
    )
    const setLayout = vi.fn<(layout: Layout) => void>()
    function workspace(layout: Layout) {
      return (
        <LayoutRootNode
          enablePaneDocking
          paneHeaders
          layout={layout}
          getLayout={() => layout}
          setLayout={setLayout}
          areaLibrary={areaLibrary}
          showDebugPanel={false}
          notifications={[]}
          artifactGraph={new Map()}
        />
      )
    }
    const { rerender } = render(workspace(defaultLayoutConfig))
    const scene = screen.getByText('modeling content')
    for (const preset of [
      createHybridCadWorkspace,
      createAiCadWorkspace,
      createCodeCadWorkspace,
      createHybridCadWorkspace,
    ]) {
      rerender(workspace(preset()))
      expect(screen.getByText('modeling content')).toBe(scene)
      expect(scene).toBeVisible()
    }
  })

  it('starts a new focus cycle after opening a pane from the focused layout', () => {
    const initial = createAiCadWorkspace()
    togglePaneLayoutNode({
      rootLayout: initial,
      targetNodeId: 'code',
      shouldExpand: true,
      paneOpenBehavior: 'multiple',
    })
    const areaLibrary: AreaLibrary = Object.fromEntries(
      [AreaType.Code, AreaType.ModelingScene, AreaType.Zookeeper].map(
        (type) => [
          type,
          { hide: () => false, Component: () => <div>{type} content</div> },
        ]
      )
    )
    let toggleFocus: (() => void) | undefined
    const attachPaneFocus = (toggle: () => void) => {
      toggleFocus = toggle
      return () => {
        toggleFocus = undefined
      }
    }
    function Workspace() {
      const [layout, setLayout] = useState(initial)
      return (
        <LayoutRootNode
          enablePaneDocking
          paneHeaders
          attachPaneFocus={attachPaneFocus}
          layout={layout}
          getLayout={() => layout}
          setLayout={setLayout}
          areaLibrary={areaLibrary}
          showDebugPanel={false}
          notifications={[]}
          artifactGraph={new Map()}
        />
      )
    }

    const { container } = render(<Workspace />)
    const isFocused = () =>
      container.querySelector('[data-pane-focus-expanded]')
    fireEvent.focusIn(screen.getByRole('button', { name: 'Code Editor' }))
    act(() => toggleFocus?.())
    expect(isFocused()).toBeInTheDocument()
    expect(screen.getByText('codeEditor content')).toBeVisible()
    expect(screen.queryByText('modeling content')).toBeNull()

    fireEvent.click(
      screen.getByRole('button', { name: /^Restore Modeling Scene$/i })
    )
    expect(isFocused()).toBeNull()
    expect(screen.getByText('modeling content')).toBeVisible()
    expect(screen.getByText('codeEditor content')).toBeVisible()
    expect(screen.queryByText('ttc content')).toBeNull()
    const scene = screen.getByRole('button', { name: /^Modeling Scene$/i })
    expect(scene.closest('[data-pane-focused]')).toBeInTheDocument()

    act(() => toggleFocus?.())
    expect(isFocused()).toBeInTheDocument()
    expect(screen.getByText('modeling content')).toBeVisible()
    expect(screen.queryByText('codeEditor content')).toBeNull()
    act(() => toggleFocus?.())
    expect(isFocused()).toBeNull()
    expect(screen.getByText('codeEditor content')).toBeVisible()
    expect(screen.queryByText('ttc content')).toBeNull()

    act(() => toggleFocus?.())
    fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Restore Code Editor' })
    )
    fireEvent.click(screen.getByText('Close Pane', { exact: true }))
    expect(isFocused()).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Restore Code Editor' })
    ).toBeNull()
    expect(screen.getByText('modeling content')).toBeVisible()
    expect(toggleFocus).toBeUndefined()
  })

  it('rerenders toolbar actions when the action library changes', () => {
    const layout: Layout = {
      id: 'left-toolbar',
      label: 'Left toolbar',
      type: LayoutType.Panes,
      side: 'inline-start',
      activeIndices: [],
      sizes: [],
      splitOrientation: 'block',
      children: [],
      actions: [
        {
          id: 'plugin-action',
          label: 'Plugin action',
          icon: 'printer3d',
          actionType: 'plugin.action',
        },
      ],
    }
    const activeActionLibrary: ActionLibrary = {
      'plugin.action': {
        execute: vi.fn(),
        shortcutKeystrokes: ['mod+shift+s'],
        useDisabled: usePluginActionDisabled,
        useHidden: () => false,
      },
    }
    const artifactGraph = new Map()
    const notifications: boolean[] = []
    const setLayout = vi.fn()

    const { rerender } = render(
      <LayoutRootNode
        layout={layout}
        getLayout={() => layout}
        setLayout={setLayout}
        actionLibrary={activeActionLibrary}
        showDebugPanel={false}
        notifications={notifications}
        artifactGraph={artifactGraph}
      />
    )

    expect(screen.getByTestId('plugin-action-pane-button')).toBeVisible()
    expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent(
      /Ctrl\+Shift\+S|⌘⬆S/
    )

    rerender(
      <LayoutRootNode
        layout={layout}
        getLayout={() => layout}
        setLayout={setLayout}
        actionLibrary={{}}
        showDebugPanel={false}
        notifications={notifications}
        artifactGraph={artifactGraph}
      />
    )

    expect(screen.queryByTestId('plugin-action-pane-button')).toBeNull()
  })

  it.each([
    ['Split Left', 'inline', true],
    ['Split Right', 'inline', false],
    ['Split Up', 'block', true],
    ['Split Down', 'block', false],
    ['Add Tab', undefined, false],
  ] as const)(
    'places a pane from the title bar via %s',
    (label, axis, before) => {
      const layout = dockPane(
        createAiCadWorkspace(),
        'variables',
        'ttc',
        'stack'
      )
      const filesGroup = findLayoutParentNode({
        rootLayout: layout,
        targetNodeId: 'files',
      })
      if (filesGroup?.type !== LayoutType.Panes)
        throw new Error('Expected pane group')
      filesGroup.minimizedPaneIds = ['files']
      const setLayout = vi.fn<(layout: Layout) => void>()
      render(
        <LayoutRootNode
          enablePaneDocking
          paneHeaders
          layout={layout}
          getLayout={() => layout}
          setLayout={setLayout}
          areaLibrary={{
            [AreaType.ModelingScene]: {
              hide: () => false,
              Component: () => <div>Live scene</div>,
            },
            [AreaType.Code]: {
              hide: () => false,
              Component: () => <div>Live code</div>,
            },
            [AreaType.Files]: {
              hide: () => false,
              Component: () => <div>Live files</div>,
            },
            [AreaType.Variables]: {
              hide: () => false,
              Component: () => <div>Live variables</div>,
            },
            [AreaType.Zookeeper]: {
              hide: () => false,
              Component: () => <div>Live Zookeeper</div>,
            },
          }}
          showDebugPanel={false}
          notifications={[]}
          artifactGraph={new Map()}
        />
      )

      fireEvent.contextMenu(
        screen.getByRole('button', { name: /^modeling scene$/i })
      )
      fireEvent.click(screen.getByText(label, { exact: true }))
      const picker = within(screen.getByRole('dialog'))
      for (const name of [
        /^modeling scene$/i,
        'Project Files',
        'Variables',
        'Zookeeper',
      ]) {
        const unavailable = picker.getByText(name).closest('button')!
        expect(unavailable).toBeDisabled()
        fireEvent.click(unavailable)
      }
      expect(setLayout).not.toHaveBeenCalled()
      const code = picker.getByText('Code Editor').closest('button')!
      expect(code).toBeEnabled()
      fireEvent.click(code)

      const rootLayout = setLayout.mock.calls[0][0]
      const sourceGroup = findLayoutParentNode({
        rootLayout,
        targetNodeId: 'code',
      })
      const targetGroup = findLayoutParentNode({
        rootLayout,
        targetNodeId: 'modeling-scene',
      })
      expect(sourceGroup).toMatchObject({ type: LayoutType.Panes })
      if (axis === 'inline') {
        const nested = findLayoutParentNode({
          rootLayout,
          targetNodeId: targetGroup!.id,
        })
        const source = { id: sourceGroup?.id }
        const target = { id: targetGroup?.id }
        expect(nested).toMatchObject({
          type: LayoutType.Splits,
          orientation: axis,
          children: before ? [source, target] : [target, source],
        })
        expect(
          findLayoutParentNode({ rootLayout, targetNodeId: nested!.id })
        ).toMatchObject({
          type: LayoutType.Panes,
          splitOrientation: 'block',
        })
      } else if (axis === 'block') {
        expect(targetGroup).toBe(sourceGroup)
        expect(targetGroup).toMatchObject({
          splitOrientation: 'block',
          children: before
            ? [{ id: 'code' }, { id: 'modeling-scene' }]
            : [{ id: 'modeling-scene' }, { id: 'code' }],
          activeIndices: [0, 1],
        })
      } else {
        expect(targetGroup).toBe(sourceGroup)
        expect(targetGroup).toMatchObject({
          activeIndices: [1],
          tabGroups: [['modeling-scene', 'code']],
        })
      }
    }
  )

  it.each([
    ['inline', 'vertical', false],
    ['block', 'horizontal', false],
    ['block', 'horizontal', true],
  ] as const)(
    'uses a single rail for a %s split (rail %s, nested %s)',
    (orientation, direction, nested) => {
      const initial = createAiCadWorkspace()
      if (initial.type !== LayoutType.Splits) throw new Error('Expected splits')
      initial.orientation = nested ? 'inline' : orientation
      const [left, , right] = initial.children
      if (left.type !== LayoutType.Panes || right.type !== LayoutType.Panes)
        throw new Error('Expected outer panes')
      left.side = `${initial.orientation}-start`
      right.side = `${initial.orientation}-end`
      for (const id of ['code', 'logs']) {
        togglePaneLayoutNode({
          rootLayout: initial,
          targetNodeId: id,
          shouldExpand: true,
          paneOpenBehavior: 'multiple',
        })
      }
      let workspace: Layout = initial
      if (nested) {
        workspace = dockPaneAtWorkspaceEdge(initial, 'logs', 'bottom')
        const row = findLayoutParentNode({
          rootLayout: workspace,
          targetNodeId: 'logs',
        })
        if (row?.type !== LayoutType.Panes) throw new Error('Expected row')
        row.splitOrientation = 'block'
        workspace = dockPane(workspace, 'code', 'logs', 'left')
      }
      const stacked = dockPane(workspace, 'variables', 'code', 'stack')
      if (nested) {
        const codeGroup = findLayoutParentNode({
          rootLayout: stacked,
          targetNodeId: 'code',
        })!
        const railSplit = findLayoutParentNode({
          rootLayout: stacked,
          targetNodeId: codeGroup.id,
        })
        if (railSplit?.type !== LayoutType.Splits)
          throw new Error('Expected rail split')
        railSplit.sizes = [30, 70]
      }
      const areaLibrary: AreaLibrary = Object.fromEntries(
        [
          AreaType.Code,
          AreaType.Variables,
          AreaType.Logs,
          AreaType.Zookeeper,
          AreaType.ModelingScene,
        ].map((type) => [
          type,
          { hide: () => false, Component: () => <div>{type} content</div> },
        ])
      )
      let togglePaneFocus: (() => void) | undefined
      const attachPaneFocus = (toggle: () => void) => {
        togglePaneFocus = toggle
        return () => {
          togglePaneFocus = undefined
        }
      }

      function Workspace() {
        const [layout, setLayout] = useState(stacked)
        return (
          <LayoutRootNode
            enablePaneDocking
            paneHeaders
            attachPaneFocus={attachPaneFocus}
            layout={layout}
            getLayout={() => layout}
            setLayout={setLayout}
            areaLibrary={areaLibrary}
            showDebugPanel={false}
            notifications={[]}
            artifactGraph={new Map()}
          />
        )
      }

      const { container } = render(<Workspace />)
      if (nested) {
        act(() => togglePaneFocus?.())
        const focusRail = container.querySelector(
          '[data-pane-rail-branch] > [data-pane-rail="horizontal"]'
        )!
        expect(focusRail.children).toHaveLength(2)
        expect(focusRail.children[0]).toHaveStyle({ flexGrow: '0.3' })
        expect(focusRail.children[1]).toHaveStyle({ flexGrow: '0.7' })
        act(() => togglePaneFocus?.())
      }
      fireEvent.click(
        screen.getByRole('button', { name: 'Collapse Variables' })
      )
      const collapsedCode = screen.getByRole('button', {
        name: nested ? 'Expand Code Editor' : 'Code Editor',
      })
      expect(collapsedCode).toBeVisible()
      if (nested) {
        expect(collapsedCode).toHaveAttribute('data-pane-collapsed-tab')
        expect(collapsedCode).toHaveTextContent('Code Editor')
        expect(
          collapsedCode.querySelector('svg[aria-label="plus"]')
        ).toBeInTheDocument()
        expect(collapsedCode.closest('[data-pane-rail]')).toBeNull()
        expect(collapsedCode.closest('[data-onboarding-id]')).toHaveAttribute(
          'data-onboarding-id',
          'logs-pane-button'
        )
      } else {
        expect(container.querySelector('[data-pane-rail-stack]')).toBeNull()
      }
      fireEvent.click(screen.getByRole('button', { name: 'Collapse Logs' }))
      expect(screen.getByText('modeling content')).toBeVisible()
      const rail = container.querySelector(`[data-pane-rail="${direction}"]`)!
      const stack = rail.querySelector<HTMLElement>('[data-pane-rail-stack]')
      const restoreCode = within(rail as HTMLElement).getByRole('button', {
        name: 'Restore Code Editor',
      })
      const restoreVariables = within(rail as HTMLElement).getByRole('button', {
        name: 'Restore Variables',
      })
      expect(stack).toHaveClass('outline-1')
      expect(stack!.classList.contains('flex-col')).toBe(
        direction === 'vertical'
      )
      expect(stack).toContainElement(restoreCode)
      expect(stack).toContainElement(restoreVariables)
      expect(stack).not.toContainElement(
        screen.getByRole('button', { name: 'Restore Logs' })
      )
      expect(within(rail as HTMLElement).getAllByRole('button')).toHaveLength(3)
      expect(rail.querySelector('[data-pane-rail-divider]')).toBeNull()
      if (nested) {
        const outlinedRail = rail.querySelector(
          '[data-pane-rail-branch] > [data-pane-rail]'
        )!
        expect(outlinedRail.children[0]).toContainElement(stack)
        expect(outlinedRail.children[0]).toHaveStyle({ flexGrow: '0.3' })
        expect(outlinedRail.children[1]).toContainElement(
          screen.getByRole('button', { name: 'Restore Logs' })
        )
        expect(outlinedRail.children[1]).toHaveStyle({ flexGrow: '0.7' })
      }

      fireEvent.click(restoreCode)
      expect(screen.getByText('codeEditor content')).toBeVisible()
      expect(container.querySelector('[data-pane-rail-stack]')).toBeNull()
    }
  )

  it.each(['vertical', 'horizontal'] as const)(
    'outlines a nested split in place on a fully collapsed %s parent rail',
    (direction) => {
      const initial = createHybridCadWorkspace()
      if (initial.type !== LayoutType.Splits) throw new Error('Expected splits')
      const [left] = initial.children
      if (left.type !== LayoutType.Panes) throw new Error('Expected left stack')
      if (direction === 'horizontal') {
        initial.orientation = 'block'
        left.side = 'block-start'
        left.splitOrientation = 'inline'
      }
      const docked = dockPane(
        initial,
        'logs',
        'code',
        direction === 'vertical' ? 'right' : 'bottom'
      )
      const areaLibrary: AreaLibrary = Object.fromEntries(
        Object.values(AreaType).map((type) => [
          type,
          { hide: () => false, Component: () => <div>{type} content</div> },
        ])
      )
      function Workspace({ paneNameAlwaysShow = false }) {
        const [layout, setLayout] = useState(docked)
        return (
          <LayoutRootNode
            enablePaneDocking
            paneHeaders
            paneNameAlwaysShow={paneNameAlwaysShow}
            layout={layout}
            getLayout={() => layout}
            setLayout={setLayout}
            areaLibrary={areaLibrary}
            showDebugPanel={false}
            notifications={[]}
            artifactGraph={new Map()}
          />
        )
      }

      const { rerender } = render(<Workspace />)
      for (const label of [
        'Code Editor',
        'Logs',
        'Feature Tree',
        'Project Files',
        'Views',
      ]) {
        fireEvent.click(
          screen.getByRole('button', { name: `Collapse ${label}` })
        )
      }
      const code = screen.getByRole('button', { name: 'Restore Code Editor' })
      const logs = screen.getByRole('button', { name: 'Restore Logs' })
      const nestedRail = code.closest<HTMLElement>('[data-pane-rail]')!
      const outline = nestedRail.parentElement!
      const parentRail = outline.closest<HTMLElement>('[data-pane-rail]')!
      expect(outline).toHaveAttribute('data-pane-rail-branch')
      expect(outline).toHaveClass('outline-1')
      expect(nestedRail).toHaveAttribute('data-pane-rail', direction)
      expect(parentRail).toHaveAttribute('data-pane-rail', direction)
      expect(parentRail.querySelector('[data-pane-rail-divider]')).toBeNull()
      if (direction === 'vertical') {
        for (const section of [
          ...parentRail.children,
          ...nestedRail.children,
        ]) {
          expect(section).toHaveClass('flex-none')
          expect((section as HTMLElement).style.flexGrow).toBe('')
        }
      }
      expect(within(outline).getAllByRole('button')).toEqual([code, logs])
      expect(
        within(parentRail)
          .getAllByRole('button')
          .map((button) => button.getAttribute('aria-label'))
      ).toEqual([
        'Restore Feature Tree',
        'Restore Code Editor',
        'Restore Logs',
        'Restore Project Files',
        'Restore Views',
        'Restore Variables',
      ])

      rerender(<Workspace paneNameAlwaysShow />)
      for (const row of [
        code,
        logs,
        within(parentRail).getByRole('button', {
          name: 'Restore Project Files',
        }),
      ]) {
        expect(row).toHaveClass('hover:bg-3')
        if (direction === 'vertical') {
          expect(row.closest('[data-pane-rail-slot]')).toHaveClass(
            'items-stretch',
            'flex-1'
          )
          expect(row).toHaveClass('!px-1')
        } else {
          expect(row).toHaveClass('max-w-48')
        }
      }
      expect(outline).toHaveClass(
        direction === 'vertical' ? 'self-stretch' : 'self-start'
      )

      fireEvent.click(logs)
      expect(screen.getByText('logs content')).toBeVisible()
      expect(
        screen.getByRole('button', { name: 'Expand Feature Tree' })
      ).toBeVisible()

      // Removing Logs from the center joins the two full-edge neighbors.
      const scene = screen.getByRole('button', {
        name: /^Collapse Modeling Scene$/i,
      })
      const zookeeper = screen.getByRole('button', {
        name: 'Collapse Zookeeper',
      })
      expect(scene.closest('[data-panel-group]')).toBe(
        zookeeper.closest('[data-panel-group]')
      )
      fireEvent.click(scene)
      const expandScene = screen.getByRole('button', {
        name: /^Expand Modeling Scene$/i,
      })
      if (direction === 'vertical') {
        expect(expandScene).toHaveAttribute('data-pane-collapsed-tab')
        expect(expandScene.closest('[data-onboarding-id]')).toHaveAttribute(
          'data-onboarding-id',
          'ttc-pane-button'
        )
      }
      fireEvent.click(zookeeper)
      const restoreScene = screen.getByRole('button', {
        name: /^Restore Modeling Scene$/i,
      })
      const combinedRail =
        restoreScene.closest<HTMLElement>('[data-pane-rail]')!
      expect(combinedRail).toHaveAttribute('data-pane-rail', direction)
      expect(within(combinedRail).getAllByRole('button')).toEqual([
        restoreScene,
        screen.getByRole('button', { name: 'Restore Zookeeper' }),
      ])
    }
  )

  it.each(['inside a split', 'the last pane in a split'] as const)(
    'merges full-edge neighbors when closing %s',
    (scenario) => {
      const initial = createHybridCadWorkspace()
      if (initial.type !== LayoutType.Splits) throw new Error('Expected splits')
      const [left, center] = initial.children
      if (left.type !== LayoutType.Panes || center.type !== LayoutType.Panes) {
        throw new Error('Expected pane groups')
      }
      const emptyMiddle = scenario === 'the last pane in a split'
      if (emptyMiddle) {
        left.children = left.children.slice(0, 1)
        left.activeIndices = [0]
        left.sizes = [100]
        left.minimizedPaneIds = []
        center.activeIndices = [1]
        center.sizes = [100]
      }
      const areaLibrary: AreaLibrary = Object.fromEntries(
        Object.values(AreaType).map((type) => [
          type,
          { hide: () => false, Component: () => <div>{type} content</div> },
        ])
      )
      let latest: Layout = initial
      function Workspace() {
        const [layout, setLayout] = useState(initial as Layout)
        return (
          <LayoutRootNode
            enablePaneDocking
            paneHeaders
            layout={layout}
            getLayout={() => layout}
            setLayout={(next) => {
              latest = next
              setLayout(next)
            }}
            areaLibrary={areaLibrary}
            showDebugPanel={false}
            notifications={[]}
            artifactGraph={new Map()}
          />
        )
      }
      render(<Workspace />)
      fireEvent.contextMenu(screen.getByRole('button', { name: 'Logs' }))
      fireEvent.click(screen.getByText('Close Pane', { exact: true }))

      const firstId = emptyMiddle ? 'feature-tree' : 'modeling-scene'
      const merged = findLayoutParentNode({
        rootLayout: latest,
        targetNodeId: firstId,
      })
      expect(
        findLayoutParentNode({ rootLayout: latest, targetNodeId: 'ttc' })
      ).toBe(merged)
      if (merged?.type !== LayoutType.Panes)
        throw new Error('Expected merged panes')
      expect(merged.splitOrientation).toBe('inline')
      expect(
        merged.activeIndices.map((index) => merged.children[index].id)
      ).toEqual([firstId, 'ttc'])
      expect(merged.sizes).toEqual(emptyMiddle ? [70, 30] : [62.5, 37.5])
      expect(
        screen.queryByRole('button', { name: /^(Expand |Restore )?Logs$/ })
      ).toBeNull()
      expect(merged.children.map(({ id }) => id)).toContain('logs')

      fireEvent.contextMenu(screen.getByRole('button', { name: 'Zookeeper' }))
      fireEvent.click(screen.getByText('Split Left', { exact: true }))
      fireEvent.click(
        within(screen.getByRole('dialog')).getByText('Logs', { exact: true })
      )
      expect(screen.getByText('logs content')).toBeVisible()
    }
  )

  it('turns a nested rail to face the nearest open sibling and restores space when reopened', () => {
    const preset = createHybridCadWorkspace()
    if (preset.type !== LayoutType.Splits)
      throw new Error('Expected workspace splits')
    const [left, center, right] = preset.children
    if (
      left.type !== LayoutType.Panes ||
      center.type !== LayoutType.Panes ||
      right.type !== LayoutType.Panes
    ) {
      throw new Error('Expected pane groups')
    }
    const feature = left.children.find(({ id }) => id === 'feature-tree')!
    const scene = center.children.find(({ id }) => id === 'modeling-scene')!
    const upper: Layout = {
      ...preset,
      sizes: [0, 0, 100],
      children: [
        {
          ...left,
          children: left.children.filter(
            ({ id }) => id === 'files' || id === 'named-views'
          ),
          activeIndices: [],
          sizes: [],
          minimizedPaneIds: ['files', 'named-views'],
        },
        {
          ...center,
          children: center.children.filter(({ id }) => id === 'logs'),
          activeIndices: [],
          sizes: [],
          minimizedPaneIds: ['logs'],
        },
        {
          ...right,
          children: [
            {
              id: 'nested-panes',
              label: 'Nested panes',
              icon: 'model',
              type: LayoutType.Panes,
              side: 'inline-end',
              splitOrientation: 'inline',
              children: [feature, ...right.children, scene],
              activeIndices: [],
              sizes: [],
              minimizedPaneIds: ['feature-tree', 'ttc', 'modeling-scene'],
            },
          ],
        },
      ],
    }
    const initial: Layout = {
      id: 'workspace-rows',
      label: 'Workspace rows',
      type: LayoutType.Splits,
      orientation: 'block',
      sizes: [48, 52],
      children: [
        upper,
        {
          id: 'code-and-variables',
          label: 'Code and Variables',
          type: LayoutType.Panes,
          side: 'block-end',
          splitOrientation: 'inline',
          children: left.children.filter(
            ({ id }) => id === 'code' || id === 'variables'
          ),
          activeIndices: [0, 1],
          sizes: [50, 50],
        },
      ],
    }
    const areaLibrary: AreaLibrary = Object.fromEntries(
      Object.values(AreaType).map((type) => [
        type,
        { hide: () => false, Component: () => <div>{type} content</div> },
      ])
    )
    function Workspace() {
      const [layout, setLayout] = useState<Layout>(initial)
      return (
        <LayoutRootNode
          enablePaneDocking
          paneHeaders
          paneNameAlwaysShow
          layout={layout}
          getLayout={() => layout}
          setLayout={setLayout}
          areaLibrary={areaLibrary}
          showDebugPanel={false}
          notifications={[]}
          artifactGraph={new Map()}
        />
      )
    }
    const { container } = render(<Workspace />)
    const panels = () =>
      container.querySelectorAll('#workspace-rows > [data-panel]')
    const featureRail = () =>
      screen
        .getByRole('button', { name: 'Restore Feature Tree' })
        .closest('[data-pane-rail]')
    const expectNestedGroup = (direction: 'horizontal' | 'vertical') => {
      const rail = featureRail()!
      expect(rail).toHaveAttribute('data-pane-rail', direction)
      expect(rail.parentElement).toHaveAttribute(
        'data-pane-rail-branch',
        'nested-panes'
      )
      expect(rail.parentElement).toHaveClass('outline-1')
      expect(
        within(rail as HTMLElement)
          .getAllByRole('button')
          .map((button) => button.getAttribute('data-pane-tab-id'))
      ).toEqual(['feature-tree', 'ttc', 'modeling-scene'])
    }
    expect(panels()[0]).toHaveAttribute('data-panel-size', '0.0')
    expect(panels()[0]).toHaveClass('!flex-none')
    expect(panels()[1]).toHaveAttribute('data-panel-size', '100.0')
    expectNestedGroup('horizontal')
    expect(
      panels()[0].querySelector('[data-pane-rail="horizontal"]')
    ).toHaveClass('overflow-x-auto', 'overflow-y-hidden')

    fireEvent.click(screen.getByRole('button', { name: 'Restore Logs' }))
    expect(screen.getByText('logs content')).toBeVisible()
    expect(panels()[0]).toHaveAttribute('data-panel-size', '48.0')
    expect(panels()[1]).toHaveAttribute('data-panel-size', '52.0')
    expectNestedGroup('vertical')

    fireEvent.click(screen.getByRole('button', { name: 'Collapse Logs' }))
    expect(panels()[0]).toHaveAttribute('data-panel-size', '0.0')
    expect(panels()[1]).toHaveAttribute('data-panel-size', '100.0')
    expectNestedGroup('horizontal')
  })

  it('collapses Modeling Scene and Logs into one vertical rail in Hybrid CAD', () => {
    const areaLibrary: AreaLibrary = Object.fromEntries(
      Object.values(AreaType).map((type) => [
        type,
        { hide: () => false, Component: () => <div>{type} content</div> },
      ])
    )
    function Workspace() {
      const [layout, setLayout] = useState(createHybridCadWorkspace)
      return (
        <LayoutRootNode
          enablePaneDocking
          paneHeaders
          layout={layout}
          getLayout={() => layout}
          setLayout={setLayout}
          areaLibrary={areaLibrary}
          showDebugPanel={false}
          notifications={[]}
          artifactGraph={new Map()}
        />
      )
    }

    render(<Workspace />)
    const logsPanel = screen.getByText('logs content').closest('[data-panel]')
    expect(logsPanel).toHaveAttribute('data-panel-size', '10.0')
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Logs' }))
    expect(screen.getByRole('button', { name: 'Logs' })).toBeVisible()
    const scene = screen.getByRole('button', {
      name: /^Collapse Modeling Scene$/i,
    })
    expect(scene.closest('[data-panel]')).toHaveAttribute(
      'data-panel-size',
      '100.0'
    )
    fireEvent.click(scene)

    const restoreScene = screen.getByRole('button', {
      name: /^Restore Modeling Scene$/i,
    })
    const rail = restoreScene.closest('[data-pane-rail]') as HTMLElement
    expect(rail).toHaveAttribute('data-pane-rail', 'vertical')
    expect(within(rail).getAllByRole('button')).toEqual([
      restoreScene,
      screen.getByRole('button', { name: 'Restore Logs' }),
    ])

    fireEvent.click(restoreScene)
    expect(screen.getByRole('button', { name: 'Logs' })).toBeVisible()
    expect(screen.getByText('modeling content')).toBeVisible()
  })

  it.each([
    ['bottom', 'vertical', 'horizontal'],
    ['right', 'horizontal', 'vertical'],
  ] as const)(
    'preserves both rail directions after collapsing the last pane near the %s edge',
    (edge, workspaceRail, newRail) => {
      const initial = createHybridCadWorkspace()
      if (initial.type !== LayoutType.Splits) throw new Error('Expected splits')
      if (edge === 'right') {
        initial.orientation = 'block'
        for (const [index, child] of initial.children.entries()) {
          if (child.type === LayoutType.Panes) {
            child.side = index === 2 ? 'block-end' : 'block-start'
            if (index !== 1) child.splitOrientation = 'inline'
          }
        }
      }
      const initialLayout = dockPaneAtWorkspaceEdge(initial, 'logs', edge)
      const areaLibrary: AreaLibrary = Object.fromEntries(
        Object.values(AreaType).map((type) => [
          type,
          { hide: () => false, Component: () => <div>{type} content</div> },
        ])
      )
      function Workspace({ paneNameAlwaysShow = false }) {
        const [layout, setLayout] = useState(initialLayout)
        return (
          <LayoutRootNode
            enablePaneDocking
            paneHeaders
            paneNameAlwaysShow={paneNameAlwaysShow}
            layout={layout}
            getLayout={() => layout}
            setLayout={setLayout}
            areaLibrary={areaLibrary}
            showDebugPanel={false}
            notifications={[]}
            artifactGraph={new Map()}
          />
        )
      }

      const { container, rerender } = render(<Workspace />)
      const collapsePane = (label: string | RegExp) =>
        fireEvent.click(screen.getByRole('button', { name: label }))
      const railFor = (label: string) =>
        screen
          .getByRole('button', { name: `Restore ${label}` })
          .closest('[data-pane-rail]')

      for (const label of [
        'Feature Tree',
        'Code Editor',
        'Project Files',
        'Views',
      ]) {
        collapsePane(`Collapse ${label}`)
      }
      expect(railFor('Code Editor')).toHaveAttribute(
        'data-pane-rail',
        workspaceRail
      )
      collapsePane(/^Collapse Modeling scene$/i)
      collapsePane('Collapse Zookeeper')
      expect(railFor('Code Editor')).toHaveAttribute('data-pane-rail', newRail)
      collapsePane('Collapse Logs')
      expect(
        container.querySelector('[data-pane-motion-kind="expanded"]')
      ).toBeNull()
      expect(railFor('Code Editor')).toHaveAttribute(
        'data-pane-rail',
        workspaceRail
      )
      expect(railFor('Logs')).toHaveAttribute('data-pane-rail', newRail)
      const code = screen.getByRole('button', { name: 'Restore Code Editor' })
      const logs = screen.getByRole('button', { name: 'Restore Logs' })
      const verticalRail = railFor(
        workspaceRail === 'vertical' ? 'Code Editor' : 'Logs'
      )
      expect(verticalRail).toHaveClass('w-9')
      expect(code).toHaveTextContent(/^$/)
      expect(logs).toHaveTextContent(/^$/)

      rerender(<Workspace paneNameAlwaysShow />)
      expect(verticalRail).toHaveClass('w-max')
      expect(code).toHaveTextContent('Code Editor')
      expect(logs).toHaveTextContent('Logs')

      rerender(<Workspace />)
      expect(verticalRail).toHaveClass('w-9')
      expect(code).toHaveTextContent(/^$/)
      expect(logs).toHaveTextContent(/^$/)

      rerender(<Workspace paneNameAlwaysShow />)
      fireEvent.click(screen.getByRole('button', { name: 'Restore Logs' }))
      expect(screen.getByText('logs content')).toBeVisible()
      expect(railFor('Code Editor')).toHaveAttribute('data-pane-rail', newRail)
    }
  )

  it.each(['block', 'inline'] as const)(
    'preserves the order of collapsed and open panes in a %s split',
    (splitOrientation) => {
      const initial = createAiCadWorkspace()
      const group = findLayoutParentNode({
        rootLayout: initial,
        targetNodeId: 'code',
      })
      if (group?.type !== LayoutType.Panes) throw new Error('Expected panes')
      group.splitOrientation = splitOrientation
      group.tabGroups = [['code', 'variables']]
      for (const id of ['code', 'files', 'logs']) {
        togglePaneLayoutNode({
          rootLayout: initial,
          targetNodeId: id,
          shouldExpand: true,
          paneOpenBehavior: 'multiple',
        })
      }
      const areaLibrary: AreaLibrary = Object.fromEntries(
        [
          AreaType.Code,
          AreaType.Files,
          AreaType.Variables,
          AreaType.Logs,
          AreaType.Zookeeper,
          AreaType.ModelingScene,
        ].map((type) => [
          type,
          { hide: () => false, Component: () => <div>{type} content</div> },
        ])
      )
      areaLibrary[AreaType.Files] = {
        hide: () => false,
        Component: () => (
          <>
            <LayoutPanelHeader
              id="files"
              title="Project Files"
              Menu={<button type="button">File actions</button>}
            />
            <div>files content</div>
          </>
        ),
      }
      function Workspace() {
        const [layout, setLayout] = useState(initial)
        return (
          <LayoutRootNode
            enablePaneDocking
            paneHeaders
            layout={layout}
            getLayout={() => layout}
            setLayout={setLayout}
            areaLibrary={areaLibrary}
            showDebugPanel={false}
            notifications={[]}
            artifactGraph={new Map()}
          />
        )
      }
      const { container } = render(<Workspace />)
      const panelGroup = container.querySelector(
        '[data-panel-group][id="left-toolbar"]'
      )!
      const paneOrder = () =>
        Array.from(
          panelGroup.querySelectorAll('[data-panel]'),
          (panel) => panel.id
        )

      expect(paneOrder()).toEqual(['code', 'files', 'logs'])
      const code = screen.getByRole('button', { name: 'Code Editor' })
      const variables = screen.getByRole('button', { name: 'Variables' })
      const codeHeader = code.closest('[data-onboarding-id]')!
      expect([...codeHeader.querySelectorAll('button')]).toEqual([
        code,
        screen.getByRole('button', { name: 'Collapse Code Editor' }),
        variables,
      ])
      expect(variables.querySelector('svg[aria-label="plus"]')).toBeNull()
      expect(variables).toHaveClass('bg-transparent', 'hover:bg-3')
      expect(code).toHaveClass('bg-transparent', 'hover:bg-3')
      fireEvent.focusIn(code)
      expect(code.closest('.border-primary')).toContainElement(
        screen.getByRole('button', { name: 'Collapse Code Editor' })
      )
      expect(variables.closest('.border-primary')).toBeNull()
      if (splitOrientation === 'inline') {
        fireEvent.click(screen.getByRole('button', { name: 'Collapse Logs' }))
        const files = screen.getByRole('button', { name: 'Project Files' })
        const logsTab = screen.getByRole('button', { name: 'Expand Logs' })
        expect([
          ...files.closest('[data-onboarding-id]')!.querySelectorAll('button'),
        ]).toEqual([
          files,
          screen.getByRole('button', { name: 'File actions' }),
          screen.getByRole('button', { name: 'Collapse Project Files' }),
          logsTab,
        ])
        expect(
          logsTab.querySelector('svg[aria-label="plus"]')
        ).toBeInTheDocument()
        expect(logsTab).toHaveClass('bg-transparent', 'hover:bg-3')
        expect(logsTab).not.toHaveClass('bg-1')
        fireEvent.focusIn(files)
        expect(files).toHaveClass('bg-transparent', 'hover:bg-3')
        expect(files.closest('.border-primary')).toContainElement(
          screen.getByRole('button', { name: 'File actions' })
        )
        expect(logsTab.closest('.border-primary')).toBeNull()
        fireEvent.click(logsTab)
      }
      fireEvent.click(
        screen.getByRole('button', { name: 'Collapse Project Files' })
      )
      expect(paneOrder()).toEqual(['code', 'files', 'logs'])
      expect(panelGroup.querySelector('[id="files"]')).toHaveAttribute(
        'data-panel-size',
        '0.0'
      )
      fireEvent.click(screen.getByRole('button', { name: 'Variables' }))
      expect(paneOrder()).toEqual(['variables', 'files', 'logs'])
      expect(
        screen
          .getByRole('button', { name: 'Variables' })
          .closest('.border-primary')
      ).toContainElement(
        screen.getByRole('button', { name: 'Collapse Variables' })
      )
      expect(
        screen
          .getByRole('button', { name: 'Code Editor' })
          .closest('.border-primary')
      ).toBeNull()
      const restoreFiles = screen.getByRole('button', {
        name: 'Expand Project Files',
      })
      if (splitOrientation === 'inline') {
        expect(restoreFiles).toHaveAttribute('data-pane-collapsed-tab')
        expect(restoreFiles.closest('[data-onboarding-id]')).toHaveAttribute(
          'data-onboarding-id',
          'logs-pane-button'
        )
        expect(panelGroup.querySelector('[id="files"]')).not.toBeVisible()
      }
      fireEvent.click(restoreFiles)
      expect(paneOrder()).toEqual(['variables', 'files', 'logs'])
      expect(screen.getByText('files content')).toBeVisible()
    }
  )

  it.each([
    ['inline', false],
    ['block', false],
    ['inline', true],
  ] as const)(
    'resizes open %s splits across a collapsed middle split (tabbed: %s)',
    (orientation, tabbed) => {
      const initial = createAiCadWorkspace()
      if (initial.type !== LayoutType.Splits) throw new Error('Expected splits')
      initial.orientation = orientation
      if (tabbed) {
        const middle = wrapModelingSceneInPane(initial, 'modeling-scene')!
        middle.splitOrientation = 'inline'
      }
      const [left, , right] = initial.children
      if (left.type !== LayoutType.Panes || right.type !== LayoutType.Panes)
        throw new Error('Expected outer panes')
      left.side = `${orientation}-start`
      right.side = `${orientation}-end`
      togglePaneLayoutNode({
        rootLayout: initial,
        targetNodeId: 'code',
        shouldExpand: true,
        paneOpenBehavior: 'multiple',
      })
      const areaLibrary: AreaLibrary = Object.fromEntries(
        [AreaType.Code, AreaType.Zookeeper, AreaType.ModelingScene].map(
          (type) => [
            type,
            { hide: () => false, Component: () => <div>{type} content</div> },
          ]
        )
      )
      function Workspace() {
        const [layout, setLayout] = useState(initial)
        return (
          <LayoutRootNode
            enablePaneDocking
            paneHeaders
            layout={layout}
            getLayout={() => layout}
            setLayout={setLayout}
            areaLibrary={areaLibrary}
            showDebugPanel={false}
            notifications={[]}
            artifactGraph={new Map()}
          />
        )
      }
      render(<Workspace />)
      fireEvent.click(
        screen.getByRole('button', { name: /^Collapse Modeling scene$/i })
      )
      const split = document.getElementById(initial.id)!
      const [first, middle, last] = split.querySelectorAll(
        ':scope > [data-panel]'
      )
      const size = (pane: Element) =>
        Number(pane.getAttribute('data-panel-size'))
      const handle = document.getElementById(`handle-${left.id}`)!
      expect(handle).toHaveAttribute('data-panel-resize-handle-enabled', 'true')
      expect(size(middle)).toBe(0)
      if (tabbed) {
        expect(middle).not.toBeVisible()
        const tab = screen.getByRole('button', {
          name: 'Expand Modeling scene',
        })
        expect(tab).toHaveAttribute('data-pane-collapsed-tab')
        expect(tab.closest('[data-onboarding-id]')).toHaveAttribute(
          'data-onboarding-id',
          'ttc-pane-button'
        )
      }
      const firstBefore = size(first)
      const lastBefore = size(last)
      vi.spyOn(split, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 600, 600)
      )
      vi.spyOn(handle, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(300, 300, 1, 1)
      )
      function drag(delta: number) {
        for (const type of [
          'pointerDown',
          'pointerMove',
          'pointerUp',
        ] as const) {
          const offset = type === 'pointerDown' ? 0 : delta
          const event = createEvent[type](handle)
          Object.defineProperties(event, {
            isPrimary: { value: true },
            buttons: { value: type === 'pointerUp' ? 0 : 1 },
            clientX: { value: 300 + (orientation === 'inline' ? offset : 0) },
            clientY: { value: 300 + (orientation === 'block' ? offset : 0) },
          })
          fireEvent(handle, event)
          if (type === 'pointerDown')
            expect(handle).toHaveAttribute('data-resize-handle-state', 'drag')
        }
      }
      drag(-60)
      expect(size(first)).toBeLessThan(firstBefore)
      expect(size(last)).toBeGreaterThan(lastBefore)
      expect(size(middle)).toBe(0)
      drag(60)
      expect(size(first)).toBe(firstBefore)
      expect(size(last)).toBe(lastBefore)
      if (tabbed) {
        fireEvent.click(
          screen.getByRole('button', { name: 'Expand Modeling scene' })
        )
        const reopenedMiddle = split.querySelectorAll(
          ':scope > [data-panel]'
        )[1]
        expect(reopenedMiddle).toBeVisible()
        expect(size(reopenedMiddle)).toBeGreaterThan(0)
        expect(screen.getByText('modeling content')).toBeVisible()
      }
    }
  )

  it.each(['full-span', 'nested', 'workspace-edge'] as const)(
    'previews and inserts a %s split from the intended drop zone',
    (kind) => {
      const layout = createHybridCadWorkspace()
      const nested = kind === 'nested'
      const atEdge = kind === 'workspace-edge'
      const setLayout = vi.fn<(layout: Layout) => void>()
      const areaLibrary: AreaLibrary = Object.fromEntries(
        Object.values(AreaType).map((type) => [
          type,
          { hide: () => false, Component: () => <div>{type} content</div> },
        ])
      )
      const workspace = (current: Layout) => (
        <LayoutRootNode
          enablePaneDocking
          paneHeaders
          layout={current}
          getLayout={() => current}
          setLayout={setLayout}
          areaLibrary={areaLibrary}
          showDebugPanel={false}
          notifications={[]}
          artifactGraph={new Map()}
        />
      )
      const { container, rerender } = render(workspace(layout))
      const grip = screen.getByRole('button', { name: 'Code Editor' })
      const target = screen.getByText(
        nested ? 'files content' : 'modeling content'
      )
      Object.defineProperty(grip, 'setPointerCapture', { value: vi.fn() })
      vi.spyOn(
        container.querySelector('[data-pane-workspace]')!,
        'getBoundingClientRect'
      ).mockReturnValue(new DOMRect(0, 0, 1000, 600))
      vi.spyOn(
        document.getElementById('handle-left-toolbar')!,
        'getBoundingClientRect'
      ).mockReturnValue(new DOMRect(240, 0, 1, 600))
      vi.spyOn(
        target.closest('[data-pane-dock-id]')!,
        'getBoundingClientRect'
      ).mockReturnValue(
        nested ? new DOMRect(0, 180, 240, 160) : new DOMRect(241, 0, 500, 500)
      )
      const originalHitTest = Object.getOwnPropertyDescriptor(
        document,
        'elementFromPoint'
      )
      Object.defineProperty(document, 'elementFromPoint', {
        configurable: true,
        value: vi.fn(() => target),
      })
      function pointer(
        type: 'pointerDown' | 'pointerMove' | 'pointerUp',
        x: number
      ) {
        const event = createEvent[type](grip)
        Object.defineProperties(event, {
          button: { value: 0 },
          isPrimary: { value: true },
          pointerId: { value: 1 },
          clientX: { value: x },
          clientY: { value: 220 },
        })
        fireEvent(grip, event)
      }

      try {
        pointer('pointerDown', 20)
        pointer('pointerMove', nested ? 225 : 255)
        const preview = document.querySelector(
          `[data-pane-dock-preview="${nested ? 'right' : 'left'}"]`
        )!
        expect(preview.firstElementChild).toHaveClass('w-1/2', 'bg-primary/15')
        if (nested) {
          expect(preview).toHaveStyle({ top: '180px', height: '160px' })
          pointer('pointerUp', 225)
        } else {
          const x = atEdge ? 3 : 242
          pointer('pointerMove', x)
          const fullSpan = document.querySelector(
            '[data-pane-dock-preview="left"]'
          )!
          expect(fullSpan).toHaveStyle({
            left: atEdge ? '0px' : '240.5px',
            height: '600px',
          })
          expect(fullSpan.firstElementChild).toHaveClass('w-1.5', 'bg-primary')
          pointer('pointerUp', x)
        }
      } finally {
        if (originalHitTest)
          Object.defineProperty(document, 'elementFromPoint', originalHitTest)
        else Reflect.deleteProperty(document, 'elementFromPoint')
      }
      expect(setLayout).toHaveBeenCalledTimes(1)
      const next = setLayout.mock.calls[0][0]
      if (nested) {
        const files = findLayoutParentNode({
          rootLayout: next,
          targetNodeId: 'files',
        })!
        const code = findLayoutParentNode({
          rootLayout: next,
          targetNodeId: 'code',
        })!
        const local = findLayoutParentNode({
          rootLayout: next,
          targetNodeId: files.id,
        })!
        expect(local).toMatchObject({
          type: LayoutType.Splits,
          orientation: 'inline',
          children: [{ id: files.id }, { id: code.id }],
        })
        expect(
          findLayoutParentNode({ rootLayout: next, targetNodeId: local.id })?.id
        ).toBe('left-toolbar')
        rerender(workspace(next))
        expect(
          screen.getByRole('button', { name: 'Project Files' })
        ).toBeVisible()
        expect(
          screen.getByRole('button', { name: 'Code Editor' })
        ).toBeVisible()
        return
      }
      expect(next).toMatchObject({
        type: LayoutType.Splits,
        orientation: 'inline',
        children: [
          ...(atEdge
            ? [
                { children: [{ id: 'code' }], activeIndices: [0] },
                { id: 'left-toolbar' },
              ]
            : [
                { id: 'left-toolbar' },
                { children: [{ id: 'code' }], activeIndices: [0] },
              ]),
          { id: 'hybrid-cad-modeling' },
          { id: 'right-toolbar' },
        ],
      })
    }
  )

  it.each([
    ['vertical', false],
    ['horizontal', false],
    ['horizontal', true],
  ] as const)(
    'uses one insertion target per gap on a %s rail (separate groups: %s)',
    (direction, separateGroups) => {
      let layout = createHybridCadWorkspace()
      if (layout.type !== LayoutType.Splits) throw new Error('Expected splits')
      const [left] = layout.children
      if (left.type !== LayoutType.Panes) throw new Error('Expected pane group')
      const vertical = direction === 'vertical'
      layout.orientation = vertical ? 'inline' : 'block'
      layout.sizes = [0, 70, 30]
      left.side = vertical ? 'inline-start' : 'block-start'
      left.activeIndices = []
      left.sizes = []
      left.minimizedPaneIds = ['feature-tree', 'files']
      left.tabGroups = [['feature-tree', 'code']]
      if (separateGroups) {
        left.activeIndices = ['feature-tree', 'files'].map((id) =>
          left.children.findIndex((pane) => pane.id === id)
        )
        left.sizes = [50, 50]
        left.minimizedPaneIds = []
        layout.sizes = [20, 50, 30]
        layout = dockPane(layout, 'files', 'feature-tree', 'right')
        for (const id of ['feature-tree', 'files']) {
          const group = findLayoutParentNode({
            rootLayout: layout,
            targetNodeId: id,
          })
          if (group?.type !== LayoutType.Panes)
            throw new Error('Expected pane group')
          group.minimizedPaneIds = [id]
          layout = togglePaneLayoutNode({
            rootLayout: layout,
            targetNodeId: id,
            shouldExpand: false,
            paneOpenBehavior: 'multiple',
          })
        }
      }
      const destination = findLayoutParentNode({
        rootLayout: layout,
        targetNodeId: 'files',
      })!
      const setLayout = vi.fn<(layout: Layout) => void>()
      const areaLibrary: AreaLibrary = Object.fromEntries(
        Object.values(AreaType).map((type) => [
          type,
          { hide: () => false, Component: () => <div>{type} content</div> },
        ])
      )
      const { container } = render(
        <LayoutRootNode
          enablePaneDocking
          paneHeaders
          layout={layout}
          getLayout={() => layout}
          setLayout={setLayout}
          areaLibrary={areaLibrary}
          showDebugPanel={false}
          notifications={[]}
          artifactGraph={new Map()}
        />
      )
      const source = screen.getByRole('button', { name: 'Zookeeper' })
      Object.defineProperty(source, 'setPointerCapture', { value: vi.fn() })
      const rail = screen
        .getByRole('button', { name: 'Restore Project Files' })
        .closest(`[data-pane-rail="${direction}"]`)!
      const [stack, files] = rail.querySelectorAll('[data-pane-rail-slot]')
      function rect(
        start: number,
        crossStart: number,
        length: number,
        crossLength: number
      ) {
        return vertical
          ? new DOMRect(crossStart, start, crossLength, length)
          : new DOMRect(start, crossStart, length, crossLength)
      }
      vi.spyOn(
        container.querySelector('[data-pane-workspace]')!,
        'getBoundingClientRect'
      ).mockReturnValue(new DOMRect(0, 0, 900, 600))
      vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(
        rect(0, 0, 500, 36)
      )
      vi.spyOn(stack, 'getBoundingClientRect').mockReturnValue(
        rect(4, 4, 60, 28)
      )
      vi.spyOn(files, 'getBoundingClientRect').mockReturnValue(
        rect(72, 4, 28, 28)
      )
      vi.spyOn(
        stack.querySelector('button')!,
        'getBoundingClientRect'
      ).mockReturnValue(rect(8, 4, 28, 28))
      vi.spyOn(
        files.querySelector('button')!,
        'getBoundingClientRect'
      ).mockReturnValue(rect(74, 4, 24, 28))
      const originalHitTest = Object.getOwnPropertyDescriptor(
        document,
        'elementFromPoint'
      )
      Object.defineProperty(document, 'elementFromPoint', {
        configurable: true,
        value: vi.fn((x: number, y: number) => {
          const position = vertical ? y : x
          return position >= 0 && position <= 500 ? rail : null
        }),
      })
      function pointer(
        type: 'pointerDown' | 'pointerMove' | 'pointerUp',
        position: number,
        cross = 3
      ) {
        const event = createEvent[type](source)
        Object.defineProperties(event, {
          button: { value: 0 },
          isPrimary: { value: true },
          pointerId: { value: 1 },
          clientX: { value: vertical ? cross : position },
          clientY: { value: vertical ? position : cross },
        })
        fireEvent(source, event)
      }

      try {
        pointer('pointerDown', 300, 350)
        for (const position of [32, 86]) {
          pointer('pointerMove', position)
          expect(document.querySelector('[data-pane-dock-preview]')).toBeNull()
        }
        for (const position of [-3, 2, 110, 480, 503, 66, 71]) {
          pointer('pointerMove', position)
          const marker = document.querySelector(
            '[data-pane-dock-preview="rail"]'
          )
          expect(marker).toHaveStyle(
            vertical ? { height: '2px' } : { width: '2px' }
          )
          if (position === 66 || position === 71) {
            expect(marker).toHaveStyle(
              vertical ? { top: '67px' } : { left: '67px' }
            )
          } else {
            const offset = position < 4 ? '6px' : '98px'
            expect(marker).toHaveStyle(
              vertical ? { top: offset } : { left: offset }
            )
          }
        }
        pointer('pointerUp', 66)
      } finally {
        if (originalHitTest)
          Object.defineProperty(document, 'elementFromPoint', originalHitTest)
        else Reflect.deleteProperty(document, 'elementFromPoint')
      }
      expect(setLayout).toHaveBeenCalledTimes(1)
      expect(
        findLayoutParentNode({
          rootLayout: setLayout.mock.calls[0][0],
          targetNodeId: 'ttc',
        })
      ).toMatchObject({
        id: destination.id,
        children: expect.arrayContaining([
          {
            id: 'ttc',
            type: LayoutType.Simple,
            label: 'Zookeeper',
            icon: 'sparkles',
            areaType: AreaType.Zookeeper,
          },
        ]),
        activeIndices: [separateGroups ? 0 : 2],
      })
      expect(
        findLayoutParentNode({
          rootLayout: setLayout.mock.calls[0][0],
          targetNodeId: 'code',
        })
      ).toMatchObject({ tabGroups: [['feature-tree', 'code']] })
    }
  )

  it.each([false, true])(
    'keeps the live pane mounted when docking (pane headers: %s)',
    (paneHeaders) => {
      const original: Layout = {
        id: 'root',
        label: 'Workspace',
        type: LayoutType.Splits,
        orientation: 'inline',
        sizes: [35, 65],
        children: [
          {
            id: 'left-toolbar',
            label: 'Left toolbar',
            type: LayoutType.Panes,
            side: 'inline-start',
            splitOrientation: 'block',
            activeIndices: [0],
            sizes: [100],
            children: [
              {
                id: 'code',
                label: 'Code Editor',
                icon: 'code',
                type: LayoutType.Simple,
                areaType: AreaType.Code,
              },
            ],
          },
          {
            id: 'scene',
            label: 'Modeling scene',
            type: LayoutType.Simple,
            areaType: AreaType.ModelingScene,
          },
        ],
      }
      const library: AreaLibrary = {
        [AreaType.Code]: {
          hide: () => false,
          Component: ({ onClose }) => (
            <div>
              <LayoutPanelHeader
                id="code"
                title="Code Editor"
                Menu={<button type="button">Format draft</button>}
                onClose={onClose}
              />
              <input aria-label="Draft" defaultValue="Initial" />
            </div>
          ),
        },
        [AreaType.ModelingScene]: {
          hide: () => false,
          Component: () => <div>Live scene</div>,
        },
      }

      if (paneHeaders && original.type === LayoutType.Splits) {
        const scene = original.children[1]
        original.children[1] = {
          type: LayoutType.Splits,
          id: 'center',
          label: 'Center',
          orientation: 'block',
          sizes: [90, 10],
          children: [
            { ...scene, id: 'modeling-scene' },
            {
              type: LayoutType.Panes,
              id: 'logs-group',
              label: 'Logs group',
              side: 'block-end',
              splitOrientation: 'block',
              activeIndices: [0],
              sizes: [100],
              children: [
                {
                  id: 'logs',
                  label: 'Logs',
                  icon: 'logs',
                  type: LayoutType.Simple,
                  areaType: AreaType.Logs,
                },
              ],
            },
          ],
        }
        library[AreaType.Logs] = {
          hide: () => false,
          Component: () => <div>Live logs</div>,
        }
        original.sizes = [25, 50, 25]
        original.children.push({
          id: 'right-test-group',
          label: 'Right group',
          type: LayoutType.Panes,
          side: 'inline-end',
          splitOrientation: 'block',
          activeIndices: [0],
          sizes: [100],
          children: [
            {
              id: 'ttc',
              label: 'Zookeeper',
              icon: 'sparkles',
              type: LayoutType.Simple,
              areaType: AreaType.Zookeeper,
            },
          ],
        })
        library[AreaType.Zookeeper] = {
          hide: () => false,
          Component: () => <div>Live Zookeeper</div>,
        }
      }

      let togglePaneFocus: (() => void) | undefined
      const attachPaneFocus = (toggle: () => void) => {
        togglePaneFocus = toggle
        return () => {
          togglePaneFocus = undefined
        }
      }

      function Workspace() {
        const [layout, setLayout] = useState(original)
        return (
          <>
            {paneHeaders ? (
              <ViewLayoutControls
                selectWorkspace={vi.fn()}
                layout={layout}
                areaLibrary={library}
                togglePane={(targetNodeId, shouldExpand) =>
                  setLayout(
                    togglePaneLayoutNode({
                      rootLayout: structuredClone(layout),
                      targetNodeId,
                      shouldExpand,
                      paneOpenBehavior: 'multiple',
                    })
                  )
                }
              />
            ) : null}
            <LayoutRootNode
              enablePaneDocking
              paneHeaders={paneHeaders}
              attachPaneFocus={attachPaneFocus}
              layout={layout}
              getLayout={() => layout}
              setLayout={setLayout}
              areaLibrary={library}
              showDebugPanel={false}
              notifications={[]}
              artifactGraph={new Map()}
            />
          </>
        )
      }

      const { container } = render(<Workspace />)
      const live = within(container)
      const input = screen.getByRole('textbox', { name: 'Draft' })
      fireEvent.change(input, { target: { value: 'In-progress edit' } })
      if (paneHeaders) {
        fireEvent.click(screen.getByRole('button', { name: 'Logs' }))
        expect(live.queryByText('Live logs')).toBeNull()
        expect(live.getByText('Live scene')).toBeVisible()
        expect(screen.getByRole('button', { name: 'Logs' })).toBeVisible()
        fireEvent.click(screen.getByRole('button', { name: 'Expand Logs' }))
        expect(live.getByText('Live logs')).toBeVisible()

        fireEvent.focusIn(input)
        expect(
          document.querySelector(
            '[data-onboarding-id="code-pane-button"][data-pane-focused]'
          )
        ).toBeInTheDocument()
        act(() => togglePaneFocus?.())
        expect(
          document.querySelector('[data-pane-focus-expanded]')
        ).toContainElement(input)
        expect(live.queryByText('Live scene')).toBeNull()
        expect(live.queryByText('Live logs')).toBeNull()
        expect(
          screen.getByRole('button', { name: 'Restore Modeling scene' })
        ).toBeVisible()
        expect(
          screen.getByRole('button', { name: 'Restore Logs' })
        ).toBeVisible()
        act(() => togglePaneFocus?.())
        expect(live.getByText('Live scene')).toBeVisible()
        expect(live.getByText('Live logs')).toBeVisible()
        expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(input)

        const grip = screen.getByRole('button', { name: 'Code Editor' })
        const header = grip.closest('[data-onboarding-id]')!
        const buttons = [...header.querySelectorAll('button')]
        expect(buttons).toHaveLength(3)
        expect(buttons.at(-2)).toBe(
          screen.getByRole('button', { name: 'Format draft' })
        )
        expect(buttons.at(-1)).toBe(
          screen.getByRole('button', { name: 'Collapse Code Editor' })
        )
        expect(screen.queryByTestId('code-header')).toBeNull()
        fireEvent.click(grip.firstElementChild!)
        expect(screen.queryByRole('textbox', { name: 'Draft' })).toBeNull()
        fireEvent.click(
          screen.getByRole('button', { name: 'Restore Code Editor' })
        )
        expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(input)
        fireEvent.click(
          screen.getByRole('button', { name: 'Collapse Code Editor' })
        )
        expect(screen.queryByRole('textbox', { name: 'Draft' })).toBeNull()
        fireEvent.click(screen.getByRole('button', { name: 'View' }))
        fireEvent.click(screen.getByText('Panes', { exact: true }))
        fireEvent.click(screen.getByRole('button', { name: 'Code Editor' }))
        expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(input)
      }
      const grip = screen.getByRole('button', {
        name: paneHeaders ? 'Code Editor' : 'Drag Code Editor',
      })
      const scene = live.getByText('Live scene')
      const target = scene.closest('[data-pane-dock-id]')!
      vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(100, 0, 400, 400)
      )
      Object.defineProperty(grip, 'setPointerCapture', { value: vi.fn() })
      const originalHitTest = Object.getOwnPropertyDescriptor(
        document,
        'elementFromPoint'
      )
      let hitElement = scene
      Object.defineProperty(document, 'elementFromPoint', {
        configurable: true,
        value: vi.fn(() => hitElement),
      })
      function pointer(
        type: 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel',
        x: number,
        y: number
      ) {
        const event = createEvent[type](grip)
        Object.defineProperties(event, {
          button: { value: 0 },
          isPrimary: { value: true },
          pointerId: { value: 1 },
          clientX: { value: x },
          clientY: { value: y },
        })
        fireEvent(grip, event)
      }

      try {
        pointer('pointerDown', 25, 25)
        for (const [edge, x, y, edgeClass, fillSize] of [
          ['left', 110, 200, 'left-0', 'w-1/2'],
          ['right', 490, 200, 'right-0', 'w-1/2'],
          ['top', 300, 10, 'top-0', 'h-1/2'],
          ['bottom', 300, 390, 'bottom-0', 'h-1/2'],
        ] as const) {
          pointer('pointerMove', x, y)
          expect(
            document.querySelector(`[data-pane-dock-preview="${edge}"] > div`)
          ).toHaveClass(edgeClass, fillSize, 'bg-primary/15')
        }
        if (paneHeaders) {
          hitElement = live.getByText('Live logs')
          const logsPane = hitElement.closest('[data-pane-dock-id]')!
          vi.spyOn(logsPane, 'getBoundingClientRect').mockReturnValue(
            new DOMRect(100, 100, 400, 200)
          )
          pointer('pointerMove', 110, 200)
          const groupSplit = document.querySelector(
            '[data-pane-dock-preview="left"]'
          )
          expect(groupSplit).toHaveStyle({ height: '200px' })
          expect(groupSplit!.firstElementChild).toHaveClass(
            'left-0',
            'w-1/2',
            'bg-primary/15'
          )

          pointer('pointerMove', 300, 290)
          const paneSplit = document.querySelector(
            '[data-pane-dock-preview="bottom"]'
          )
          expect(paneSplit).toHaveStyle({ height: '200px' })
          expect(paneSplit!.firstElementChild).toHaveClass(
            'bottom-0',
            'h-1/2',
            'bg-primary/15'
          )
          const workspace = container.querySelector('[data-pane-workspace]')!
          vi.spyOn(workspace, 'getBoundingClientRect').mockReturnValue(
            new DOMRect(0, 0, 900, 600)
          )
          pointer('pointerMove', 110, 150)
          const besideColumn = document.querySelector(
            '[data-pane-dock-preview="left"]'
          )
          expect(besideColumn).toHaveStyle({ width: '400px', height: '200px' })
          expect(besideColumn!.firstElementChild).toHaveClass(
            'w-1/2',
            'bg-primary/15'
          )
          for (const [edge, x, y] of [
            ['top', 600, 5],
            ['bottom', 600, 595],
          ] as const) {
            pointer('pointerMove', x, y)
            const fullSplit = document.querySelector(
              `[data-pane-dock-preview="${edge}"]`
            )
            expect(fullSplit).toHaveStyle({ width: '900px', height: '600px' })
            expect(fullSplit!.firstElementChild).toHaveClass(
              'h-1.5',
              'bg-primary'
            )
          }
          const rightPane = live
            .getByText('Live Zookeeper')
            .closest('[data-pane-dock-id]')!
          vi.spyOn(rightPane, 'getBoundingClientRect').mockReturnValue(
            new DOMRect(700, 0, 200, 600)
          )
          vi.spyOn(
            rightPane.closest('[data-pane-dock-group]')!,
            'getBoundingClientRect'
          ).mockReturnValue(new DOMRect(700, 0, 200, 600))
          pointer('pointerMove', 895, 300)
          const joined = document.querySelector(
            '[data-pane-dock-preview="bottom"]'
          )
          expect(joined).toHaveStyle({ width: '200px', height: '600px' })
          expect(joined!.firstElementChild).toHaveClass(
            'h-1/2',
            'bg-primary/15'
          )
          hitElement = live.getByText('Live Zookeeper')
          pointer('pointerMove', 890, 300)
          expect(
            document.querySelector('[data-pane-dock-preview="right"] > div')
          ).toHaveClass('w-1/2', 'bg-primary/15')

          vi.spyOn(
            document.getElementById('handle-center')!,
            'getBoundingClientRect'
          ).mockReturnValue(new DOMRect(700, 0, 1, 600))
          pointer('pointerMove', 704, 300)
          expect(
            document.querySelector('[data-pane-dock-preview="bottom"] > div')
          ).toHaveClass('h-1/2', 'bg-primary/15')
          pointer('pointerMove', 715, 300)
          expect(
            document.querySelector('[data-pane-dock-preview="left"] > div')
          ).toHaveClass('w-1/2', 'bg-primary/15')
          pointer('pointerMove', 5, 300)
          expect(document.querySelector('[data-pane-dock-preview]')).toBeNull()
          hitElement = scene
        }
        pointer('pointerCancel', 110, 200)
        expect(document.querySelector('[data-pane-dock-preview]')).toBeNull()
        expect(scene).toBeVisible()
        fireEvent.click(grip, { detail: 1 })
        expect(input).toBeVisible()

        pointer('pointerDown', 25, 25)
        pointer('pointerMove', 300, 200)
        expect(
          document.querySelector('[data-pane-dock-preview="stack"]')
        ).toBeInTheDocument()
        pointer('pointerUp', 300, 200)
        expect(document.querySelector('[data-pane-dock-preview]')).toBeNull()
      } finally {
        if (originalHitTest)
          Object.defineProperty(document, 'elementFromPoint', originalHitTest)
        else Reflect.deleteProperty(document, 'elementFromPoint')
      }

      expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(input)
      expect(input).toHaveValue('In-progress edit')

      expect(live.queryByText('Live scene')).toBeNull()
      fireEvent.click(
        paneHeaders
          ? screen.getByRole('button', { name: 'Modeling scene' })
          : screen.getByTestId('scene-pane-button')
      )
      expect(live.getByText('Live scene')).toBeVisible()
      fireEvent.click(
        paneHeaders
          ? screen.getByRole('button', { name: 'Code Editor' })
          : screen.getByTestId('code-pane-button')
      )
      expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(input)
      expect(input).toHaveValue('In-progress edit')

      if (paneHeaders) {
        fireEvent.contextMenu(
          screen.getByRole('button', { name: 'Modeling scene' })
        )
        fireEvent.click(screen.getByText('Close Pane', { exact: true }))
        expect(
          screen.queryByRole('button', { name: 'Modeling scene' })
        ).toBeNull()
        expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(input)

        fireEvent.click(screen.getByRole('button', { name: 'View' }))
        fireEvent.click(screen.getByText('Panes', { exact: true }))
        fireEvent.click(screen.getByTestId('modeling-scene-pane-button'))
        fireEvent.click(
          screen.getByRole('button', { name: 'Collapse Code Editor' })
        )
        const collapsedCode = screen.getByRole('button', {
          name: 'Expand Code Editor',
        })
        fireEvent.click(collapsedCode)
        expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(input)
        fireEvent.click(
          screen.getByRole('button', { name: 'Collapse Code Editor' })
        )
        fireEvent.contextMenu(
          screen.getByRole('button', { name: 'Modeling scene' })
        )
        fireEvent.click(
          screen.getByText('Close All Panes in Split', { exact: true })
        )
        expect(
          screen.queryByRole('button', {
            name: /^(Expand |Restore )?Code Editor$/,
          })
        ).toBeNull()
        expect(live.queryByText('Live scene')).toBeNull()
        expect(live.queryByText('Live logs')).toBeNull()
      }
    }
  )
})
