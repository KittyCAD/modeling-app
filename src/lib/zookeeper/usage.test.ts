import { signal } from '@preact/signals-core'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { BillingTransition } from '@src/lib/billing/machine'
import { billingService } from '@src/lib/billing/registry/contract'
import { billingExtension } from '@src/lib/billing/registry/extension'
import { beginZookeeperUsage } from '@src/lib/zookeeper/usage'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'
import { provide, Registry } from 'plankton'
import { expect, it, vi } from 'vitest'

const fetchBalance = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ balance: 10 })
)
vi.mock('@src/lib/kcClient', () => ({
  createKCClient: (token: string) => token,
}))
vi.mock('@kittycad/ui-components', () => ({
  BillingError: { from: () => false },
  getBillingInfo: fetchBalance,
}))

it('keeps the timer running until both CAD and Play finish, including duplicate cleanup', () => {
  const billing = { send: vi.fn() }
  const endCad = beginZookeeperUsage(billing, () => 'shared')
  const endPlay = beginZookeeperUsage(billing, 'shared')
  endCad()
  endCad()
  expect(zookeeperPromptRunningSignal.peek()).toBe(true)
  expect(billing.send.mock.calls).toEqual([
    [{ type: BillingTransition.UsageStarted }],
  ])
  endPlay()
  endPlay()
  expect(zookeeperPromptRunningSignal.peek()).toBe(false)
  expect(billing.send.mock.calls).toEqual([
    [{ type: BillingTransition.UsageStarted }],
    [{ type: BillingTransition.UsageEnded }],
    [{ type: BillingTransition.Update, apiToken: 'shared' }],
  ])
})

it('keeps independent billing providers active until their own last turn ends', () => {
  const first = { send: vi.fn() }
  const second = { send: vi.fn() }
  const endFirst = beginZookeeperUsage(first, 'one')
  const endSecond = beginZookeeperUsage(second, 'two')
  endSecond()
  expect(zookeeperPromptRunningSignal.peek()).toBe(true)
  expect(second.send).toHaveBeenLastCalledWith({
    type: BillingTransition.Update,
    apiToken: 'two',
  })
  endFirst()
  expect(zookeeperPromptRunningSignal.peek()).toBe(false)
})

it('does not refresh a signed-out account or stop the next account’s usage', async () => {
  await using registry = new Registry()
  const token = signal('one')
  await registry.configure([
    billingExtension,
    provide(authService, { token } as AuthRegistryService),
  ])
  const billing = registry.required(billingService)
  const endFirst = beginZookeeperUsage(billing, 'one')
  token.value = ''
  endFirst()
  expect(fetchBalance).toHaveBeenCalledTimes(1)

  token.value = 'two'
  const endSecond = beginZookeeperUsage(billing, 'two')
  token.value = 'three'
  const endThird = beginZookeeperUsage(billing, 'three')
  endSecond()
  expect(billing.context.peek().usageStartedAt).toBeInstanceOf(Date)
  expect(zookeeperPromptRunningSignal.peek()).toBe(true)
  endThird()
  expect(billing.context.peek().usageStartedAt).toBeUndefined()
  expect(zookeeperPromptRunningSignal.peek()).toBe(false)
})
