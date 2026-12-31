import { contribute, factory } from 'plankton'
import { defineEditorArea } from '@src/lib/editors/areas'
import { createEditorCleanup } from '@src/lib/editors/lifecycle'
import { editorFileFormatsFacet } from '@src/lib/editors/registry/contract'
import { executionContext } from '@src/lib/executors/context'
import {
  executorCapabilityFacet,
  observations as executorObservations,
} from '@src/lib/executors/registry/contract'
import { pdfExecutorCapability } from '@src/lib/pdf/executor'
import PdfView, { PdfEmpty } from '@src/lib/pdf/PdfView'
import { pageCommands } from '@src/lib/pdf/registry/pageCommands'
import { area, withFiles } from '@src/lib/workspaces/presets'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'

export default factory({
  dependencies: { executors: executorObservations, focused: pageCommands },
  create: ({ executors, focused }) => {
    const acquire = executionContext(
      pdfExecutorCapability,
      () => executors.executorsService.required(),
      () => true
    )
    const pdf = defineEditorArea((host) => {
      // File history retains bindings. Lease the worker only while a pane is mounted.
      const releases = new Set<() => void>()
      host.onDispose(() => {
        for (const release of releases) release()
      })
      return {
        focused,
        mount() {
          const lifetime = createEditorCleanup()
          const execution = acquire({ ...host, onDispose: lifetime.onDispose })
          releases.add(lifetime.dispose)
          lifetime.onDispose(() => releases.delete(lifetime.dispose))
          return { execution, release: lifetime.dispose }
        },
      }
    })({
      id: 'pdf',
      label: 'PDF',
      icon: 'file',
      matches: pdfExecutorCapability.matches,
      Component: PdfView,
      Unbound: PdfEmpty,
    })
    return {
      items: [
        contribute(executorCapabilityFacet, () => pdfExecutorCapability),
        contribute(editorFileFormatsFacet, () => ({
          extension: '.pdf' as const,
          representation: 'binary' as const,
          mediaType: 'application/pdf',
        })),
        contribute(workspaceAreasFacet, () => pdf),
        contribute(workspaceDefinitionsFacet, () => ({
          workspace: {
            id: 'pdf.preview',
            label: pdf.label,
            defaultScope: 'project' as const,
            defaultVersion: 1,
            layout: withFiles(area(pdf.id, 'file')),
            fileRules: [{ kind: 'extension' as const, extension: '.pdf' }],
          },
        })),
      ],
    }
  },
})
