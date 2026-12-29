import {
  sameSource,
  type KclSourceSnapshot,
} from '@src/lib/kcl/execution/sources'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import {
  canParent,
  type Item,
  ifcClass,
  indexModel,
  isPart,
  type Kind,
  kinds,
} from '@src/lib/modelTree/model'
import {
  editProperty,
  propertiesFromPairs,
} from '@src/lib/modelTree/validation'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'
import {
  type ReactNode,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react'
import isEqual from 'react-fast-compare'
import './tree.css'

type Props = {
  sources?: KclSourceSnapshot
  items: Item[]
  save: (
    item: Item,
    propertyKeys: ReadonlyMap<string, string>
  ) => undefined | Error
  write: (signal: AbortSignal) => Promise<string>
  notice?: ReactNode
  readOnly: boolean
  busy: boolean
  needsRender?: boolean
  scene: {
    close?: () => void
    selectedBodies?: Set<string>
    selectBodies?: (ids: string[]) => Error | undefined
  }
}
const modes = ['Relations', 'Types', 'Storeys'] as const
type Mode = (typeof modes)[number]
const glyphs: Record<Kind, CustomIconName> = {
  Project: 'file',
  Building: 'model',
  Storey: 'plane',
  Assembly: 'folder',
  Pump: 'gear',
  Beam: 'extrude',
  PipeSegment: 'sweep',
  Valve: 'revolve',
  Tank: 'body',
  ElectricDistributionBoard: 'layout',
}
const modeIcons: Record<Mode, CustomIconName> = {
  Relations: 'fileExplorer',
  Types: 'body',
  Storeys: 'plane',
}
function Icon({ name }: { name: CustomIconName }) {
  return (
    <CustomIcon
      name={name}
      aria-hidden="true"
      focusable="false"
      className="it-icon"
    />
  )
}

function editableFields({ name, tag, parent, kind, properties }: Item) {
  return { name, tag, parent, kind, props: Object.entries(properties ?? {}) }
}
type Fields = ReturnType<typeof editableFields>
type Draft = {
  sources?: KclSourceSnapshot
  base: Fields
  fields: Fields
  rowIds: string[]
}

function Properties({
  item,
  index,
  pending,
  sources,
  onDraft,
  save,
  disabled,
  readOnly,
}: {
  item: Item
  index: ReturnType<typeof indexModel>
  sources?: KclSourceSnapshot
  pending?: Draft
  onDraft: (draft?: Draft) => void
  save: Props['save']
  disabled: boolean
  readOnly: boolean
}) {
  const base = editableFields(item)
  const draft = pending?.fields ?? base
  const { props } = draft
  const rowIds = pending?.rowIds ?? props.map(([name]) => name)
  const sourcesChanged = useMemo(() => {
    const original = pending?.sources
    return (
      !!original &&
      original !== sources &&
      (!sources || !sameSource(original, sources))
    )
  }, [pending?.sources, sources])
  const conflict = sourcesChanged || (pending && !isEqual(pending.base, base))
  const [error, setError] = useState('')
  function set(fields: Fields, ids = rowIds) {
    setError('')
    onDraft(
      isEqual(fields, base)
        ? undefined
        : {
            sources: pending?.sources ?? sources,
            base: pending?.base ?? base,
            fields,
            rowIds: ids,
          }
    )
  }
  const setProps = (props: Fields['props'], ids = rowIds) =>
    set({ ...draft, props }, ids)
  const parents = index.items.filter(
    (p) =>
      canParent(p.kind, item.kind) &&
      !index.ancestors(p).some((a) => a.id === item.id)
  )
  const patch = (k: 'name' | 'tag' | 'parent', value: string) =>
    set({ ...draft, [k]: value })
  return (
    <form
      className="it-properties"
      onSubmit={(e) => {
        e.preventDefault()
        if (conflict || disabled) {
          return
        }
        try {
          const propertyKeys = new Map<string, string>()
          props.forEach(([key], i) => {
            if (Object.hasOwn(item.properties ?? {}, rowIds[i])) {
              propertyKeys.set(rowIds[i], key.trim())
            }
          })
          const error = save(
            {
              ...item,
              parent: draft.parent,
              kind: draft.kind,
              name: draft.name.trim(),
              tag: draft.tag.trim(),
              properties: propertiesFromPairs(
                props.map(([key, value], i) => [
                  key,
                  editProperty(String(value), item.properties?.[rowIds[i]]),
                ])
              ),
            },
            propertyKeys
          )
          if (!error) {
            onDraft()
          }
          setError(error instanceof Error ? error.message : '')
        } catch (e) {
          setError(String(e instanceof Error ? e.message : e))
        }
      }}
    >
      <div className="it-inspector-title">
        <Icon name="settings" />
        Properties
        {pending && (
          <button
            type="button"
            className="it-discard"
            onClick={() => {
              onDraft()
              setError('')
            }}
          >
            Discard changes
          </button>
        )}
      </div>
      <div className="it-class">{ifcClass(item.kind)}</div>
      <h2>{item.name}</h2>
      <ol className="it-path" aria-label="Inherited tag path">
        {index.ancestors(item).map((i, index) => (
          <li key={i.id} title={i.name}>
            {index > 0 && <b aria-hidden="true"> / </b>}
            {i.tag}
          </li>
        ))}
      </ol>
      {conflict && (
        <p role="alert">
          {sourcesChanged
            ? 'The KCL source or imports changed.'
            : 'This object changed in KCL.'}{' '}
          Discard the draft to load the latest values.
        </p>
      )}
      <fieldset disabled={disabled || conflict}>
        <label>
          Name
          <input
            required
            value={draft.name}
            onChange={(e) => patch('name', e.target.value)}
          />
        </label>
        <label>
          Tag
          <input
            required
            value={draft.tag}
            onChange={(e) => patch('tag', e.target.value)}
          />
        </label>
        <label>
          IFC class
          <select
            value={draft.kind}
            onChange={(e) => {
              const kind = kinds.find((k) => k === e.target.value)
              if (kind) {
                set({ ...draft, kind })
              }
            }}
          >
            {(isPart(item.kind) ? kinds.filter(isPart) : [item.kind]).map(
              (k) => (
                <option key={k} value={k}>
                  {ifcClass(k)}
                </option>
              )
            )}
          </select>
        </label>
        {item.parent && (
          <label>
            Parent
            <select
              value={draft.parent}
              onChange={(e) => patch('parent', e.target.value)}
            >
              {parents.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.tag}
                </option>
              ))}
            </select>
          </label>
        )}
        <h3>Custom properties</h3>
        {props.map(([k, v], i) => (
          <div className="it-pair" key={rowIds[i]}>
            <label>
              Property
              <input
                aria-label={`Property name ${i + 1}`}
                value={k}
                onChange={(e) =>
                  setProps(
                    props.map((p, j) => (j === i ? [e.target.value, v] : p))
                  )
                }
              />
            </label>
            <label>
              {typeof item.properties?.[rowIds[i]] === 'number'
                ? 'Number'
                : typeof item.properties?.[rowIds[i]] === 'boolean'
                  ? 'True / false'
                  : 'Value'}
              <input
                aria-label={`Property value ${i + 1}`}
                value={String(v)}
                onChange={(e) =>
                  setProps(
                    props.map((p, j) => (j === i ? [k, e.target.value] : p))
                  )
                }
              />
            </label>
            <button
              type="button"
              aria-label={`Remove property ${i + 1}`}
              onClick={() =>
                setProps(
                  props.filter((_, j) => j !== i),
                  rowIds.filter((_, j) => j !== i)
                )
              }
            >
              ×
            </button>
          </div>
        ))}
        {!readOnly && (
          <>
            <button
              className="it-add"
              type="button"
              onClick={() =>
                setProps([...props, ['', '']], [...rowIds, crypto.randomUUID()])
              }
            >
              <Icon name="plus" /> Add property
            </button>
            <button className="it-primary" type="submit">
              Apply to KCL
            </button>
          </>
        )}
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  )
}

