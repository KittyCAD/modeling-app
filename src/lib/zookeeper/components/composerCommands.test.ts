import { deferOperation } from '@src/lib/commands/operation'
import type { Command } from '@src/lib/commandTypes'
import { matchComposerCommands } from '@src/lib/zookeeper/components/composerCommands'
import { expect, it } from 'vitest'

function command(name: string, displayName?: string): Command {
  return {
    name,
    ...(displayName ? { displayName } : {}),
    groupId: 'test',
    scopes: ['global'],
    needsReview: false,
    description: 'Arrange something',
    operation: deferOperation(() => {}),
  }
}

it('offers command name prefixes while keeping ordinary prose in the prompt', () => {
  const arrange = command('arrange', 'Arrange Workspace')
  const step = command('Export STEP')
  expect(matchComposerCommands([step], 'step')).toEqual([step])
  expect(matchComposerCommands([step], 'tep')).toEqual([])
  const commands = [arrange, command('Extrude'), command('Close Tab')]
  expect(matchComposerCommands(commands, '  ARRANGE w')).toEqual([arrange])
  for (const text of [
    '',
    'a',
    'please arrange this',
    'a range',
    'arrange a table',
  ]) {
    expect(matchComposerCommands(commands, text)).toEqual([])
  }
})

it('ranks an exact name before longer matching names', () => {
  const exact = command('Close Tab')
  expect(
    matchComposerCommands([command('Close Tab Group'), exact], 'close tab')[0]
  ).toBe(exact)
})
