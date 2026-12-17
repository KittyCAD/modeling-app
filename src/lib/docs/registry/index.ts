import { createElement, lazy } from 'react'
import type { DocsReader } from '@src/lib/docs/Docs'
import { contribute } from 'plankton'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

const Docs = lazy(() => import('@src/lib/docs/Docs'))

function createDocsArea(): AreaContribution {
  const readers = new Set<DocsReader>()
  function register(reader: DocsReader) {
    readers.add(reader)
    return () => {
      readers.delete(reader)
    }
  }

  // Collapsed Areas keep their mounted reader in a detached portal.
  function visibleReader() {
    const visible = [...readers].filter((reader) => reader.element.isConnected)
    return (
      visible.find((reader) =>
        reader.element.contains(document.activeElement)
      ) ?? visible[0]
    )
  }

  return {
    id: 'docs',
    scope: 'global',
    label: 'Docs',
    icon: 'file',
    Component: () => createElement(Docs, { register }),
    zookeeper: {
      placement: 'right',
      actions: [
        {
          id: 'open',
          label: 'Showed documentation',
          description:
            'Open Docs here. Pass the exact URL returned by docs.search as value to display that article, or omit value to browse topics.',
          ready: () => !!visibleReader(),
          run: (_group, value, isCurrent) => {
            const reader = visibleReader()
            if (!reader || !isCurrent())
              return new Error('The Docs area is no longer available.')
            return reader.show(value)
          },
        },
      ],
    },
  }
}

export default withProjectShellFeature(
  contribute(workspaceAreasFacet, createDocsArea),
  'docs.area'
)
