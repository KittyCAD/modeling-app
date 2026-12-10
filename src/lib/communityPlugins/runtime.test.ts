import { compilePlugin } from '@src/lib/communityPlugins/source'
import {
  createPluginRuntime,
  type PluginRuntime,
} from '@src/lib/communityPlugins/runtime'
import { afterEach, describe, expect, it } from 'vitest'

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
    const runtime = await createPluginRuntime(source, grants, (message) =>
      messages.push(message)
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
    expect(runtime.invoke(0)).toBeUndefined()
    expect(messages).toEqual(['Hello'])
    runtime.dispose()
    expect(runtime.invoke(0)).toBeInstanceOf(Error)
    expect(messages).toEqual(['Hello'])
  })

  it('denies notifications without a grant', async () => {
    const { runtime, messages } = await load(
      command("zds.ui.notify('secret')"),
      new Set()
    )
    if (runtime instanceof Error) throw runtime
    expect(runtime.invoke(0)?.message).toContain('Permission denied')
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
    const runtime = await createPluginRuntime(
      source,
      new Set(['ui.notify']),
      () => {}
    )
    if (runtime instanceof Error) throw runtime
    runtimes.push(runtime)
    expect(runtime.contributions).toMatchObject([
      { kind: 'command', definition: { title: 'Test' } },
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
    const result = await createPluginRuntime(source, new Set(), () => {})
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
    expect(runtime.invoke(0)).toBeUndefined()
    expect(messages).toEqual([
      'undefined,undefined,undefined,undefined,undefined,undefined',
    ])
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
      else expect(runtime.invoke(0)?.message).toContain('interrupted')
    }
  )

  it('rejects runtime imports rather than executing them in the host', async () => {
    const { runtime } = await load(
      "() => fs.readFileSync('/etc/passwd')",
      undefined,
      "import fs from 'node:fs';"
    )
    expect(runtime).toBeInstanceOf(Error)
  })

  it('limits guest heap allocation', async () => {
    const { runtime } = await load('() => new Array(10_000_000).fill(42)')
    expect(runtime).toBeInstanceOf(Error)
  })

  it('bounds notification spam in one command', async () => {
    const { runtime, messages } = await load(
      command("for (let i = 0; i < 100; i++) zds.ui.notify('hello')")
    )
    if (runtime instanceof Error) throw runtime
    expect(runtime.invoke(0)?.message).toContain('Notification limit')
    expect(messages).toHaveLength(10)
  })

  it('contains exceptions whose message accessor runs unbounded code', async () => {
    const { runtime } = await load(
      command('throw { get message() { while (true) {} } }')
    )
    if (runtime instanceof Error) throw runtime
    expect(runtime.invoke(0)).toBeInstanceOf(Error)
  })
})
