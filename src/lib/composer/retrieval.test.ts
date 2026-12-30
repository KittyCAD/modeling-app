import { deferOperation } from '@src/lib/commands/operation'
import type { Command } from '@src/lib/commandTypes'
import { commandBehavior } from '@src/lib/composer/registry/commands'
import { argumentHint, draftSteps, retrieve } from '@src/lib/composer/retrieval'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import { expect, test, vi } from 'vitest'

function command(name: string): Command {
  return {
    name,
    groupId: 'test',
    scopes: GLOBAL_COMMAND_SCOPES,
    needsReview: false,
    operation: deferOperation(() => {}),
  }
}
const extrude: Command = {
  ...command('Extrude'),
  previewArgument: { key: 'length', kind: 'length' },
  args: { length: { inputType: 'string', required: true } },
}

test('related commands require explicit selection and recheck availability on use', async () => {
  const candidate = command('Shell')
  const choose = vi.fn()
  const behavior = commandBehavior(
    [candidate, extrude, { ...command('Hole'), disabled: true }],
    choose,
    () => [
      {
        part: 'extrude',
        hits: [
          { index: 1, score: 1 },
          { index: 0, score: 0.8 },
          { index: 2, score: 0.7 },
        ],
      },
    ]
  )
  const actions = behavior.actions!({
    text: 'extrude',
    surface: 'palette',
    insert: vi.fn(),
  })
  expect(actions.map((a) => [a.label, a.explicit])).toEqual([
    ['Extrude', false],
    ['Shell', true],
  ])
  candidate.disabled = true
  await actions[1].run('')
  expect(choose).not.toHaveBeenCalled()
})

test('a chain keeps order, skips ambiguous guesses and cannot dispatch', async () => {
  const search = { score: vi.fn(async () => [0.76, 0.75]) }
  const options = [extrude, command('Shell')]
  const text = 'Extrude 5 mm then resize it → Shell'
  const matches = await retrieve(search, text, [['Extrude'], ['Shell']])
  const steps = draftSteps(matches, options, () => false)
  expect(steps.map((s) => s.command?.name)).toEqual([
    'Extrude',
    undefined,
    'Shell',
  ])
  expect(steps[0].argument).toEqual({ key: 'length', value: '5mm' })
  const choose = vi.fn()
  const actions = commandBehavior(options, choose, () => matches).actions!({
    text,
    surface: 'palette',
    insert: vi.fn(),
  })
  expect(actions).toHaveLength(3)
  for (const a of actions) {
    expect(a.disabled).toBe(true)
    await a.run(text)
  }
  expect(choose).not.toHaveBeenCalled()
})
test.each(['5deg', '3mm or 2mm', '1/2in', '3 + 4mm', '2'])(
  'avoids guessing a length from %s',
  (text) => {
    expect(argumentHint(text, extrude)).toBeUndefined()
  }
)
test.each([
  'why extrude',
  '/fillet',
  'extrude then do not delete',
  'a → b',
  'what is this?',
])('skips semantic lookup for %s', async (text) => {
  const score = vi.fn()
  expect(await retrieve({ score }, text, [])).toEqual([])
  expect(score).not.toHaveBeenCalled()
})
