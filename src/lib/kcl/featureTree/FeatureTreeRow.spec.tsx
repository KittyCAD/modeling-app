import type { FeatureTreeRow } from '@rust/kcl-lib/bindings/FeatureTreeRow'
import { fireEvent, render, screen } from '@testing-library/react'
import { assert, describe, expect, it, vi } from 'vitest'
import { assertParse } from '@src/lang/wasm'

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ layout: { signal: { value: null } } }),
  useSingletons: vi.fn(),
}))

import { FeatureTreeRows } from '@src/lib/kcl/featureTree/FeatureTreeRows'
import { executeBracketProject } from '@src/lib/kcl/featureTree/testFixtures'
import { buildModelingMachineInput } from '@src/unitTestUtils'
import {
  OperationItemWrapper,
  VariableTooltipContents,
} from '@src/lib/kcl/featureTree/FeatureTreePane'

it('clears rows when a serialized snapshot has raw operations but no reader', async () => {
  const { code, result } = await executeBracketProject(
    await buildModelingMachineInput()
  )
  const { rerender } = render(
    <FeatureTreeRows operations={result.operations} code={code} />
  )
  expect(screen.getByText('bracket')).toBeVisible()
  rerender(
    <FeatureTreeRows
      operations={structuredClone(result.operations)}
      code={code}
    />
  )
  expect(screen.queryByText('bracket')).toBeNull()
})

it('keeps parameter groups lazy across function definitions and fetches only the expanded slice', async () => {
  const { rustContext, wasmInstance } = await buildModelingMachineInput()
  const code = `@settings(kclVersion = 3.0)
single = 1
fn before() { return 1 }
${Array.from({ length: 50 }, (_, i) => `first${i} = ${i}`).join('\n')}
fn between() { return 2 }
${Array.from({ length: 5 }, (_, i) => `second${i} = ${i}`).join('\n')}
fn after() { return 3 }`
  const program = assertParse(code, wasmInstance)
  const { operations } = await rustContext.executeMock(
    program,
    {},
    undefined,
    false
  )
  assert(operations.featureTree)
  const children = vi.spyOn(operations.featureTree, 'getChildren')
  render(
    <FeatureTreeRows operations={operations} program={program} code={code} />
  )
  expect(
    screen.getAllByRole('button').map((button) => button.textContent)
  ).toMatchObject([
    expect.stringContaining('single'),
    expect.stringContaining('before'),
    '50 Parameters',
    expect.stringContaining('between'),
    '5 Parameters',
    expect.stringContaining('after'),
  ])
  expect(children.mock.calls).toEqual([[expect.any(Number), 0, 1]])
  fireEvent.click(screen.getByText('5 Parameters'))
  expect(children).toHaveBeenLastCalledWith(expect.any(Number), 51, 5)
  expect(screen.getByText('second4')).toBeVisible()
  expect(screen.queryByText('first0')).toBeNull()
})

it('queries open module branches, leaves sketches closed and scrolls references to the original', () => {
  const module: FeatureTreeRow['metadata'] = {
    type: 'ModuleInstance',
    moduleId: 1,
    name: 'bracket',
    glob: false,
    nodePath: { steps: [] },
    sourceRange: [0, 10, 0],
  }
  const getRoots = vi.fn((): FeatureTreeRow[] => [
    {
      node: { id: 0, type: 'ModuleInstance', childCount: 1 },
      metadata: module,
    },
    {
      node: { id: 1, type: 'ModuleReference' },
      metadata: { ...module, name: 'second' },
    },
  ])
  const getChildren = vi.fn((id: number): FeatureTreeRow[] =>
    id === 0
      ? [
          {
            node: { id: 2, type: 'SketchBlock', childCount: 1 },
            metadata: {
              type: 'SketchBlock',
              sketchId: 1,
              sourceRange: [0, 10, 1],
              nodePath: { steps: [] },
            },
          },
        ]
      : [
          {
            node: { id: 3, type: 'Operation' },
            metadata: {
              type: 'StdLibCall',
              name: 'line',
              sourceRange: [1, 5, 1],
              nodePath: { steps: [] },
              nameSourceRange: null,
              viewName: null,
              isError: false,
            },
          },
        ]
  )
  const getOperation = vi.fn(() => null)
  const operations = {
    map: {},
    featureTree: {
      getOperationCount: vi.fn(),
      getParameterRuns: vi.fn(),
      getNumericVariables: vi.fn(),
      getOperationForSourceRange: vi.fn(),
      isHidden: vi.fn(),
      getHiddenMask: vi.fn(),
      getHideOperation: vi.fn(),
      getRoots,
      getChildren,
      getOperation,
    },
  }
  const { container, rerender } = render(
    <FeatureTreeRows operations={operations} code="" />
  )
  expect(getChildren.mock.calls).toEqual([[0]])
  const branch = container.querySelector<HTMLElement>(
    '[data-module-branch="1"]'
  )!
  const scroll = vi.fn()
  branch.scrollIntoView = scroll
  fireEvent.click(screen.getByRole('button', { name: 'second' }))
  expect(scroll).toHaveBeenCalledOnce()
  fireEvent.click(
    screen.getByRole('button', { name: 'Sketch', expanded: false })
  )
  expect(screen.getByRole('button', { name: /line/i })).toBeDisabled()
  rerender(<FeatureTreeRows operations={operations} code="changed" />)
  expect(getRoots).toHaveBeenCalledOnce()
  expect(getChildren.mock.calls).toEqual([[0], [2]])
  expect(getOperation).not.toHaveBeenCalled()
})

