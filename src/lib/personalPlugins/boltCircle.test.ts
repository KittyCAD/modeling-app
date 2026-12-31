import { expect, it, vi } from 'vitest'
import example from '@src/lib/personalPlugins/examples/bolt-circle.zds.ts?raw'
import { compilePlugin } from '@src/lib/personalPlugins/source'
import { createPluginRuntime } from '@src/lib/personalPlugins/runtime'
import {
  firstCommand,
  runtimeAccess,
} from '@src/lib/personalPlugins/testCommand'

it('shows the eight-hole spacing only when the user runs the example', async () => {
  const source = await compilePlugin(example)
  if (source instanceof Error) throw source
  const notify = vi.fn()
  const runtime = await createPluginRuntime(runtimeAccess(source), notify)
  if (runtime instanceof Error) throw runtime
  try {
    expect(notify).not.toHaveBeenCalled()
    expect(firstCommand(runtime)()).toBeUndefined()
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      '45 degrees apart, 38.27 mm center to center'
    )
  } finally {
    runtime.dispose()
  }
})
