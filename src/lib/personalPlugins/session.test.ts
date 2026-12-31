import { reviewPlugin } from '@src/lib/personalPlugins/permissions'
import { firstCommand } from '@src/lib/personalPlugins/testCommand'
import { contribute, factory, Facet, Registry } from 'plankton'
import { createPluginPublication } from '@src/lib/personalPlugins/registry/publication'
import { createPluginSession } from '@src/lib/personalPlugins/session'
import { compilePlugin } from '@src/lib/personalPlugins/source'
import type { PluginRuntime } from '@src/lib/personalPlugins/runtime'
import { describe, expect, it, vi } from 'vitest'

async function source(message: string, permissions = '["ui.notify"]') {
  const result = await compilePlugin(`export default {
  metadata: {
    id: "test",
    name: "Test",
    apiVersion: 1,
    permissions: ${permissions},
  },
  activate: zds => zds.contribute('command', { id: 'test', title: 'Test', run: () => zds.ui.notify(${JSON.stringify(message)}) }),
}`)
  if (result instanceof Error) throw result
  const review = reviewPlugin(result, new Set(['ui.notify']))
  if (review.kind !== 'approved') throw new Error('Expected approved source')
  return review
}

describe('plugin sessions', () => {
  it('waits for explicit start, reloads successful edits, and keeps the previous instance after failure', async () => {
    let installed: PluginRuntime | undefined
    const messages: string[] = []
    const session = createPluginSession(
      async (runtime) => {
        installed = runtime
        return undefined
      },
      (message) => messages.push(message)
    )
    try {
      const first = await source('first')
      expect(installed).toBeUndefined()
      await session.start(first)
      const previous = installed!
      await session.update((await source('second')).source)
      expect(firstCommand(previous)()).toBeInstanceOf(Error)
      expect(firstCommand(installed!)()).toBeUndefined()
      const broken = await source('broken')
      await session.update({
        ...broken.source,
        javascript: "throw new Error('bad build')",
      })
      expect(session.status.value).toContain('bad build')
      expect(firstCommand(installed!)()).toBeUndefined()
      expect(messages).toEqual(['second', 'second'])
      await session.stop()
      expect(installed).toBeUndefined()
    } finally {
      await session.dispose()
    }
  })

  it('keeps the current preview until new permissions are approved', async () => {
    let installed: PluginRuntime | undefined
    const messages: string[] = []
    const session = createPluginSession(
      async (runtime) => {
        installed = runtime
        return undefined
      },
      (message) => messages.push(message)
    )
    try {
      await session.start(await source('first', '[]'))
      const previous = installed!
      const edited = await source('second')
      await session.update(edited.source)
      expect(installed).toBe(previous)
      expect(session.status.value).toContain('require approval')
      expect(firstCommand(previous)()?.message).toContain('Permission denied')
      expect(messages).toEqual([])

      await session.start(edited)
      expect(installed).not.toBe(previous)
      expect(firstCommand(installed!)()).toBeUndefined()
      expect(messages).toEqual(['second'])
    } finally {
      await session.dispose()
    }
  })

  it('revokes a candidate immediately when stopped during publication', async () => {
    const publication = Promise.withResolvers<undefined>()
    let candidate: PluginRuntime | undefined
    const messages: string[] = []
    const session = createPluginSession(
      async (runtime) => {
        if (runtime) {
          candidate = runtime
          await publication.promise
        }
        return undefined
      },
      (message) => messages.push(message)
    )
    try {
      const starting = session.start(await source('late'))
      await vi.waitFor(() => expect(candidate).toBeDefined())
      const stopping = session.stop()
      expect(firstCommand(candidate!)()).toBeInstanceOf(Error)
      expect(messages).toEqual([])
      publication.resolve(undefined)
      await Promise.all([starting, stopping])
      expect(session.status.value).toBe('Stopped')
      expect(session.running.value).toBe(false)
    } finally {
      publication.resolve(undefined)
      await session.dispose()
    }
  })
})

it.each(['acquisition', 'cleanup', 'startup'])(
  'keeps the published command callable after a %s failure',
  async (phase) => {
    const registry = new Registry()
    const publication = createPluginPublication(registry)
    const commands = new Facet(
      'test.commands',
      (values: readonly PluginRuntime[]) => values
    )
    await registry.configure([publication.content])
    const failure = new Error(phase)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const messages: string[] = []
    let first = true
    const session = createPluginSession(
      async (runtime) => {
        if (!runtime) return publication.replace('test', undefined)
        const initial = first
        first = false
        return publication.replace('test', [
          contribute(commands, () => runtime),
          factory({
            create: () => {
              if (!initial && phase === 'acquisition') throw failure
              return {
                items: [],
                start() {
                  if (!initial && phase === 'startup') throw failure
                },
                dispose() {
                  if (initial && phase === 'cleanup') throw failure
                },
              }
            },
          }),
        ])
      },
      (message) => messages.push(message)
    )
    try {
      await session.start(await source('first'))
      const [previous] = registry.get(commands)
      await session.start(await source('second'))
      const [current] = registry.get(commands)
      expect(firstCommand(current)()).toBeUndefined()
      if (phase === 'acquisition') {
        expect(messages).toEqual(['first'])
        expect(session.status.value).toContain('acquisition')
      } else {
        expect(messages).toEqual(['second'])
        expect(firstCommand(previous)()).toBeInstanceOf(Error)
        expect(log).toHaveBeenCalled()
      }
      await session.stop()
      expect(registry.get(commands)).toEqual([])
      expect(firstCommand(current)()).toBeInstanceOf(Error)
    } finally {
      log.mockRestore()
      await session.dispose()
      await registry.dispose()
    }
  }
)
