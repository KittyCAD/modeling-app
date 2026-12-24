import {
  type WheelEvent as ReactWheelEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import {
  TransformComponent,
  TransformWrapper,
  type ReactZoomPanPinchRef,
} from 'react-zoom-pan-pinch'
import { reportRejection } from '@src/lib/trap'
import styles from './ImageCanvas.module.css'

const MIN_SCALE = 0.001
const MAX_SCALE = 16
const BUTTON_ZOOM = 1.5

/** Each placement owns its transform and releases its object URL when the image changes. */
export function ImageCanvas({
  source,
  name,
  onDecode,
}: {
  source: Blob | string
  name: string
  onDecode?: (success: boolean) => void
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const transform = useRef<ReactZoomPanPinchRef>(null)
  const fitted = useRef(false)
  const [object, setObject] = useState<{ blob: Blob; url: string }>()
  const url =
    typeof source === 'string'
      ? source
      : object?.blob === source
        ? object.url
        : undefined
  const [dimensions, setDimensions] = useState<string>()
  const [failed, setFailed] = useState<string>()

  function zoomBy(ratio: number, cursor?: ReactWheelEvent) {
    const view = transform.current
    const wrapper = view?.instance.wrapperComponent
    if (!view || !wrapper || view.instance.isPanning) return

    // The library's zoomIn and zoomToPoint round small scales to two decimals.
    const { scale, positionX, positionY } = view.state
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * ratio))
    if (next === scale) return
    const factor = next / scale
    const box = wrapper.getBoundingClientRect()
    const x = cursor ? cursor.clientX - box.left : box.width / 2
    const y = cursor ? cursor.clientY - box.top : box.height / 2
    view
      .setTransform(
        x + (positionX - x) * factor,
        y + (positionY - y) * factor,
        next,
        cursor ? 0 : 300
      )
      .catch(reportRejection)
  }

  function onWheelCapture(event: ReactWheelEvent) {
    if (!event.deltaY) return
    const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE
    const delta = event.deltaY * (lines ? 33 : 1)
    // Trackpad pinches arrive as ctrl+wheel with much smaller deltas.
    zoomBy(Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.002)), event)
  }

  const fitImage = useCallback((duration = 200) => {
    const el = viewport.current
    const img = image.current
    if (!el?.clientWidth || !el.clientHeight || !img?.width || !img.height)
      return
    fitted.current = true
    const scale = Math.max(
      MIN_SCALE,
      Math.min(
        1,
        (el.clientWidth - 64) / img.width,
        (el.clientHeight - 64) / img.height
      )
    )
    transform.current?.centerView(scale, duration).catch(reportRejection)
  }, [])

  useEffect(() => {
    setDimensions(undefined)
    setFailed(undefined)
    if (typeof source === 'string') return
    const url = URL.createObjectURL(source)
    setObject({ blob: source, url })
    return () => URL.revokeObjectURL(url)
  }, [source])
  useEffect(() => {
    const el = viewport.current
    if (!el) return
    // Images may finish loading in hidden tabs. Fit after the pane has a usable size.
    const observer = new ResizeObserver(() => {
      if (!fitted.current) fitImage(0)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [fitImage])

  return (
    <div ref={viewport} className={styles.viewport} aria-label="Image canvas">
      <TransformWrapper
        ref={transform}
        minScale={MIN_SCALE}
        maxScale={MAX_SCALE}
        // Keep the native listener to cancel animations and page scroll after capture.
        wheel={{ step: 0 }}
        // Delayed wheel alignment can interrupt a subsequent Fit or button zoom.
        autoAlignment={{ disabled: true }}
        limitToBounds={false}
        centerZoomedOut={false}
        panning={{ excluded: ['input', 'textarea', 'button', 'select'] }}
        doubleClick={{ excluded: ['input', 'textarea', 'button', 'select'] }}
      >
        <TransformComponent
          wrapperClass={styles.canvas}
          wrapperProps={{ onWheelCapture }}
        >
          <div className={styles.content}>
            {url && failed !== url && (
              <img
                key={url}
                ref={image}
                src={url}
                alt={name}
                draggable={false}
                className={styles.image}
                onLoad={({ currentTarget: img }) => {
                  onDecode?.(true)
                  if (typeof source !== 'string')
                    setDimensions(
                      img.naturalWidth + ' × ' + img.naturalHeight + ' px'
                    )
                  // An SVG without width and height has no layout size of its own.
                  // Chrome rounds the natural width of a very narrow one down to 0.
                  img.width = img.naturalWidth || (img.naturalHeight ? 1 : 300)
                  img.height = img.naturalHeight || 150
                  // Not in the stylesheet: there it shrinks the natural size in Safari.
                  img.style.minHeight = '1px'
                  if (!fitted.current) fitImage(0)
                }}
                onError={() => {
                  setFailed(url)
                  onDecode?.(false)
                }}
              />
            )}
          </div>
        </TransformComponent>
        {url && failed === url ? (
          <p role="alert" className={styles.status}>
            Unable to display {name} as an image.
          </p>
        ) : (
          <>
            <div
              className={styles.controls}
              role="group"
              aria-label="Image navigation"
            >
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => zoomBy(1 / BUTTON_ZOOM)}
              >
                -
              </button>
              <button type="button" onClick={() => fitImage()}>
                Fit image
              </button>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => zoomBy(BUTTON_ZOOM)}
              >
                +
              </button>
            </div>
            <p className={styles.hint}>
              {dimensions && (
                <>
                  {dimensions}
                  <br />
                </>
              )}
              Drag to pan, scroll to zoom
            </p>
          </>
        )}
      </TransformWrapper>
    </div>
  )
}
