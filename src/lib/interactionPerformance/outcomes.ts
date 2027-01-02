import { interactions } from '@src/lib/interactionPerformance/definitions'
import type { InteractionDefinition } from '@src/lib/interactionPerformance/types'

function matchesControl(target: Element, testId: string) {
  return !!target.closest(`[data-testid="${testId}"]`)
}

// The same harness drives both sides of a comparison across the Workspace cutover.
function pane(testId: string, legacyPanel: string, label: string) {
  const button = (expanded: boolean) =>
    `[data-testid="${testId}"][aria-pressed="${expanded}"], button[aria-label="${expanded ? 'Collapse' : 'Expand'} ${label}"][aria-expanded="${expanded}"]`
  return {
    open: button(false),
    close: button(true),
    panel: `:is(${legacyPanel}, section[aria-label="${label}"])`,
  }
}

export const panes = {
  code: pane(interactions.codePaneOpen.testId, '#code-pane', 'Text Editor'),
  files: pane(
    interactions.filesPaneOpen.testId,
    '#files-pane',
    'Project Files'
  ),
  tree: pane(
    interactions.featureTreeOpen.testId,
    '#operations-list-pane',
    'Feature Tree'
  ),
}

function isVisible(element: Element | null | undefined) {
  return Boolean(
    element?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  )
}

function transitionsEnded(element: Element | null) {
  return !element
    ?.getAnimations({ subtree: true })
    .some(
      (animation) =>
        animation instanceof CSSTransition && animation.playState === 'running'
    )
}

function firstSketchGroup(document: Document) {
  return document.querySelector(
    `${panes.tree.panel} [data-testid="operation-group-caret"]`
  )
}

function matchesSketchGroup(target: Element, expanded: boolean) {
  const control = target.closest('[data-testid="operation-group-caret"]')
  return Boolean(
    control &&
      control === firstSketchGroup(target.ownerDocument) &&
      control.getAttribute('aria-expanded') === String(expanded)
  )
}

const transformButtonSelector =
  '[data-testid="toolbar"] [data-onboarding-id="transform-dropdown-button"]'

function matchesTransformMenu(target: Element, expanded: boolean) {
  return (
    target.closest(transformButtonSelector)?.getAttribute('aria-expanded') ===
    String(expanded)
  )
}

const extrudeDialogSelector =
  '[data-testid="modeling-dialog"][aria-label="Extrude"]'

function extrudeIsOpen(document: Document) {
  return (
    document.querySelector(extrudeDialogSelector) !== null ||
    document
      .querySelector('[data-testid="command-name"]')
      ?.textContent?.trim() === 'Extrude'
  )
}

