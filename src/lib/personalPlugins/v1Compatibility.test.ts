import { runtimeAccess } from '@src/lib/personalPlugins/testCommand'
import { firstCommand } from '@src/lib/personalPlugins/testCommand'
import { PluginCallback } from '@src/lib/personalPlugins/runtime'
import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import hello from '@src/lib/personalPlugins/fixtures/v1/hello.zds.ts?raw'
import { createPluginRuntime } from '@src/lib/personalPlugins/runtime'
import { compilePlugin } from '@src/lib/personalPlugins/source'

it('keeps the V1 plugin source frozen', () => {
  expect(createHash('sha256').update(hello).digest('hex')).toBe(
    'f7c1145b075baa8a6c336648a893b80da8fd65e83aa55f478f08792a517d53a8'
  )
})

it.each([true, false])(
  'runs the frozen V1 plugin with notification approval = %s',
  async (approved) => {
    const source = await compilePlugin(hello)
    if (source instanceof Error) throw source
    expect(source.manifest).toEqual({
      id: 'v1-hello',
      name: 'V1 Hello',
      description: 'Display a greeting from a personal plugin.',
      apiVersion: 1,
      permissions: { kind: 'supported', permissions: ['ui.notify'] },
    })

    const notify = vi.fn()
    const runtime = await createPluginRuntime(
      runtimeAccess(source, new Set(approved ? ['ui.notify'] : [])),
      notify
    )
    if (runtime instanceof Error) throw runtime
    try {
      expect(notify).not.toHaveBeenCalled()
      expect(runtime.contributions).toEqual([
        {
          contract: 'command@1',
          definition: {
            id: 'say-hello',
            title: 'Say hello',
            run: expect.any(PluginCallback),
          },
        },
      ])

      const result = firstCommand(runtime)()
      if (approved) {
        expect(result).toBeUndefined()
        expect(notify).toHaveBeenCalledExactlyOnceWith(
          'Hello from a V1 plugin!'
        )
      } else {
        expect(result?.message).toContain('Permission denied')
        expect(notify).not.toHaveBeenCalled()
      }
    } finally {
      runtime.dispose()
    }
  }
)
