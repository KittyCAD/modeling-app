import type { ReadonlySignal } from '@preact/signals-core'
import type { CustomIconName } from '@src/components/CustomIcon'
import type { MouseEventHandler, ReactNode, useMemo } from 'react'

export enum AreaType {
  Zookeeper = 'ttc',
  Bodies = 'bodies',
  NamedViews = 'namedViews',
  Code = 'codeEditor',
  FeatureTree = 'featureTree',
  Files = 'files',
  Variables = 'variables',
  Logs = 'logs',
  ModelingScene = 'modeling',
  Debug = 'debug',
}

export type AreaTypeId = string
export type AreaLibrary = Record<AreaTypeId, AreaTypeDefinition>

/** Controls how many panes can be open within each pane container. */
export type PaneOpenBehavior = 'multiple' | 'single'

export type AreaTypeComponentProps = {
  areaConfig: Omit<AreaTypeDefinition, 'Component'>
  layout: Layout
} & Partial<Closeable>

/**
 * A registered areaType that can be used for a SimpleLayout.
 * This is where all "real" custom UI gets defined, in the `Component` property.
 */
export type AreaTypeDefinition = {
  hide: () => boolean
  RightToolbar?: React.FC<{ paneToggle: ReactNode }>
  shortcut?: string
  icon?: CustomIconName
  /** I decided this is where impure stuff like the Zookeeper button's custom styling should live */
  cssClassOverrides?: PaneChildCssOverrides
  useNotifications?: () => ReturnType<
    typeof useMemo<
      | {
          value: string | number
          onClick: MouseEventHandler
          title?: string
        }
      | undefined
    >
  >
  Component: React.FC<AreaTypeComponentProps>
}

export enum ActionType {
  Export = 'export',
  ExportProjectArchive = 'exportProjectArchive',
  AddFile = 'addFileToProject',
  Make = 'make',
  CommandBar = 'openCommandBar',
  Share = 'share',
}

export type ActionTypeId = string
export type ActionLibrary = Record<ActionTypeId, ActionTypeDefinition>

export type ActionTypeDefinition = {
  execute: () => void
  label?: string
  icon?: CustomIconName
  /** A custom hook for the Action to detect if it should be enabled */
  useDisabled?: () => string | undefined
  shortcut?: string
  /** Display a shortcut that is registered through the keymap. */
  shortcutKeystrokes?: readonly string[]
  useHidden?: () => boolean
}

export enum LayoutType {
  Splits = 'split',
  // @TODO: bring the tabs type back when we need it for file buffers, etc
  // Tabs = 'tabs',
  Panes = 'panes',
  Simple = 'simple',
}

type HasIdAndLabel = {
  id: string // uuid
  label: string
}
export type BaseLayout = HasIdAndLabel & {
  type: LayoutType
}
type WithChildren = { children: Layout[] }
export type Direction = 'horizontal' | 'vertical'
export type Orientation = 'inline' | 'block'
export type StartEnd = 'start' | 'end'
export type Side = `${Orientation}-${StartEnd}`
type WithOrientation = { orientation: Orientation }
type WithSide = {
  side: Side
}
type WithSizes = { sizes: number[] }
type WithIcon = {
  icon: CustomIconName
}

export type SplitLayout = BaseLayout &
  WithChildren &
  WithSizes &
  WithOrientation & {
    type: LayoutType.Splits
  }
export type Action = HasIdAndLabel &
  WithIcon & {
    actionType: ActionTypeId
  }
export type PaneChild = Layout & WithIcon
export type PaneChildCssOverrides = Partial<{
  button: string
  // Could add pane, etc here
}>

export type PaneLayout = BaseLayout &
  WithSizes &
  WithSide & {
    type: LayoutType.Panes
    activeIndices: number[]
    tabGroups?: string[][]
    minimizedPaneIds?: string[]
    allowMultipleOpen?: boolean
    children: PaneChild[]
    splitOrientation: Orientation
    collapsedRailOrientation?: Orientation
    actions?: Action[]
    /** if the pane layout is a split layout's child in the same axis, it will onExpandSize
     * when it goes from 0 to 1 active child panes
     */
    onExpandSize?: number
  }
export interface Closeable {
  onClose: (idOverride?: string) => void
}
export type SimpleLayout = BaseLayout & {
  type: LayoutType.Simple
  areaType: AreaTypeId
}
export type Layout = SimpleLayout | SplitLayout | PaneLayout

export type LayoutContributionPlacement = {
  targetPaneId: string
  position?: 'start' | 'end'
  beforeId?: string
  afterId?: string
  index?: number
}

export type LayoutAreaContribution = {
  id: string
  kind: 'area'
  pane: PaneChild
  placement: LayoutContributionPlacement
  initiallyOpen?: boolean
}

export type LayoutActionContribution = {
  id: string
  kind: 'action'
  action: Action
  placement: LayoutContributionPlacement
}

export type LayoutContribution =
  | LayoutAreaContribution
  | LayoutActionContribution

export type LayoutContributionResult = {
  applied: boolean
  reason?: 'already-present' | 'target-not-found' | 'invalid-target' | 'applied'
}

export type WorkspacePreset = 'hybrid-cad' | 'ai-cad' | 'code-cad'

export type LayoutService = {
  signal: ReadonlySignal<Layout>
  get: () => Layout
  set: (layout: Layout) => void
  reset: (preset?: WorkspacePreset) => void
  applyContributions: (
    contributions: readonly LayoutContribution[]
  ) => LayoutContributionResult[]
  /** Ensure a pane is open; repeated calls leave it open. */
  openPane: (paneId: string) => Layout
  togglePane: (paneId: string) => Layout
}

type LayoutVersion = `v${number}`

/** add more fields as needed */
export type LayoutWithMetadata = {
  version: LayoutVersion
  /** We don't know if this is valid yet */
  layout: Layout
}

export type LayoutsWithMetadata = Record<string, LayoutWithMetadata>

export type LayoutMigrationMap = Map<string, LayoutMigration>

export type LayoutMigration = {
  newVersion: string
  transformationSets: LayoutTransformationSet[]
}

type LayoutTransformationSet = {
  /** A matcher to either match on all (if `true`) or some layout nodes */
  matcher: LayoutMatcher
  /** The transformations to apply to the matched layout node */
  transformations: LayoutTransformation[]
}

export type LayoutMatcher = true | ((l: Layout) => boolean)
export type LayoutTransformation = (l: Layout) => null | Layout
