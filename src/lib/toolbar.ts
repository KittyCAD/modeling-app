import type { SketchTool } from '@src/lib/kcl/sketch/workflow'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { EquipTool } from '@src/machines/sketchSolve/sketchSolveImpl'
import type { ArtifactGraph } from '@src/lang/wasm'
import {
  getSelectedSketchTarget,
  sketchButtonPresentation,
  sketchButtonHelp,
} from '@src/lib/sketchButtonPresentation'
export {
  getDefaultRecentToolbarItemIds,
  promoteRecentToolbarItemId,
  recordRecentToolbarItemId,
  resolveRecentToolbarItems,
  getToolbarDropdownDisplay,
} from '@src/components/Toolbar/presentation'
import { selectCommand } from '@src/lib/commandUtils'
import type { CustomIconName } from '@src/components/CustomIcon'
import type { CommandBarActorType } from '@src/machines/commandBarMachine'
import { modelingMachineCommandConfig } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import {
  modelingStdLibCommandName,
  modelingStdLibCommandStatus,
  stdLibDocsLink,
  type ModelingStdLibCommandName,
} from '@src/lib/commandBarConfigs/modelingCommandStdLib'
import { isLegacySketchEditRequest } from '@src/lang/queryAst'
import type { Command } from '@src/lib/commandTypes'
import { commandKey } from '@src/lib/commandUtils'
import { LEGACY_SKETCH_MODE_REMOVED_MESSAGE } from '@src/lib/constants'
import type { HotkeySequence } from '@src/lib/hotkeys'
import { isArray } from '@src/lib/utils'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import { constraintToolMetadata } from '@src/machines/sketchSolve/constraints/constraintMetadata'
import { isSketchBlockSelected } from '@src/machines/sketchSolve/sketchSolveImpl'
import type { ConstraintToolName } from '@src/machines/sketchSolve/tools/constraintToolModel'
import {
  MODE_MODELING_KEYMAP_SCOPE,
  MODE_SKETCH_NO_FACE_KEYMAP_SCOPE,
  MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
} from '@src/registry/contracts/keymap'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'

export type ToolbarModeName = 'modeling' | 'sketchSolve' | 'onlyCancel'

export const toolbarModeNameToKeymapScope: Record<ToolbarModeName, string> = {
  modeling: MODE_MODELING_KEYMAP_SCOPE,
  onlyCancel: MODE_SKETCH_NO_FACE_KEYMAP_SCOPE,
  sketchSolve: MODE_SKETCH_SOLVE_KEYMAP_SCOPE,
}

type ToolbarMode = {
  compact?: readonly string[]
  selectionCommandGroup?: Command['groupId']
  items: (ToolbarItem | ToolbarDropdown | 'break')[]
}

export type ToolbarDropdown = {
  id: string
  array: ToolbarItem[]
  display?: 'default' | 'recent'
  visibleItemCount?: number
  defaultVisibleItemIds?: string[]
}

/** The toolbar can request sketch operations without access to the session. */
export interface ToolbarActions {
  cancel(): void
  exitSketch(): void
  editSketch(id: string): void
  enterSketch(): void
  startSketch(plane?: string): void
  equip(tool: EquipTool, keepSelection?: boolean): void
  unequip(): void
  dimension(keepSelection: boolean): void
  construction(keepSelection: boolean): void
}
export interface ToolbarInputs {
  mode: ToolbarModeName
  activeTool: EquipTool | null
  sketch: ReturnType<typeof sketchButton>
  transitioning: boolean
  symmetricToolPrompt: string | null
  actions: ToolbarActions
}
export interface ToolbarItemCallbackProps {
  actions: ToolbarActions
  sketch: ReturnType<typeof sketchButton>

  isActive: boolean
  keepSelection: boolean
}

