import { signal } from '@preact/signals-core'
import { clamp } from '@src/lib/utils'
import {
  defaultZoodleToolKey,
  ZOODLE_BRUSH_SIZE_DEFAULT_PX,
  ZOODLE_BRUSH_SIZE_MAX_PX,
  ZOODLE_BRUSH_SIZE_MIN_PX,
  type ZoodleService,
  type ZoodleToolKey,
  zoodleToolDefinitions,
} from '@src/registry/contracts/zoodle'

const clampZoodleBrushSize = (brushSize: number) => {
  const finiteBrushSize = Number.isFinite(brushSize)
    ? brushSize
    : ZOODLE_BRUSH_SIZE_DEFAULT_PX

  return clamp(
    finiteBrushSize,
    ZOODLE_BRUSH_SIZE_MIN_PX,
    ZOODLE_BRUSH_SIZE_MAX_PX
  )
}

export function createZoodleService(): ZoodleService {
  const activeToolKey = signal<ZoodleToolKey>(defaultZoodleToolKey)
  const brushSize = signal(ZOODLE_BRUSH_SIZE_DEFAULT_PX)

  return {
    toolDefinitions: zoodleToolDefinitions,
    activeToolKey,
    brushSize,
    equipTool(toolKey) {
      activeToolKey.value = toolKey
    },
    setBrushSize(nextBrushSize) {
      brushSize.value = clampZoodleBrushSize(nextBrushSize)
    },
  }
}
