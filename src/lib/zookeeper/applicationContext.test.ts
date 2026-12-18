import { expect, it } from 'vitest'
import { signal } from '@preact/signals-core'
import type { SketchActivity } from '@src/lib/kcl/machine/sketchActivity'
import {
  getConversationPromptSummary,
  summarizePrompt,
} from '@src/lib/zookeeper/conversationStatus'
import {
  appendReplayMessages,
  ZookeeperConversationToMarkdown,
  type Exchange,
} from '@src/lib/zookeeper/zookeeperManagerMachine'
import {
  createSketchTurnContext,
  prepareSessionContext,
  instructionFiles,
  visiblePrompt,
} from '@src/lib/zookeeper/applicationContext'

it('reports new sketch steps only after the previous prompt was sent and keeps the current tool', () => {
  const prepare = createSketchTurnContext()
  const entered = { event: 'entered', sketch: 'profile', revision: 1 } as const
  const circle = {
    event: 'drew',
    shape: 'circle',
    sketch: 'profile',
    revision: 2,
  } as const
  const view = signal<SketchActivity>({
    mode: 'editing',
    sketch: 'profile',
    tool: 'circleTool',
    recent: [entered],
    revision: 1,
  })
  const first = prepare(view)
  expect(first?.sketch.recent).toEqual([entered])
  // Preparing an oversized or cancelled prompt must not lose any activity.
  expect(prepare(view)?.sketch.recent).toEqual([entered])
  view.value = { ...view.peek(), recent: [entered, circle], revision: 2 }
  first?.onSent()
  const next = prepare(view)
  expect(next?.sketch.recent).toEqual([circle])
  next?.onSent()
  expect(prepare(view)).toBeUndefined()
  const exit = { event: 'exited', sketch: 'profile', revision: 3 } as const
  view.value = {
    mode: 'inactive',
    recent: [entered, circle, exit],
    revision: 3,
  }
  const finished = prepare(view)
  expect(finished?.sketch.recent).toEqual([exit])
  finished?.onSent()
  expect(prepare(view)).toBeUndefined()
})

it('sends preferences once per connection and conversation, committing only after send', () => {
  const socket = new EventTarget()
  const settings = {
    instructions: 'Use guided steps.',
    personalText: 'Use mm.',
  }
  const prepare = (context = settings) =>
    prepareSessionContext(socket, 'one', context)
  const initial = prepare()
  expect(initial.files.map((file) => file.name)).toEqual([
    'APP_USAGE.md',
    'zookeeper.md',
  ])
  expect(initial.files[0].metadata?.zds_scope).toBe('session')
  expect(prepare().files).toEqual(initial.files)
  initial.onSent()
  expect(prepare().files).toEqual([])
  const changed = prepare({ ...settings, personalText: 'Use inches.' })
  expect(changed.files.some((f) => f.name === 'zookeeper.md')).toBe(true)
  changed.onSent()
  const reset = prepareSessionContext(socket, 'one', {
    instructions: settings.instructions,
  })
  expect(reset.files.map((f) => f.name)).toEqual(['APP_USAGE.md'])
  reset.onSent()
  expect(
    prepareSessionContext(socket, 'one', { instructions: 'New policy' }).files
  ).toHaveLength(1)
  expect(
    prepareSessionContext(socket, 'two', {
      instructions: settings.instructions,
    }).files
  ).toHaveLength(1)
  expect(
    prepareSessionContext(new EventTarget(), 'one', settings).files
  ).toEqual(initial.files)
})

it('sends only new sketch events and leaves same-named user uploads alone on replay', () => {
  const socket = new EventTarget()
  const settings = { instructions: 'Teach me.' }
  prepareSessionContext(socket, 'one', settings).onSent()
  const sketch: SketchActivity = {
    mode: 'editing',
    revision: 2,
    recent: [{ event: 'drew', shape: 'circle', revision: 2 }],
  }
  const upload = {
    name: 'SKETCH_ACTIVITY.json',
    mimetype: 'application/json',
    data: [123, 125],
  }
  const update = prepareSessionContext(
    socket,
    'one',
    { ...settings, sketch, sketchStep: true },
    [upload]
  )
  expect(update.files).toHaveLength(1)
  const [file] = update.files
  expect(file).toMatchObject({
    name: 'SKETCH_ACTIVITY (1).json',
    mimetype: 'application/json',
    metadata: { zds_event: 'sketch', zds_sketch_step: 'true' },
  })
  expect(
    JSON.parse(new TextDecoder().decode(Uint8Array.from(file.data)))
  ).toEqual(sketch)
  const exchanges: Exchange[] = []
  appendReplayMessages(exchanges, [
    new TextEncoder().encode(
      JSON.stringify({
        type: 'user',
        content: 'Drew a circle',
        additional_files: [upload, { ...file, data: [] }],
      })
    ),
  ])
  expect(exchanges[0].sketchStep).toBe(true)
  expect(exchanges[0].request).toMatchObject({
    type: 'user',
    additional_files: [upload],
  })
})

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

it('distinguishes a guided sketch update from identical user text on replay', () => {
  const exchanges: Exchange[] = []
  const user = { type: 'user', content: 'Help me draw this' }
  const step = { type: 'user', content: 'Drew a circle' }
  const files = [
    {
      name: 'APP_USAGE.md',
      data: [],
      mimetype: 'text/markdown',
      metadata: { zds_instruction: 'APP_USAGE.md', zds_sketch_step: 'true' },
    },
  ]
  const frame = (message: unknown) =>
    new TextEncoder().encode(JSON.stringify(message))
  appendReplayMessages(exchanges, [
    frame(user),
    frame({ ...step, additional_files: files }),
  ])
  expect(exchanges[1]?.sketchStep).toBe(true)
  expect(ZookeeperConversationToMarkdown({ exchanges })).toContain(
    '## Sketch activity\n\nDrew a circle'
  )
  expect(getConversationPromptSummary({ exchanges })).toBe(user.content)
  appendReplayMessages(exchanges, [frame(step)])
  expect(exchanges[2]?.sketchStep).toBeFalsy()
  expect(getConversationPromptSummary({ exchanges })).toBe(step.content)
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
