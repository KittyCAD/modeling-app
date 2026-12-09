import { contract, service } from 'plankton'
import type { ComponentType } from 'react'

export const appLogoContract = contract({
  appLogoService: service<{
    Component: ComponentType<{ onHomeNavigate?: () => void }>
  }>('app-header.logo'),
})

export const { appLogoService } = appLogoContract
