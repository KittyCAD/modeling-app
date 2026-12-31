import { expect, it } from 'vitest'
import { newProjectInput } from '@src/lib/homeProjects/createProject'
import { newChatProject, promptUnits } from '@src/lib/zookeeper/newChatProject'

it.each([
  ['Design a 3-inch hinge', 'in'],
  ['Make it 1/2" thick', 'in'],
  ['A 2 ft by 4 ft table', 'ft'],
  ['12.5mm plate', 'mm'],
  ['Draw a 3 metre pole', 'm'],
  ['Units: yards', 'yd'],
  ['Use centimetres for a 3 inch bolt', 'cm'],
  ['Two 4in panels with 2mm gaps', undefined],
  ['Make 2 in a row', undefined],
  ['Build a sink in a vanity', undefined],
])('infers units for %s', (prompt, expected) => {
  expect(promptUnits(prompt)).toBe(expected)
})

it('sets the first file units before execution and honors the configured fallback', () => {
  for (const [prompt, units] of [
    ['A sink', 'cm'],
    ['A 12in faucet', 'in'],
  ]) {
    const input = newProjectInput(newChatProject(prompt), 'Project', 'cm')
    if (input instanceof Error) throw input
    expect(
      new TextDecoder().decode(input.initialProject.files[0].requestedData)
    ).toContain('defaultLengthUnit = ' + units + ',')
  }
})
