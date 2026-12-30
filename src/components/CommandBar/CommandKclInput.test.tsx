import type { CommandKclArgument } from '@src/components/CommandBar/CommandKclInput'
import type { CommandKclChange } from '@src/components/CommandBar/CommandKclInput'
import { EditorView } from '@codemirror/view'
import type { Expr } from '@src/lang/wasm'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useCallback, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const ast = { body: [], start: 0, end: 0, moduleId: 0, commentStart: 0 }
  const valueNode: Expr = {
    type: 'Literal',
    value: { value: 5, suffix: 'None' },
    raw: '5',
    start: 0,
    end: 1,
    moduleId: 0,
    commentStart: 0,
  }
  return {
    wasmPromise: Promise.resolve({}),
    registry: { optional: () => undefined },
    settings: { app: { theme: { current: 'light' } } },
    kclManager: {
      ast,
      astSignal: { value: ast },
      codeSignal: { value: '' },
      variablesSignal: { value: {} },
    },
    valueNode,
    prevVariables: [],
  }
})

vi.mock('@src/lib/boot', () => ({
  app: {
    wasmPromise: mocks.wasmPromise,
    registry: mocks.registry,
    settings: { useSettings: () => mocks.settings },
    singletons: { kclManager: mocks.kclManager },
  },
}))
vi.mock('@src/lib/kclHelpers', () => ({ stringToKclExpression: vi.fn() }))
vi.mock('@src/lib/useCalculateKclExpression', () => ({
  useCalculateKclExpression: () => {
    const [newVariableName, setName] = useState('length001')
    const setNewVariableName = useCallback((name: string) => {
      setName(name ? getInVariableCase(name) || '' : '')
    }, [])
    return {
      valueNode: mocks.valueNode,
      calcResult: '5',
      newVariableInsertIndex: 0,
      newVariableName,
      setNewVariableName,
      isNewVariableNameUnique: newVariableName !== '',
      prevVariables: mocks.prevVariables,
      isExecuting: false,
    }
  },
}))

import { ModelingArgumentFields } from '@src/components/ModelingDialog/ModelingArgumentFields'
import { deferOperation } from '@src/lib/commands/operation'
import { CommandKclInput } from '@src/components/CommandBar/CommandKclInput'
import { app } from '@src/lib/boot'
import { getInVariableCase } from '@src/lib/utils'

const dependencies = {
  kclManager: app.singletons.kclManager,
  settings: app.settings,
  wasmPromise: app.wasmPromise,
}

async function renderInput(
  createVariable?: CommandKclArgument['createVariable']
) {
  const onChange = vi.fn<(change: CommandKclChange) => void>()
  await act(async () => {
    render(
      <CommandKclInput
        {...dependencies}
        name="length"
        arg={{ inputType: 'kcl', required: true, createVariable }}
        label="Distance"
        value="5"
        selectionRanges={{ graphSelections: [], otherSelections: [] }}
        onChange={onChange}
        onValidationChange={vi.fn()}
      />
    )
  })
  return onChange
}

