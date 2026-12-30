import { line } from '@src/lib/kcl/sketch/line'
import { deferOperation } from '@src/lib/commands/operation'
import {
  interactionKind,
  isSketchTransition,
} from '@src/lib/kcl/modeling/interactionSession'
import { toolbarActions, toolbarMode } from '@src/lib/kcl/machine/toolbar'
import { defaultNodePath, type Artifact } from '@src/lang/wasm'
import type { Selections } from '@src/machines/modelingSharedTypes'
import { describe, expect, test, vi } from 'vitest'

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ commands: { send: vi.fn() } }),
}))

import {
  buildToolbarConfig,
  sketchButton,
  getDefaultRecentToolbarItemIds,
  getSketchSolveToolIconMap,
  getToolbarItemDescription,
  promoteRecentToolbarItemId,
  recordRecentToolbarItemId,
  resolveRecentToolbarItems,
  type ToolbarDropdown,
  type ToolbarItem,
  type ToolbarItemCallbackProps,
} from '@src/lib/toolbar'
import type { Command } from '@src/lib/commandTypes'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'
import { defaultKeymap } from '@src/registry/extensions/keymap/defaultKeymap'

function callbacks(
  send = vi.fn(),
  selection: Selections = { graphSelections: [], otherSelections: [] }
): ToolbarItemCallbackProps {
  return {
    actions: toolbarActions(
      {
        cancel: send,
        exitSketch: send,
        editSketch: send,
        enterSketch: (data) => send({ type: 'Enter sketch', data }),
        sketch: { peek: () => ({ send }) },
      },
      (id) => send({ type: 'Select sketch solve plane', data: id })
    ),
    sketch: sketchButton(selection, new Map(), false, false),
    isActive: false,
    keepSelection: false,
  }
}

function findConstraintsDropdown() {
  return buildToolbarConfig({
    send: () => {},
  }).sketchSolve.items.find(
    (item): item is ToolbarDropdown =>
      typeof item !== 'string' && 'array' in item && item.id === 'constraints'
  )
}

function findModelingToolbarDropdown(id: string): ToolbarDropdown | undefined {
  return buildToolbarConfig({
    send: () => {},
  }).modeling.items.find(
    (item): item is ToolbarDropdown =>
      item !== 'break' && 'array' in item && item.id === id
  )
}

function findModelingToolbarItem(
  id: string,
  options?: Parameters<typeof buildToolbarConfig>[1]
): ToolbarItem {
  const item = buildToolbarConfig(
    {
      send: () => {},
    },
    options
  ).modeling.items.find(
    (item): item is ToolbarItem =>
      item !== 'break' && !('array' in item) && item.id === id
  )

  if (!item) {
    throw new Error(`Could not find toolbar item ${id}`)
  }

  return item
}

function getToolbarItems(
  toolbarConfig: ReturnType<typeof buildToolbarConfig>
): ToolbarItem[] {
  return Object.values(toolbarConfig).flatMap((mode) =>
    mode.items.flatMap((item) => {
      if (item === 'break') {
        return []
      }

      if ('array' in item) {
        return item.array
      }

      return [item]
    })
  )
}

