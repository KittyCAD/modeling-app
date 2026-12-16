import { Facet, contribute } from 'plankton'
import type { CustomIconName } from '@src/components/CustomIcon'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { LayoutLeaf } from '@src/lib/workspaces/layout'

export interface Presentation {
  label: string
  icon: CustomIconName
  detail?: string
  badge?: number
}
/** A companion reads the bound resource, even when the Area has no mounted UI. */
export type Companion = {
  id: string
  areaType: string
  label: string
} & (
  | { scope: 'global'; present: () => Presentation; launcher?: boolean }
  | { scope: 'project'; present: (opening: OpenProjectSession) => Presentation }
  | { scope: 'file'; present: (editor: Editor) => Presentation }
)

export const companionsFacet = new Facet<Companion, readonly Companion[]>(
  'workspaces.companions',
  // The first registration wins, following Plankton precedence.
  (values) =>
    values.filter(
      (item, index) => values.findIndex((c) => c.id === item.id) === index
    )
)

export function companionsFor(items: readonly Companion[], leaf: LayoutLeaf) {
  return items.filter(
    (c) => c.areaType === leaf.areaId && c.scope === leaf.scope
  )
}

export const resourceCompanions = [
  contribute(
    companionsFacet,
    (): Companion => ({
      id: 'files.project',
      scope: 'project',
      areaType: 'files',
      label: 'Project name',
      present: (opening) => ({
        icon: 'folder',
        label: opening.project.value.metadata.title,
        detail: 'Reveal Files',
      }),
    })
  ),
  contribute(
    companionsFacet,
    (): Companion => ({
      id: 'code.lines',
      scope: 'file',
      areaType: 'editors.code',
      label: 'Line count',
      present: (editor) => {
        const contents = editor.contents.value
        const lines = editor.state.doc.lines
        return {
          icon: 'file',
          label: lines + ' ' + (lines === 1 ? 'line' : 'lines'),
          detail: contents.length + ' characters · Reveal Code',
        }
      },
    })
  ),
]