describe('CommandKclInput', () => {
  it('reports toggling variable creation as a user edit before recalculation', async () => {
    const onChange = await renderInput()
    onChange.mockClear()
    const toggle = screen.getByRole('checkbox', { name: 'Create new variable' })

    fireEvent.click(toggle)

    const input = screen.getByRole('textbox', { name: 'Distance' })
    const editor = EditorView.findFromDOM(input)
    expect(editor?.dom).toHaveAttribute('data-1p-ignore', 'true')
    expect(input).toHaveAttribute('data-1p-ignore', 'true')
    expect(
      screen.getByRole('textbox', { name: 'Variable name' })
    ).toHaveAttribute('data-1p-ignore', 'true')
    expect(onChange.mock.calls[0][0]).toMatchObject({
      source: 'edit',
      value: { valueAst: mocks.valueNode, valueText: '5' },
    })
    const createdValue = onChange.mock.calls.at(-1)?.[0].value
    expect(createdValue).toMatchObject({ variableName: 'length001' })
    onChange.mockClear()

    fireEvent.click(toggle)

    expect(onChange.mock.calls[0][0]).toEqual({
      source: 'edit',
      value: createdValue,
    })
    expect(onChange.mock.calls.at(-1)?.[0].value).not.toHaveProperty(
      'variableName'
    )
  })

  it('blocks duplicate draft variables until one is renamed or unchecked', async () => {
    const updateValidation = vi.fn()
    const arg = { inputType: 'kcl', required: true } as const
    const fields = ['instances', 'distance'].map((name) => ({
      name,
      arg,
      required: true,
    }))
    function Draft() {
      const [values, setValues] = useState<Record<string, unknown>>({
        instances: '5',
        distance: '5',
      })
      return (
        <ModelingArgumentFields
          fields={fields}
          context={{
            selectedCommand: {
              name: 'Pattern Linear 3D',
              groupId: 'modeling',
              needsReview: true,
              scopes: ['global'],
              operation: deferOperation(() => undefined),
              args: { instances: arg, distance: arg },
            },
            argumentsToSubmit: values,
          }}
          submittedValues={{}}
          model={dependencies.kclManager}
          settings={dependencies.settings}
          wasmPromise={dependencies.wasmPromise}
          selection={{
            selectionRanges: { graphSelections: [], otherSelections: [] },
            select: vi.fn(),
            update: vi.fn(),
          }}
          save={(name, value) =>
            setValues((prev) => ({ ...prev, [name]: value }))
          }
          updateValidation={updateValidation}
        />
      )
    }
    await act(async () => {
      render(<Draft />)
    })
    const [first, second] = screen.getAllByRole('checkbox', {
      name: 'Create new variable',
    })
    fireEvent.click(first)
    fireEvent.click(second)
    const [count, distance] = screen.getAllByLabelText('Variable name')
    fireEvent.change(distance, { target: { value: 'postCount' } })
    expect(screen.getAllByText('Available')).toHaveLength(2)
    updateValidation.mockClear()
    fireEvent.change(count, { target: { value: 'postCount' } })
    expect(screen.getAllByText('Unavailable')).toHaveLength(2)
    for (const { name } of fields) {
      expect(updateValidation).toHaveBeenCalledWith(
        name,
        expect.objectContaining({ canSubmit: false })
      )
    }
    fireEvent.change(distance, { target: { value: 'postPitch' } })
    expect(screen.getAllByText('Available')).toHaveLength(2)
    fireEvent.change(distance, { target: { value: 'postCount' } })
    expect(screen.getAllByText('Unavailable')).toHaveLength(2)
    updateValidation.mockClear()
    fireEvent.click(first)
    expect(screen.getByText('Available')).toBeVisible()
    expect(updateValidation).toHaveBeenCalledWith(
      'distance',
      expect.objectContaining({ canSubmit: true })
    )
  })

  it('keeps simultaneously mounted editors independent', async () => {
    const onLengthChange = vi.fn()
    const onAngleChange = vi.fn()
    await act(async () => {
      render(
        <>
          <CommandKclInput
            {...dependencies}
            name="length"
            label="Length"
            labelAction={<button type="button">Help for Length</button>}
            arg={{ inputType: 'kcl', required: true }}
            value="5"
            selectionRanges={{ graphSelections: [], otherSelections: [] }}
            onChange={onLengthChange}
            onValidationChange={vi.fn()}
          />
          <CommandKclInput
            {...dependencies}
            name="angle"
            label="Angle"
            arg={{ inputType: 'kcl', required: true }}
            value="90"
            selectionRanges={{ graphSelections: [], otherSelections: [] }}
            onChange={onAngleChange}
            onValidationChange={vi.fn()}
          />
        </>
      )
    })
    onLengthChange.mockClear()
    onAngleChange.mockClear()
    const length = screen.getByRole('textbox', { name: 'Length' })
    expect(
      screen.getByRole('button', { name: 'Help for Length' }).closest('label')
    ).toBeNull()
    const angle = screen.getByRole('textbox', { name: 'Angle' })
    await act(async () => {
      EditorView.findFromDOM(length)?.dispatch({
        changes: { from: 0, to: 1, insert: '8' },
      })
    })
    expect(length).toHaveTextContent('8')
    expect(angle).toHaveTextContent('90')
    expect(onLengthChange).toHaveBeenCalledWith({ source: 'edit', value: '8' })
    expect(onAngleChange).not.toHaveBeenCalled()
  })
})
