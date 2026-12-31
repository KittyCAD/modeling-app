import { createBenchWheel } from '@src/lib/playground/benchWheel'
import { openScene } from '@src/lib/playground/scene'
import type { BenchAction } from '@src/lib/playground/workshopProject'
import './game.css'

// Boot contract for the game. Add world systems to scene.ts or mount custom UI in #hud.
type Game = ReturnType<typeof openScene>
type ParametersOfScene = Parameters<typeof openScene>
const {
  canvas,
  hud,
  benchAction,
  activity,
  location,
  chat,
  looking,
  ready,
  previousView,
  portal,
  inspectBench,
  benchNearby,
  attach,
} = (
  window as unknown as {
    playground: {
      canvas: HTMLCanvasElement
      hud: HTMLElement
      benchAction: (action: BenchAction) => void
      activity: ParametersOfScene[2]
      location: ParametersOfScene[3]
      chat: ParametersOfScene[4]
      looking: ParametersOfScene[5]
      ready: ParametersOfScene[6]
      previousView: ParametersOfScene[7]
      portal: ParametersOfScene[8]
      inspectBench: ParametersOfScene[9]
      benchNearby: ParametersOfScene[10]
      attach: (
        game: Game & { setBenchMenu: ReturnType<typeof createBenchWheel> }
      ) => void
    }
  }
).playground
const game = openScene(
  canvas,
  'preview',
  activity,
  location,
  chat,
  looking,
  ready,
  previousView,
  portal,
  inspectBench,
  benchNearby
)
attach({ ...game, setBenchMenu: createBenchWheel(hud, benchAction) })
