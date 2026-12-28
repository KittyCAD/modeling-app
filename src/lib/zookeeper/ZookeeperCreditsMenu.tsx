import { Popover } from '@headlessui/react'

import { BillingDialog } from '@kittycad/ui-components'
import { UsageMeter } from '@src/lib/zookeeper/components/UsageMeter'
import { defaultStatusBarItemClassNames } from '@src/lib/statusBar/statusBarStyles'
import Tooltip from '@src/components/Tooltip'
import {
  type BillingContext,
  getEstimatedBillingBalance,
} from '@src/lib/billing'
import { reportRejection } from '@src/lib/trap'
import { useApp } from '@src/lib/boot'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { useEffect, useState } from 'react'

const BILLING_BALANCE_TICK_MS = 1000

function useEstimatedBillingBalance(billingContext: BillingContext) {
  const [now, setNow] = useState(Date.now())
  const shouldTick = billingContext.usageStartedAt !== undefined

  useEffect(() => {
    if (!shouldTick) {
      return
    }

    setNow(Date.now())
    // zds-performance-exception: background-polling -- Update the estimated balance while usage is active.
    const id = setInterval(() => {
      setNow(Date.now())
    }, BILLING_BALANCE_TICK_MS)

    return () => {
      clearInterval(id)
    }
  }, [shouldTick])

  return getEstimatedBillingBalance(billingContext, now)
}

export function ZookeeperCreditsMenu(props: {
  billingContext: BillingContext
}) {
  const { registry } = useApp()
  const openBillingLinkExternally = openExternalBrowserIfDesktop()
  const displayedBalance = useEstimatedBillingBalance(props.billingContext)

  return (
    <Popover className="relative flex items-stretch">
      <Popover.Button
        className={
          defaultStatusBarItemClassNames + ' whitespace-nowrap ui-open:bg-3'
        }
        data-testid="billing-remaining-bar"
      >
        <span className="sr-only">Zookeeper usage and billing </span>
        <UsageMeter
          balance={displayedBalance}
          allowance={props.billingContext.allowance}
          active={props.billingContext.usageStartedAt !== undefined}
          error={props.billingContext.error !== undefined}
          overrun={Number(
            props.billingContext.userPaymentBalance?.amount_due_after_credits ??
              0
          )}
        />
        <Tooltip
          position="bottom-right"
          contentClassName="text-xs"
          wrapperClassName="ui-open:!hidden"
        >
          {props.billingContext.error
            ? 'Unable to load Zookeeper balance'
            : 'Zookeeper usage and billing'}
        </Tooltip>
      </Popover.Button>
      <Popover.Panel className="absolute right-0 top-full mt-1 w-64 flex flex-col gap-1 align-stretch rounded-lg shadow-lg text-sm">
        {({ close }) => (
          <BillingDialog
            upgradeHref={withSiteBaseURL('/design-studio-pricing')}
            billingClick={openBillingLinkExternally}
            onOpenAccount={() => {
              void registry
                .required(workspaceTabsService)
                .openGlobal('account', 'account.billing')
                .catch(reportRejection)
              close()
            }}
            error={props.billingContext.error}
            balance={displayedBalance}
            allowance={props.billingContext.allowance}
            userPaymentBalance={props.billingContext.userPaymentBalance}
          />
        )}
      </Popover.Panel>
    </Popover>
  )
}
