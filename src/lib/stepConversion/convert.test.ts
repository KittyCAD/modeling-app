import { it, expect, vi } from 'vitest'
import { createStepConverter } from '@src/lib/stepConversion/convert'
vi.mock('@src/lib/kcClient', () => ({
  createKCClient: () => ({}),
  kcCall: async () => ({ modeling_app: { name: 'pro' } }),
}))
it.each([true, false])(
  'rechecks the destination after reading the chosen source (current %s)',
  async (current) => {
    localStorage.setItem(
      'zds.zookeeper.dev.me.skipStepConversionWarning',
      'true'
    )
    const life = new AbortController()
    const convert = createStepConverter(
      () => ({ accountId: 'me', environment: 'dev', token: 'token' }),
      life.signal
    )
    let valid = true
    const start = vi.fn(async () => true)
    const preparing = vi.fn((_name: string, _signal: AbortSignal) => {})
    convert(
      { isCurrent: () => valid, start, preparing },
      {
        name: 'a.stp',
        read: async () => {
          valid = current
          return new Uint8Array([1])
        },
      }
    )
    await vi.waitFor(() =>
      expect(preparing.mock.calls[0]?.[1].aborted).toBe(true)
    )
    expect(start).toHaveBeenCalledTimes(current ? 1 : 0)
    localStorage.removeItem('zds.zookeeper.dev.me.skipStepConversionWarning')
  }
)
