import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { authService } from '@src/lib/auth/registry/contract'
import { Profile } from '@src/lib/account/Profile'
import { Billing } from '@src/lib/account/Billing'
import { LoadStatus } from '@src/lib/account/resources'
import { areaNotice } from '@src/lib/workspaces/areaNotice'
import styles from './Account.module.css'

function AccountView({ billing }: { billing: boolean }) {
  useSignals()
  const auth = useApp().registry.required(authService)
  const user = auth.user.value
  const token = auth.token.value
  const membership = auth.organization
  const org = membership.current.value
  if (!auth.isLoggedIn.value || !user)
    return (
      <p className={areaNotice.info}>Sign in to manage your Zoo account.</p>
    )
  const Content = billing ? Billing : Profile
  return (
    <div className={styles.area} data-reading-surface>
      <div className={styles.scroll}>
        <div className={styles.content}>
          {membership.loading.value || membership.error.value ? (
            <LoadStatus
              label="organization membership"
              failed={!!membership.error.value}
              retry={() => void membership.refresh()}
            />
          ) : (
            <Content
              key={JSON.stringify([user.id, org?.id, org?.role])}
              auth={auth}
              token={token}
              user={user}
              org={org}
            />
          )}
        </div>
      </div>
    </div>
  )
}
export function AccountArea() {
  return <AccountView billing={false} />
}
export function BillingArea() {
  return <AccountView billing />
}
