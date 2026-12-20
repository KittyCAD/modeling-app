import { signal } from '@preact/signals-core'
import { createElement, lazy } from 'react'
import type { DocsReader } from '@src/lib/docs/Docs'
import { areaLookupsFacet } from '@src/lib/zookeeper/registry/contract'
import instructions from '@src/lib/docs/APP_USAGE.md?raw'
import {
  docsCommand,
  searchDocumentation,
  isDocsQuery,
} from '@src/lib/docs/command'
import { contribute, factory, type InputOf } from 'plankton'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

const Docs = lazy(() => import('@src/lib/docs/Docs'))

function createDocsArea(): AreaContribution {
  const readers = signal<DocsReader[]>([])
  function register(reader: DocsReader) {
    readers.value = [...readers.peek(), reader]
    return () => {
      readers.value = readers.peek().filter((item) => item !== reader)
    }
  }

  // Collapsed Areas keep their mounted reader in a detached portal.
  function visibleReader() {
    const visible = readers.value.filter((reader) => reader.element.isConnected)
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
    mnemonic: 'xd',
    icon: 'file',
    Component: () => createElement(Docs, { register }),
    zookeeper: {
      placement: 'right',
      actions: [
        {
          id: 'search',
          label: 'Searched Docs',
          description:
            'Show search results in Docs. Use docs.search to also receive excerpts and URLs.',
          ready: () => !!visibleReader(),
          run: (_group, value, isCurrent) => {
            const reader = visibleReader()
            if (!reader || !isCurrent())
              return new Error('The Docs area is no longer available.')
            if (!isDocsQuery(value))
              return new Error('Provide a search query of 1–300 characters.')
            reader.search(value)
          },
        },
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

export default factory({
  create() {
    const area = createDocsArea()
    const search: InputOf<typeof areaLookupsFacet> = {
      command: docsCommand,
      instructions: instructions.trim(),
      async lookup(args) {
        const result = await searchDocumentation(args)
        if (result instanceof Error) return result
        return {
          result,
          display: { area_id: area.id, action: 'search', value: result.query },
        }
      },
    }
    return {
      items: [
        contribute(workspaceAreasFacet, () => area),
        contribute(areaLookupsFacet, () => search, { key: docsCommand.id }),
      ],
    }
  },
})
