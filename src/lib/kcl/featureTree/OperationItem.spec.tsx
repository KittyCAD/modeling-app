import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import type { FeatureTreeRow } from '@rust/kcl-lib/bindings/FeatureTreeRow'
import type { OperationsByModule } from '@src/lang/wasm'
import { signal } from '@preact/signals-core'
import { EditorSelection } from '@codemirror/state'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ layout: { signal: { value: null } } }),
  useSingletons: vi.fn(),
}))

import * as actions from '@src/lib/kcl/featureTree'
import {
  FeatureTreeContents,
  OperationItem,
} from '@src/lib/kcl/featureTree/FeatureTreePane'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'

type OperationItemProps = ComponentProps<typeof OperationItem>

it('selects from metadata and gets edit arguments only from the displayed execution', async () => {
  const sourceRange: [number, number, number] = [0, 3, 0]
  function snapshot(name: string) {
    const metadata = {
      type: 'VariableDeclaration' as const,
      name,
      sourceRange,
      value: { type: 'String' as const, value: name },
    }
    const operation: Operation = {
      ...metadata,
      visibility: 'default',
      nodePath: { steps: [] },
    }
    const featureTree = {
      getOperationCount: vi.fn(),
      getParameterRuns: vi.fn(),
      getNumericVariables: vi.fn(),
      getOperationForSourceRange: vi.fn(),
      isHidden: vi.fn(),
      getHiddenMask: vi.fn(),
      getHideOperation: vi.fn(),
      getRoots: vi.fn((): FeatureTreeRow[] => [
        {
          node: { type: 'VariableGroup', id: 0, childCount: 5 },
          metadata: null,
        },
      ]),
      getChildren: vi.fn((): FeatureTreeRow[] => [
        { node: { type: 'Operation', id: 1 }, metadata },
      ]),
      getOperation: vi.fn(() => operation),
    }
    const operations: OperationsByModule = {
      featureTree,
      get map(): never {
        throw new Error('Unexpected history scan')
      },
    }
    return { operations, featureTree, operation }
  }
  const previous = snapshot('previous')
  const current = snapshot('current')
  const selectOperation = vi.fn()
  const props = {
    running: false,
    hasUnrenderedChanges: false,
    systemDeps: {
      rustContext: { defaultPlanes: null },
      kclManager: {
        code: '"x"',
        diagnosticsSignal: signal([]),
        astSignal: signal({ body: [] }),
        hasParseErrors: () => false,
        wasmInstancePromise: Promise.resolve({}),
        artifactGraph: new Map(),
      },
    },
    rowHost: { fileOperations: testFileOperations, revealSource: vi.fn() },
    modelingState: {
      matches: () => false,
      context: { selectionRanges: { otherSelections: [] } },
    },
    modelingActor: { getSnapshot: () => ({ matches: () => false }) },
    editorSelection: EditorSelection.single(0),
    selectOperation,
  } as unknown as ComponentProps<typeof FeatureTreeContents>
  const tree = (operations: OperationsByModule, readOnly: boolean) => (
    <FeatureTreeContents
      {...props}
      model={{ operations, readOnly, code: '"x"' }}
      hasParseErrors={readOnly}
    />
  )
  const { rerender } = render(tree(previous.operations, true))
  expect(previous.featureTree.getRoots).toHaveBeenCalledOnce()
  expect(previous.featureTree.getChildren).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(screen.getByText('5 Parameters'))
  })
  expect(screen.getByRole('button', { name: /previous/ })).toBeDisabled()
  await act(async () => {
    rerender(tree(current.operations, false))
  })
  const row = screen.getByRole('button', { name: /current/ })
  fireEvent.click(row)
  expect(selectOperation).toHaveBeenCalledWith(sourceRange)
  expect(current.featureTree.getOperation).not.toHaveBeenCalled()
  const edit = vi
    .spyOn(actions, 'prepareEditCommand')
    .mockResolvedValue(undefined)
  try {
    await act(async () => {
      fireEvent.doubleClick(row)
    })
    expect(current.featureTree.getOperation.mock.calls).toEqual([[1]])
    expect(edit).toHaveBeenCalledWith(
      expect.objectContaining({ operation: current.operation })
    )
    expect(previous.featureTree.getOperation).not.toHaveBeenCalled()
  } finally {
    edit.mockRestore()
  }
})

describe('imported feature tree menus', () => {
  it.each<Operation>([
    {
      type: 'ModuleInstance',
      name: 'bracket',
      moduleId: 1,
      nodePath: { steps: [] },
      sourceRange: [0, 10, 0],
    },
    {
      type: 'StdLibCall',
      name: 'extrude',
      unlabeledArg: null,
      labeledArgs: {},
      nodePath: {
        steps: [
          { type: 'ProgramBodyItem', index: 0 },
          { type: 'VariableDeclarationDeclaration' },
          { type: 'VariableDeclarationInit' },
        ],
      },
      sourceRange: [0, 10, 1],
    },
    {
      type: 'VariableDeclaration',
      name: 'partName',
      value: { type: 'String', value: 'bracket' },
      visibility: 'export',
      nodePath: { steps: [] },
      sourceRange: [0, 10, 1],
    },
  ])('only offers source navigation for $type', async (item) => {
    const systemDeps = {
      kclManager: {
        diagnosticsSignal: signal([]),
        // The imported call's path happens to exist in the active file.
        astSignal: signal({
          body: [
            {
              type: 'VariableDeclaration',
              declaration: {
                id: { name: 'activeFileOnly' },
                init: { type: 'CallExpressionKw' },
              },
            },
          ],
        }),
        hasParseErrors: () => false,
        wasmInstancePromise: Promise.resolve({}),
      },
    } as unknown as OperationItemProps['systemDeps']

    const revealSource = vi.fn(async () => {})
    await act(async () => {
      render(
        <OperationItem
          item={item}
          getOperation={() => item}
          rowHost={{ fileOperations: testFileOperations, revealSource }}
          code=""
          isModuleOwned
          sketchNoFace={false}
          systemDeps={systemDeps}
          engineCommandManager={
            {} as OperationItemProps['engineCommandManager']
          }
          modelingActor={{} as OperationItemProps['modelingActor']}
          onSelect={vi.fn()}
          reader={{ isHidden: vi.fn(), getHideOperation: vi.fn() }}
          editorSelection={EditorSelection.single(0)}
        />
      )
    })

    expect(screen.queryByText('activeFileOnly')).toBeNull()
    if (item.type === 'VariableDeclaration') {
      expect(screen.getByText('partName')).toBeInTheDocument()
    }

    fireEvent.contextMenu(screen.getByRole('button'))

    const menu = await screen.findByRole('dialog')
    const source = within(menu).getByRole('button', {
      name: 'View KCL source code',
    })
    expect(source).toBeEnabled()
    expect(within(menu).getAllByRole('button')).toHaveLength(1)
    fireEvent.click(source)
    expect(revealSource).toHaveBeenCalledWith(
      item.type === 'ModuleInstance' ? [0, 0, 1] : [0, 10, 1]
    )
  })
})
