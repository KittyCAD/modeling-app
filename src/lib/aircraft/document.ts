import { isolateHistory } from '@codemirror/commands'
import type { Text } from '@codemirror/state'
import { signal } from '@preact/signals-core'
import { documentChanges } from '@src/lib/editors/changes'
import { profiles } from '@src/lib/aircraft/analysis'
import { type Aircraft, templates } from '@src/lib/aircraft/design'
import {
  aircraftKcl,
  originalSignature,
  signature,
} from '@src/lib/aircraft/kcl'
import type { Editor } from '@src/lib/editors/registry/contract'
import { isRecord } from '@src/lib/utils'

export type Field = keyof Omit<Aircraft, 'template' | 'root' | 'tip'>
export const dimensions: Record<
  Field,
  [string, string, number, number, number]
> = {
  span: ['Wingspan', 'mm', 800, 4500, 10],
  chord: ['Root chord', 'mm', 120, 550, 5],
  taper: ['Tip / root', '%', 30, 100, 1],
  sweep: ['LE sweep', 'deg', -5, 38, 1],
  dihedral: ['Dihedral', 'deg', -3, 12, 1],
  washout: ['Washout', 'deg', 0, 6, 0.5],
  length: ['Body length', 'mm', 400, 2400, 10],
  diameter: ['Body diameter', 'mm', 60, 300, 2],
  tailSpan: ['Tail span', 'mm', 200, 1200, 10],
  ribs: ['Ribs per side', '', 3, 16, 1],
  spar: ['Spar diameter', 'mm', 4, 36, 1],
  sparPosition: ['Spar position', '%', 15, 65, 1],
  speed: ['Cruise speed', 'm/s', 6, 42, 1],
  mass: ['All-up mass', 'kg', 0.5, 20, 0.1],
  altitude: ['Altitude', 'm', 0, 4000, 100],
  battery: ['Usable energy', 'Wh', 10, 500, 5],
  efficiency: ['Drive efficiency', '%', 30, 90, 1],
  extraDrag: ['Other drag area', 'cm²', 0, 250, 1],
}

function validDesign(value: unknown): value is Aircraft {
  if (
    !isRecord(value) ||
    !templates.some(
      (t) =>
        t.template === value.template &&
        Boolean(t.tailSpan) === Boolean(value.tailSpan)
    )
  )
    return false
  if (
    typeof value.root !== 'string' ||
    typeof value.tip !== 'string' ||
    !profiles.includes(value.root) ||
    !profiles.includes(value.tip)
  )
    return false
  return Object.entries(dimensions).every(([key, [, , min, max, step]]) => {
    const v = value[key]
    if (key === 'tailSpan' && v === 0) return true
    return (
      typeof v === 'number' &&
      v >= min &&
      v <= max &&
      Math.abs(Math.round(v / step) - v / step) < 1e-6
    )
  })
}

// Never replace hand-edited geometry, even if its header is still present.
export function readAircraft(source: string) {
  const legacy = source.startsWith(originalSignature)
  const marker = source.includes('\n' + signature)
    ? signature
    : originalSignature
  const start = legacy ? 0 : source.lastIndexOf('\n' + marker) + 1
  if (!legacy && !start) return
  const end = source.indexOf('\n', start)
  if (end < 0 || end - start > 1500) return
  try {
    const record: unknown = JSON.parse(source.slice(start + marker.length, end))
    if (
      !isRecord(record) ||
      !validDesign(record.design) ||
      typeof record.frame !== 'boolean'
    )
      return
    const { design, frame } = record
    const format = legacy ? 'v1-header' : marker === signature ? 'v2' : 'v1'
    if (aircraftKcl(design, frame, format) === source) return { design, frame }
  } catch {
    return
  }
}

export function canCreate(source: string) {
  return (
    !source.trim() ||
    /^@settings\(\s*(defaultLengthUnit\s*=\s*mm,\s*)?kclVersion\s*=\s*3\.0\s*\)$/.test(
      source.trim()
    )
  )
}

// Keep pointer samples local to the pane. Only the release enters the shared
// editor, so the engine, file saver and Undo history see a single edit.
export function aircraftEdits(editor: Editor) {
  type Sample = {
    base: Text
    design: Aircraft
    frame: boolean
    geometry: boolean
  }
  const preview = signal<(Sample & { committed: boolean }) | undefined>()
  let drag: Pick<Sample, 'base' | 'geometry'> | undefined

  function cancel() {
    drag = undefined
    preview.value = undefined
  }

  function write(base: Text, design: Aircraft, frame: boolean) {
    if (
      editor.signal.aborted ||
      editor.readOnly.peek() ||
      base !== editor.state.doc ||
      (drag && drag.base !== base)
    )
      return false
    if (drag) {
      preview.value = { ...drag, design, frame, committed: false }
      return true
    }
    const source = editor.contents.peek()
    if (!canCreate(source) && !readAircraft(source)) return false
    const next = aircraftKcl(design, frame)
    if (source === next) return true
    editor.dispatch({
      changes: documentChanges(base, next),
      annotations: isolateHistory.of('full'),
      userEvent: 'input.aircraft',
    })
    return editor.contents.peek() === next
  }

  return {
    preview,
    write,
    cancel,
    begin(geometry: boolean) {
      cancel()
      drag = { base: editor.state.doc, geometry }
    },
    finish() {
      if (!drag) return
      drag = undefined
      const sample = preview.peek()
      if (!sample) return
      const applied = write(sample.base, sample.design, sample.frame)
      const base = editor.state.doc
      preview.value =
        applied && sample.geometry && base !== sample.base
          ? { ...sample, base, committed: true }
          : undefined
    },
  }
}
