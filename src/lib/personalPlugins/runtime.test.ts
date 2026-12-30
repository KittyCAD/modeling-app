import { runtimeAccess } from '@src/lib/personalPlugins/testCommand'
import { readCommandContribution } from '@src/lib/personalPlugins/registry/contributions'
import { firstCommand } from '@src/lib/personalPlugins/testCommand'
import { compilePlugin } from '@src/lib/personalPlugins/source'
import {
  createPluginRuntime,
  type PluginRuntime,
} from '@src/lib/personalPlugins/runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'

const metadata = `{
  id: "test",
  name: "Test",
  apiVersion: 1,
  permissions: ["ui.notify"],
}\n`

describe('isolated local plugins', () => {
  const runtimes: PluginRuntime[] = []
  afterEach(() => {
    for (const runtime of runtimes.splice(0)) runtime.dispose()
  })
  async function load(
    activation: string,
    grants = new Set(['ui.notify']),
    prelude = ''
  ) {
    const source = await compilePlugin(
      `${prelude}
export default { metadata: ${metadata}, activate: ${activation} }`
    )
    if (source instanceof Error) throw source
    const messages: string[] = []
    const runtime = await createPluginRuntime(
      runtimeAccess(source, grants),
      (message) => messages.push(message)
    )
    if (!(runtime instanceof Error)) runtimes.push(runtime)
    return { runtime, messages }
  }
  const command = (body: string) =>
    `zds => zds.contribute('command', { id: 'test', title: 'Test', run() { ${body} } })`

  it('erases SDK type imports and invokes a contributed command on demand', async () => {
    const { runtime, messages } = await load(
      'activate',
      undefined,
      `import type { Activate } from '@zoo/zds-plugin'; const activate: Activate = zds => zds.contribute('command', { id: 'test', title: 'Test', run: () => zds.ui.notify('Hello') });`
    )
    if (runtime instanceof Error) throw runtime
    expect(messages).toEqual([])
    expect(firstCommand(runtime)()).toBeUndefined()
    expect(messages).toEqual(['Hello'])
    runtime.dispose()
    expect(firstCommand(runtime)()).toBeInstanceOf(Error)
    expect(messages).toEqual(['Hello'])
  })

  it('rejects a hand-written slot even when a real command occupies it', async () => {
    const { runtime, messages } = await load(`zds => {
      zds.contribute('command', { id: 'real', title: 'Real', run: () => zds.ui.notify('real') })
      zds.contribute('command', { id: 'alias', title: 'Alias', run: { callback: 0 } })
    }`)
    if (runtime instanceof Error) throw runtime
    const run = firstCommand(runtime)
    expect(
      readCommandContribution(runtime.contributions[1].definition)
    ).toBeInstanceOf(Error)
    expect(messages).toEqual([])
    expect(run()).toBeUndefined()
    expect(messages).toEqual(['real'])
    runtime.dispose()
    expect(run()?.message).toContain('stopped')
  })

  it('rejects a copied bridge marker even through a JSON hook', async () => {
    const { runtime, messages } = await load(`zds => {
      zds.contribute('command', { id: 'real', title: 'Real', run() {} })
      zds.contribute('command', { id: 'alias', title: 'Alias',
        run: { toJSON() { return { $zdsCallback: 0 } } }
      })
    }`)
    expect(runtime).toEqual(new Error('Reserved plugin callback field'))
    expect(messages).toEqual([])
  })

  it.each(['constructor', 'unknown'])(
    'rejects the unrecognized contribution %s before publication',
    async (kind) => {
      const { runtime } = await load(`zds => zds.contribute('${kind}', {})`)
      expect(runtime).toEqual(new Error('Unknown API v1 contribution'))
    }
  )

  it('does not transfer an old notification grant to code that omits the declaration', async () => {
    const source = await compilePlugin(`export default {
      metadata: {id:'test',name:'Test',apiVersion:1,permissions:[]},
      activate: ${command("zds.ui.notify('undeclared')")}
    }`)
    if (source instanceof Error) throw source
    const notify = vi.fn()
    const runtime = await createPluginRuntime(
      runtimeAccess(source, new Set(['ui.notify'])),
      notify
    )
    if (runtime instanceof Error) throw runtime
    runtimes.push(runtime)
    expect(firstCommand(runtime)()?.message).toContain('Permission denied')
    expect(notify).not.toHaveBeenCalled()
  })

  it('denies notifications without a grant', async () => {
    const { runtime, messages } = await load(
      command("zds.ui.notify('secret')"),
      new Set()
    )
    if (runtime instanceof Error) throw runtime
    expect(firstCommand(runtime)()?.message).toContain('Permission denied')
    expect(messages).toEqual([])
  })

  it('invokes an activation method with its plugin object as the receiver', async () => {
    const source = await compilePlugin(`export default {
      metadata: ${metadata},
      activate(zds) {
        zds.contribute('command', {
          id: 'name',
          title: this.metadata.name,
          run: () => {},
        })
      },
    }`)
    if (source instanceof Error) throw source
    const runtime = await createPluginRuntime(runtimeAccess(source), () => {})
    if (runtime instanceof Error) throw runtime
    runtimes.push(runtime)
    expect(runtime.contributions).toMatchObject([
      { contract: 'command@1', definition: { title: 'Test' } },
    ])
  })

  it('rejects an activation getter installed during module initialization', async () => {
    const source = await compilePlugin(`export default {
      metadata: ${metadata},
      activate() {},
    };
    Object.defineProperty(exports.default, 'activate', {
      get() { throw new Error('Getter ran') },
    });`)
    if (source instanceof Error) throw source
    const result = await createPluginRuntime(
      runtimeAccess(source, new Set()),
      () => {}
    )
    if (!(result instanceof Error)) {
      result.dispose()
      throw new Error('Expected the runtime to reject the getter')
    }
    expect(result.message).toBe('The plugin must define an activate function')
  })

  it('does not expose browser, Node, Electron, or host globals', async () => {
    const { runtime, messages } = await load(
      command(
        "zds.ui.notify([typeof fetch, typeof process, typeof require, typeof window, typeof document, typeof electron].join(','))"
      )
    )
    if (runtime instanceof Error) throw runtime
    expect(firstCommand(runtime)()).toBeUndefined()
    expect(messages).toEqual([
      'undefined,undefined,undefined,undefined,undefined,undefined',
    ])
  })

  it('keeps network and messaging APIs out of a command with notification access', async () => {
    const { runtime, messages } = await load(
      command(`
        const available = [
          'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport',
          'RTCPeerConnection', 'navigator', 'location', 'Worker', 'SharedWorker',
          'BroadcastChannel', 'postMessage'
        ].filter(name => name in globalThis)
        zds.ui.notify(JSON.stringify(available))
      `)
    )
    if (runtime instanceof Error) throw runtime
    expect(firstCommand(runtime)()).toBeUndefined()
    expect(messages).toEqual(['[]'])
  })

  it('rejects activation side effects before publication', async () => {
    const { runtime, messages } = await load(
      "zds => zds.ui.notify('not installed')"
    )
    expect(runtime).toBeInstanceOf(Error)
    expect(messages).toEqual([])
  })

  it.each(['() => { while (true) {} }', command('while (true) {}')])(
    'interrupts unbounded guest execution',
    async (body) => {
      const { runtime } = await load(body)
      if (runtime instanceof Error)
        expect(runtime.message).toContain('interrupted')
      else expect(firstCommand(runtime)()?.message).toContain('interrupted')
    }
  )

  it('limits guest heap allocation', async () => {
    const { runtime } = await load('() => new Array(10_000_000).fill(42)')
    expect(runtime).toBeInstanceOf(Error)
  })

  it('bounds notification spam in one command', async () => {
    const { runtime, messages } = await load(
      command("for (let i = 0; i < 100; i++) zds.ui.notify('hello')")
    )
    if (runtime instanceof Error) throw runtime
    expect(firstCommand(runtime)()?.message).toContain('Notification limit')
    expect(messages).toHaveLength(10)
  })

  it('contains exceptions whose message accessor runs unbounded code', async () => {
    const { runtime } = await load(
      command('throw { get message() { while (true) {} } }')
    )
    if (runtime instanceof Error) throw runtime
    expect(firstCommand(runtime)()).toBeInstanceOf(Error)
  })
})
