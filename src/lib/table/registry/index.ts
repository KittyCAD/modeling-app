import { contribute, factory } from 'plankton'
import { lazy } from 'react'
import { defineEditorArea } from '@src/lib/editors/areas'
import { editorFileFormatsFacet } from '@src/lib/editors/registry/contract'
import { executionContext } from '@src/lib/executors/context'
import {
  executorCapabilityFacet,
  observations as executorInputs,
} from '@src/lib/executors/registry/contract'
import { csvPreview } from '@src/lib/table/executor'
import { area, withFiles } from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'

const TableView = lazy(() => import('@src/lib/table/TableView'))

export default factory({
  dependencies: { executors: executorInputs },
  create: ({ executors }) => {
    const table = defineEditorArea(
      executionContext(
        csvPreview,
        () => executors.executorsService.required(),
        () => true
      )
    )({
      id: 'table',
      label: 'Table',
      icon: 'file',
      matches: csvPreview.matches,
      Component: TableView,
    })
    return {
      items: [
        contribute(editorFileFormatsFacet, () => ({
          extension: '.csv' as const,
          representation: 'text' as const,
          mediaType: 'text/csv',
        })),
        contribute(executorCapabilityFacet, () => csvPreview),
        contribute(workspaceAreasFacet, () => table),
        contribute(workspaceDefinitionsFacet, () => ({
          workspace: {
            id: 'table.preview',
            label: table.label,
            defaultScope: 'project' as const,
            defaultVersion: 1,
            layout: withFiles(area(table.id, 'file')),
            fileRules: [{ kind: 'extension' as const, extension: '.csv' }],
          },
        })),
      ],
    }
  },
})
