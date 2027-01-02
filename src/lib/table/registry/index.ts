import { contribute, factory } from 'plankton'
import { lazy } from 'react'
import { defineEditorArea } from '@src/lib/editors/areas'
import {
  editorFileFormatsFacet,
  type EditorFileFormat,
} from '@src/lib/editors/registry/contract'
import { executionContext } from '@src/lib/executors/context'
import {
  executorCapabilityFacet,
  observations as executorInputs,
} from '@src/lib/executors/registry/contract'
import { csvPreview, xlsxPreview, xlsxMediaType } from '@src/lib/table/executor'
import { isErr } from '@src/lib/trap'
import { area, withFiles } from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'

const TableView = lazy(() => import('@src/lib/table/TableView'))

const formats = [
  { extension: '.csv', representation: 'text', mediaType: 'text/csv' },
  { extension: '.xlsx', representation: 'binary', mediaType: xlsxMediaType },
] satisfies EditorFileFormat[]

export default factory({
  dependencies: { executors: executorInputs },
  create: ({ executors }) => {
    const table = defineEditorArea((host) => {
      const capability = host.editor.binary ? xlsxPreview : csvPreview
      const execution = executionContext(capability, () =>
        executors.executorsService.required()
      )(host)
      if (isErr(execution)) return execution
      return { executor: execution.executor, capability }
    })({
      id: 'table',
      label: 'Table',
      icon: 'file',
      matches: (input) =>
        csvPreview.matches(input) || xlsxPreview.matches(input),
      Component: TableView,
    })
    return {
      items: [
        formats.map((format) =>
          contribute(editorFileFormatsFacet, () => format)
        ),
        contribute(executorCapabilityFacet, () => xlsxPreview),
        contribute(executorCapabilityFacet, () => csvPreview),
        contribute(workspaceAreasFacet, () => table),
        contribute(workspaceDefinitionsFacet, () => ({
          workspace: {
            id: 'table.preview',
            label: table.label,
            defaultScope: 'project' as const,
            defaultVersion: 1,
            layout: withFiles(area(table.id, 'file')),
            fileRules: formats.map(({ extension }) => ({
              kind: 'extension' as const,
              extension,
            })),
          },
        })),
      ],
    }
  },
})