function bodyIds(nodes: Item[], index: ReturnType<typeof indexModel>) {
  return index
    .partsUnder(nodes)
    .flatMap((part) => (part.body ? [part.body] : []))
}

export function ModelTree({
  sources,
  items,
  save,
  write,
  notice,
  readOnly,
  busy,
  needsRender,
  scene,
}: Props) {
  const index = useMemo(() => indexModel(items), [items])
  const [mode, setMode] = useState<Mode>('Types')
  const [query, search] = useState('')
  const firstPart =
    items.find((n) => n.kind === 'Pump') ?? items.find((n) => n.body)
  const [folds, setFolds] = useState<Partial<Record<Mode, Set<string>>>>({})
  const folded = folds[mode]
  const collapse = (next: Set<string>) =>
    setFolds((old) => ({ ...old, [mode]: next }))
  const collapsed = useMemo(() => {
    if (folded) {
      return folded
    }
    if (mode === 'Types') {
      return new Set(items.map((item) => ifcClass(item.kind)))
    }
    if (mode === 'Storeys') {
      return new Set<string>()
    }
    const openPath = new Set(
      firstPart && index.ancestors(firstPart).map((n) => n.id)
    )
    const initial = new Set(
      items
        .filter(
          (n) =>
            !openPath.has(n.id) &&
            index.children(n.id).some((child) => child.body)
        )
        .map((n) => n.id)
    )
    return initial
  }, [items, firstPart, folded, mode, index])
  const draftHint = useId()
  const [drafts, setDrafts] = useState(() => new Map<string, Draft>())
  const [submitted, setSubmitted] = useState<{ before: Item; after: Item }>()
  const [editing, setEditing] = useState(false)
  const [exporting, setExporting] = useState<AbortController>()
  useLayoutEffect(() => () => exporting?.abort(), [exporting])
  const [selection, select] = useState<{ ids: string[]; group?: string }>()
  const [status, setStatus] = useState('')
  const project = items.find((i) => i.kind === 'Project')
  const groupSelection = selection?.group
  const picked = groupSelection
    ? undefined
    : selection && index.byId.get(selection.ids[0])
  // Body IDs can change on each execution. The standalone tree owns its
  // selection by IFC identity, while the legacy pane follows the 3D scene.
  const selectedBodies = useMemo(() => {
    if (scene.selectedBodies) {
      return scene.selectedBodies
    }
    if (!selection) {
      return new Set<string>()
    }
    const ids = new Set(selection.ids)
    return new Set(
      bodyIds(
        items.filter((i) => ids.has(i.id)),
        index
      )
    )
  }, [items, selection, scene.selectedBodies, index])
  if (!project) {
    return notice
  }
  const filter = query.trim().toLowerCase()
  const matches = (i: Item) =>
    [i.tag, i.name, ifcClass(i.kind)].join(' ').toLowerCase().includes(filter)
  const visible = new Set<string>()
  if (mode === 'Relations') {
    for (const item of items) {
      if (matches(item)) {
        for (const node of index.ancestors(item)) {
          visible.add(node.id)
        }
      }
    }
  }
  const toggle = (id: string) => {
    const next = new Set(collapsed)
    if (!next.delete(id)) {
      next.add(id)
    }
    collapse(next)
  }
  function selectRows(nodes: Item[], group?: string) {
    const err = scene.selectBodies?.(bodyIds(nodes, index))
    if (err) {
      return setStatus(err.message)
    }
    if (group) {
      setEditing(false)
    }
    select({ ids: nodes.map((node) => node.id), group })
    setStatus('')
  }
  function matchesSceneSelection(roots: Item[]) {
    if (!selectedBodies.size) {
      return false
    }
    const parts = index.partsUnder(roots)
    return (
      parts.length === selectedBodies.size &&
      parts.every((p) => p.body && selectedBodies.has(p.body))
    )
  }
  // The scene can change without a tree click. Keep an assembly selected only
  // while its exact set of descendants is still selected.
  const current =
    !scene.selectedBodies ||
    (picked && matchesSceneSelection([picked])) ||
    (picked && !selectedBodies.size && !bodyIds([picked], index).length)
      ? picked
      : selectedBodies.size === 1
        ? items.find((item) => item.body && selectedBodies.has(item.body))
        : undefined
  function activeItem(n: Item) {
    return current === n || Boolean(n.body && selectedBodies.has(n.body))
  }
  function row(n: Item, depth: number, nested: boolean): React.ReactNode {
    const children = nested
      ? index
          .children(n.id)
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name))
      : []
    const open = !collapsed.has(n.id) || Boolean(filter)
    return (
      <li key={n.id}>
        <div
          className={`it-row${activeItem(n) ? ' it-selected' : ''}`}
          data-part={Boolean(n.body)}
          style={{ paddingLeft: depth * 12 + 3 }}
        >
          {children.length > 0 ? (
            <button
              type="button"
              className="it-chevron"
              aria-expanded={open}
              aria-label={(open ? 'Collapse ' : 'Expand ') + n.name}
              onClick={() => toggle(n.id)}
            >
              <Icon name="caretDown" />
            </button>
          ) : (
            <span className="it-spacer" />
          )}
          <button
            type="button"
            className="it-item"
            aria-pressed={activeItem(n)}
            aria-describedby={drafts.has(n.id) ? draftHint : undefined}
            title={`${n.name} · ${ifcClass(n.kind)}`}
            onClick={() => selectRows([n])}
          >
            <span className="it-glyph" data-kind={n.kind}>
              <Icon
                name={
                  n.kind === 'Assembly' && open && nested
                    ? 'folderOpen'
                    : glyphs[n.kind]
                }
              />
            </span>
            <span className="it-name">{n.name}</span>
            {drafts.has(n.id) && (
              <span
                className="it-draft"
                title="Unapplied changes"
                aria-hidden="true"
              >
                ●
              </span>
            )}
            <small>{n.tag}</small>
          </button>
        </div>
        {open && children.length > 0 && (
          <ul>
            {children
              .filter((i) => visible.has(i.id))
              .map((i) => row(i, depth + 1, true))}
          </ul>
        )}
      </li>
    )
  }
  const groups = new Map<string, { label: string; nodes: Item[] }>()
  if (mode !== 'Relations') {
    for (const item of items) {
      if (mode === 'Storeys' && !isPart(item.kind)) {
        continue
      }
      let key = ifcClass(item.kind)
      let label = key
      if (mode === 'Storeys') {
        const path = index.ancestors(item)
        const storey = path.find((a) => a.kind === 'Storey')
        key = storey ? `storey:${storey.id}` : 'no-storey'
        label = storey?.name ?? 'No storey assigned'
        if (storey && index.duplicateStoreys.has(storey.name)) {
          const building = path.find((a) => a.kind === 'Building')
          label = `${label} · ${building?.name} (${storey.tag})`
        }
      }
      const group = groups.get(key) ?? { label, nodes: [] }
      if (matches(item)) {
        group.nodes.push(item)
      }
      groups.set(key, group)
    }
  }
  const visibleGroups = [...groups]
    .filter(([, group]) => group.nodes.length)
    .sort(([, a], [, b]) => a.label.localeCompare(b.label))
  const matchCount = items.filter(
    (i) => matches(i) && (mode !== 'Storeys' || isPart(i.kind))
  ).length
  const stale = busy
  const exportButton = (
    <button
      type="button"
      className={
        scene.close
          ? 'it-export'
          : 'm-0 flex h-7 shrink-0 items-center gap-1 rounded border-0 bg-transparent px-1 text-xs text-2 hover:bg-3 hover:text-default focus-visible:outline focus-visible:outline-primary disabled:opacity-50'
      }
      title={exporting ? 'Writing IFC…' : 'Write IFC'}
      aria-label={exporting ? 'Writing IFC…' : 'Write IFC'}
      disabled={stale || !!exporting}
      onClick={() => {
        const job = new AbortController()
        setExporting(job)
        void write(job.signal)
          .then(
            (name) => `Wrote ${name}`,
            (error) => (error instanceof Error ? error.message : String(error))
          )
          .then((message) => {
            if (job.signal.aborted) {
              return
            }
            setStatus(message)
            setExporting(undefined)
          })
      }}
    >
      <CustomIcon name="exportFile" aria-hidden className="h-4 w-4" />
      {scene.close && (exporting ? 'Writing…' : 'Write IFC')}
    </button>
  )
  return (
    <section
      className="ifc-tree"
      data-pane={Boolean(scene.close)}
      data-editing={editing && !!current}
      aria-label={scene.close ? 'Model Tree' : undefined}
    >
      <span hidden id={draftHint}>
        Unapplied changes
      </span>
      {scene.close ? (
        <header>
          <div className="it-heading">
            <span className="it-heading-icon">
              <Icon name="fileExplorer" />
            </span>
            <div>
              <h1>Model Tree</h1>
              <p>{project.name}</p>
            </div>
          </div>
          {exportButton}
          <button
            type="button"
            className="it-close-pane"
            aria-label="Hide model tree pane"
            title="Hide model tree pane"
            onClick={scene.close}
          >
            <Icon name="caretLeft" />
          </button>
        </header>
      ) : (
        <AreaMenu>{exportButton}</AreaMenu>
      )}
      <div className="it-columns">
        <section className="it-browser" aria-label="Hierarchy">
          <div className="it-tabs">
            {modes.map((m) => (
              <button
                type="button"
                key={m}
                aria-pressed={m === mode}
                title={m}
                aria-label={m}
                onClick={() => setMode(m)}
              >
                <Icon name={modeIcons[m]} />
                <span>{m}</span>
              </button>
            ))}
          </div>
          <div className="it-search">
            <Icon name="search" />
            <input
              type="search"
              aria-label="Search model tree"
              placeholder="Search by name, tag or class"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          <div className="it-tools">
            <span>
              {filter
                ? matchCount + (matchCount === 1 ? ' match' : ' matches')
                : `${items.filter((i) => i.body).length} parts`}
            </span>
            <button type="button" onClick={() => collapse(new Set())}>
              Expand all
            </button>
            <button
              type="button"
              onClick={() =>
                collapse(
                  new Set(
                    mode === 'Relations'
                      ? items.map((i) => i.id)
                      : groups.keys()
                  )
                )
              }
            >
              Collapse all
            </button>
          </div>
          <div className="it-list">
            <ul aria-label={`${mode} tree`}>
              {mode === 'Relations'
                ? visible.has(project.id) && row(project, 0, true)
                : visibleGroups.map(([key, { label, nodes }]) => (
                    <li key={key}>
                      <div
                        className={
                          'it-group-row' +
                          (groupSelection === key &&
                          matchesSceneSelection(nodes)
                            ? ' it-selected'
                            : '')
                        }
                      >
                        <button
                          type="button"
                          className="it-chevron"
                          aria-expanded={!collapsed.has(key) || Boolean(filter)}
                          aria-label={
                            (collapsed.has(key) && !filter
                              ? 'Expand '
                              : 'Collapse ') + label
                          }
                          onClick={() => toggle(key)}
                        >
                          <Icon name="caretDown" />
                        </button>
                        <button
                          type="button"
                          className="it-group"
                          aria-pressed={
                            groupSelection === key &&
                            matchesSceneSelection(nodes)
                          }
                          onClick={() => selectRows(nodes, key)}
                        >
                          <Icon
                            name={
                              mode === 'Types' ? glyphs[nodes[0].kind] : 'plane'
                            }
                          />
                          <span className="it-name" title={label}>
                            {label}
                          </span>
                          <small>{nodes.length}</small>
                        </button>
                      </div>
                      {(!collapsed.has(key) || filter) && (
                        <ul>{nodes.map((n) => row(n, 1, false))}</ul>
                      )}
                    </li>
                  ))}
            </ul>
            {(mode === 'Relations' ? !visible.size : !visibleGroups.length) && (
              <p className="it-empty">No matching objects.</p>
            )}
          </div>
        </section>
        {editing && current && (
          <Properties
            key={current.id}
            item={
              busy && submitted?.before === current ? submitted.after : current
            }
            index={index}
            sources={sources}
            pending={drafts.get(current.id)}
            onDraft={(draft) => {
              setDrafts((old) => {
                const next = new Map(old)
                if (draft) {
                  next.set(current.id, draft)
                } else {
                  next.delete(current.id)
                }
                return next
              })
              if (draft) {
                setStatus('')
              }
            }}
            disabled={stale || readOnly}
            readOnly={readOnly}
            save={(next, propertyKeys) => {
              const error = save(next, propertyKeys)
              if (error instanceof Error) {
                return error
              }
              setSubmitted({ before: current, after: next })
              setStatus(`Updated KCL for ${next.tag}`)
            }}
          />
        )}
      </div>
      <footer>
        <output aria-live="polite">
          {needsRender
            ? 'Render code to refresh'
            : busy
              ? 'Updating model…'
              : status ||
                (selectedBodies.size === 1
                  ? '1 part selected'
                  : `${selectedBodies.size} parts selected`)}
        </output>
        {current && (
          <button
            type="button"
            className="it-edit-control"
            onClick={() => setEditing(!editing)}
          >
            {editing
              ? 'Close properties'
              : readOnly
                ? 'View properties'
                : 'Edit properties'}
          </button>
        )}
      </footer>
    </section>
  )
}
