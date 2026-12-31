import { signal, type Signal } from '@preact/signals-core'
import type { View } from '@src/lib/docs/navigation'
import { createElement, lazy } from 'react'
import type { DocsReader } from '@src/lib/docs/Docs'
import { areaLookupsFacet } from '@src/lib/clientCommands/registry/contract'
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
  type GlobalAreaProps,
} from '@src/lib/workspaces/registry/contract'

const Docs = lazy(() => import('@src/lib/docs/Docs'))

function createDocsArea(): AreaContribution {
  // Each Tab owns its arrangement. Two Docs Areas in that Tab still need
  // separate histories, even when they show the same article.
  type Placement = NonNullable<GlobalAreaProps['placement']>
  const histories = new WeakMap<
    Placement['arrangement'],
    Map<string, Signal<View[]>>
  >()
  function historyFor({ arrangement, id }: Placement) {
    let areas = histories.get(arrangement)
    if (!areas) {
      areas = new Map()
      histories.set(arrangement, areas)
    }
    let history = areas.get(id)
    if (!history) {
      history = signal<View[]>([{ kind: 'home' }])
      areas.set(id, history)
    }
    return history
  }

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
    icon: 'file',
    Component: ({ placement }) =>
      createElement(Docs, {
        register,
        savedHistory: placement && historyFor(placement),
      }),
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
