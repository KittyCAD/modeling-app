import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import {
  billingService,
  type BillingRegistryService,
} from '@src/lib/billing/registry/contract'
import {
  BILLING_CONTEXT_DEFAULTS,
  BillingTransition,
} from '@src/lib/billing/machine'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { type Signal, signal } from '@preact/signals-core'
import { LayoutRootNode } from '@src/lib/layout/components'
import {
  DefaultLayoutPaneID,
  DefaultLayoutToolbarID,
} from '@src/lib/layout/configs/default'
import {
  AreaType,
  type Layout,
  type LayoutService,
  LayoutType,
} from '@src/lib/layout/types'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'
import {
  layoutAreaLibraryFacet,
  layoutPaneToolbarsFacet,
  layoutService,
} from '@src/registry/contracts/layout'
import { ZOOKEEPER_PROJECT_DRAWER } from '@src/lib/zookeeper/registry/contract'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import { render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { HotkeysProvider } from 'react-hotkeys-hook'
import { plugins, provide, Registry } from 'plankton'
import { describe, expect, it, vi } from 'vitest'

vi.mock(
  '@src/lib/zookeeper/components/ZookeeperConversationPaneWrapper',
  () => ({
    ZookeeperConversationPaneWrapper: () => null,
  })
)

vi.mock('@src/lib/zookeeper/components/ZookeeperProjectDrawer', () => ({
  ZookeeperProjectDrawer: () =>
    createElement('aside', { 'aria-label': 'Project drawer' }),
}))

vi.mock('@src/components/ZookeeperCreditsMenu', () => ({
  ZookeeperCreditsMenu: ({
    billingContext,
  }: {
    billingContext: { balance?: number }
  }) => createElement('span', null, billingContext.balance + ' min'),
}))

function zookeeperPaneLayout(activeIndices: number[] = [0]) {
  return {
    id: DefaultLayoutToolbarID.Right,
    label: DefaultLayoutToolbarID.Right,
    type: LayoutType.Panes,
    controlBar: { type: 'standard', actions: [] },
    side: 'inline-end',
    activeIndices,
    sizes: [100],
    splitOrientation: 'block',
    children: [
      {
        id: DefaultLayoutPaneID.Zookeeper,
        label: 'Zookeeper',
        type: LayoutType.Simple,
        areaType: AreaType.Zookeeper,
        icon: 'sparkles',
      },
    ],
  } satisfies Extract<Layout, { type: LayoutType.Panes }>
}

function createTestLayoutServiceRegistryItem(layoutSignal: Signal<Layout>) {
  const testLayoutService: LayoutService = {
    signal: layoutSignal,
    get: () => layoutSignal.value,
    set: (layout) => {
      layoutSignal.value = layout
    },
    reset: () => undefined,
    applyContributions: () => [],
    togglePane: () => zookeeperPaneLayout(),
    openPane: () => zookeeperPaneLayout(),
  }
  return [provide(layoutService, testLayoutService)]
}

describe('Zookeeper extension', () => {
  it('shows the project drawer when the layout names it, even with the pane closed', async () => {
    const { default: zookeeper } = await import('.')
    await using registry = new Registry()
    await registry.configure([zookeeper])

    const standard = zookeeperPaneLayout([])
    const drawer: Layout = {
      ...standard,
      controlBar: { type: 'contributed', id: ZOOKEEPER_PROJECT_DRAWER },
    }
    const areaLibrary = registry.get(layoutAreaLibraryFacet)
    const renderLayout = (layout: Layout) =>
      createElement(HotkeysProvider, {
        initiallyActiveScopes: ['modeling'],
        children: createElement(LayoutRootNode, {
          layout,
          getLayout: () => layout,
          setLayout: vi.fn(),
          areaLibrary,
          paneToolbars: registry.get(layoutPaneToolbarsFacet),
          showDebugPanel: false,
          notifications: [],
          artifactGraph: new Map(),
        }),
      })

    const { rerender } = render(renderLayout(standard))
    expect(
      screen.queryByRole('complementary', { name: 'Project drawer' })
    ).toBeNull()
    expect(screen.getByRole('switch', { name: 'Zookeeper' })).toBeVisible()

    rerender(renderLayout(drawer))
    expect(
      await screen.findByRole('complementary', { name: 'Project drawer' })
    ).toBeVisible()

    await registry.configure([])
    rerender(renderLayout(drawer))
    expect(
      screen.queryByRole('complementary', { name: 'Project drawer' })
    ).toBeNull()
    expect(screen.getByRole('switch', { name: 'Zookeeper' })).toBeVisible()
  })

  it('contributes the running indicator and keeps header credits visible with the pane closed', async () => {
    const { default: zookeeper } = await import('.')
    const layoutSignal = signal<Layout>(zookeeperPaneLayout())
    await using registry = new Registry()
    await registry.configure([
      zookeeper,
      createTestLayoutServiceRegistryItem(layoutSignal),
    ])

    const zookeeperArea = registry.get(layoutAreaLibraryFacet)[
      AreaType.Zookeeper
    ]
    expect(zookeeperArea).toMatchObject({
      shortcut: 'Ctrl + T',
    })
    zookeeperPromptRunningSignal.value = true
    expect(
      registry.get(layoutAreaLibraryFacet)[AreaType.Zookeeper]?.icon
    ).toBeUndefined()
    expect(
      registry.get(appHeaderEndItemsFacet).map((item) => item.id)
    ).toContain('zookeeper-credits')

    layoutSignal.value = zookeeperPaneLayout([])
    expect(registry.get(layoutAreaLibraryFacet)[AreaType.Zookeeper]?.icon).toBe(
      'loading'
    )
    expect(
      registry.get(appHeaderEndItemsFacet).map((item) => item.id)
    ).toContain('zookeeper-credits')

    layoutSignal.value = zookeeperPaneLayout()
    expect(
      registry.get(layoutAreaLibraryFacet)[AreaType.Zookeeper]?.icon
    ).toBeUndefined()

    layoutSignal.value = zookeeperPaneLayout([])
    zookeeperPromptRunningSignal.value = false
    expect(
      registry.get(layoutAreaLibraryFacet)[AreaType.Zookeeper]?.icon
    ).toBeUndefined()
  })

  it('loads the balance on a direct project visit without a chat or layout', async () => {
    const { default: zookeeper } = await import('.')
    const registry = new Registry()
    const send = vi.fn()
    const context = signal({ ...BILLING_CONTEXT_DEFAULTS, balance: 18 })
    await registry.configure([
      zookeeper,
      provide(authService, {
        token: signal('example'),
        isLoggedIn: signal(true),
        user: signal(undefined),
      } as unknown as AuthRegistryService),
      provide(billingService, {
        context,
        send,
      } as unknown as BillingRegistryService),
    ])
    const [credits] = registry.get(appHeaderEndItemsFacet)
    const view = render(createElement(credits.Component, { className: '' }))
    try {
      expect(await screen.findByText('18 min')).toBeVisible()
      expect(send).toHaveBeenCalledWith({
        type: BillingTransition.Update,
        apiToken: 'example',
      })
    } finally {
      view.unmount()
      await registry.dispose()
    }
  })

  it('provides Home and project chat without a plugin toggle', async () => {
    const { default: zookeeper } = await import('.')
    await using registry = new Registry()
    await registry.configure([zookeeper])
    expect(registry.get(plugins).map(({ id }) => id)).not.toContain('zookeeper')
    expect(registry.get(workspaceAreasFacet).map(({ id }) => id)).toEqual(
      expect.arrayContaining(['home.composer', 'ttc', 'zookeeper.recent'])
    )
    expect(
      registry.get(appHeaderEndItemsFacet).map((item) => item.id)
    ).toContain('zookeeper-credits')
  })
})
