import { CustomIcon } from '@src/components/CustomIcon'
import type {
  Revision,
  RevisionTools,
} from '@src/lib/versionControl/registry/contract'
import { useQuery } from '@src/lib/versionControl/resource'
import { useCallback, useEffect, useState } from 'react'

function Photo({ blob, version }: { blob: Blob; version: Revision }) {
  const [url, setURL] = useState<string>()
  const [error, failed] = useState(false)
  useEffect(() => {
    const src = URL.createObjectURL(blob)
    setURL(src)
    return () => URL.revokeObjectURL(src)
  }, [blob])
  if (error) {
    return <span>Preview unavailable</span>
  }
  return url ? (
    <img
      alt={`Preview of ${version.title} ${version.label}`}
      src={url}
      onError={() => failed(true)}
    />
  ) : null
}
function Thumbnail({
  version,
  tools,
}: {
  version: Revision
  tools: RevisionTools
}) {
  const preview = useQuery(
    useCallback(
      (signal: AbortSignal) =>
        version.preview && version.preview !== 'ready'
          ? Promise.resolve(undefined)
          : tools.preview(version.id, signal),
      [version, tools]
    )
  )
  if (preview.state === 'ready' && preview.value) {
    return <Photo blob={preview.value} version={version} />
  }
  return (
    <div className="vh-placeholder">
      <CustomIcon name="box" aria-hidden />
      <span>
        {preview.state === 'loading'
          ? 'Loading preview…'
          : version.preview === 'pending'
            ? 'Preview pending'
            : preview.state === 'error'
              ? 'Could not load preview'
              : 'No saved preview'}
      </span>
    </div>
  )
}
type Props = { a?: Revision; b: Revision; tools: RevisionTools }
export function Preview({ a, b, tools }: Props) {
  const [split, setSplit] = useState(false)
  const [position, move] = useState(50)
  const wipe = Boolean(a) && split
  const missing = (v: Revision) =>
    v.preview === 'not_applicable' || v.preview === 'failed'
  if (missing(b) && (!a || missing(a))) {
    return (
      <p className="vh-no-preview">
        <CustomIcon name="box" aria-hidden />
        No stored preview. Open a version to inspect the model in Studio.
      </p>
    )
  }
  return (
    <section className="vh-preview" aria-label="Saved model previews">
      {a && (
        <div className="vh-view-switch">
          <button
            type="button"
            aria-pressed={!split}
            onClick={() => setSplit(false)}
          >
            Side by side
          </button>
          <button
            type="button"
            aria-pressed={split}
            onClick={() => setSplit(true)}
          >
            Wipe
          </button>
        </div>
      )}
      <div className="vh-photos" data-wipe={wipe}>
        {a && (
          <figure
            key={`a${a.id}`}
            style={
              wipe ? { clipPath: `inset(0 ${100 - position}% 0 0)` } : undefined
            }
          >
            <Thumbnail version={a} tools={tools} />
            <figcaption>
              <b>A</b>
              {a.label}
            </figcaption>
          </figure>
        )}
        <figure key={`b${b.id}`}>
          <Thumbnail version={b} tools={tools} />
          <figcaption>
            {a && <b>B</b>}
            {b.label}
          </figcaption>
        </figure>
        {wipe && (
          <div className="vh-wipe">
            <div aria-hidden="true" style={{ left: `${position}%` }}>
              <span>‹ ›</span>
            </div>
            <input
              aria-label="Reveal version A"
              type="range"
              min="0"
              max="100"
              value={position}
              onChange={(e) => move(e.currentTarget.valueAsNumber)}
            />
          </div>
        )}
      </div>
    </section>
  )
}
