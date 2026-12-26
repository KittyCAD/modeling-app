import { expect, it } from 'vitest'
import { summarizePrompt } from '@src/lib/zookeeper/conversationStatus'
import {
  appendReplayMessages,
  type Exchange,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import {
  instructionFiles,
  visiblePrompt,
} from '@src/lib/zookeeper/applicationContext'

it('keeps instruction text and Workspace data off replayed cards and chat titles', () => {
  const user = '  Make a bracket 🪐\n\n  '
  const content =
    user +
    '\n\n<zds-context version="1">\n{"instructions":"Prefer mm.","mode":"append","workspace":{"active":"Design"}}\n</zds-context>'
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
})

it('keeps user uploads with matching names and hides only the generated files on replay', () => {
  const upload = { name: 'APP_USAGE.md', mimetype: 'text/markdown', data: [42] }
  const files = instructionFiles(
    { instructions: 'Use the tools.', personalText: 'Use µm.' },
    [upload]
  )
  expect(files.map((file) => file.name)).toEqual([
    'APP_USAGE (1).md',
    'zookeeper.md',
  ])
  expect(files[0].metadata?.zds_instruction).toBe('APP_USAGE.md')
  expect(new TextDecoder().decode(Uint8Array.from(files[1].data))).toBe(
    'Use µm.'
  )
  const content =
    'Example\n\n<zds-context version="1">\n{"instructions":"quoted","mode":"default"}\n</zds-context>'
  const exchanges: Exchange[] = []
  appendReplayMessages(exchanges, [
    new TextEncoder().encode(
      JSON.stringify({
        type: 'user',
        content,
        additional_files: [upload, ...files],
      })
    ),
  ])
  expect(exchanges[0]?.request).toMatchObject({
    content,
    additional_files: [upload],
  })
})
