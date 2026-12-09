import { LayoutPanelHeader } from '@src/components/layout/Panel'
import { LayoutRootNode, ViewLayoutControls } from '@src/lib/layout/components'
import { createAiCadWorkspace } from '@src/lib/layout/configs/aiCad'
import { createHybridCadWorkspace } from '@src/lib/layout/configs/cadWorkspaces'
import { dockPane } from '@src/lib/layout/docking'
import { AreaType, LayoutType } from '@src/lib/layout/types'
import type { ActionLibrary, AreaLibrary, Layout } from '@src/lib/layout/types'
import {
  findLayoutParentNode,
  togglePaneLayoutNode,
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

const allVisibleAreas: AreaLibrary = Object.fromEntries(
  Object.values(AreaType).map((type) => [
    type,
    { hide: () => false, Component: () => <div>{type} content</div> },
  ])
)

function usePluginActionDisabled() {
  const [disabledReason] = useState<string | undefined>(undefined)
  return disabledReason
}

describe('LayoutRootNode', () => {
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

  it('outlines a nested split in place on a fully collapsed vertical parent rail', () => {
    const initial = createHybridCadWorkspace()
    if (initial.type !== LayoutType.Splits) throw new Error('Expected splits')
    const [left] = initial.children
    if (left.type !== LayoutType.Panes) throw new Error('Expected left stack')
    const docked = dockPane(initial, 'logs', 'code', 'right')
    function Workspace({ paneNameAlwaysShow = false }) {
      const [layout, setLayout] = useState(docked)
      return (
        <LayoutRootNode
          enablePaneDocking
          paneNameAlwaysShow={paneNameAlwaysShow}
          layout={layout}
          getLayout={() => layout}
          setLayout={setLayout}
          areaLibrary={allVisibleAreas}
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
      fireEvent.click(screen.getByRole('button', { name: `Collapse ${label}` }))
    }
    const code = screen.getByRole('button', { name: 'Restore Code Editor' })
    const logs = screen.getByRole('button', { name: 'Restore Logs' })
    const nestedRail = code.closest<HTMLElement>('[data-pane-rail]')!
    const outline = nestedRail.parentElement!
    const parentRail = outline.closest<HTMLElement>('[data-pane-rail]')!
    expect(outline).toHaveAttribute('data-pane-rail-branch')
    expect(outline).toHaveClass('outline-1')
    expect(nestedRail).toHaveAttribute('data-pane-rail', 'vertical')
    expect(parentRail).toHaveAttribute('data-pane-rail', 'vertical')
    expect(parentRail.querySelector('[data-pane-rail-divider]')).toBeNull()
    for (const section of [...parentRail.children, ...nestedRail.children]) {
      expect(section).toHaveClass('flex-none')
      expect((section as HTMLElement).style.flexGrow).toBe('')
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
      expect(row.closest('[data-pane-rail-slot]')).toHaveClass(
        'items-stretch',
        'flex-1'
      )
      expect(row).toHaveClass('!px-1')
    }
    expect(outline).toHaveClass('self-stretch')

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
    expect(expandScene).toHaveAttribute('data-pane-collapsed-tab')
    expect(expandScene.closest('[data-onboarding-id]')).toHaveAttribute(
      'data-onboarding-id',
      'ttc-pane-button'
    )
    fireEvent.click(zookeeper)
    const restoreScene = screen.getByRole('button', {
      name: /^Restore Modeling Scene$/i,
    })
    const combinedRail = restoreScene.closest<HTMLElement>('[data-pane-rail]')!
    expect(combinedRail).toHaveAttribute('data-pane-rail', 'vertical')
    expect(within(combinedRail).getAllByRole('button')).toEqual([
      restoreScene,
      screen.getByRole('button', { name: 'Restore Zookeeper' }),
    ])
  })

  it('merges full-edge neighbors when closing the last pane in a split', () => {
    const initial = createHybridCadWorkspace()
    if (initial.type !== LayoutType.Splits) throw new Error('Expected splits')
    const [left, center] = initial.children
    if (left.type !== LayoutType.Panes || center.type !== LayoutType.Panes) {
      throw new Error('Expected pane groups')
    }
    left.children = left.children.slice(0, 1)
    left.activeIndices = [0]
    left.sizes = [100]
    left.minimizedPaneIds = []
    center.activeIndices = [1]
    center.sizes = [100]
    let latest: Layout = initial
    function Workspace() {
      const [layout, setLayout] = useState(initial)
      return (
        <LayoutRootNode
          enablePaneDocking
          layout={layout}
          getLayout={() => layout}
          setLayout={(next) => {
            latest = next
            setLayout(next)
          }}
          areaLibrary={allVisibleAreas}
          showDebugPanel={false}
          notifications={[]}
          artifactGraph={new Map()}
        />
      )
    }
    render(<Workspace />)
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Logs' }))
    fireEvent.click(screen.getByText('Close Pane', { exact: true }))

    const merged = findLayoutParentNode({
      rootLayout: latest,
      targetNodeId: 'feature-tree',
    })
    expect(
      findLayoutParentNode({ rootLayout: latest, targetNodeId: 'ttc' })
    ).toBe(merged)
    if (merged?.type !== LayoutType.Panes)
      throw new Error('Expected merged panes')
    expect(merged.splitOrientation).toBe('inline')
    expect(
      merged.activeIndices.map((index) => merged.children[index].id)
    ).toEqual(['feature-tree', 'ttc'])
    expect(merged.sizes).toEqual([70, 30])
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
  })

  it('keeps the live pane mounted when docking', () => {
    const original: Layout = {
      id: 'root',
      label: 'Workspace',
      type: LayoutType.Splits,
      orientation: 'inline',
      sizes: [25, 50, 25],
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
          id: 'center',
          label: 'Center',
          type: LayoutType.Splits,
          orientation: 'block',
          sizes: [90, 10],
          children: [
            {
              id: 'modeling-scene',
              label: 'Modeling scene',
              type: LayoutType.Simple,
              areaType: AreaType.ModelingScene,
            },
            {
              id: 'logs-group',
              label: 'Logs group',
              type: LayoutType.Panes,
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
        },
        {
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
      [AreaType.Logs]: {
        hide: () => false,
        Component: () => <div>Live logs</div>,
      },
      [AreaType.Zookeeper]: {
        hide: () => false,
        Component: () => <div>Live Zookeeper</div>,
      },
    }

    let togglePaneFocus: (() => void) | undefined
    const attachPaneFocus = (toggle: () => void) => {
      togglePaneFocus = toggle
      return () => {
        togglePaneFocus = undefined
      }
    }

    function Workspace() {
      const [layout, setLayout] = useState<Layout>(original)
      return (
        <>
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
          <LayoutRootNode
            enablePaneDocking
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
    expect(screen.getByRole('button', { name: 'Restore Logs' })).toBeVisible()
    act(() => togglePaneFocus?.())
    expect(live.getByText('Live scene')).toBeVisible()
    expect(live.getByText('Live logs')).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(input)

    const editorTitle = screen.getByRole('button', { name: 'Code Editor' })
    const header = editorTitle.closest('[data-onboarding-id]')!
    const buttons = [...header.querySelectorAll('button')]
    expect(buttons).toHaveLength(3)
    expect(buttons.at(-2)).toBe(
      screen.getByRole('button', { name: 'Format draft' })
    )
    expect(buttons.at(-1)).toBe(
      screen.getByRole('button', { name: 'Collapse Code Editor' })
    )
    expect(screen.queryByTestId('code-header')).toBeNull()
    fireEvent.click(editorTitle.firstElementChild!)
    expect(screen.queryByRole('textbox', { name: 'Draft' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Restore Code Editor' }))
    expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(input)
    fireEvent.click(
      screen.getByRole('button', { name: 'Collapse Code Editor' })
    )
    expect(screen.queryByRole('textbox', { name: 'Draft' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'View' }))
    fireEvent.click(screen.getByText('Panes', { exact: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Code Editor' }))
    expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(input)
    const grip = screen.getByRole('button', {
      name: 'Code Editor',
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
      for (const [edge, x, y] of [
        ['top', 600, 5],
        ['bottom', 600, 595],
      ] as const) {
        pointer('pointerMove', x, y)
        const fullSplit = document.querySelector(
          `[data-pane-dock-preview="${edge}"]`
        )
        expect(fullSplit).toHaveStyle({ width: '900px', height: '600px' })
        expect(fullSplit!.firstElementChild).toHaveClass('h-1.5', 'bg-primary')
      }
      const rightPane = live
        .getByText('Live Zookeeper')
        .closest('[data-pane-dock-id]')!
      vi.spyOn(rightPane, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(700, 0, 200, 600)
      )
      pointer('pointerMove', 895, 300)
      const joined = document.querySelector('[data-pane-dock-preview="bottom"]')
      expect(joined).toHaveStyle({ width: '200px', height: '600px' })
      expect(joined!.firstElementChild).toHaveClass('h-1/2', 'bg-primary/15')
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
    fireEvent.click(screen.getByRole('button', { name: 'Modeling scene' }))
    expect(live.getByText('Live scene')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Code Editor' }))
    expect(screen.getByRole('textbox', { name: 'Draft' })).toBe(input)
    expect(input).toHaveValue('In-progress edit')

    fireEvent.contextMenu(
      screen.getByRole('button', { name: 'Modeling scene' })
    )
    fireEvent.click(screen.getByText('Close Pane', { exact: true }))
    expect(screen.queryByRole('button', { name: 'Modeling scene' })).toBeNull()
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
  })
})
