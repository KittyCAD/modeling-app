import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { SKETCH_SOLVE_GROUP } from '@src/clientSideScene/sceneUtils'
import type { Coords2d } from '@src/lang/util'
import type { PickStage, SketchInput } from '@src/lib/kcl/sketch/workflow'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'

/** Collect sketch coordinates at screen-space intervals. Only the active drag owns graphics. */
export function listenForStroke(
  sceneInfra: SceneInfra,
  stage: Extract<PickStage, { kind: 'stroke' }>,
  send: (input: SketchInput) => void,
  signal: AbortSignal
) {
  let points: Coords2d[] = []
  let line: Line2 | undefined
  function clear() {
    line?.removeFromParent()
    line?.geometry.dispose()
    line?.material.dispose()
    line = undefined
    points = []
  }
  sceneInfra.setCallbacks({
    onAreaSelectStart: ({ startPoint }) => {
      if (signal.aborted) return
      clear()
      if (startPoint?.twoD) points.push([startPoint.twoD.x, startPoint.twoD.y])
    },
    onAreaSelect: ({ currentPoint }) => {
      const last = points.at(-1)
      if (signal.aborted || !last || !currentPoint?.twoD) return
      const next: Coords2d = [currentPoint.twoD.x, currentPoint.twoD.y]
      if (sceneInfra.screenSpaceDistance(last, next) < stage.minPixels) return
      points.push(next)
      const geometry = new LineGeometry()
      geometry.setPositions(points.flatMap(([x, y]) => [x, y, 0]))
      if (line) {
        line.geometry.dispose()
        line.geometry = geometry
        return
      }
      line = new Line2(
        geometry,
        new LineMaterial({ color: stage.color, linewidth: stage.width })
      )
      line.name = 'trim-tool-preview'
      const group =
        sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP) ?? sceneInfra.scene
      group.add(line)
      stage.onPreview()
    },
    onAreaSelectEnd: () => {
      if (!signal.aborted && points.length) send({ type: 'stroke', points })
    },
  })
  return () => {
    clear()
    sceneInfra.setCallbacks({
      onAreaSelectStart: () => {},
      onAreaSelect: () => {},
      onAreaSelectEnd: () => {},
    })
  }
}
