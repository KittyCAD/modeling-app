import { computed, signal } from '@preact/signals-core'
import { createElement, lazy, Suspense } from 'react'
import { contribute, factory } from 'plankton'
import {
  modelingInteractionViewsFacet,
  type ModelingViewContext,
} from '@src/lib/kcl/registry/contract'
import { observations as userFeatures } from '@src/registry/contracts/userFeatures'
import { engineSceneViewExtensionsFacet } from '@src/registry/contracts/engineScene'
import {
  FILE_COMMAND_SCOPES,
  observations as commandsInput,
  provideCommand,
  provideCommandScope,
} from '@src/registry/contracts/commands'
import {
  findKeymapItemForCommand,
  keymapKeystrokesDisplay,
  keymapEventOwnersFacet,
  keymapScopesFacet,
  keymapService,
  provideKeymapItem,
} from '@src/registry/contracts/keymap'
import { inputs, observe, observeService } from '@src/registry/inputs'
import type { SceneBrowserControls } from '@src/lib/sceneBrowser/SceneBrowser'
import usePlatform from '@src/hooks/usePlatform'
import { useSignals } from '@preact/signals-react/runtime'
import type { ModelingFeatureTreeSurface } from '@src/lib/featureTree/editorView'
import type { ReadonlySignal } from '@preact/signals-core'
import type { ZooFeatureTree } from '@kittycad/ui-components/web-components'
import { FEATURE_TREE_EDIT_EVENT } from '@src/lib/sceneBrowser/commands'
import { isSceneBrowserEnabled } from '@src/lib/sceneBrowser/featureFlag'

const toggleCommand = 'zds.sceneBrowser.toggle'
const browserScope = 'scene-browser.focused'
const treeBindings = [
  {
    id: 'zds.featureTree.focusActions',
    title: 'Focus tree row actions',
    keys: ['f2'],
    run: (tree: ZooFeatureTree) => tree.focusActions(),
  },
  {
    id: 'zds.featureTree.focusRow',
    title: 'Return to tree row',
    keys: ['escape'],
    run: (tree: ZooFeatureTree) => tree.focusRow(),
  },
  {
    id: 'zds.featureTree.contextMenu',
    title: 'Open tree row context menu',
    keys: ['shift+f10'],
    run: (tree: ZooFeatureTree) => tree.requestContextMenu(),
  },
  {
    id: 'zds.featureTree.edit',
    title: 'Edit focused feature',
    keys: ['shift+enter', 'shift+space'],
    run: (tree: ZooFeatureTree) => {
      const nodeId = tree.focusedNodeId
      if (nodeId)
        tree.dispatchEvent(
          new CustomEvent(FEATURE_TREE_EDIT_EVENT, { detail: { nodeId } })
        )
    },
  },
] as const

function findTree(target: EventTarget | null) {
  return target instanceof Element
    ? target.closest<ZooFeatureTree>('zoo-feature-tree')
    : null
}

export function ownsBrowserTreeKey(event: KeyboardEvent) {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey)
    return false
  if (
    !event
      .composedPath()
      .some(
        (target) =>
          target instanceof HTMLElement && target.tagName === 'ZOO-FEATURE-TREE'
      )
  )
    return false
  if (
    event
      .composedPath()
      .some(
        (target) =>
          target instanceof HTMLElement &&
          target.matches(
            'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
          )
      )
  )
    return false
  return (
    event.key.length === 1 ||
    [
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Home',
      'End',
      'Enter',
    ].includes(event.key)
  )
}

const SceneBrowserPort = lazy(async () => {
  const { SceneBrowserPort } = await import(
    '@src/lib/sceneBrowser/SceneBrowserPort'
  )
  return { default: SceneBrowserPort }
})

const keymapInput = inputs({
  keymap: observeService(keymapService),
  scopes: observe(keymapScopesFacet),
})

