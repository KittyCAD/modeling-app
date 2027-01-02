import { useEffect, useRef, useState } from 'react'
import { type Asset, type SavedRun } from '@src/lib/zookeeper/simulation/assets'
import { fieldNames, isPlot, type Run } from '@src/lib/zookeeper/simulation/run'
import styles from './RunHistory.module.css'

export function useVisible<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!ref.current || !window.IntersectionObserver) {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { rootMargin: '120px' }
    )
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return { ref, visible }
}

export function useReport(file: Asset | undefined) {
  const [report, setReport] = useState<{
    source: Asset
    title?: string
    limits: string
    incomplete: boolean
  }>()
  useEffect(() => {
    if (!file) return
    let active = true
    void file
      .read()
      .then((bytes) => {
        if (!active) return
        const text = new TextDecoder().decode(bytes)
        const heading = /^# ([^\r\n]+)/.exec(text)?.[1]?.trim()
        const title = heading?.match(/^.{0,160}/su)?.[0]
        const limits =
          text
            .split(/^## Limits\s*$/m)[1]
            ?.split(/^## /m)[0]
            .trim() ?? ''
        setReport({
          source: file,
          title,
          limits,
          incomplete: title === 'Analysis incomplete',
        })
      })
      .catch(() => {
        if (active) setReport(undefined)
      })
    return () => {
      active = false
    }
  }, [file])
  return report?.source === file ? report : undefined
}

const stamp = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
})
export function savedAt(time?: number) {
  return time && Number.isFinite(new Date(time).getTime())
    ? stamp.format(time)
    : 'Time unavailable'
}

// Remove blank plot margins in the small preview. The full plot retains
// its axes, labels and scale, even if a different plot layout is supplied.
function Preview({ asset }: { asset: Asset }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const canvas = ref.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    let active = true
    const load = async () => {
      const bytes = await asset.read(2 * 1024 * 1024)
      if (!active || bytes.length > 2 * 1024 * 1024) return
      const bitmap = await createImageBitmap(
        new Blob([bytes.slice()], { type: 'image/png' }),
        { resizeWidth: 240 }
      )
      try {
        if (!active) return
        const w = canvas.width,
          h = canvas.height
        const fit = Math.min(w / bitmap.width, h / bitmap.height)
        const width = bitmap.width * fit,
          height = bitmap.height * fit
        context.drawImage(bitmap, 0, 0, width, height)
        const pixels = context.getImageData(0, 0, w, h).data
        let minX = w,
          minY = h,
          maxX = 0,
          maxY = 0
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4
            if (
              !pixels[i + 3] ||
              Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) -
                Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) <
                22
            )
              continue
            minX = Math.min(minX, x)
            maxX = Math.max(maxX, x)
            minY = Math.min(minY, y)
            maxY = Math.max(maxY, y)
          }
        if (maxX <= minX || maxY <= minY) {
          context.clearRect(0, 0, w, h)
          context.drawImage(
            bitmap,
            (w - width) / 2,
            (h - height) / 2,
            width,
            height
          )
          return
        }
        const scale = Math.min(w / (maxX - minX + 10), h / (maxY - minY + 10))
        context.fillStyle = 'white'
        context.fillRect(0, 0, w, h)
        context.drawImage(
          bitmap,
          (w - (minX + maxX) * scale) / 2,
          (h - (minY + maxY) * scale) / 2,
          width * scale,
          height * scale
        )
      } finally {
        bitmap.close()
      }
    }
    void load().catch(() => {
      if (active) setFailed(true)
    })
    return () => {
      active = false
    }
  }, [asset])
  return failed ? null : (
    <canvas ref={ref} width={240} height={180} aria-hidden />
  )
}

function Row({
  item,
  selected,
  original,
  choose,
}: {
  item: SavedRun
  selected: boolean
  original: boolean
  choose: () => void
}) {
  const { ref, visible } = useVisible<HTMLButtonElement>()
  const details = useReport(visible ? item.report : undefined)
  const plot =
    fieldNames
      .map((field) => item.assets.find((a) => a.name === field + '.png'))
      .find(Boolean) ?? item.assets.find((a) => isPlot(a.name))
  const canPreview =
    visible &&
    plot &&
    (!Number.isFinite(plot.size) || plot.size <= 2 * 1024 * 1024)
  return (
    <button ref={ref} type="button" aria-pressed={selected} onClick={choose}>
      <span className={styles.thumb} aria-hidden>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          width="21"
          height="21"
        >
          <path d="M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10" />
        </svg>
        {canPreview && <Preview asset={plot} />}
      </span>
      <span className={styles.description}>
        <strong>{details?.title || 'Saved simulation'}</strong>
        <span>{savedAt(item.time)}</span>
        {original && <em>In this message</em>}
      </span>
    </button>
  )
}

export function RunHistory({
  runs,
  current,
  selected,
  select,
}: {
  runs: SavedRun[]
  current: Run
  selected: Run
  select: (directory?: string) => void
}) {
  const includesOriginal = runs.some((r) => r.directory === current.directory)
  return (
    <nav className={styles.history} aria-label="Simulation history">
      <h3>
        Project runs <span>{runs.length}</span>
      </h3>
      <div>
        {!includesOriginal && (
          <button
            type="button"
            aria-pressed={current === selected}
            onClick={() => select()}
          >
            This message
          </button>
        )}
        {runs.map((item) => (
          <Row
            key={item.directory}
            item={item}
            original={current.directory === item.directory}
            selected={selected.directory === item.directory}
            choose={() => select(item.directory)}
          />
        ))}
      </div>
    </nav>
  )
}