export type ToolbarItem = {
  id: string
  command?: string
  onClick: (props: ToolbarItemCallbackProps) => void
  icon?: CustomIconName
  sketchSolveToolName?: EquipTool
  iconColor?: string | ((props: ToolbarItemCallbackProps) => string | undefined)
  status: 'available' | 'unavailable' | 'kcl-only' | 'experimental'
  disabled?: (props: ToolbarItemCallbackProps) => boolean
  title: string | ((props: ToolbarItemCallbackProps) => string)
  tooltipTitle?: string | ((props: ToolbarItemCallbackProps) => string)
  showTitle?: boolean
  reserveTitleSpace?: boolean
  description?: string
  extraInfo?: string
  links: { label: string; url: string }[]
  disabledReason?:
    | string
    | ((props: ToolbarItemCallbackProps) => string | undefined)
}

export type ToolbarConfig = Record<ToolbarModeName, ToolbarMode>

export function getToolbarItemDescription(
  item: Pick<ToolbarItem, 'command' | 'description'>,
  commands: readonly Command[]
) {
  return (
    commands.find((command) => commandKey(command) === item.command)
      ?.description ??
    item.description ??
    ''
  )
}

function filterToolbarMode(
  mode: ToolbarMode,
  include: (item: ToolbarItem) => boolean
): ToolbarMode {
  return {
    ...mode,
    items: mode.items.flatMap((item) => filterToolbarItem(item, include)),
  }
}

function filterToolbarItem(
  item: ToolbarMode['items'][number],
  include: (item: ToolbarItem) => boolean
): ToolbarMode['items'] {
  if (item === 'break') {
    return [item]
  }

  if ('array' in item) {
    const array = item.array.filter(include)

    if (array.length === 0) {
      return []
    }

    const visibleItemIds = new Set(array.map(({ id }) => id))
    const defaultVisibleItemIds = item.defaultVisibleItemIds?.filter((id) =>
      visibleItemIds.has(id)
    )

    return [
      {
        ...item,
        array,
        ...(defaultVisibleItemIds ? { defaultVisibleItemIds } : {}),
      },
    ]
  }

  return include(item) ? [item] : []
}

export type ToolbarItemResolved = Omit<
  ToolbarItem,
  | 'disabled'
  | 'disabledReason'
  | 'title'
  | 'tooltipTitle'
  | 'iconColor'
  | 'description'
> & {
  title: string
  disabledReason?: string
  description: string
  tooltipTitle?: string
  iconColor?: string
  disabled?: boolean
  hotkey?: HotkeySequence
  isActive?: boolean
  callbackProps: ToolbarItemCallbackProps
}

export type ToolbarItemResolvedDropdown = {
  id: string
  array: ToolbarItemResolved[]
  display?: 'default' | 'recent'
  visibleItemCount?: number
  defaultVisibleItemIds?: string[]
}

export const isToolbarItemResolvedDropdown = (
  item: ToolbarItemResolved | ToolbarItemResolvedDropdown
): item is ToolbarItemResolvedDropdown => {
  return 'array' in item
}

function sortToolbarItemsByTitle<T extends ToolbarItem & { title: string }>(
  items: T[]
): T[] {
  return [...items].sort((a, b) => a.title.localeCompare(b.title))
}

type ConstraintToolbarItemConfig = Pick<
  ToolbarItem,
  'id' | 'command' | 'icon'
> & {
  toolName: ConstraintToolName
}

function toolItem(
  tool: EquipTool,
  preserveSelection = false
): Pick<ToolbarItem, 'sketchSolveToolName' | 'onClick'> {
  return {
    sketchSolveToolName: tool,
    onClick: ({ actions, isActive, keepSelection }) =>
      isActive
        ? actions.unequip()
        : actions.equip(tool, preserveSelection && keepSelection),
  }
}

function createSketchSolveConstraintDropdownItem({
  id,
  command,
  toolName,
  icon,
}: ConstraintToolbarItemConfig): ToolbarItem {
  const metadata = constraintToolMetadata[toolName]

  return {
    id,
    command,
    ...toolItem(toolName, true),
    icon,
    status: 'available',
    title: metadata.title,
    description: metadata.description,
    links: [],
  }
}

