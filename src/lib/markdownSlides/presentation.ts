import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { flushSync } from 'react-dom'

export function useSlidePresentation() {
  const [presenting, setPresenting] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const detach = useRef<() => void>(undefined)

  const attachPanel = useCallback((element: HTMLDivElement | null) => {
    detach.current?.()
    detach.current = undefined
    panel.current = element
    if (!element) return
    const document = element.ownerDocument
    let fullscreen = document.fullscreenElement === element
    const sync = () => {
      if (document.fullscreenElement === element) fullscreen = true
      else if (fullscreen) setPresenting(false)
    }
    document.addEventListener('fullscreenchange', sync)
    detach.current = () => {
      document.removeEventListener('fullscreenchange', sync)
      releaseFullscreen(element)
    }
  }, [])

  function present() {
    // The panel has to be mounted while the click still grants fullscreen access.
    flushSync(() => setPresenting(true))
    const element = panel.current
    if (!element || element.ownerDocument.fullscreenElement) return
    void element.requestFullscreen?.().then(
      () => {
        if (panel.current !== element) releaseFullscreen(element)
      },
      () => {
        // The dialog already fills the window when fullscreen is unavailable.
      }
    )
  }

  return { presenting, attachPanel, present, close: () => setPresenting(false) }
}

function releaseFullscreen(element: HTMLElement) {
  const document = element.ownerDocument
  if (document.fullscreenElement === element) {
    void document.exitFullscreen().catch(() => undefined)
  }
}

export function useFitSlide(
  viewportRef: RefObject<HTMLElement | null>,
  stageRef: RefObject<HTMLElement | null>,
  presenting: boolean,
  current: number
) {
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    const stage = stageRef.current
    if (!presenting || !viewport || !stage) return

    const fit = () => {
      const { clientWidth, clientHeight } = viewport
      const { scrollWidth, scrollHeight } = stage
      if (!clientWidth || !clientHeight || !scrollWidth || !scrollHeight) return
      stage.style.setProperty(
        '--slide-scale',
        String(
          Math.min(
            (clientWidth * 0.82) / scrollWidth,
            (clientHeight * 0.84) / scrollHeight
          )
        )
      )
    }
    const observer = new ResizeObserver(fit)
    observer.observe(viewport)
    observer.observe(stage)
    fit()
    return () => observer.disconnect()
    // Two slides can differ in scroll width without resizing the stage itself.
  }, [current, presenting, stageRef, viewportRef])
}
