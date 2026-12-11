import type { ApiObject } from '@rust/kcl-lib/bindings/FrontendApi'
import {
  PatternCountInput,
  SketchPatternCount,
  SelectedPatternCount,
} from '@src/components/Toolbar/SketchPatternCount'
import { SketchSelectionToolPrompt } from '@src/components/Toolbar/SketchToolPrompt'
import type { ConstraintToolActor } from '@src/machines/sketchSolve/tools/constraintToolMachine'
import { getPatternSelectionCount } from '@src/machines/sketchSolve/tools/constraintToolHelpers'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

describe('inline pattern count', () => {
  it('shows only the instance count with limits including the original', () => {
    render(
      <PatternCountInput
        value="3"
        disabled={false}
        onChange={vi.fn()}
        onCancel={vi.fn()}
      />
    )
    const input = screen.getByRole('spinbutton', { name: 'Pattern count' })
    expect(input).toHaveValue(3)
    expect(input).toHaveAttribute('min', '2')
    expect(input).toHaveAttribute('max', '100')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('keeps an empty edit invalid and sends raw count input', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <PatternCountInput
        value="3"
        disabled={false}
        onChange={onChange}
        onCancel={vi.fn()}
      />
    )
    fireEvent.change(
      screen.getByRole('spinbutton', { name: 'Pattern count' }),
      { target: { value: '' } }
    )
    expect(onChange).toHaveBeenCalledWith('')
    rerender(
      <PatternCountInput
        value=""
        disabled={false}
        onChange={onChange}
        onCancel={vi.fn()}
      />
    )
    expect(
      screen.getByRole('spinbutton', { name: 'Pattern count' })
    ).toHaveAttribute('aria-invalid', 'true')
  })

  it('cancels on Escape from the count and disables editing while applying', () => {
    const onCancel = vi.fn()
    const { rerender } = render(
      <PatternCountInput
        value="3"
        disabled={false}
        onChange={vi.fn()}
        onCancel={onCancel}
      />
    )
    fireEvent.keyDown(
      screen.getByRole('spinbutton', { name: 'Pattern count' }),
      { key: 'Escape' }
    )
    expect(onCancel).toHaveBeenCalledOnce()
    rerender(
      <PatternCountInput
        value="3"
        disabled
        onChange={vi.fn()}
        onCancel={onCancel}
      />
    )
    expect(
      screen.getByRole('spinbutton', { name: 'Pattern count' })
    ).toBeDisabled()
  })
})

describe('selected pattern count', () => {
  it('applies only on Enter and restores the current count on Escape', () => {
    const onCommit = vi.fn()
    render(
      <SelectedPatternCount count={3} disabled={false} onCommit={onCommit} />
    )
    const input = screen.getByRole('spinbutton', { name: 'Pattern count' })
    fireEvent.change(input, { target: { value: '6' } })
    fireEvent.blur(input)
    expect(onCommit).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input).toHaveValue(3)
    fireEvent.change(input, { target: { value: '6' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(6)
  })

  it('does not apply unchanged, invalid, or busy edits', () => {
    const onCommit = vi.fn()
    const { rerender } = render(
      <SelectedPatternCount count={3} disabled={false} onCommit={onCommit} />
    )
    const input = screen.getByRole('spinbutton', { name: 'Pattern count' })
    fireEvent.keyDown(input, { key: 'Enter' })
    for (const value of ['', '1', '2.5', '101']) {
      fireEvent.change(input, { target: { value } })
      fireEvent.keyDown(input, { key: 'Enter' })
    }
    fireEvent.change(input, { target: { value: '6' } })
    rerender(<SelectedPatternCount count={3} disabled onCommit={onCommit} />)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(input).toBeDisabled()
    expect(onCommit).not.toHaveBeenCalled()
  })
})

vi.mock('@xstate/react', () => ({
  useSelector: (
    actor: { getSnapshot: () => unknown },
    select: (snapshot: unknown) => unknown
  ) => select(actor.getSnapshot()),
}))

function patternActor(value = '3', applying = false, shiftHeld = false) {
  return {
    send: vi.fn(),
    getSnapshot: () => ({
      context: { patternCount: value, shiftHeld },
      matches: () => applying,
    }),
  } as unknown as ConstraintToolActor
}

describe('Mirror-style pattern prompt', () => {
  it('changes from selecting objects to choosing a guide without extra stage buttons', () => {
    const actor = patternActor()
    const { rerender } = render(
      <SketchPatternCount actor={actor} selectionCount={0} onCancel={vi.fn()} />
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'Select objects to repeat. Hold Shift to select multiple objects, then release Shift to choose a guide.'
    )
    rerender(
      <SketchPatternCount actor={actor} selectionCount={2} onCancel={vi.fn()} />
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'Select a guide line, arc, or circle. Hold Shift to add more objects.'
    )
    expect(
      screen.getByRole('spinbutton', { name: 'Pattern count' })
    ).toHaveValue(3)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('keeps the objects prompt for an unsupported constraint selected from code', () => {
    const constraint: ApiObject = {
      id: 0,
      kind: { type: 'Constraint', constraint: { type: 'Horizontal', line: 1 } },
      label: '',
      comments: '',
      artifact_id: '0',
      source: { type: 'Simple', range: [0, 1, 0], node_path: null },
    }
    render(
      <SketchPatternCount
        actor={patternActor()}
        selectionCount={getPatternSelectionCount([0], [constraint])}
        onCancel={vi.fn()}
      />
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'Select objects to repeat'
    )
  })

  it('edits count, cancels with Escape, and disables count during creation', () => {
    const actor = patternActor()
    const onCancel = vi.fn()
    const { rerender } = render(
      <SketchPatternCount
        actor={actor}
        selectionCount={1}
        onCancel={onCancel}
      />
    )
    const input = screen.getByRole('spinbutton', { name: 'Pattern count' })
    fireEvent.change(input, { target: { value: '6' } })
    expect(actor.send).toHaveBeenCalledWith({
      type: 'set pattern count',
      value: '6',
    })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledOnce()
    rerender(
      <SketchPatternCount
        actor={patternActor('6', true)}
        selectionCount={1}
        onCancel={onCancel}
      />
    )
    expect(screen.getByRole('status')).toHaveTextContent('Creating pattern...')
    expect(input).toBeDisabled()
  })
})

describe.each(['mirror', 'pattern'] as const)(
  '%s Shift selection prompts',
  (tool) => {
    it('keeps the source prompt while Shift is held, advances on release, and returns on press', () => {
      const prompt = (count: number, held: boolean) => (
        <SketchSelectionToolPrompt
          actor={patternActor('3', false, held)}
          tool={tool}
          selectionCount={count}
        />
      )
      const { rerender } = render(prompt(0, true))
      expect(screen.getByRole('status')).toHaveTextContent(
        tool === 'mirror'
          ? 'Select elements to mirror.'
          : 'Select objects to repeat.'
      )
      rerender(prompt(2, true))
      expect(screen.getByRole('status')).toHaveTextContent('then release Shift')
      rerender(prompt(2, false))
      expect(screen.getByRole('status')).toHaveTextContent(
        tool === 'mirror'
          ? 'Select a mirror axis.'
          : 'Select a guide line, arc, or circle.'
      )
      rerender(prompt(2, true))
      expect(screen.getByRole('status')).toHaveTextContent('then release Shift')
    })
  }
)
