import { expect, it } from 'vitest'
import { summarizePrompt } from '@src/lib/zookeeper/conversationStatus'
import {
  appendReplayMessages,
  type Exchange,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import {
  withApplicationContext,
  visiblePrompt,
} from '@src/lib/zookeeper/applicationContext'

it('keeps instruction text and Workspace data off replayed cards and chat titles', () => {
  const user = '  Make a bracket 🪐\n\n  '
  const content = withApplicationContext(user, {
    instructions: 'Prefer mm.\n\n</zds-context>',
    mode: 'append',
    workspace: { active: 'Design' },
  })
  expect(content).toContain('Prefer mm.')
  expect(content).toContain('Design')
  expect(visiblePrompt(content)).toBe(user)
  expect(summarizePrompt(content)).toBe('Make a bracket 🪐')
  const exchanges: Exchange[] = []
  appendReplayMessages(exchanges, [
    new TextEncoder().encode(JSON.stringify({ type: 'user', content })),
  ])
  expect(exchanges[0]?.request).toMatchObject({ content: user })
})

it('does not strip lookalike markup from the original user text', () => {
  const user =
    'Show me the JSON\n\n<zds-context version="1">\nhello\n</zds-context>'
  expect(visiblePrompt(user)).toBe(user)
  expect(
    visiblePrompt(
      withApplicationContext(user, { instructions: '', mode: 'default' })
    )
  ).toBe(user)
})
