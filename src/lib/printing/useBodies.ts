import {
  exportPart,
  listParts,
  type Part,
  type Source,
} from '@src/lib/printing/part'
import { maxStlBytes } from '@src/lib/printing/print'
import { maxCopies } from '@src/lib/printing/slicing'
import { useEffect, useState } from 'react'

export type Bodies = (Awaited<ReturnType<typeof exportPart>> & {
  label: string
})[]
type Selection = {
  source: Source
  parts: Part[]
  chosen: Part[]
  bodies?: Bodies
  error?: string
}

export function failure(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Could not load the solid. Try again.'
}

// One selection belongs to one model revision. Never reuse cached bytes across
// revisions or let an outstanding selection publish over a newer one.
export function useBodies(source?: Source) {
  const [selection, setSelection] = useState<Selection>()
  const [attempt, setAttempt] = useState(0)
  const current = selection?.source === source ? selection : undefined
  const chosen = current?.chosen
  useEffect(() => {
    if (!source) return
    let live = true
    listParts(source)
      .then((parts) => {
        if (!live) return
        const selected =
          parts.length === 1 ? parts : parts.filter((p) => p.selected)
        setSelection({
          source,
          parts,
          chosen: selected.length <= maxCopies ? selected : [],
        })
      })
      .catch((e: unknown) => {
        if (live)
          setSelection({ source, parts: [], chosen: [], error: failure(e) })
      })
    return () => {
      live = false
    }
  }, [source, attempt])
  useEffect(() => {
    if (!source || !chosen?.length) return
    let live = true
    function update(patch: Pick<Selection, 'bodies' | 'error'>) {
      if (live)
        setSelection((s) =>
          s && s.source === source && s.chosen === chosen
            ? { ...s, ...patch }
            : s
        )
    }
    // Request each entity explicitly. Serial exports keep memory bounded
    // and allow switching models without starting any remaining requests.
    async function load(scene: Source, parts: Part[]) {
      const bodies: Bodies = []
      let total = 0
      for (const part of parts) {
        if (!live) return
        const mesh = await exportPart(scene, part.id)
        total += mesh.stl.byteLength
        if (total > maxStlBytes) {
          update({
            error:
              'The selected meshes exceed 50 MB. Remove a solid or simplify the design.',
          })
          return
        }
        bodies.push({ ...mesh, label: part.label })
      }
      update({ bodies })
    }
    load(source, chosen).catch((e: unknown) => update({ error: failure(e) }))
    return () => {
      live = false
    }
  }, [source, chosen])
  function choose(next: Part[]) {
    if (current && next.length <= maxCopies)
      setSelection({
        source: current.source,
        parts: current.parts,
        chosen: next,
      })
  }
  function retry() {
    if (current?.chosen.length) choose([...current.chosen])
    else {
      setSelection(undefined)
      setAttempt((n) => n + 1)
    }
  }
  return { current, choose, retry }
}
