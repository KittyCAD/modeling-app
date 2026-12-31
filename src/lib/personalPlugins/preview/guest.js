// Runs entirely in the view VM. React owns hooks and effects. The host only
// receives a tree of data and short-lived event IDs, never callable code.
import React from 'react'
import reconciler from 'react-reconciler'

const noop = () => {}
const no = () => false
const children = { children: [] }
const remove = (parent, child) => {
  const index = parent.children.indexOf(child)
  if (index !== -1) parent.children.splice(index, 1)
}
const append = (parent, child) => {
  remove(parent, child)
  parent.children.push(child)
}
const before = (parent, child, target) => {
  remove(parent, child)
  parent.children.splice(parent.children.indexOf(target), 0, child)
}
let priority = 0
const renderer = reconciler({
  supportsMutation: true,
  isPrimaryRenderer: true,
  getRootHostContext: () => null,
  getChildHostContext: () => null,
  getPublicInstance: () => null,
  prepareForCommit: () => null,
  resetAfterCommit: noop,
  createInstance: (tag, props) => ({ tag, props, children: [] }),
  createTextInstance: (text) => ({ text }),
  appendInitialChild: append,
  appendChild: append,
  appendChildToContainer: append,
  insertBefore: before,
  insertInContainerBefore: before,
  removeChild: remove,
  removeChildFromContainer: remove,
  commitUpdate: (node, _type, _old, props) => {
    node.props = props
  },
  commitTextUpdate: (node, _old, text) => {
    node.text = text
  },
  clearContainer: (node) => {
    node.children = []
  },
  finalizeInitialChildren: no,
  shouldSetTextContent: no,
  detachDeletedInstance: noop,
  setCurrentUpdatePriority: (value) => {
    priority = value
  },
  getCurrentUpdatePriority: () => priority,
  resolveUpdatePriority: () => 2,
  maySuspendCommit: no,
  maySuspendCommitOnUpdate: no,
  maySuspendCommitInSyncRender: no,
  shouldAttemptEagerTransition: no,
  scheduleTimeout: noop,
  cancelTimeout: noop,
  noTimeout: -1,
})
let failure
const fail = (error) => {
  failure = error
}
const root = renderer.createContainer(
  children,
  0,
  null,
  false,
  null,
  '',
  fail,
  fail,
  fail,
  null
)
let nextHandler = 0
const ids = new WeakMap()
const handlers = new Map()
let request
let snapshot
let View
function encode(node) {
  if ('text' in node) return node.text
  const props = Object.create(null)
  for (const [name, value] of Object.entries(node.props)) {
    if (name === 'children') continue
    if (typeof value !== 'function') {
      props[name] = value
      continue
    }
    // A delayed input must never call a different button after a reorder.
    if (!ids.has(node)) ids.set(node, new Map())
    const events = ids.get(node)
    if (!events.has(name)) events.set(name, nextHandler++)
    props[name] = events.get(name)
    handlers.set(props[name], value)
  }
  return { tag: node.tag, props, children: node.children.map(encode) }
}
export function load(init, names, controllerId) {
  const hook = { useController: () => snapshot }
  const exports = {}
  const modules = new Map([
    ['react', React],
    [
      '@zoo/ui',
      {
        Drawing: 'drawing',
        swatch: (i) => 'accent-' + (i % 6),
        Toolbar: 'header',
        Surface: 'main',
        Button: 'button',
        NumberField: 'number-field',
      },
    ],
    ['./controller.generated', hook],
    [controllerId, hook],
  ])
  init(exports, (id) => {
    if (!modules.has(id)) throw Error('Unknown view module: ' + id)
    return modules.get(id)
  })
  View = exports.default
  snapshot = {
    pending: false,
    actions: Object.fromEntries(
      names.map((name) => [
        name,
        (...args) => {
          if (request)
            throw Error('Only one action per interaction is supported.')
          request = [name, args]
        },
      ])
    ),
  }
}
export function render(update) {
  request = undefined
  if (update.event) {
    const [id, value] = update.event
    renderer.flushSyncFromReconciler(() => handlers.get(id)?.(value))
  } else {
    snapshot = { ...snapshot, error: null, ...update }
  }
  renderer.updateContainerSync(React.createElement(View), root, null, null)
  renderer.flushSyncWork()
  renderer.flushPassiveEffects()
  renderer.flushSyncWork()
  if (failure) throw failure
  handlers.clear()
  return JSON.stringify({ tree: children.children.map(encode), request })
}
