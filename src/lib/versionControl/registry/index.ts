import { computed } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { projectOrigin } from '@src/lib/projectSession/next/types'
import { VersionHistory } from '@src/lib/versionControl/VersionHistory'
import { versionHistorySourcesFacet } from '@src/lib/versionControl/registry/contract'
import {
  type AreaContribution,
  workspaceAreasFacet,
} from '@src/lib/workspaces/registry/contract'
import { observe } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'
import { createElement, useMemo } from 'react'

export default factory({
  key: 'versionControl',
  dependencies: { providers: observe(versionHistorySourcesFacet) },
  create: ({ providers }) => {
    const area: AreaContribution = {
      id: 'versionControl.history',
      label: 'Version history',
      scope: 'project',
      icon: 'floppyDiskArrow',
      Component: function VersionHistoryArea({ opening }) {
        useSignals()
        const contributions = providers.value
        const sources = useMemo(
          () =>
            computed(() => {
              const project = opening.project.peek()
              const address = {
                ...projectOrigin(project),
                versionId: project.version?.versionId,
              }
              return contributions.flatMap((provider) => {
                const source = provider.bind(address)?.history
                return source ? [{ provider, source }] : []
              })
            }),
          [contributions, opening]
        )
        return createElement(VersionHistory, {
          sources: sources.value,
          key: opening.project.value.contents.path,
        })
      },
    }
    return { items: [contribute(workspaceAreasFacet, () => area)] }
  },
})
