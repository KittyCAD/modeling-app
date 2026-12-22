import type { MlCopilotAccessDeniedCode } from '@kittycad/lib'
import { ActionButton } from '@src/components/ActionButton'
import { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import { ZookeeperNotice } from '@src/lib/zookeeper/components/ZookeeperNotice'
import type { MouseEventHandler } from 'react'

export interface ZookeeperConnectionErrorBannerProps {
  connectionError?: string
  accessDeniedCode?: MlCopilotAccessDeniedCode
  isClearingChat?: boolean
  onReconnect: () => void
  onNewChat?: () => void
  onCheckBilling?: () => void
  onOpenBilling?: () => void
}

type BillingRecoveryContent = {
  title: string
  description: string
  actionLabel: string
  actionUrl: string
}

const BILLING_URL = withSiteBaseURL('/account/billing')
const SUPPORT_URL = 'https://community.zoo.dev/'

export const OUT_OF_CREDITS_BILLING_GUIDANCE =
  'Open Billing to see the options available for your account.'

const BILLING_RECOVERY_CONTENT: Record<
  MlCopilotAccessDeniedCode,
  BillingRecoveryContent
> = {
  pay_as_you_go_disabled: {
    title: "You're out of Zookeeper credits.",
    description: OUT_OF_CREDITS_BILLING_GUIDANCE,
    actionLabel: 'Manage billing',
    actionUrl: BILLING_URL,
  },
  missing_payment_method: {
    title: 'Add a payment method to continue.',
    description: 'Zookeeper needs a valid payment method for additional usage.',
    actionLabel: 'Add payment method',
    actionUrl: BILLING_URL,
  },
  payment_method_failed: {
    title: 'Your payment needs attention.',
    description: 'Update or confirm your payment method, then check again.',
    actionLabel: 'Update payment',
    actionUrl: BILLING_URL,
  },
  billing_threshold_reached: {
    title: 'An outstanding invoice needs payment.',
    description: 'Pay the invoice in Billing, then check again.',
    actionLabel: 'Open billing',
    actionUrl: BILLING_URL,
  },
  upgrade_downgrade_abuse: {
    title: 'Plan changes temporarily locked.',
    description: 'Contact Zoo support for help restoring account access.',
    actionLabel: 'Contact support',
    actionUrl: SUPPORT_URL,
  },
  admin: {
    title: 'Your account is blocked.',
    description: 'Contact Zoo support to restore Zookeeper access.',
    actionLabel: 'Contact support',
    actionUrl: SUPPORT_URL,
  },
}

export function ZookeeperConnectionErrorBanner(
  props: ZookeeperConnectionErrorBannerProps
) {
  const billingRecovery = props.accessDeniedCode
    ? BILLING_RECOVERY_CONTENT[props.accessDeniedCode]
    : undefined
  const isBillingError = billingRecovery !== undefined
  const handleBillingAction: MouseEventHandler<HTMLAnchorElement> = (event) => {
    if (billingRecovery?.actionUrl === BILLING_URL) {
      props.onOpenBilling?.()
    }
    void openExternalBrowserIfDesktop(billingRecovery?.actionUrl)(event)
  }

  return (
    <ZookeeperNotice
      role="alert"
      error={!isBillingError}
      title={
        billingRecovery?.title ??
        props.connectionError ??
        'Zookeeper disconnected unexpectedly.'
      }
      description={
        billingRecovery?.description ??
        (props.onNewChat
          ? 'Reconnect to retry loading this conversation, or start a new chat.'
          : 'Reconnect to try connecting again.')
      }
    >
      <div className="flex flex-wrap gap-2">
        {billingRecovery && (
          <ActionButton
            Element="externalLink"
            aria-label={billingRecovery.actionLabel}
            to={billingRecovery.actionUrl}
            variant="zookeeper"
            size="sm"
            iconStart={{ icon: 'link', bgClassName: '!bg-transparent ml-1' }}
            onClick={handleBillingAction}
            rel="noreferrer"
            tabIndex={0}
          >
            {billingRecovery.actionLabel}
          </ActionButton>
        )}
        <ActionButton
          Element="button"
          aria-label={isBillingError ? 'Check again' : 'Reconnect'}
          type="button"
          variant="secondary"
          size="sm"
          className="outline outline-1 -outline-offset-1 outline-color-4"
          iconStart={{ icon: 'refresh', bgClassName: '!bg-transparent ml-1' }}
          onClick={
            isBillingError
              ? (props.onCheckBilling ?? props.onReconnect)
              : props.onReconnect
          }
          disabled={props.isClearingChat}
          tabIndex={0}
        >
          {isBillingError ? 'Check again' : 'Reconnect'}
        </ActionButton>
        {!isBillingError && props.onNewChat && (
          <ActionButton
            Element="button"
            aria-label="New chat"
            type="button"
            variant="secondary"
            size="sm"
            className="outline outline-1 -outline-offset-1 outline-color-4"
            iconStart={{ icon: 'plus', bgClassName: '!bg-transparent ml-1' }}
            onClick={props.onNewChat}
            disabled={props.isClearingChat}
            tabIndex={0}
          >
            New chat
          </ActionButton>
        )}
      </div>
    </ZookeeperNotice>
  )
}