const constraintsExtraInfo = 'Hold Cmd/Ctrl to keep selection'

const sketchSolveConstraintItems: ToolbarItem[] = [
  createSketchSolveConstraintDropdownItem({
    id: 'coincident',
    command: TOOLBAR_COMMAND_IDS.sketchSolve.coincident,
    toolName: 'coincidentConstraintTool',
    icon: 'coincident',
  }),
  createSketchSolveConstraintDropdownItem({
    id: 'midpoint',
    command: TOOLBAR_COMMAND_IDS.sketchSolve.midpoint,
    toolName: 'midpointConstraintTool',
    icon: 'midpoint',
  }),
  createSketchSolveConstraintDropdownItem({
    id: 'Tangent',
    command: TOOLBAR_COMMAND_IDS.sketchSolve.tangent,
    toolName: 'tangentConstraintTool',
    icon: 'tangent',
  }),
  createSketchSolveConstraintDropdownItem({
    id: 'Parallel',
    command: TOOLBAR_COMMAND_IDS.sketchSolve.parallel,
    toolName: 'parallelConstraintTool',
    icon: 'parallel',
  }),
  createSketchSolveConstraintDropdownItem({
    id: 'Perpendicular',
    command: TOOLBAR_COMMAND_IDS.sketchSolve.perpendicular,
    toolName: 'perpendicularConstraintTool',
    icon: 'perpendicular',
  }),
  createSketchSolveConstraintDropdownItem({
    id: 'equalLength',
    command: TOOLBAR_COMMAND_IDS.sketchSolve.equal,
    toolName: 'equalLengthConstraintTool',
    icon: 'equal',
  }),
  createSketchSolveConstraintDropdownItem({
    id: 'Symmetric',
    command: TOOLBAR_COMMAND_IDS.sketchSolve.symmetric,
    toolName: 'symmetricConstraintTool',
    icon: 'symmetric',
  }),
  createSketchSolveConstraintDropdownItem({
    id: 'vertical',
    command: TOOLBAR_COMMAND_IDS.sketchSolve.vertical,
    toolName: 'verticalConstraintTool',
    icon: 'vertical',
  }),
  createSketchSolveConstraintDropdownItem({
    id: 'Horizontal',
    command: TOOLBAR_COMMAND_IDS.sketchSolve.horizontal,
    toolName: 'horizontalConstraintTool',
    icon: 'horizontal',
  }),
  createSketchSolveConstraintDropdownItem({
    id: 'Fixed',
    command: TOOLBAR_COMMAND_IDS.sketchSolve.fixed,
    toolName: 'fixedConstraintTool',
    icon: 'fix',
  }),
]

type ToolbarCommands = Pick<CommandBarActorType, 'send'>

/** Resolve the label and click target together from the same editor selection. */
export function sketchButton(
  selection: Selections,
  graph: ArtifactGraph,
  editorHasFocus: boolean | undefined,
  sketchPathId: string | false,
  cursorSketch?: string
) {
  const editing =
    Boolean(cursorSketch || (editorHasFocus && sketchPathId)) ||
    isSketchBlockSelected(selection, graph)
  const legacy = isLegacySketchEditRequest(editorHasFocus, sketchPathId, graph)
  const plane = getSelectedSketchTarget(selection)?.id
  return {
    ...sketchButtonPresentation(editing, selection),
    disabledReason: legacy ? LEGACY_SKETCH_MODE_REMOVED_MESSAGE : undefined,
    run(
      actions: Pick<
        ToolbarActions,
        'editSketch' | 'enterSketch' | 'startSketch'
      >
    ) {
      if (legacy) return
      if (cursorSketch) actions.editSketch(cursorSketch)
      else if (editing) actions.enterSketch()
      else actions.startSketch(plane)
    },
  }
}

