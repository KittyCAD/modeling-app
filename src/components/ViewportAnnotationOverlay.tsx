import { ActionButton } from '@src/components/ActionButton'
import { useSignals } from '@preact/signals-react/runtime'
import {
  ZOODLE_BRUSH_SIZE_MAX_PX,
  ZOODLE_BRUSH_SIZE_MIN_PX,
  type ZoodleDrawToolDefinition,
  type ZoodleService,
  type ZoodleToolDefinition,
  type ZoodleToolKey,
  zoodleToolKeys,
} from '@src/registry/contracts/zoodle'
import type {
  PointerEvent as ReactPointerEvent,
  Ref,
  SyntheticEvent,
} from 'react'
import { useEffect, useImperativeHandle, useRef, useState } from 'react'

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image()
    let settled = false
    const resolveOnce = () => {
      if (settled) {
        return
      }
      settled = true
      resolve(image)
    }
    image.onload = resolveOnce
    image.onerror = () => {
      if (settled) {
        return
      }
      settled = true
      reject(new Error('Failed to load viewport screenshot annotation image'))
    }
    image.src = src
    if (image.complete && (image.naturalWidth || image.width)) {
      resolveOnce()
    }
  })

const getCanvasPoint = (
  canvas: HTMLCanvasElement,
  event: ReactPointerEvent<HTMLCanvasElement>
) => {
  const rect = canvas.getBoundingClientRect()
  const scaleX = rect.width > 0 ? canvas.width / rect.width : 1
  const scaleY = rect.height > 0 ? canvas.height / rect.height : 1
  return {
    pointerId: event.pointerId,
    x: (event.clientX - rect.left) * scaleX,
    y: (event.clientY - rect.top) * scaleY,
  }
}

const stopOverlayEventPropagation = (event: SyntheticEvent) => {
  event.stopPropagation()
}

const getDrawToolStrokeStyle = (
  tool: ZoodleDrawToolDefinition,
  canvas: HTMLCanvasElement
) => {
  if (tool.color === 'currentColor') {
    return getComputedStyle(canvas).color
  }

  return tool.color
}

const getDrawToolColorClassName = (tool: ZoodleDrawToolDefinition) =>
  tool.colorClassName || ''

interface ZoodleToolbarProps {
  activeToolKey: ZoodleToolKey
  activeTool: ZoodleToolDefinition
  brushSize: number
  disabledAttach: boolean
  onCancel: () => void
  onClear: () => void
  onAttach: () => void
  zoodle: ZoodleService
}

