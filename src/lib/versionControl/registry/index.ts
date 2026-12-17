import { useSignals } from '@preact/signals-react/runtime'
import { PUBLISHED_VERSION } from '@src/lib/constants'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { VersionHistory } from '@src/lib/versionControl/VersionHistory'
import {
  type AreaContribution,
  workspaceAreasFacet,
} from '@src/lib/workspaces/registry/contract'
import { projectWorkspaceHref } from '@src/lib/workspaces/tabs'
import { observeService } from '@src/registry/inputs'
import { contribute, factory } from 'plankton'
import { createElement } from 'react'

export default factory({
  key: 'versionControl',
  dependencies: { cloud: observeService(cloudStorageService) },
  create: ({ cloud }) => {
    const area: AreaContribution = {
      id: 'versionControl.history',
      label: 'Version history',
      scope: 'project',
      icon: 'floppyDiskArrow',
      Component: function VersionHistoryArea({ opening }) {
        useSignals()
        const { storage, version } = opening.project.value
        if (version?.versionId === PUBLISHED_VERSION)
          return createElement(
            'p',
            { className: 'p-3 text-xs text-2' },
            'Version history is unavailable for published models.'
          )
        const id = (version ?? storage)?.projectId
        const versions = cloud.current.value?.versions
        if (!id || !versions)
          return createElement(
            'p',
            { className: 'p-3 text-xs text-2' },
            'Version history is available for cloud projects only.'
          )
        return createElement(VersionHistory, {
          key: JSON.stringify([versions.accountId.value, id]),
          list: versions.list,
          projectId: id,
          viewing: version?.versionId,
          href: (versionId) =>
            projectWorkspaceHref({
              scope: 'project',
              project: { kind: 'cloud', id, versionId },
            }),
        })
      },
    }
    return { items: [contribute(workspaceAreasFacet, () => area)] }
  },
})
