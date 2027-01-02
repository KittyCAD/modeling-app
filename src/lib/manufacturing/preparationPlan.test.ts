import { expect, it } from 'vitest'
import { MultipleSolidsError } from '@src/lib/manufacturing/part'
import { preparationIssue } from '@src/lib/manufacturing/preparationPlan'

it('only suggests a plan for a KCL body check failure in this project', () => {
  const project = { root: '/van', pdfs: [] }
  function draft(entry: string) {
    return {
      parts: [
        {
          id: 'part',
          issue: new MultipleSolidsError({
            entry,
            source: entry,
            project,
            files: [],
          }),
        },
      ],
    }
  }
  expect(preparationIssue({}, project)).toBeUndefined()
  expect(preparationIssue(draft('van.step'), project)).toBeUndefined()
  expect(preparationIssue(draft('van.kcl'), { root: '/other' })).toBeUndefined()
  expect(preparationIssue(draft('van.kcl'), project)).toBe('van.kcl')
})