const ZoodleToolbar = (props: ZoodleToolbarProps) => (
  <div className="pointer-events-none absolute inset-x-1 top-2 flex justify-center">
    <div
      data-testid="viewport-annotation-toolbar"
      role="group"
      aria-label="Screenshot annotation tools"
      className="pointer-events-auto flex w-fit max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-xl border b-4 bg-2 p-1.5 text-default shadow-sm"
    >
      <div className="flex min-w-0 max-w-full flex-wrap items-center justify-center gap-1">
        {zoodleToolKeys.map((toolKey: ZoodleToolKey) => {
          const tool = props.zoodle.toolDefinitions[toolKey]
          const isActive = props.activeToolKey === toolKey

          return (
            <ActionButton
              key={toolKey}
              Element="button"
              variant={isActive ? 'primary' : 'ghost'}
              size="sm"
              iconOnly={tool.type === 'draw'}
              type="button"
              data-testid={`viewport-annotation-tool-${toolKey}`}
              aria-label={tool.label}
              aria-pressed={isActive}
              className={
                isActive ? 'ring-1 ring-inset ring-current' : undefined
              }
              onClick={() => props.zoodle.equipTool(toolKey)}
            >
              {tool.type === 'draw' ? (
                <span
                  aria-hidden="true"
                  className={`h-4 w-4 rounded-full border b-4 ${getDrawToolColorClassName(
                    tool
                  )}`}
                  style={{ backgroundColor: tool.color }}
                />
              ) : (
                tool.label
              )}
            </ActionButton>
          )
        })}
      </div>
      <div className="flex shrink-0 items-center justify-center gap-2 px-1">
        <span
          className="flex h-5 w-5 shrink-0 items-center justify-center"
          aria-hidden="true"
        >
          <span
            data-testid="viewport-annotation-brush-size-dot"
            className={`rounded-full border b-4 ${
              props.activeTool.type === 'draw'
                ? getDrawToolColorClassName(props.activeTool)
                : 'text-default'
            }`}
            style={{
              width: `${props.brushSize}px`,
              height: `${props.brushSize}px`,
              backgroundColor:
                props.activeTool.type === 'draw'
                  ? props.activeTool.color
                  : 'currentColor',
            }}
          />
        </span>
        <input
          type="range"
          min={ZOODLE_BRUSH_SIZE_MIN_PX}
          max={ZOODLE_BRUSH_SIZE_MAX_PX}
          step="1"
          value={props.brushSize}
          aria-label="Brush size"
          data-testid="viewport-annotation-brush-size-slider"
          className="h-7 w-20 cursor-pointer accent-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          onChange={(event) => {
            props.zoodle.setBrushSize(Number(event.target.value))
          }}
        />
      </div>
      <div className="flex shrink-0 items-center justify-center gap-1">
        <ActionButton
          Element="button"
          type="button"
          variant="ghost"
          size="sm"
          onClick={props.onClear}
        >
          Clear
        </ActionButton>
        <ActionButton
          Element="button"
          type="button"
          variant="ghost"
          size="sm"
          onClick={props.onCancel}
        >
          Cancel
        </ActionButton>
        <ActionButton
          Element="button"
          type="button"
          variant="zookeeper"
          size="sm"
          disabled={props.disabledAttach}
          className="whitespace-nowrap"
          onClick={props.onAttach}
        >
          Attach to chat
        </ActionButton>
      </div>
    </div>
  </div>
)

export type CaptureZoodleImage = (
  requireMarkup: boolean
) => string | Error | undefined

interface ViewportAnnotationOverlayProps {
  imageDataUrl: string
  captureImageRef: Ref<CaptureZoodleImage>
  onCancel: () => void
  onAttach: () => void
  zoodle: ZoodleService
}

