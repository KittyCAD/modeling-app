import {
  buildStepToKclPrompt,
  generatedKclFileName,
  isStepFileName,
} from '@src/lib/stepToKcl'
import { describe, expect, test } from 'vitest'

describe('STEP-to-KCL conversion', () => {
  test('recognizes both STEP extensions without case sensitivity', () => {
    expect(isStepFileName('part.step')).toBe(true)
    expect(isStepFileName('PART.STP')).toBe(true)
    expect(isStepFileName('part.stl')).toBe(false)
  })

  test('builds a non-destructive editable reconstruction prompt', () => {
    expect(generatedKclFileName('mounting-bracket.step')).toBe(
      'mounting-bracket.generated.kcl'
    )

    const prompt = buildStepToKclPrompt('mounting-bracket.step')
    expect(prompt).toContain('standalone, editable KCL')
    expect(prompt).toContain('mounting-bracket.generated.kcl')
    expect(prompt).toContain(
      'Activate the step-to-kcl skill before inspecting the source.'
    )
    expect(prompt).toContain('Do not modify or delete existing project files')
    expect(prompt).toContain('do not import or reference the STEP file')
  })

  test('requests the entrypoint used by background conversions', () => {
    expect(buildStepToKclPrompt('part.step', 'main.kcl')).toContain(
      'Create a new file named `main.kcl`.'
    )
  })
})
