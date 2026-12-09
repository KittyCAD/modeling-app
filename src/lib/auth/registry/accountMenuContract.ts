import { contract, service } from 'plankton'
import type { ComponentType } from 'react'

export interface AccountMenuProps {
  settingsBasePath?: string
}

export const accountMenuContract = contract({
  accountMenuService: service<{
    Component: ComponentType<AccountMenuProps>
  }>('app-header.account-menu'),
})

export const { accountMenuService } = accountMenuContract
