import { BillingTransition } from '@src/lib/billing'
import type { BillingRegistryService } from '@src/lib/billing/registry/contract'
import { zookeeperPromptRunningSignal } from '@src/lib/zookeeper/zookeeperPromptState'

type Billing = Pick<BillingRegistryService, 'send'>
const runningByBilling = new Map<Billing, { token: string; count: number }>()

/** All Zookeeper turns for the signed-in account share one usage timer. */
export function beginZookeeperUsage(
  billing: Billing,
  apiToken: string | (() => string)
): () => void {
  const token = () => (typeof apiToken === 'string' ? apiToken : apiToken())
  const currentToken = token()
  let usage = runningByBilling.get(billing)
  // Billing resets its timer when credentials change. A late release from the
  // previous account must not stop the new account's timer.
  if (!usage || usage.token !== currentToken) {
    usage = { token: currentToken, count: 0 }
    runningByBilling.set(billing, usage)
  }
  usage.count++
  zookeeperPromptRunningSignal.value = true
  if (usage.count === 1) billing.send({ type: BillingTransition.UsageStarted })

  let released = false
  return () => {
    if (released || runningByBilling.get(billing) !== usage) return
    released = true
    usage.count--
    if (usage.count) return
    runningByBilling.delete(billing)
    zookeeperPromptRunningSignal.value = runningByBilling.size > 0
    billing.send({ type: BillingTransition.UsageEnded })
    billing.send({ type: BillingTransition.Update, apiToken: token() })
  }
}
