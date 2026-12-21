import {
  startSketchTool,
  type SketchTool,
  type SketchHost,
  type SketchInput,
  type PickStage,
} from '@src/lib/kcl/sketch/workflow'

/** Advance one scene interaction, waiting for the next listener or completion. */
export function driveTool(
  tool: SketchTool,
  host: SketchHost & { pick(stage: PickStage): void }
) {
  let ready = Promise.withResolvers<{ done: boolean }>()
  const session = startSketchTool(
    tool,
    host,
    (stage) => {
      host.pick(stage)
      ready.resolve({ done: false })
      return () => {}
    },
    () => ready.resolve({ done: true })
  )
  return {
    next(input?: SketchInput) {
      if (input) {
        ready = Promise.withResolvers<{ done: boolean }>()
        session.send(input)
      }
      return ready.promise
    },
  }
}