// These endpoints include normal UI transitions. Unknown controls are recorded
// without claiming completion.
export const interactionOutcomes = {
  commandPaletteOpen: {
    ...interactions.commandPaletteOpen,
    matchesTarget: (target) =>
      matchesControl(target, interactions.commandPaletteOpen.testId),
    isReady(document) {
      const panel = document.querySelector(
        '[data-testid="command-bar-wrapper"]'
      )
      const input = panel?.querySelector('[data-testid="cmd-bar-search"]')
      return Boolean(
        input instanceof HTMLElement &&
          input.isContentEditable &&
          input.checkVisibility({
            checkOpacity: true,
            checkVisibilityCSS: true,
          }) &&
          !panel
            ?.getAnimations({ subtree: true })
            .some((animation) => animation.playState === 'running')
      )
    },
  },
  commandPaletteClose: {
    ...interactions.commandPaletteClose,
    matchesTarget: (target) =>
      matchesControl(target, interactions.commandPaletteClose.testId) &&
      !extrudeIsOpen(target.ownerDocument),
    isReady(document) {
      const panel = document.querySelector(
        '[data-testid="command-bar-wrapper"]'
      )
      return !panel || !panel.checkVisibility({ checkVisibilityCSS: true })
    },
  },
  codePaneOpen: {
    ...interactions.codePaneOpen,
    matchesTarget: (target) => !!target.closest(panes.code.open),
    isReady(document) {
      const panel = document.querySelector(panes.code.panel)
      const content = panel?.querySelector('.cm-content')
      return Boolean(
        content instanceof HTMLElement &&
          content.isContentEditable &&
          content.checkVisibility({
            checkOpacity: true,
            checkVisibilityCSS: true,
          }) &&
          // Caret animations must not keep a usable editor pending.
          !panel
            ?.getAnimations({ subtree: true })
            .some(
              (animation) =>
                animation instanceof CSSTransition &&
                animation.playState === 'running'
            )
      )
    },
  },
  codePaneClose: {
    ...interactions.codePaneClose,
    matchesTarget: (target) => !!target.closest(panes.code.close),
    isReady(document) {
      return document.querySelector(panes.code.panel) === null
    },
  },
  filesPaneOpen: {
    ...interactions.filesPaneOpen,
    matchesTarget: (target) => !!target.closest(panes.files.open),
    isReady(document) {
      const panel = document.querySelector(panes.files.panel)
      const content = panel?.querySelector(
        '[data-testid="file-pane-scroll-container"]'
      )
      const entry = content?.querySelector(
        '[role="treeitem"][aria-disabled="false"]'
      )
      return Boolean(
        content instanceof HTMLElement &&
          entry instanceof HTMLElement &&
          content.checkVisibility({
            checkOpacity: true,
            checkVisibilityCSS: true,
          }) &&
          entry.checkVisibility({
            checkOpacity: true,
            checkVisibilityCSS: true,
          }) &&
          !panel
            ?.getAnimations({ subtree: true })
            .some(
              (animation) =>
                animation instanceof CSSTransition &&
                animation.playState === 'running'
            )
      )
    },
  },
  filesPaneClose: {
    ...interactions.filesPaneClose,
    matchesTarget: (target) => !!target.closest(panes.files.close),
    isReady(document) {
      return document.querySelector(panes.files.panel) === null
    },
  },
  featureTreeOpen: {
    ...interactions.featureTreeOpen,
    matchesTarget: (target) => !!target.closest(panes.tree.open),
    isReady(document) {
      const panel = document.querySelector(panes.tree.panel)
      const operation = panel?.querySelector(
        '[data-testid="feature-tree-operation-item"] > button:not(:disabled)'
      )
      return isVisible(operation) && transitionsEnded(panel)
    },
  },
  featureTreeClose: {
    ...interactions.featureTreeClose,
    matchesTarget: (target) => !!target.closest(panes.tree.close),
    isReady(document) {
      return document.querySelector(panes.tree.panel) === null
    },
  },
  sketchGroupExpand: {
    ...interactions.sketchGroupExpand,
    matchesTarget: (target) => matchesSketchGroup(target, false),
    isReady(document) {
      const control = firstSketchGroup(document)
      const panelId = control?.getAttribute('aria-controls')
      const panel = panelId ? document.getElementById(panelId) : null
      const operation = panel?.querySelector(
        '[data-testid="feature-tree-operation-item"] > button:not(:disabled)'
      )
      return (
        control?.getAttribute('aria-expanded') === 'true' &&
        isVisible(operation) &&
        transitionsEnded(panel)
      )
    },
  },
  sketchGroupCollapse: {
    ...interactions.sketchGroupCollapse,
    matchesTarget: (target) => matchesSketchGroup(target, true),
    isReady(document) {
      const control = firstSketchGroup(document)
      // Headless UI removes aria-controls when the child panel unmounts.
      return (
        control?.getAttribute('aria-expanded') === 'false' &&
        !control.hasAttribute('aria-controls')
      )
    },
  },
  transformMenuOpen: {
    ...interactions.transformMenuOpen,
    matchesTarget: (target) => matchesTransformMenu(target, false),
    isReady(document) {
      return ['translate', 'rotate'].every((tool) =>
        isVisible(
          document.querySelector(`[data-testid="dropdown-${tool}"]:enabled`)
        )
      )
    },
  },
  transformMenuClose: {
    ...interactions.transformMenuClose,
    matchesTarget: (target) => matchesTransformMenu(target, true),
    isReady(document) {
      return (
        document
          .querySelector(transformButtonSelector)
          ?.getAttribute('aria-expanded') === 'false' &&
        ['translate', 'rotate'].every(
          (tool) =>
            !isVisible(
              document.querySelector(`[data-testid="dropdown-${tool}"]`)
            )
        )
      )
    },
  },
  extrudeOpen: {
    ...interactions.extrudeOpen,
    matchesTarget: (target) =>
      matchesControl(target, interactions.extrudeOpen.testId),
    isReady(document) {
      const dialog = document.querySelector(extrudeDialogSelector)
      if (dialog) {
        const selection = dialog.querySelector(
          'button[aria-label="Select Profiles"]:enabled'
        )
        return isVisible(selection) && transitionsEnded(dialog)
      }
      const panel = document.querySelector(
        '[data-testid="command-bar-wrapper"]'
      )
      const input = panel?.querySelector('#arg-form input[name="selection"]')
      // Selection inputs are intentionally transparent overlays on a visible prompt.
      return (
        extrudeIsOpen(document) &&
        input instanceof HTMLInputElement &&
        !input.disabled &&
        isVisible(input.closest('label')) &&
        transitionsEnded(panel)
      )
    },
  },
  extrudeCancel: {
    ...interactions.extrudeCancel,
    matchesTarget: (target) =>
      (matchesControl(target, interactions.extrudeCancel.testId) ||
        target.closest(
          `${extrudeDialogSelector} button[aria-label="Cancel"]`
        ) !== null) &&
      extrudeIsOpen(target.ownerDocument),
    isReady(document) {
      return (
        document.querySelector('[data-testid="command-bar-wrapper"]') ===
          null && document.querySelector(extrudeDialogSelector) === null
      )
    },
  },
} satisfies Record<keyof typeof interactions, InteractionDefinition>
