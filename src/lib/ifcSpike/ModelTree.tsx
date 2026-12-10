import { useState } from 'react'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import {
  ancestors,
  canParent,
  ifcClass,
  isPart,
  partsUnder,
  kinds,
  type Item,
  type Kind,
} from '@src/lib/ifcSpike/model'
import './tree.css'

type Props = {
  items: Item[]
  save: (item: Item) => undefined | Error
  write?: () => Promise<string>
  readOnly: boolean
  busy: boolean
  scene: {
    close: () => void
    selectedBodies: Set<string>
    selectBodies: (names: string[]) => Error | undefined
  }
}
type Mode = 'Relations' | 'Types' | 'Storeys'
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

function Properties({
  item,
  items,
  save,
  disabled,
  readOnly,
}: {
  item: Item
  items: Item[]
  save: (i: Item) => undefined | Error
  disabled: boolean
  readOnly: boolean
}) {
  const [draft, set] = useState(item)
  const [props, setProps] = useState(Object.entries(item.properties ?? {}))
  const [error, setError] = useState('')
  const parents = items.filter(
    (p) =>
      canParent(p.kind, item.kind) &&
      !ancestors(p, items).some((a) => a.id === item.id)
  )
  const patch = (k: 'name' | 'tag' | 'parent' | 'kind', value: string) =>
    set({ ...draft, [k]: value })
  return (
    <form
      className="it-properties"
      onSubmit={(e) => {
        e.preventDefault()
        try {
          if (
            props.some(([k]) => !k.trim()) ||
            new Set(props.map(([k]) => k)).size !== props.length
          )
            return setError('Give each property a unique name.')
          const error = save({
            ...draft,
            name: draft.name.trim(),
            tag: draft.tag.trim(),
            properties: Object.fromEntries(props),
          })
          setError(error instanceof Error ? error.message : '')
        } catch (e) {
          setError(String(e instanceof Error ? e.message : e))
        }
      }}
    >
      <div className="it-inspector-title">
        <Icon name="settings" />
        Properties
      </div>
      <div className="it-class">{ifcClass(item.kind)}</div>
      <h2>{item.name}</h2>
      <div className="it-path" aria-label="Inherited tag path">
        {ancestors(item, items).map((i, index) => (
          <span key={i.id} title={i.name}>
            {index > 0 && <b aria-hidden="true"> / </b>}
            {i.tag}
          </span>
        ))}
      </div>
      <fieldset disabled={disabled}>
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
            onChange={(e) => patch('kind', e.target.value)}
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
          <div className="it-pair" key={i}>
            <label>
              Property
              <input
                aria-label={'Property name ' + (i + 1)}
                value={k}
                onChange={(e) =>
                  setProps(
                    props.map((p, j) => (j === i ? [e.target.value, v] : p))
                  )
                }
              />
            </label>
            <label>
              Value
              <input
                aria-label={'Property value ' + (i + 1)}
                value={v}
                onChange={(e) =>
                  setProps(
                    props.map((p, j) => (j === i ? [k, e.target.value] : p))
                  )
                }
              />
            </label>
            <button
              type="button"
              aria-label={'Remove property ' + (i + 1)}
              onClick={() => setProps(props.filter((_, j) => j !== i))}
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
              onClick={() => setProps([...props, ['', '']])}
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

export function ModelTree({
  items,
  save,
  write,
  readOnly,
  busy,
  scene,
}: Props) {
  const [mode, setMode] = useState<Mode>('Types')
  const [query, search] = useState('')
  const firstPart =
    items.find((n) => n.kind === 'Pump') ?? items.find((n) => n.body)
  const [collapsed, collapse] = useState(() => {
    const openPath = new Set(
      firstPart && ancestors(firstPart, items).map((n) => n.id)
    )
    const initial = new Set(
      items
        .filter(
          (n) =>
            !openPath.has(n.id) &&
            items.some((child) => child.parent === n.id && child.body)
        )
        .map((n) => n.id)
    )
    for (const item of items) initial.add(ifcClass(item.kind))
    return initial
  })
  const [groupSelection, setGroupSelection] = useState<string>()
  const [editing, setEditing] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [selected, select] = useState<string | undefined>()
  const [status, setStatus] = useState('')
  const project = items.find((i) => i.kind === 'Project')!
  const current = items.find((i) => i.id === selected) ?? firstPart ?? project
  const filter = query.trim().toLowerCase()
  const matches = (i: Item) =>
    [i.tag, i.name, ifcClass(i.kind)].join(' ').toLowerCase().includes(filter)
  const visible = new Set(
    items.filter(matches).flatMap((n) => ancestors(n, items).map((a) => a.id))
  )
  const toggle = (id: string) =>
    collapse((old) => {
      const next = new Set(old)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  function selectRows(nodes: Item[], group?: string) {
    const parts = partsUnder(nodes, items)
    const err = scene.selectBodies(
      parts.flatMap((part) => (part.body ? [part.body] : []))
    )
    if (group) setEditing(false)
    select(group ? undefined : nodes[0]?.id)
    setGroupSelection(group)
    setStatus(err?.message ?? '')
  }
  function matchesSceneSelection(roots: Item[]) {
    if (!scene.selectedBodies.size) return false
    const parts = partsUnder(roots, items)
    return (
      parts.length === scene.selectedBodies.size &&
      parts.every((p) => p.body && scene.selectedBodies.has(p.body))
    )
  }
  function activeItem(n: Item) {
    if (n.body) return scene.selectedBodies.has(n.body)
    return selected === n.id && !groupSelection && matchesSceneSelection([n])
  }
  function row(n: Item, depth: number, nested: boolean): React.ReactNode {
    const children = nested
      ? items
          .filter((i) => i.parent === n.id)
          .sort((a, b) => a.name.localeCompare(b.name))
      : []
    const open = !collapsed.has(n.id) || Boolean(filter)
    return (
      <li key={n.id}>
        <div
          className={'it-row' + (activeItem(n) ? ' it-selected' : '')}
          data-part={Boolean(n.body)}
          style={{ paddingLeft: depth * 12 + 3 }}
        >
          {children.length > 0 ? (
            <button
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
            className="it-item"
            aria-pressed={activeItem(n)}
            title={n.name + ' · ' + ifcClass(n.kind)}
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
  const groups = new Map<string, Item[]>()
  if (mode !== 'Relations') {
    for (const item of items) {
      if (mode === 'Storeys' && !isPart(item.kind)) continue
      const key =
        mode === 'Types'
          ? ifcClass(item.kind)
          : (ancestors(item, items).find((a) => a.kind === 'Storey')?.name ??
            'No storey assigned')
      groups.set(key, [...(groups.get(key) ?? []), item])
    }
  }
  const visibleGroups = [...groups]
    .filter(([, nodes]) => nodes.some(matches))
    .sort(([a], [b]) => a.localeCompare(b))
  const matchCount = items.filter(
    (i) => matches(i) && (mode !== 'Storeys' || isPart(i.kind))
  ).length
  const stale = busy
  return (
    <section
      className="ifc-tree"
      data-pane="true"
      data-editing={editing}
      aria-label="Model Tree"
    >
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
        {write && (
          <button
            className="it-export"
            disabled={stale || exporting}
            onClick={() => {
              setExporting(true)
              void write()
                .then(
                  (name) => setStatus('Wrote ' + name),
                  (error) =>
                    setStatus(
                      error instanceof Error ? error.message : String(error)
                    )
                )
                .finally(() => setExporting(false))
            }}
          >
            <Icon name="exportFile" /> {exporting ? 'Writing…' : 'Write IFC'}
          </button>
        )}
        <button
          className="it-close-pane"
          aria-label="Hide model tree pane"
          title="Hide model tree pane"
          onClick={scene.close}
        >
          <Icon name="caretLeft" />
        </button>
      </header>
      <div className="it-columns">
        <section className="it-browser" aria-label="Hierarchy">
          <div className="it-tabs">
            {(['Relations', 'Types', 'Storeys'] as Mode[]).map((m) => (
              <button
                key={m}
                aria-pressed={m === mode}
                onClick={() => setMode(m)}
              >
                <Icon name={modeIcons[m]} />
                {m}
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
                : items.filter((i) => i.body).length + ' parts'}
            </span>
            <button onClick={() => collapse(new Set())}>Expand all</button>
            <button
              onClick={() =>
                collapse(new Set([...items.map((i) => i.id), ...groups.keys()]))
              }
            >
              Collapse all
            </button>
          </div>
          <div className="it-list">
            <ul aria-label={mode + ' tree'}>
              {mode === 'Relations'
                ? visible.has(project.id) && row(project, 0, true)
                : visibleGroups.map(([key, nodes]) => (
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
                          className="it-chevron"
                          aria-expanded={!collapsed.has(key) || Boolean(filter)}
                          aria-label={
                            (collapsed.has(key) && !filter
                              ? 'Expand '
                              : 'Collapse ') + key
                          }
                          onClick={() => toggle(key)}
                        >
                          <Icon name="caretDown" />
                        </button>
                        <button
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
                          {key}
                          <small>{nodes.length}</small>
                        </button>
                      </div>
                      {(!collapsed.has(key) || filter) && (
                        <ul>
                          {nodes.filter(matches).map((n) => row(n, 1, false))}
                        </ul>
                      )}
                    </li>
                  ))}
            </ul>
            {(mode === 'Relations' ? !visible.size : !visibleGroups.length) && (
              <p className="it-empty">No matching objects.</p>
            )}
          </div>
        </section>
        {editing && selected && (
          <Properties
            key={JSON.stringify(current)}
            item={current}
            items={items}
            disabled={stale || readOnly}
            readOnly={readOnly}
            save={(next) => {
              const error = save(next)
              if (error instanceof Error) return error
              setStatus('Updated the @ifc comment for ' + next.tag)
            }}
          />
        )}
      </div>
      <footer role="status">
        <span>
          {status ||
            (scene.selectedBodies.size === 1
              ? '1 part selected'
              : scene.selectedBodies.size + ' parts selected')}
        </span>
        {selected && (
          <button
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
