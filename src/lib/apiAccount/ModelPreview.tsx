import { useMemo, useEffect, useState } from 'react'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { SampleViewer } from '@src/lib/home/SampleViewer'
import { sampleMount } from '@src/lib/home/chatExamples'
import styles from './Playground.module.css'

export function Download({
  blob,
  name,
  label,
  primary = false,
}: {
  blob: Blob
  name: string
  label: string
  primary?: boolean
}) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const link = URL.createObjectURL(blob)
    setUrl(link)
    return () => URL.revokeObjectURL(link)
  }, [blob])
  return (
    <a
      className={primary ? styles.primary : styles.link}
      href={url || undefined}
      download={name}
    >
      {label}
    </a>
  )
}

function readMesh(bytes: ArrayBuffer) {
  try {
    const geometry = new STLLoader().parse(bytes)
    const points = geometry.getAttribute('position')
    if (!points?.count || !points.array.every(Number.isFinite)) return
    geometry.computeBoundingBox()
    const bounds = geometry.boundingBox
    if (!bounds || bounds.isEmpty() || bounds.min.equals(bounds.max)) return
    return {
      name: 'returned STL',
      color: sampleMount.color,
      geometry: () => [geometry],
    }
  } catch {
    return
  }
}

export function ModelPreview({
  stl,
  sample,
}: {
  stl?: ArrayBuffer
  sample: boolean
}) {
  const mesh = useMemo(() => (stl ? readMesh(stl) : undefined), [stl])
  if (stl && !mesh)
    return (
      <p role="status" className="p-3 text-xs">
        Cannot preview this STL. Download it to inspect the file.
      </p>
    )
  if (!mesh && !sample) return null
  return (
    <div className={styles.viewer}>
      <SampleViewer
        example={mesh ?? sampleMount}
        title={mesh ? 'STL response' : 'Sample mount'}
      />
    </div>
  )
}
