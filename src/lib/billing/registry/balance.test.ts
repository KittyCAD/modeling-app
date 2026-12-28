import { signal } from '@preact/signals-core'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { billingService } from '@src/lib/billing/registry/contract'
import { billingExtension } from '@src/lib/billing/registry/extension'
import { provide, Registry } from 'plankton'
import { expect, it, vi } from 'vitest'

const fetchBalance = vi.hoisted(() => vi.fn())
vi.mock('@src/lib/kcClient', () => ({
  createKCClient: (token: string) => token,
}))
vi.mock('@kittycad/ui-components', () => ({
  BillingError: { from: () => undefined },
  getBillingInfo: fetchBalance,
}))

it('loads without a mounted header and ignores the previous account’s pending balance', async () => {
  await using registry = new Registry()
  const token = signal('first')
  const user = signal({ id: 'user', name: 'Original' })
  const current = signal({ id: 'org' })
  const first = Promise.withResolvers<{ balance: number }>()
  fetchBalance
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue({ balance: 24 })
  await registry.configure([
    billingExtension,
    provide(authService, {
      token,
      user,
      organization: { current },
    } as unknown as AuthRegistryService),
  ])
  const billing = registry.required(billingService)
  expect(fetchBalance).toHaveBeenCalledWith('first')
  user.value = { ...user.peek(), name: 'Edited' }
  expect(fetchBalance).toHaveBeenCalledTimes(1)
  token.value = 'second'
  await vi.waitFor(() => expect(billing.context.peek().balance).toBe(24))
  first.resolve({ balance: 12 })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(billing.context.peek().balance).toBe(24)
  fetchBalance.mockResolvedValue({ balance: 36 })
  current.value = { id: 'other' }
  expect(billing.context.peek().balance).toBeUndefined()
  await vi.waitFor(() => expect(billing.context.peek().balance).toBe(36))
  token.value = ''
  expect(billing.context.peek().balance).toBeUndefined()
})
