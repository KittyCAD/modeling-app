import assert from 'node:assert/strict'
import { test } from 'node:test'
import { projectConversationIds } from './conversations.ts'
import { replayTurns } from './replay.ts'

test('project history uses only conversation IDs linked in the current Zoo environment', () => {
  const production = 'ce906e49-e8df-4e1f-ad89-29ea909c6f65'
  const development = '7cb99e07-2594-4356-b409-d8c3baa70183'
  const manifest = `
[zookeeper."zoo.dev"]
conversation_ids = ["${production}"]
[zookeeper."dev.zoo.dev"]
conversation_ids = ["${development}", "${development}"]
`
  assert.deepEqual(projectConversationIds(manifest, 'dev.zoo.dev'), [development])
  assert.deepEqual(projectConversationIds(manifest, 'zoo.dev'), [production])
  assert.deepEqual(projectConversationIds(manifest, 'test.zoo.dev'), [])
})

test('conversation replay shows user turns and complete answers without duplicating streamed deltas', () => {
  const encode = (value: object) => new TextEncoder().encode(JSON.stringify(value))
  assert.deepEqual(replayTurns([
    encode({ type: 'user', content: 'Make a bracket' }),
    encode({ delta: { delta: 'The bracket' } }),
    encode({ end_of_stream: { whole_response: 'The bracket is ready.' } }),
  ]), [{ speaker: 'You', text: 'Make a bracket' }, { speaker: 'Zookeeper', text: 'The bracket is ready.' }])
})