export const ViewportAnnotationOverlay = (
  props: ViewportAnnotationOverlayProps
) => {
  useSignals()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const lastPoint = useRef<ReturnType<typeof getCanvasPoint> | null>(null)
  const activeToolKey = props.zoodle.activeToolKey.value
  const activeTool = props.zoodle.toolDefinitions[activeToolKey]
  const brushSize = props.zoodle.brushSize.value
  const [screenshot, setScreenshot] = useState<HTMLImageElement | null>(null)
  const hasDrawn = useRef(false)

  useEffect(() => {
    let cancelled = false

    void loadImage(props.imageDataUrl)
      .then((image) => {
        if (cancelled) {
          return
        }

        const width = image.naturalWidth || image.width
        const height = image.naturalHeight || image.height
        const canvas = canvasRef.current
        if (!canvas) {
          return
        }
        canvas.width = width
        canvas.height = height
        setScreenshot(image)
      })
      .catch((error) => {
        console.error('Failed to prepare viewport annotation image', error)
      })

    return () => {
      cancelled = true
    }
  }, [props.imageDataUrl])

  const drawTo = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (!canvas || !lastPoint.current) {
      return
    }

    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return
    }

    const nextPoint = getCanvasPoint(canvas, event)
    const rect = canvas.getBoundingClientRect()
    const pixelRatio = rect.width > 0 ? canvas.width / rect.width : 1
    ctx.globalCompositeOperation =
      activeTool.type === 'erase' ? 'destination-out' : 'source-over'
    ctx.strokeStyle =
      activeTool.type === 'draw'
        ? getDrawToolStrokeStyle(activeTool, canvas)
        : '#000000'
    const lineWidthMultiplier =
      'lineWidthMultiplier' in activeTool ? activeTool.lineWidthMultiplier : 1
    ctx.lineWidth = brushSize * pixelRatio * lineWidthMultiplier
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(lastPoint.current.x, lastPoint.current.y)
    ctx.lineTo(nextPoint.x, nextPoint.y)
    ctx.stroke()
    if (activeTool.type === 'draw') hasDrawn.current = true
    lastPoint.current = nextPoint
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 || lastPoint.current) {
      return
    }

    const canvas = canvasRef.current
    if (!canvas || !screenshot) {
      return
    }

    event.currentTarget.setPointerCapture(event.pointerId)
    lastPoint.current = getCanvasPoint(canvas, event)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (lastPoint.current?.pointerId !== event.pointerId) {
      return
    }
    drawTo(event)
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (lastPoint.current?.pointerId !== event.pointerId) {
      return
    }
    drawTo(event)
    lastPoint.current = null
    event.currentTarget.releasePointerCapture(event.pointerId)
  }

  const cancelStroke = ({ pointerId }: ReactPointerEvent) => {
    if (lastPoint.current?.pointerId === pointerId) lastPoint.current = null
  }

  const clearDrawing = () => {
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }
    canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
    hasDrawn.current = false
  }

  useImperativeHandle(
    props.captureImageRef,
    () => (requireMarkup) => {
      const drawingCanvas = canvasRef.current
      if (!drawingCanvas || !screenshot) return

      const { width, height } = drawingCanvas
      if (requireMarkup) {
        if (!hasDrawn.current) return
        const drawing = drawingCanvas.getContext('2d')
        if (!drawing) return new Error('Failed to read Zoodle canvas')
        const pixels = drawing.getImageData(0, 0, width, height).data
        let alphaIndex = 3
        while (alphaIndex < pixels.length && pixels[alphaIndex] === 0) {
          alphaIndex += 4
        }
        if (alphaIndex >= pixels.length) return
      }

      const compositeCanvas = document.createElement('canvas')
      compositeCanvas.width = width
      compositeCanvas.height = height
      const ctx = compositeCanvas.getContext('2d')
      if (!ctx) return new Error('Failed to create Zoodle canvas')
      ctx.drawImage(screenshot, 0, 0)
      ctx.drawImage(drawingCanvas, 0, 0)
      return compositeCanvas.toDataURL('image/png')
    },
    [screenshot]
  )

  const activeDrawToolClassName =
    activeTool.type === 'draw' ? getDrawToolColorClassName(activeTool) : ''

  return (
    <div
      role="presentation"
      data-testid="viewport-annotation-overlay"
      className="absolute inset-0 z-50"
      onPointerDown={stopOverlayEventPropagation}
      onPointerMove={stopOverlayEventPropagation}
      onPointerUp={stopOverlayEventPropagation}
      onPointerCancel={stopOverlayEventPropagation}
      onMouseDown={stopOverlayEventPropagation}
      onMouseMove={stopOverlayEventPropagation}
      onMouseUp={stopOverlayEventPropagation}
      onClick={stopOverlayEventPropagation}
      onDoubleClick={stopOverlayEventPropagation}
      onWheel={stopOverlayEventPropagation}
    >
      <img
        src={props.imageDataUrl}
        alt=""
        className="absolute inset-0 h-full w-full select-none"
        draggable={false}
      />
      <canvas
        ref={canvasRef}
        data-testid="viewport-annotation-canvas"
        className={`absolute inset-0 h-full w-full touch-none ${
          activeTool.type === 'erase' ? 'cursor-cell' : 'cursor-crosshair'
        } ${activeDrawToolClassName}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={cancelStroke}
        onLostPointerCapture={cancelStroke}
      />
      <ZoodleToolbar
        activeToolKey={activeToolKey}
        activeTool={activeTool}
        brushSize={brushSize}
        disabledAttach={!screenshot}
        onCancel={props.onCancel}
        onClear={clearDrawing}
        onAttach={props.onAttach}
        zoodle={props.zoodle}
      />
    </div>
  )
}