export function buildToolbarConfig(
  commands: ToolbarCommands,
  {
    showExperimentalFeatures = false,
    sketchTools,
  }: {
    showExperimentalFeatures?: boolean
    sketchTools?: readonly SketchTool[]
  } = {}
): ToolbarConfig {
  const modelingCommand = (
    name: ModelingStdLibCommandName,
    {
      title,
      icon,
      extraLinks = [],
      ...item
    }: Pick<ToolbarItem, 'id' | 'icon' | 'extraInfo'> & {
      title?: string
      extraLinks?: ToolbarItem['links']
    }
  ): ToolbarItem & { title: string } => {
    const stdLibName = modelingStdLibCommandName(name)
    const config = modelingMachineCommandConfig[name]
    const commandConfig = isArray(config) ? undefined : config
    const status = commandConfig?.status ?? modelingStdLibCommandStatus(name)
    return {
      ...item,
      command: `modeling:${name}`,
      title: title ?? commandConfig?.displayName ?? name,
      icon: icon ?? commandConfig?.icon,
      status: status === 'experimental' ? 'experimental' : 'available',
      links: [stdLibDocsLink(stdLibName), ...extraLinks],
      onClick: () => selectCommand(commands, { name, groupId: 'modeling' }),
    }
  }

  const splineToolbarItem: ToolbarItem = {
    id: 'spline',
    command: TOOLBAR_COMMAND_IDS.sketchSolve.spline,
    ...toolItem('splineTool'),
    icon: 'spline',
    status: 'experimental',
    title: 'Spline',
    description: 'Draw a control-point spline.',
    links: [],
  }

  const toolbarConfig: ToolbarConfig = {
    onlyCancel: {
      items: [
        {
          id: 'sketch-exit',
          onClick: ({ actions }) => actions.cancel(),
          icon: 'arrowShortLeft',
          status: 'available',
          title: 'Cancel Sketch',
          showTitle: true,
          description: 'Cancel the current sketch.',
          links: [],
        },
      ],
    },
    modeling: {
      compact: ['sketch', 'break'],
      selectionCommandGroup: 'modeling',
      items: [
        {
          id: 'sketch',
          command: TOOLBAR_COMMAND_IDS.modeling.sketch,
          onClick: ({ actions, sketch }) => sketch.run(actions),
          icon: 'sketch',
          iconColor: ({ sketch }) => sketch.iconColor,
          status: 'available',
          disabled: ({ sketch }) => !!sketch.disabledReason,
          disabledReason: ({ sketch }) => sketch.disabledReason,
          title: ({ sketch }) => sketch.title,
          tooltipTitle: ({ sketch }) => sketch.tooltipTitle,
          showTitle: true,
          reserveTitleSpace: true,
          ...sketchButtonHelp,
        },
        'break',
        modelingCommand('Extrude', {
          id: 'extrude',
        }),
        modelingCommand('Sweep', {
          id: 'sweep',
        }),
        modelingCommand('Loft', {
          id: 'loft',
        }),
        modelingCommand('Revolve', {
          id: 'revolve',
          extraLinks: [
            {
              label: 'KCL example',
              url: withSiteBaseURL('/docs/kcl-samples/ball-bearing'),
            },
          ],
        }),
        'break',
        modelingCommand('Fillet', {
          id: 'fillet3d',
        }),
        modelingCommand('Chamfer', {
          id: 'chamfer3d',
        }),
        modelingCommand('Shell', {
          id: 'shell',
        }),
        modelingCommand('Hole', {
          id: 'hole',
        }),
        'break',
        {
          id: 'booleans',
          array: [
            modelingCommand('Boolean Union', {
              id: 'boolean-union',
              title: 'Union',
            }),
            modelingCommand('Boolean Subtract', {
              id: 'boolean-subtract',
              title: 'Subtract',
            }),
            modelingCommand('Boolean Intersect', {
              id: 'boolean-intersect',
              title: 'Intersect',
            }),
          ],
        },
        modelingCommand('Boolean Split', {
          id: 'split',
          title: 'Split',
        }),
        {
          id: 'surface',
          array: [
            modelingCommand('Blend', {
              id: 'blend-surface',
            }),
            modelingCommand('Flip Surface', {
              id: 'flip-surface',
            }),
            modelingCommand('Join Surfaces', {
              id: 'join-surfaces',
            }),
            modelingCommand('Delete Face', {
              id: 'delete-face',
            }),
          ],
        },
        'break',
        {
          id: 'planes',
          array: [
            modelingCommand('Offset plane', {
              id: 'plane-offset',
            }),
            {
              id: 'plane-points',
              onClick: () =>
                console.error('Plane through points not yet implemented'),
              status: 'unavailable',
              title: '3-Point Plane',
              description: 'Create a plane from three points.',
              links: [],
            },
          ],
        },
        modelingCommand('Helix', {
          id: 'helix',
        }),
        {
          id: 'gears',
          array: [
            modelingCommand('Helical Gear', {
              id: 'gear-helical',
            }),
            modelingCommand('Spur Gear', {
              id: 'gear-spur',
            }),
            modelingCommand('Herringbone Gear', {
              id: 'gear-herringbone',
            }),
            modelingCommand('Ring Gear', {
              id: 'gear-ring',
            }),
          ],
        },
        'break',
        {
          id: 'insert',
          command: 'code:Insert',
          onClick: () =>
            selectCommand(commands, { name: 'Import', groupId: 'code' }),
          icon: 'import',
          status: 'available',
          title: 'Import',
          description: 'Import from a file in the current project directory.',
          links: [
            {
              label: 'API docs',
              url: withSiteBaseURL('/docs/kcl-lang/modules'),
            },
          ],
        },
        {
          id: 'transform',
          array: [
            modelingCommand('Translate', {
              id: 'translate',
            }),
            modelingCommand('Rotate', {
              id: 'rotate',
            }),
            modelingCommand('Scale', {
              id: 'scale',
            }),
            modelingCommand('Clone', {
              id: 'clone',
            }),
            modelingCommand('Mirror 3D', {
              id: 'mirror3d',
            }),
            modelingCommand('Appearance', {
              id: 'appearance',
              icon: 'text',
            }),
            modelingCommand('Delete', {
              id: 'delete',
            }),
          ],
        },
        {
          id: 'pattern',
          array: [
            modelingCommand('Pattern Circular 3D', {
              id: 'pattern-circular-3d',
              title: 'Circular Pattern',
            }),
            modelingCommand('Pattern Linear 3D', {
              id: 'pattern-linear-3d',
              title: 'Linear Pattern',
            }),
          ],
        },
        'break',
        {
          id: 'gdt',
          array: sortToolbarItemsByTitle([
            modelingCommand('GDT Flatness', {
              id: 'gdt-flatness',
              title: 'Flatness',
            }),
            modelingCommand('GDT Straightness', {
              id: 'gdt-straightness',
              title: 'Straightness',
            }),
            modelingCommand('GDT Circularity', {
              id: 'gdt-circularity',
              title: 'Circularity',
            }),
            modelingCommand('GDT Cylindricity', {
              id: 'gdt-cylindricity',
              title: 'Cylindricity',
            }),
            modelingCommand('GDT Datum', {
              id: 'gdt-datum',
              title: 'Datum',
            }),
            modelingCommand('GDT Profile', {
              id: 'gdt-profile',
              title: 'Profile',
              extraLinks: [
                stdLibDocsLink('gdt::profileSurface', 'KCL docs (faces)'),
              ],
            }),
            modelingCommand('GDT Position', {
              id: 'gdt-position',
              title: 'Position',
            }),
            modelingCommand('GDT Concentricity', {
              id: 'gdt-concentricity',
              title: 'Concentricity',
            }),
            modelingCommand('GDT Symmetry', {
              id: 'gdt-symmetry',
              title: 'Symmetry',
            }),
            modelingCommand('GDT Runout', {
              id: 'gdt-runout',
              title: 'Runout',
            }),
            modelingCommand('GDT Angularity', {
              id: 'gdt-angularity',
              title: 'Angularity',
            }),
            modelingCommand('GDT Perpendicularity', {
              id: 'gdt-perpendicularity',
              title: 'Perpendicularity',
            }),
            modelingCommand('GDT Parallelism', {
              id: 'gdt-parallelism',
              title: 'Parallelism',
            }),
            modelingCommand('GDT Distance', {
              id: 'gdt-distance',
              title: 'Distance',
            }),
            modelingCommand('GDT Annotation', {
              id: 'gdt-annotation',
              title: 'Annotation',
            }),
            modelingCommand('GDT Note', {
              id: 'gdt-note',
              title: 'Note',
            }),
          ]),
        },
      ],
    },
    sketchSolve: {
      compact: [
        'sketch-exit',
        'break',
        'line',
        'corner-rectangle',
        'circle-center',
      ],
      items: [
        {
          id: 'sketch-exit',
          command: TOOLBAR_COMMAND_IDS.sketchSolve.exit,
          onClick: ({ actions }) => actions.exitSketch(),
          icon: 'arrowShortLeft',
          status: 'available',
          title: 'Exit Sketch',
          showTitle: true,
          description: 'Exit the current sketch.',
          links: [],
        },
        'break',
        {
          id: 'line',
          command: TOOLBAR_COMMAND_IDS.sketchSolve.line,
          ...toolItem('lineTool'),
          icon: 'line',
          status: 'available',
          title: 'Line',
          description: 'Start drawing straight lines.',
          links: [],
        },
        {
          id: 'point',
          command: TOOLBAR_COMMAND_IDS.sketchSolve.point,
          ...toolItem('pointTool'),
          icon: 'oneDot',
          status: 'available',
          title: 'Point',
          description: 'Start drawing straight points.',
          links: [],
        },
        splineToolbarItem,
        {
          id: 'circle-center',
          command: TOOLBAR_COMMAND_IDS.sketchSolve.circleCenter,
          ...toolItem('circleTool'),
          icon: 'circle',
          status: 'available',
          title: 'Center Circle',
          description: 'Draw a circle from a center point and radius.',
          links: [],
        },
        {
          id: 'arcs',
          array: [
            {
              id: 'center-arc',
              command: TOOLBAR_COMMAND_IDS.sketchSolve.centerArc,
              ...toolItem('centerArcTool'),
              icon: 'arcCenter',
              status: 'available',
              title: 'Center Arc',
              description: 'Draw an arc by center and two endpoints.',
              links: [],
            },
            {
              id: 'three-point-arc',
              command: TOOLBAR_COMMAND_IDS.sketchSolve.threePointArc,
              ...toolItem('threePointArcTool'),
              icon: 'arc',
              status: 'available',
              title: '3-Point Arc',
              description: 'Draw an arc from start, end, and a third point.',
              links: [],
            },
            {
              id: 'tangential-arc',
              command: TOOLBAR_COMMAND_IDS.sketchSolve.tangentialArc,
              ...toolItem('tangentialArcTool'),
              icon: 'tangent',
              status: 'available',
              title: 'Tangential Arc',
              description: 'Draw an arc tangent to an existing line endpoint.',
              links: [],
            },
          ],
        },
        {
          id: 'trim',
          command: TOOLBAR_COMMAND_IDS.sketchSolve.trim,
          ...toolItem('trimTool'),
          icon: 'trimTool',
          status: 'available',
          title: 'Trim',
          description:
            'Draw a trimming line through parts of segments to be removed.',
          links: [],
        },
        {
          id: 'rectangles',
          array: [
            {
              id: 'corner-rectangle',
              command: TOOLBAR_COMMAND_IDS.sketchSolve.cornerRectangle,
              ...toolItem('cornerRectTool'),
              icon: 'rectangle',
              status: 'available',
              title: 'Corner Rectangle',
              description: 'Start drawing a rectangle.',
              links: [],
            },
            {
              id: 'center-rectangle',
              command: TOOLBAR_COMMAND_IDS.sketchSolve.centerRectangle,
              ...toolItem('centerRectTool'),
              icon: 'rectangleCenter',
              status: 'available',
              title: 'Center Rectangle',
              description: 'Start drawing a rectangle from its center.',
              links: [],
            },
            {
              id: 'angled-rectangle',
              command: TOOLBAR_COMMAND_IDS.sketchSolve.angledRectangle,
              ...toolItem('angledRectTool'),
              icon: 'rectangleAngled',
              status: 'available',
              title: 'Angled Rectangle',
              description: 'Draw a rotated rectangle with three clicks.',
              links: [],
            },
          ],
        },
        'break',
        {
          id: 'constraints',
          array: sketchSolveConstraintItems,
          display: 'recent',
          visibleItemCount: 3,
          defaultVisibleItemIds: ['coincident', 'Tangent', 'Parallel'],
        },
        {
          id: 'Dimension',
          command: TOOLBAR_COMMAND_IDS.sketchSolve.dimension,
          sketchSolveToolName: 'dimensionTool',
          onClick: ({ actions, isActive, keepSelection }) =>
            isActive ? actions.unequip() : actions.dimension(keepSelection),
          icon: 'dimension',
          status: 'available',
          title: 'Dimension',
          description:
            'Constrain distance between points, length of lines, or radius of arcs.',
          extraInfo: constraintsExtraInfo,
          links: [],
        },
        {
          id: 'construction',
          command: TOOLBAR_COMMAND_IDS.sketchSolve.construction,
          onClick: ({ actions, keepSelection }) =>
            actions.construction(keepSelection),
          icon: 'construction',
          status: 'available',
          title: 'Construction',
          description: 'Toggle construction geometry on selected segments.',
          links: [],
        },
      ],
    },
  }

  const visible = (item: ToolbarItem) =>
    showExperimentalFeatures || item.status !== 'experimental'
  const sketch = filterToolbarMode(toolbarConfig.sketchSolve, (item) => {
    if (!visible(item)) return false
    return (
      !sketchTools ||
      !item.sketchSolveToolName ||
      sketchTools.some(
        (tool) =>
          tool.id === item.sketchSolveToolName &&
          tool.command.id === item.command
      )
    )
  })
  // Keep the built-in groups and shortcuts. A new contribution only needs
  // a command and an equip action to appear in the same interaction mode.
  if (sketchTools) {
    const placed = new Set(
      sketch.items.flatMap((item) =>
        item === 'break'
          ? []
          : 'array' in item
            ? item.array.map((child) => child.command)
            : [item.command]
      )
    )
    for (const { id, command } of sketchTools) {
      if (
        placed.has(command.id) ||
        (command.experimental && !showExperimentalFeatures)
      )
        continue
      placed.add(command.id)
      sketch.items.push({
        ...toolItem(id),
        id: command.id,
        command: command.id,
        icon: command.icon,
        title: command.displayName,
        description: command.description,
        links: [],
        status: command.experimental ? 'experimental' : 'available',
      })
    }
  }
  return {
    onlyCancel: filterToolbarMode(toolbarConfig.onlyCancel, visible),
    modeling: filterToolbarMode(toolbarConfig.modeling, visible),
    sketchSolve: sketch,
  }
}

/**
 * Derives a map of sketchSolve tool names to their icon names from the toolbar config.
 * This ensures a single source of truth for tool-to-icon mappings.
 */
export function getSketchSolveToolIconMap(
  toolbarConfig: Record<ToolbarModeName, ToolbarMode>
): Record<string, CustomIconName> {
  const map: Record<string, CustomIconName> = {}
  const items = toolbarConfig.sketchSolve.items
  collectItems(items, map)
  return map
}

function collectItems(
  items: ToolbarMode['items'],
  map: Record<string, CustomIconName>
) {
  for (const item of items) {
    // Skip 'break' strings
    if (typeof item === 'string') continue

    // dropdowns, eg. rectangles
    if ('array' in item) {
      collectItems(item.array, map)
      continue
    }

    if (item.icon && item.sketchSolveToolName)
      map[item.sketchSolveToolName] = item.icon
  }
}