export const sceneBrowserExtension = factory({
  dependencies: { userFeatures, keymapInput, commandsInput },
  create: ({ userFeatures, keymapInput, commandsInput }) => {
    const enabled = computed(() =>
      isSceneBrowserEnabled(userFeatures.userFeaturesService.current.value)
    )
    const viewports = signal<ReadonlyMap<HTMLElement, () => void>>(new Map())
    const active = signal<HTMLElement | undefined>(undefined)
    const focusedTree = signal<ZooFeatureTree | null>(null)
    const findTarget = () => {
      const registered = viewports.value
      const selected = active.value
      if (selected && registered.has(selected)) return registered.get(selected)
      return registered.size === 1
        ? registered.values().next().value
        : undefined
    }
    function makeControls(): SceneBrowserControls {
      const collapsed = signal(false)
      const toggle = () => {
        collapsed.value = !collapsed.peek()
      }
      return {
        collapsed,
        toggle,
        bindViewport: (viewport) => {
          viewports.value = new Map(viewports.peek()).set(viewport, toggle)
          const activate = () => {
            active.value = viewport
          }
          let removeScope: (() => void) | undefined
          let lastTree: ZooFeatureTree | null = null
          const clearTree = () => {
            removeScope?.()
            removeScope = undefined
            if (focusedTree.peek() === lastTree) focusedTree.value = null
            lastTree = null
          }
          const blur = (event: FocusEvent) => {
            if (lastTree && findTree(event.relatedTarget) !== lastTree)
              clearTree()
          }
          const focus = (event: FocusEvent) => {
            activate()
            const tree = findTree(event.target)
            if (tree === lastTree) return
            clearTree()
            if (!tree) return
            lastTree = tree
            focusedTree.value = tree
            const scopes = commandsInput.commandScopeService.current.peek()
            scopes?.applyScope(browserScope)
            removeScope = () => scopes?.removeScope(browserScope)
          }
          viewport.addEventListener('focusin', focus)
          viewport.addEventListener('focusout', blur)
          viewport.addEventListener('pointerdown', activate, { capture: true })
          return () => {
            viewport.removeEventListener('focusin', focus)
            viewport.removeEventListener('focusout', blur)
            clearTree()
            viewport.removeEventListener('pointerdown', activate, {
              capture: true,
            })
            const remaining = new Map(viewports.peek())
            remaining.delete(viewport)
            viewports.value = remaining
            if (active.peek() === viewport) active.value = undefined
          }
        },
      }
    }

    function Browser({
      controls,
      surface,
    }: {
      controls: SceneBrowserControls
      surface?: ReadonlySignal<ModelingFeatureTreeSurface | undefined>
    }) {
      useSignals()
      const platform = usePlatform()
      const keymap = keymapInput.keymap.current.value
      const shortcut = keymapKeystrokesDisplay(
        keymap &&
          findKeymapItemForCommand(
            keymap.keymap.value,
            toggleCommand,
            keymap.getCurrentScopes(),
            keymapInput.scopes.value
          )?.keystrokes,
        platform
      )
      return createElement(
        Suspense,
        { fallback: null },
        createElement(SceneBrowserPort, { controls, surface, shortcut })
      )
    }
    const legacyControls = makeControls()
    const controlsByView = new WeakMap<
      ModelingViewContext,
      SceneBrowserControls
    >()
    return {
      items: [
        provideCommandScope({
          id: browserScope,
          displayName: 'Scene browser focused',
          priority: 500,
        }),
        contribute(keymapEventOwnersFacet, () => ({
          id: 'scene-browser',
          scope: browserScope,
          owns: ownsBrowserTreeKey,
        })),
        ...treeBindings.flatMap((binding) => [
          provideCommand({
            id: binding.id,
            name: binding.id,
            groupId: 'sceneBrowser',
            displayName: binding.title,
            icon: 'model',
            needsReview: false,
            scopes: [browserScope],
            get disabled() {
              return !enabled.value || !focusedTree.value?.isConnected
            },
            get hideFromSearch() {
              return !enabled.value || !focusedTree.value?.isConnected
            },
            onSubmit: () => {
              const tree = focusedTree.peek()
              if (enabled.peek() && tree?.isConnected) binding.run(tree)
            },
          }),
          ...binding.keys.map((key, index) =>
            provideKeymapItem({
              id: index === 0 ? binding.id : binding.id + '.' + index,
              command: binding.id,
              title: binding.title,
              source: 'Scene browser',
              when: [browserScope],
              keystrokes: [key],
            })
          ),
        ]),
        contribute(engineSceneViewExtensionsFacet, () => ({
          id: 'scene-browser',
          zone: 'left' as const,
          order: 0,
          shouldRegister: () => enabled.value,
          Component: () => createElement(Browser, { controls: legacyControls }),
        })),
        contribute(modelingInteractionViewsFacet, () => ({
          id: 'scene-browser',
          matches: (context) => enabled.value && !!context.featureTreeSurface,
          create: (context) => {
            const controls = controlsByView.get(context) ?? makeControls()
            controlsByView.set(context, controls)
            return {
              Component: () =>
                createElement(
                  'div',
                  {
                    className:
                      'pointer-events-auto absolute top-0 left-0 z-10 max-h-full max-w-full',
                  },
                  createElement(Browser, {
                    controls,
                    surface: context.featureTreeSurface,
                  })
                ),
            }
          },
        })),
        provideCommand({
          id: toggleCommand,
          name: toggleCommand,
          groupId: 'sceneBrowser',
          displayName: 'Toggle scene browser',
          icon: 'model',
          scopes: [...FILE_COMMAND_SCOPES, browserScope],
          needsReview: false,
          get disabled() {
            return !enabled.value || !findTarget()
          },
          get hideFromSearch() {
            return !enabled.value
          },
          onSubmit: () => enabled.peek() && findTarget()?.(),
        }),
        provideKeymapItem({
          id: toggleCommand,
          command: toggleCommand,
          title: 'Toggle scene browser',
          source: 'Scene browser',
          when: [...FILE_COMMAND_SCOPES, browserScope],
          keystrokes: ['shift+t'],
        }),
      ],
    }
  },
})

export default sceneBrowserExtension
