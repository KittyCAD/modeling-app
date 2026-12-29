import * as Effect from 'effect/Effect'
import { sketchCapabilities, nativeEdit } from '@src/lib/kcl/sketch/interaction'
import type { SketchTool, SketchHost } from '@src/lib/kcl/sketch/workflow'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'
import { TRIM_PREVIEW_LINE_COLOR_HEX } from '@src/lib/constants'
import { getTrimPreviewLineWidth } from '@src/lib/freehandLineDrawing'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import type { Coords2d } from '@src/lang/util'

export async function executeTrim(
  { rustContext, sketchId }: Pick<SketchHost, 'rustContext' | 'sketchId'>,
  points: Coords2d[]
) {
  const result = await rustContext.executeTrim(
    0,
    sketchId,
    points,
    jsAppSettings(rustContext.settingsActor)
  )
  return result.operationsPerformed ? result : undefined
}

export const trim: SketchTool = {
  id: 'trimTool',
  command: {
    id: TOOLBAR_COMMAND_IDS.sketchSolve.trim,
    displayName: 'Trim',
    description:
      'Draw a trimming line through parts of segments to be removed.',
    icon: 'trimTool',
  },
  run: Effect.gen(function* () {
    const session = yield* sketchCapabilities(
      'pick',
      'publish',
      'report',
      'rustContext',
      'sketchId'
    )
    while (true) {
      let drawing = false
      const event = yield* session.pick({
        kind: 'stroke',
        minPixels: 5,
        color: TRIM_PREVIEW_LINE_COLOR_HEX,
        width: getTrimPreviewLineWidth(window.devicePixelRatio),
        onPreview() {
          drawing = true
        },
      })
      if (event.type === 'escape' && drawing) continue
      if (event.type !== 'stroke') return
      const result = yield* Effect.either(
        nativeEdit(() => executeTrim(session, event.points))
      )
      if (result._tag === 'Left') session.report(result.left)
      else if (result.right) session.publish(result.right, true)
    }
  }),
}
