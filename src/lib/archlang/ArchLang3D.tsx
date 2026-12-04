import type { ReplayHandle } from '@chanmeng666/archlang-3d/browser'
import { useEffect, useRef, useState } from 'react'

/** Each mounted 3D view owns its canvas and releases the renderer on replacement. */
export function ArchLang3D({
  source,
  svg,
  title,
}: {
  source: string
  svg: string
  title: string
}) {
  const container = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState<{ source: string; error?: string }>()

  useEffect(() => {
    const host = container.current
    const output = canvas.current
    if (!host || !output) return
    let disposed = false
    let replay: ReplayHandle | undefined
    let resize: ResizeObserver | undefined

    async function mount(host: HTMLDivElement, output: HTMLCanvasElement) {
      const [{ adaptPlan, buildMesh }, { mountReplay, replayPayload }] =
        await Promise.all([
          import('@chanmeng666/archlang-3d'),
          import('@chanmeng666/archlang-3d/browser'),
        ])
      if (disposed) return
      const result = adaptPlan(source)
      if (!result.ok) {
        setStatus({ source, error: result.refusal.message })
        return
      }
      const payload = replayPayload(buildMesh(result.scene), {
        svg,
        title,
        width: Math.max(host.clientWidth, 1),
        height: Math.max(host.clientHeight, 1),
      })
      const handle = mountReplay(output, payload, undefined, {
        interactive: true,
      })
      replay = handle
      handle.seek(1)
      resize = new ResizeObserver(() => {
        const { clientWidth, clientHeight } = host
        if (!disposed && clientWidth > 0 && clientHeight > 0) {
          handle.resize(clientWidth, clientHeight)
        }
      })
      resize.observe(host)
      setStatus({ source })
    }

    void mount(host, output).catch(() => {
      if (disposed) return
      resize?.disconnect()
      replay?.dispose()
      replay = undefined
      setStatus({
        source,
        error: 'Unable to open the 3D preview. Check that WebGL is available.',
      })
    })
    return () => {
      disposed = true
      resize?.disconnect()
      replay?.dispose()
    }
  }, [source, svg, title])

  const current = status?.source === source ? status : undefined
  return (
    <div
      ref={container}
      className="relative min-h-0 min-w-0 flex-1 overflow-hidden"
    >
      <canvas
        ref={canvas}
        aria-label="3D floor plan"
        className="absolute inset-0 block size-full"
        hidden={!current || Boolean(current.error)}
      />
      {!current ? (
        <p className="p-4 text-sm" role="status">
          Preparing 3D preview...
        </p>
      ) : current.error ? (
        <p className="p-4 text-sm" role="alert">
          {current.error}
        </p>
      ) : null}
    </div>
  )
}
