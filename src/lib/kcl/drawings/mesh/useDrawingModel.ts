import { useState, useEffect } from 'react'
import type { KclViewExecutionState } from '@src/lib/kcl/modeling/viewExecution'
import { loadModel, type Model } from '@src/lib/kcl/drawings/mesh/model'
import { isErr } from '@src/lib/trap'

export type ExportGlb = () => Promise<File | Error | undefined>

function equalBuffer(
  a: Float64Array | Uint32Array,
  b: Float64Array | Uint32Array
) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

// A placement edit also executes the model. Keep the existing worker results
// when the exported geometry is identical, even if the GLB has new entity IDs.
export function sameMesh(a: Model, b: Model) {
  return (
    a.name === b.name &&
    a.span === b.span &&
    a.parts.length === b.parts.length &&
    a.parts.every(
      (part, i) =>
        equalBuffer(part.points, b.parts[i].points) &&
        equalBuffer(part.indices, b.parts[i].indices)
    )
  )
}

export function useDrawingModel(
  output: KclViewExecutionState,
  exportGlb?: ExportGlb
) {
  const [model, setModel] = useState<Model>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const { running, result } = output
  useEffect(() => {
    if (running) return
    setError('')
    if (!exportGlb || !result?.artifactGraph.size) {
      setModel(undefined)
      setLoading(false)
      return
    }
    let current = true
    setLoading(true)
    const read = async () => {
      const file = await exportGlb()
      if (!current || !file) return
      if (isErr(file)) return file
      return loadModel(file, [file])
    }
    void read()
      .catch((e: unknown) => new Error(String(e)))
      .then((next) => {
        if (!current) return
        const model = isErr(next) ? undefined : next
        setModel((previous) =>
          previous && model && sameMesh(previous, model) ? previous : model
        )
        setError(isErr(next) ? next.message : '')
        setLoading(false)
      })
    return () => {
      current = false
    }
  }, [running, result, exportGlb])
  return { model, loading: loading || running, error }
}

export async function readImport(files: File[]) {
  const inputs = files.filter((file) => /\.(gltf|glb)$/i.test(file.name))
  if (inputs.length !== 1)
    return new Error('Choose one .glb or .gltf with its supporting files.')
  try {
    return await loadModel(inputs[0], files)
  } catch (e) {
    return new Error('Could not read the selected glTF. ' + String(e))
  }
}
