import { useSignals } from '@preact/signals-react/runtime'
import { authService } from '@src/registry/contracts/auth'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { ProjectSessionMenu } from '@src/components/ProjectSessionMenu'
import { projectMenuItemsFacet } from '@src/lib/projectSession/next/projectMenu'
import { observe, observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'
import { createElement } from 'react'
import {
  type AppHeaderItemProps,
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/registry/contracts/appHeader'
import { ProjectHeaderItem, AccountMenu } from './HeaderItems'

export default [
  factory({
    dependencies: {
      auth: observeService(authService),
      files: observeService(fileOperationsService),
      projectItems: observe(projectMenuItemsFacet),
    },
    create: ({ auth, files, projectItems }) => {
      function ProjectMenuHeaderItem(props: AppHeaderItemProps) {
        useSignals()
        const { context } = props
        if (context.type !== 'project')
          return createElement(ProjectHeaderItem, props)
        return createElement(ProjectSessionMenu, {
          items: projectItems.value,
          session: context.session,
        })
      }

      function AccountHeaderItem({ context }: AppHeaderItemProps) {
        useSignals()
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
          contribute(appHeaderStartItemsFacet, () => ({
            id: 'project.menu',
            order: 0,
            Component: ProjectMenuHeaderItem,
          })),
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
