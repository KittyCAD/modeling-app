import { isArray, isRecord } from '@src/lib/utils'
import type { PreviewSources } from '@src/lib/personalPlugins/packageSources'
import type { Rule } from '@src/lib/personalPlugins/quality'
import type { ReactNode } from 'react'
import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { observeControls } from '@src/lib/personalPlugins/previewChecks'
import workerSource from 'virtual:zds-preview-worker'
import styles from '@src/lib/personalPlugins/preview/desktop.css?raw'
import { parseDrawing, Drawing } from '@src/lib/personalPlugins/preview/Drawing'

// Never forward guest tags, attributes or style objects to React.
export type Observations = { tree: ReactNode; findings: Rule[] }
export type Report =
  | { names: string[]; fields: string[]; tree: ReactNode; slow: boolean }
  | { error: string }

const invalid = () => new Error('Unsupported or invalid preview data.')
const numeric = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 10000
const text = (s: unknown): s is string =>
  typeof s === 'string' && s.length <= 128
const tags = new Set([
  'main',
  'header',
  'footer',
  'strong',
  'span',
  'label',
  'aside',
  'p',
  'div',
  'small',
])
function renderTree(tree: unknown, send: (message: unknown) => void) {
  let count = 0,
    drawings = 0
  function event(id: unknown) {
    if (!(typeof id === 'number' && Number.isSafeInteger(id) && id >= 0))
      return invalid()
    return (value?: unknown) => send([id, value])
  }
  function render(
    node: unknown,
    key: number,
    depth: number
  ): ReactNode | Error {
    if (++count > 500 || depth >= 20) return invalid()
    if (typeof node === 'string') return node.slice(0, 2048)
    if (!isRecord(node)) return invalid()
    const { tag, props, children } = node
    if (typeof tag !== 'string' || !isRecord(props) || !isArray(children))
      return invalid()
    if (tag === 'drawing') {
      if (++drawings > 4) return invalid()
      const drawing = parseDrawing(props)
      if (drawing instanceof Error) return drawing
      const gesture = event(props.onGesture)
      if (gesture instanceof Error) return gesture
      const frame =
        props.onFrame === undefined ? undefined : event(props.onFrame)
      if (frame instanceof Error) return frame
      return (
        <Drawing
          key={key}
          drawing={drawing}
          onFrame={frame}
          onGesture={gesture}
        />
      )
    }
    if (tag === 'number-field') {
      if (!(text(props.label) && props.label.trim() && numeric(props.value)))
        return invalid()
      const change = event(props.onChange)
      if (change instanceof Error) return change
      return (
        <label key={key}>
          {props.label}
          <input
            type="number"
            value={props.value}
            disabled={!!props.disabled}
            onChange={(e) => {
              const n = e.target.valueAsNumber
              if (numeric(n)) change(n)
            }}
          />
          {text(props.unit) ? props.unit : null}
        </label>
      )
    }
    if (tag === 'input') {
      if (!(props.type === 'number' && numeric(props.value))) return invalid()
      const change = event(props.onChange)
      if (change instanceof Error) return change
      return (
        <input
          key={key}
          type="number"
          aria-label={
            text(props['aria-label']) ? props['aria-label'] : undefined
          }
          disabled={!!props.disabled}
          defaultValue={props.value}
          ref={(el) => {
            if (el && !el.matches(':focus')) el.value = String(props.value)
          }}
          onChange={(e) => change({ target: { value: e.target.value } })}
        />
      )
    }
    const content: ReactNode[] = []
    for (const child of children) {
      const element = render(child, content.length, depth + 1)
      if (element instanceof Error) return element
      content.push(element)
    }
    if (tag === 'button') {
      const click = event(props.onClick)
      if (click instanceof Error) return click
      const color = isRecord(props.style) ? props.style.color : undefined
      return (
        <button
          key={key}
          type="button"
          aria-label={
            text(props['aria-label']) ? props['aria-label'] : undefined
          }
          data-primary={props.variant === 'primary' || undefined}
          disabled={!!props.disabled}
          aria-pressed={
            typeof props['aria-pressed'] === 'boolean'
              ? props['aria-pressed']
              : undefined
          }
          style={
            typeof color === 'string' && /^accent-[0-5]$/.test(color)
              ? { color: 'var(--' + color + ')' }
              : typeof color === 'string' && /^#[a-f0-9]{6}$/i.test(color)
                ? { color }
                : undefined
          }
          onClick={() => click()}
        >
          {content}
        </button>
      )
    }
    if (!tags.has(tag)) return invalid()
    return React.createElement(tag, { key }, content)
  }
  if (!(isArray(tree) && tree.length === 1)) return invalid()
  return render(tree[0], 0, 0)
}

export function Preview({
  tree,
  onChecks,
}: {
  tree: ReactNode
  onChecks: (observations: Observations) => void
}) {
  const [target, mount] = useState<ShadowRoot>()
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (target)
      return observeControls(target, (findings) => onChecks({ tree, findings }))
  }, [target, tree, onChecks])
  useEffect(() => {
    const el = container.current
    if (el) mount(el.shadowRoot ?? el.attachShadow({ mode: 'open' }))
  }, [])
  return (
    <>
      <div ref={container} style={{ flex: 1, minHeight: 350 }} />
      {target &&
        createPortal(
          <>
            <style>{styles}</style>
            {tree}
          </>,
          target
        )}
    </>
  )
}

export function start(files: PreviewSources, report: (value: Report) => void) {
  const url = URL.createObjectURL(
    new Blob([workerSource], { type: 'text/javascript' })
  )
  const worker = new Worker(url)
  URL.revokeObjectURL(url)
  let timer: ReturnType<typeof setTimeout>
  let api: { names: string[]; fields: string[] } | undefined
  let stopped = false
  function stop() {
    stopped = true
    clearTimeout(timer)
    worker.terminate()
  }
  function fail(message: unknown) {
    stop()
    report({ error: String(message).slice(0, 500) })
  }
  let interaction: number | undefined
  function send(message: unknown) {
    if (stopped) return
    clearTimeout(timer)
    timer = setTimeout(() => fail('Preview timed out.'), 12000)
    interaction = api ? performance.now() : undefined
    worker.postMessage(message)
  }
  worker.onmessage = ({ data }) => {
    if (stopped) return
    clearTimeout(timer)
    try {
      if (data.failure) return fail(data.failure)
      if (
        isArray(data.names) &&
        data.names.every(text) &&
        isArray(data.fields) &&
        data.fields.every(text)
      )
        api = { names: data.names, fields: data.fields }
      if (!api) return fail('Missing controller API.')
      const tree = renderTree(data.tree, send)
      if (tree instanceof Error) return fail(tree.message)
      report({
        ...api,
        tree,
        slow:
          interaction !== undefined && performance.now() - interaction > 250,
      })
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Invalid preview')
    }
  }
  worker.onerror = () => fail('Preview worker stopped.')
  send(files)
  return stop
}
