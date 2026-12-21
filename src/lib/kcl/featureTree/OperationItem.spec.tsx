import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import { signal } from '@preact/signals-core'
import { EditorSelection } from '@codemirror/state'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ layout: { signal: { value: null } } }),
}))

import { OperationItem } from '@src/lib/kcl/featureTree/FeatureTreePane'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'

type OperationItemProps = ComponentProps<typeof OperationItem>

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
      nodePath: { steps: [] },
      sourceRange: [0, 10, 1],
    },
  ])('only offers source navigation for $type', async (item) => {
    const systemDeps = {
      kclManager: {
        diagnosticsSignal: signal([]),
        astSignal: signal({ body: [] }),
        hasParseErrors: () => false,
        wasmInstancePromise: Promise.resolve({}),
      },
    } as unknown as OperationItemProps['systemDeps']

    const revealSource = vi.fn(async () => {})
    await act(async () => {
      render(
        <OperationItem
          item={item}
          rowHost={{ fileOperations: testFileOperations, revealSource }}
          code=""
          isModuleOwned
          systemDeps={systemDeps}
          engineCommandManager={
            {} as OperationItemProps['engineCommandManager']
          }
          actions={{
            pickingPlane: signal(false),
            pickPlane: vi.fn(),
            startSketch: vi.fn(),
            editSketch: vi.fn(),
            hide: vi.fn(),
            deleteOperation: vi.fn(),
          }}
          onSelect={vi.fn()}
          visibilityOperations={[]}
          editorSelection={EditorSelection.single(0)}
          liveLatestOperationKey={null}
        />
      )
    })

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