/** The recorded value a row shows after its variable name. */
function stringValue(value: string) {
  return {
    calculated: { type: 'String' as const, value },
    display: `"${value}"`,
  }
}

describe('a named view row', () => {
  it('shows the label, the variable and the view name', () => {
    render(
      <OperationItemWrapper
        icon="namedView"
        name="Named View"
        type="StdLibCall"
        variableName="plateOnly"
        valueDetail={stringValue('Plate only')}
        isNamedView
      />
    )

    expect(screen.getByText('Named View')).toBeTruthy()
    expect(screen.getByText('plateOnly')).toBeTruthy()
    expect(screen.getByTestId('value-detail').textContent).toBe('Plate only')
  })

  it('shows the view name when the view has no variable', () => {
    render(
      <OperationItemWrapper
        icon="namedView"
        name="Named View"
        type="StdLibCall"
        valueDetail={stringValue('Boss only')}
        isNamedView
      />
    )

    // Without this the row read `Named View` and named nothing at all.
    expect(screen.getByText('Named View')).toBeTruthy()
    expect(screen.getByTestId('value-detail').textContent).toBe('Boss only')
  })
})

describe('rows beside a named view', () => {
  it('leaves a bound datum as it was', () => {
    render(
      <OperationItemWrapper
        icon="gdtDatum"
        name="Datum"
        type="StdLibCall"
        variableName="d1"
        valueDetail={stringValue('A')}
      />
    )

    expect(screen.getByText('Datum')).toBeTruthy()
    expect(screen.getByText('d1')).toBeTruthy()
    expect(screen.getByTestId('value-detail').textContent).toBe('A')
  })

  it('leaves an operation with no recorded value as it was', () => {
    render(
      <OperationItemWrapper
        icon="extrude"
        name="Extrude"
        type="StdLibCall"
        variableName="plate"
      />
    )

    expect(screen.getByText('plate')).toBeTruthy()
    expect(screen.queryByText('Extrude')).toBeNull()
    expect(screen.queryByTestId('value-detail')).toBeNull()
  })
})

describe('the hover text of a named view row', () => {
  it('names the view and reports its variable as a declaration', () => {
    const { container } = render(
      <VariableTooltipContents
        name="Named View"
        type="StdLibCall"
        variableName="plateOnly"
        valueDetail={stringValue('Plate only')}
        isNamedView
      />
    )

    expect(container.textContent).toBe(
      'Named View "Plate only", declared as plateOnly'
    )
  })

  it('names the view alone when it has no variable', () => {
    const { container } = render(
      <VariableTooltipContents
        name="Named View"
        type="StdLibCall"
        valueDetail={stringValue('Boss only')}
        isNamedView
      />
    )

    expect(container.textContent).toBe('Named View "Boss only"')
  })

  it('leaves a parameter hover as it was', () => {
    const { container } = render(
      <VariableTooltipContents
        name="Parameter"
        type="VariableDeclaration"
        variableName="x"
        valueDetail={{
          calculated: { type: 'String', value: '5' },
          display: '5',
        }}
      />
    )

    expect(container.textContent).toContain('Parameter named x')
  })
})
