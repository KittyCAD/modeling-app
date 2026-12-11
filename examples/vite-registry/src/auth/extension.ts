import { layoutIcon } from '../layout/icons.ts'
import { effect } from '@preact/signals-core'
import { contribute, contributeFrom, factory } from '../core/architecture.ts'
import type { AreaType } from '../layout/contract.ts'
import { createPopover, menuButton } from '../layout/menu.ts'
import { buttonVariants } from '../ui/button.ts'
import { workspace } from '../workspace/contract.ts'
import type { AuthService, IdentityProvider } from './contract.ts'

export function createAuthExtension(
  auth: AuthService,
  providers: () => readonly IdentityProvider[],
  report: (error: unknown) => void,
) {
  const signInArea: AreaType = {
    id: 'sign-in',
    label: 'Sign in', icon: layoutIcon('user'),
    scope: 'global',
    mount(host) {
      const panel = document.createElement('div')
      panel.className = 'guest-panel guest-sign-in'
      host.append(panel)

      return effect(() => {
        const state = auth.state.value
        const heading = document.createElement('h2')
        const message = document.createElement('p')
        const actions = document.createElement('div')
        actions.className = 'guest-actions'
        heading.textContent = 'Sign in'
        message.textContent = 'Sign in to access your account and cloud tools.'
        if (state.status === 'waiting') {
          heading.textContent = 'Finish signing in'
          message.textContent = `Enter this code on ${state.providerLabel} if prompted: ${state.code}`
          const link = document.createElement('a')
          link.href = state.verificationUrl
          link.target = '_blank'
          link.rel = 'noopener noreferrer'
          link.className = buttonVariants({ variant: 'primary' })
          link.textContent = `Continue to ${state.providerLabel}`
          actions.append(link, menuButton('Cancel', auth.cancel))
        } else if (state.status === 'starting') {
          message.textContent = `Contacting ${state.providerLabel}…`
          message.setAttribute('role', 'status')
          actions.append(menuButton('Cancel', auth.cancel))
        } else if (state.status === 'signed-out') {
          const available = providers()
          if (available.length === 1) heading.textContent = `Sign in to ${available[0].label}`
          for (const provider of available) {
            const button = menuButton(`Sign in with ${provider.label}`, () => { void auth.signIn(provider) })
            button.className = buttonVariants({ variant: 'primary' })
            actions.append(button)
          }
          if (state.error) {
            message.textContent = state.error
            message.setAttribute('role', 'status')
          }
        } else {
          heading.textContent = 'Signed in'
          message.textContent = state.identity.name
        }
        panel.replaceChildren(heading, message, actions)
      })
    },
  }

  return factory({
    create() {
      const element = document.createElement('div')
      const { panel, open, close } = createPopover()
      panel.setAttribute('aria-label', 'User account')
      const button = menuButton('Account', () => open(button))
      button.className = buttonVariants({ variant: 'outline' })
      panel.addEventListener('toggle', () => {
        button.setAttribute('aria-expanded', String(panel.matches(':popover-open')))
      })
      element.append(button, panel)
      const stop = effect(() => {
        const state = auth.state.value
        if (state.status !== 'signed-in') {
          close()
          return
        }
        const identity = state.identity
        button.textContent = identity.name
        button.setAttribute('aria-label', `Account: ${identity.name}`)
        button.setAttribute('aria-expanded', String(panel.matches(':popover-open')))
        const info = document.createElement('small')
        info.textContent = identity.email ?? identity.provider
        panel.replaceChildren(info, menuButton('Sign out', () => {
          close()
          void auth.signOut().catch(report)
        }))
      })
      return {
        exports: auth,
        items: [
          contribute(workspace.authService, auth),
          contribute(workspace.areaTypes, signInArea),
          contributeFrom(workspace.header, () => ({
            id: 'auth-user', label: 'Account', element, order: 130,
            hidden: auth.state.value.status !== 'signed-in',
          })),
        ],
        dispose: stop,
      }
    },
  })
}
