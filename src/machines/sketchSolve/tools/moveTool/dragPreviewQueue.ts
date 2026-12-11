import type { SceneInfra } from '@src/clientSideScene/sceneInfra'

type PreviewCallback = SceneInfra['onDragCallback']
type PreviewArgs = Parameters<PreviewCallback>[0]
type EndCallback = SceneInfra['onDragEndCallback']

type QueuedPreview = {
  args: PreviewArgs
  sessionId: number
}

function samePointer(a: PreviewArgs, b: Parameters<EndCallback>[0]) {
  const position = b.intersectionPoint?.twoD
  return (
    position !== undefined &&
    a.intersectionPoint.twoD.equals(position) &&
    a.mouseEvent.altKey === b.mouseEvent.altKey &&
    a.mouseEvent.ctrlKey === b.mouseEvent.ctrlKey &&
    a.mouseEvent.metaKey === b.mouseEvent.metaKey &&
    a.mouseEvent.shiftKey === b.mouseEvent.shiftKey
  )
}

/** Keep the latest pointer while a solve runs, and settle it before committing. */
export function createDragPreviewQueue({
  isActive,
  getSessionId,
}: {
  isActive: () => boolean
  getSessionId: () => number
}) {
  let preview: PreviewCallback = () => {}
  let pending: QueuedPreview | null = null
  let lastRequested: QueuedPreview | null = null
  let inFlight: Promise<void> | null = null
  let finalization: Promise<void> | null = null

  const enqueue = (args: PreviewArgs): Promise<void> => {
    if (!isActive()) return Promise.resolve()
    const request = {
      sessionId: getSessionId(),
      args: {
        ...args,
        intersectionPoint: {
          twoD: args.intersectionPoint.twoD.clone(),
          threeD: args.intersectionPoint.threeD.clone(),
        },
      },
    }
    pending = request
    lastRequested = request
    if (!inFlight) {
      inFlight = (async () => {
        if (finalization) await finalization
        while (pending) {
          const next = pending
          pending = null
          if (isActive() && next.sessionId === getSessionId()) {
            await preview(next.args)
          }
        }
      })().finally(() => {
        inFlight = null
      })
    }
    return inFlight
  }

  return {
    wrapPreview(callback: PreviewCallback): PreviewCallback {
      preview = callback
      return enqueue
    },
    wrapEnd(callback: EndCallback): EndCallback {
      return async (args) => {
        if (!isActive()) return
        const sessionId = getSessionId()
        const previous = lastRequested
        const position = args.intersectionPoint?.twoD
        try {
          if (
            previous?.sessionId === sessionId &&
            position &&
            !samePointer(previous.args, args)
          ) {
            await enqueue({
              ...previous.args,
              ...args,
              intersectionPoint: {
                twoD: position,
                threeD:
                  args.intersectionPoint?.threeD ??
                  previous.args.intersectionPoint.threeD,
              },
            })
          }
          await inFlight
          if (finalization) await finalization
        } finally {
          if (pending?.sessionId === sessionId) pending = null
          if (lastRequested?.sessionId === sessionId) lastRequested = null
          if (isActive() && getSessionId() === sessionId) {
            let release!: () => void
            const barrier = new Promise<void>((resolve) => {
              release = resolve
            })
            finalization = barrier
            try {
              await callback(args)
            } finally {
              if (finalization === barrier) finalization = null
              release()
            }
          }
        }
      }
    },
  }
}
