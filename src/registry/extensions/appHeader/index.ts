import { useSignals } from '@preact/signals-react/runtime'
import { authService } from '@src/registry/contracts/auth'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'
import { createElement } from 'react'
import {
  type AppHeaderItemProps,
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/registry/contracts/appHeader'
import { ProjectHeaderItem, AccountMenu } from './HeaderItems'

export default [
  contribute(appHeaderStartItemsFacet, () => ({
    id: 'project.menu',
    order: 0,
    Component: ProjectHeaderItem,
  })),
  factory({
    dependencies: {
      auth: observeService(authService),
      files: observeService(fileOperationsService),
    },
    create: ({ auth, files }) => {
      function AccountHeaderItem({ context }: AppHeaderItemProps) {
        useSignals()
        if (context.type === 'project') return null
        const account = auth.current.value
        const fileOperations = files.current.value
        return account && fileOperations
          ? createElement(AccountMenu, {
              auth: account,
              fileOperations,
              context,
            })
          : null
      }
      return {
        items: [
          contribute(appHeaderEndItemsFacet, () => ({
            id: 'account.menu',
            order: 1000,
            Component: AccountHeaderItem,
          })),
        ],
      }
    },
  }),
]
