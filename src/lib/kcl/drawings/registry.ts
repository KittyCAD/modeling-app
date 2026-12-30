import { createElement } from 'react'
import { defineEditorArea } from '@src/lib/editors/areas'
import { defineExecutorCapability } from '@src/lib/executors/registry/contract'
import { DrawingsView } from '@src/lib/kcl/drawings/DrawingsView'
import { getDrawingSheets } from '@src/lib/kcl/drawings/sheets'
import {
  bindKclReader,
  type KclReaderPolicy,
} from '@src/lib/kcl/execution/reader'
import type { LiveEditorGeometry } from '@src/lib/kcl/registry/contract'
import { isErr } from '@src/lib/trap'

export function defineDrawingsArea(
  geometry: LiveEditorGeometry,
  policy: KclReaderPolicy
) {
  const capability = defineExecutorCapability({
    id: 'drawings.sheet',
    matches: geometry.evaluation.matches,
    revision: geometry.dataRevision,
    async execute(_, context) {
      const result = await geometry.requireData(context)
      if (isErr(result)) return result
      return { sheets: getDrawingSheets(result.model.variables) }
    },
  })
  const bind = bindKclReader(capability, policy, [geometry.evaluation])
  const area = defineEditorArea(bind)({
    id: capability.id,
    label: 'Drawings',
    icon: 'file',
    matches: capability.matches,
    Component: ({ context }) =>
      createElement(DrawingsView, {
        execution: context.result,
        retry: () => void context.retry(),
      }),
  })
  return { capability, area }
}