describe('toolbar state helpers', () => {
  test('the active sketch offers only contributed tools and leaves modeling unchanged', () => {
    const commands = { send: vi.fn() }
    const config = buildToolbarConfig(commands, {
      sketchTools: [
        {
          ...line,
          id: 'sketch.example',
          command: {
            id: 'example.draw',
            displayName: 'Draw',
            description: 'Draw a segment.',
          },
        },
      ],
    })
    const items = getToolbarItems(config)
    expect(items.some((item) => item.command === line.command.id)).toBe(false)
    const draw = items.find((item) => item.command === 'example.draw')
    expect(config.sketchSolve.items).toContain(draw)
    const props = callbacks()
    const equip = vi.spyOn(props.actions, 'equip')
    draw?.onClick(props)
    expect(equip).toHaveBeenCalledWith('sketch.example', false)
    expect(
      config.modeling.items.map((item) => (item === 'break' ? item : item.id))
    ).toEqual(
      buildToolbarConfig(commands).modeling.items.map((item) =>
        item === 'break' ? item : item.id
      )
    )
  })

  test('uses registered command descriptions with toolbar text as a fallback', () => {
    const item = {
      command: 'test:Available',
      description: 'Toolbar fallback',
    }
    const command: Command = {
      groupId: 'test',
      name: 'Available',
      description: 'Command description',
      needsReview: false,
      operation: deferOperation(vi.fn()),
      scopes: ['base'],
    }

    expect(getToolbarItemDescription(item, [command])).toBe(command.description)
    expect(
      getToolbarItemDescription({ command: item.command }, [command])
    ).toBe(command.description)
    expect(getToolbarItemDescription({ command: item.command }, [])).toBe('')
    expect(getToolbarItemDescription(item, [])).toBe(item.description)
    expect(
      getToolbarItemDescription(item, [{ ...command, description: '' }])
    ).toBe('')
  })

  test('keeps the sketch solve toolbar visible while animating into sketch solve', () => {
    expect(toolbarMode(interactionKind('animating to sketch solve mode'))).toBe(
      'sketchSolve'
    )
    expect(
      toolbarMode(interactionKind('animating to existing sketch solve'))
    ).toBe('sketchSolve')
  })

  test('marks sketch toolbars as transitioning during camera animation states', () => {
    expect(isSketchTransition('animating to sketch solve mode')).toBe(true)
    expect(isSketchTransition('animating to existing sketch solve')).toBe(true)
  })

  test('does not mark active sketch modes as transitioning once animation is done', () => {
    expect(isSketchTransition('sketching')).toBe(false)
  })

  test('toggles the contributed constraint and forwards the selection modifier only on equip', () => {
    const send = vi.fn()
    const item = findConstraintsDropdown()?.array.find(
      (item) => item.sketchSolveToolName === 'horizontalConstraintTool'
    )
    expect(item).toBeDefined()
    const props = callbacks(send)
    item?.onClick(props)
    item?.onClick({ ...props, keepSelection: true })
    item?.onClick({ ...props, isActive: true })
    expect(send.mock.calls).toEqual([
      [{ type: 'equip tool', data: { tool: 'horizontalConstraintTool' } }],
      [
        {
          type: 'equip tool',
          data: { tool: 'horizontalConstraintTool' },
          keepSelection: true,
        },
      ],
      [{ type: 'unequip tool' }],
    ])
  })
  test('maps tools by declared identity even when their callbacks are wrapped', () => {
    const config = buildToolbarConfig({ send: vi.fn() })
    config.sketchSolve.items = getToolbarItems(config).map((item) => ({
      ...item,
      onClick: vi.fn(),
    }))
    expect(getSketchSolveToolIconMap(config)).toMatchObject({
      lineTool: 'line',
      trimTool: 'trimTool',
      centerArcTool: 'arcCenter',
      dimensionTool: 'dimension',
    })
  })
  test('includes the sketch-solve constraint dropdown items in the icon map', () => {
    const toolbarConfig = buildToolbarConfig({
      send: () => {},
    })

    expect(getSketchSolveToolIconMap(toolbarConfig)).toMatchObject({
      coincidentConstraintTool: 'coincident',
      tangentConstraintTool: 'tangent',
      parallelConstraintTool: 'parallel',
      equalLengthConstraintTool: 'equal',
      horizontalConstraintTool: 'horizontal',
      verticalConstraintTool: 'vertical',
      perpendicularConstraintTool: 'perpendicular',
      fixedConstraintTool: 'fix',
    })
  })

  test('hides experimental toolbar items unless sketch experimental features are enabled', () => {
    const defaultToolbarConfig = buildToolbarConfig({
      send: () => {},
    })

    expect(
      getToolbarItems(defaultToolbarConfig).filter(
        (item) => item.status === 'experimental'
      )
    ).toEqual([])
    expect(
      getToolbarItems(defaultToolbarConfig).map((item) => item.id)
    ).toContain('trim')

    const experimentalToolbarConfig = buildToolbarConfig(
      {
        send: () => {},
      },
      { showExperimentalFeatures: true }
    )

    expect(
      getToolbarItems(experimentalToolbarConfig)
        .filter((item) => item.status === 'experimental')
        .map((item) => item.id)
    ).toEqual(
      expect.arrayContaining([
        'spline',
        'blend-surface',
        'delete-face',
        'gear-helical',
        'gear-spur',
        'gear-herringbone',
        'gear-ring',
      ])
    )
  })

  test('opens Delete from the transform dropdown without experimental features', () => {
    const commands = { send: vi.fn() }
    const toolbarConfig = buildToolbarConfig(commands, {
      showExperimentalFeatures: false,
    })
    const deleteItem = getToolbarItems(toolbarConfig).find(
      (item) => item.id === 'delete'
    )

    if (!deleteItem) {
      throw new Error('Could not find toolbar item delete')
    }

    expect(deleteItem.status).toBe('available')

    deleteItem.onClick(callbacks())

    expect(commands.send).toHaveBeenCalledWith({
      type: 'Find and select command',
      data: { name: 'Delete', groupId: 'modeling' },
    })
  })

  test('orders the GDT dropdown items by displayed name', () => {
    const gdtDropdown = findModelingToolbarDropdown('gdt')

    expect(gdtDropdown).toBeDefined()
    if (!gdtDropdown) {
      return
    }

    const titles = gdtDropdown.array.map((item) => {
      if (typeof item.title !== 'string') {
        throw new Error(`Expected ${item.id} to have a string title`)
      }

      return item.title
    })
    const sortedTitles = [...titles].sort((a, b) => a.localeCompare(b))

    expect(titles.length).toBeGreaterThan(0)
    expect(titles, 'GDT dropdown names are not sorted').toEqual(sortedTitles)
  })

  test('disables legacy sketch editing and ignores its toolbar action', () => {
    // A KCL 1.0 sketch path: no sketchBlockId, and the cursor inside its code.
    const legacyPath: Artifact = {
      planeId: 'base',
      segIds: [],
      consumed: false,
      trajectorySweepId: null,
      id: 'legacy-sketch',
      type: 'path',
      subType: 'sketch',
      codeRef: {
        range: [0, 20, 0],
        nodePath: defaultNodePath(),
        pathToNode: [],
      },
    }
    const send = vi.fn()
    const props = {
      ...callbacks(send),
      sketch: sketchButton(
        {
          graphSelections: [{ codeRef: { range: [5, 5, 0], pathToNode: [] } }],
          otherSelections: [],
        },
        new Map([[legacyPath.id, legacyPath]]),
        true,
        'legacy-sketch'
      ),
    }
    const sketchItem = findModelingToolbarItem('sketch')

    expect(sketchItem.disabled?.(props)).toBe(true)
    sketchItem.onClick(props)
    expect(send).not.toHaveBeenCalled()
  })

  test('starts sketch solve on an already-selected plane', () => {
    const modelingSend = vi.fn()
    const sketchItem = findModelingToolbarItem('sketch')
    sketchItem.onClick(
      callbacks(modelingSend, {
        graphSelections: [
          {
            artifact: {
              id: 'plane-001',
              type: 'plane',
              pathIds: [],
              codeRef: {
                range: [0, 0, 0],
                nodePath: defaultNodePath(),
                pathToNode: [],
              },
            },
            codeRef: { range: [0, 0, 0], pathToNode: [] },
          },
        ],
        otherSelections: [],
      })
    )

    expect(modelingSend).toHaveBeenNthCalledWith(1, {
      type: 'Enter sketch',
      data: {
        forceNewSketch: true,
        keepDefaultPlaneVisibility: true,
      },
    })
    expect(modelingSend).toHaveBeenNthCalledWith(2, {
      type: 'Select sketch solve plane',
      data: 'plane-001',
    })
  })

  test('starts sketch solve on an already-selected default plane', () => {
    const modelingSend = vi.fn()
    const sketchItem = findModelingToolbarItem('sketch')
    sketchItem.onClick(
      callbacks(modelingSend, {
        graphSelections: [],
        otherSelections: [{ id: 'default-plane-xy', name: 'XY' }],
      })
    )

    expect(modelingSend).toHaveBeenNthCalledWith(1, {
      type: 'Enter sketch',
      data: {
        forceNewSketch: true,
        keepDefaultPlaneVisibility: true,
      },
    })
    expect(modelingSend).toHaveBeenNthCalledWith(2, {
      type: 'Select sketch solve plane',
      data: 'default-plane-xy',
    })
  })

  test('keeps the sketch-solve constraints dropdown on its default visible items before use', () => {
    const constraintsDropdown = findConstraintsDropdown()

    expect(constraintsDropdown && 'array' in constraintsDropdown).toBe(true)
    if (!constraintsDropdown || !('array' in constraintsDropdown)) {
      return
    }

    expect(getDefaultRecentToolbarItemIds(constraintsDropdown)).toEqual([
      'coincident',
      'Tangent',
      'Parallel',
    ])
  })

  test('promotes an overflow constraint into the visible recent list', () => {
    const constraintsDropdown = findConstraintsDropdown()

    expect(constraintsDropdown && 'array' in constraintsDropdown).toBe(true)
    if (!constraintsDropdown || !('array' in constraintsDropdown)) {
      return
    }

    expect(
      promoteRecentToolbarItemId(
        'vertical',
        getDefaultRecentToolbarItemIds(constraintsDropdown),
        [],
        constraintsDropdown
      )
    ).toEqual(['vertical', 'coincident', 'Tangent'])
  })

  test('records recency without forcing visible buttons to reorder in place', () => {
    const constraintsDropdown = findConstraintsDropdown()

    expect(constraintsDropdown && 'array' in constraintsDropdown).toBe(true)
    if (!constraintsDropdown || !('array' in constraintsDropdown)) {
      return
    }

    const visibleItemIds = ['coincident', 'Tangent', 'Parallel']
    const recentItemIds = recordRecentToolbarItemId(
      'Tangent',
      [],
      constraintsDropdown
    )

    expect(
      resolveRecentToolbarItems(
        {
          array: constraintsDropdown.array.map((item) => ({
            id: item.id,
            isActive: false,
          })),
          visibleItemCount: constraintsDropdown.visibleItemCount,
          defaultVisibleItemIds: constraintsDropdown.defaultVisibleItemIds,
        },
        visibleItemIds
      ).visibleItems.map((item) => item.id)
    ).toEqual(visibleItemIds)

    expect(
      promoteRecentToolbarItemId(
        'vertical',
        visibleItemIds,
        recentItemIds,
        constraintsDropdown
      )
    ).toEqual(['vertical', 'coincident', 'Tangent'])
  })

  test('keeps the active constraint visible even when it was not in the recent list', () => {
    const items = [
      { id: 'coincident', isActive: false },
      { id: 'Tangent', isActive: false },
      { id: 'Parallel', isActive: false },
      { id: 'vertical', isActive: true },
    ]

    expect(
      resolveRecentToolbarItems(
        {
          array: items,
          visibleItemCount: 3,
          defaultVisibleItemIds: ['coincident', 'Tangent', 'Parallel'],
        },
        ['coincident', 'Tangent', 'Parallel']
      ).visibleItems.map((item) => item.id)
    ).toEqual(['vertical', 'coincident', 'Tangent'])
  })

  test('has a default keymap binding for every dedicated toolbar command', () => {
    const defaultKeymapCommands = new Set(
      defaultKeymap.bindings.map((binding) => binding.command)
    )

    const toolbarCommands = Object.values(TOOLBAR_COMMAND_IDS).flatMap((mode) =>
      Object.values(mode)
    )

    expect(
      [...new Set(toolbarCommands)].filter(
        (command) => !defaultKeymapCommands.has(command)
      )
    ).toEqual([])
  })
})
