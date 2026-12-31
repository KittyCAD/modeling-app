// Local check of the same generated worker used by Plugin Builder on web and desktop.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { readFileSync } from 'node:fs'
import { bundlePreviewWorker } from '../../vite.plugin-preview.mjs'
const runtime = await bundlePreviewWorker()
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')

async function launch(t, controller, planner, sample = false) {
  const worker = new Worker(
    `
    const {parentPort}=require('node:worker_threads')
    global.self=global
    global.postMessage=msg=>parentPort.postMessage(msg)
    ;${runtime}
    parentPort.on('message',data=>self.onmessage({data}))
  `,
    { eval: true }
  )
  t.after(() => worker.terminate())
  async function send(message) {
    const reply = once(worker, 'message', {
      signal: AbortSignal.timeout(15000),
    })
    worker.postMessage(message)
    return (await reply)[0]
  }
  const first = await send({
    view: {
      entry: 'panel.tsx',
      files: {
        'panel.tsx': planner,
        ...(sample ? { 'geometry.ts': read('planner/geometry.ts') } : {}),
      },
    },
    controller: {
      entry: 'logic.ts',
      files: {
        'logic.ts': controller,
        ...(sample
          ? Object.fromEntries(
              ['example.ts', 'geometry.ts', 'nest.ts'].map((file) => [
                file,
                read('planner/' + file),
              ])
            )
          : {}),
      },
    },
  })
  return { first, send }
}

test('view and controller have no ambient host APIs or shared globals', async (t) => {
  const probe = `
    for(const key of ['window','document','fetch','navigator','electron','requireHost','process','WebSocket','postMessage','Worker','localStorage','indexedDB','XMLHttpRequest','EventSource','BroadcastChannel','importScripts','caches','FileSystemHandle','WebTransport','RTCPeerConnection']){
      if(key in globalThis) throw Error(key)
    }
  `
  const { first } = await launch(
    t,
    probe +
      ';globalThis.controllerOnly=true;export function state(){return {label:"isolated"}}',
    probe +
      `import React from 'react'
    import {useController} from './controller.generated'
    export default function View(){
      if(globalThis.controllerOnly) throw Error("shared globals")
      return <p>{useController().state.label}</p>
    }`
  )
  assert.deepEqual(first.tree, [
    { tag: 'p', props: {}, children: ['isolated'] },
  ])
})

test('a new action repacks the actual sample sheet and undo restores it', async (t) => {
  const { first, send } = await launch(
    t,
    read('planner/controller.ts') + '\nexport function spread(){repack(12)}',
    read('planner/view.tsx').replace(
      '<header>',
      '<header><button onClick={()=>actions.spread()}>Spread</button>'
    ),
    true
  )
  assert.ok(first.names.includes('spread'))
  const sheet = (reply) =>
    reply.tree[0].children.find((node) => node.tag === 'drawing').props
  const click = (reply, name) =>
    send([
      reply.tree[0].children[0].children.find((node) =>
        node.children.includes(name)
      ).props.onClick,
    ])
  assert.equal(sheet(first).shapes.length, 5)
  const spread = await click(first, 'Spread')
  assert.notDeepEqual(sheet(spread).shapes, sheet(first).shapes)
  assert.deepEqual(
    sheet(await click(spread, 'Undo')).shapes,
    sheet(first).shapes
  )
})

test('an unknown module cannot be imported through the view loader', async (t) => {
  const { first } = await launch(
    t,
    'export function state(){return {}}',
    "import 'electron'"
  )
  assert.match(first.failure, /Unknown view module/)
})

test('relative imports stay in the package and cannot load the other entry', async (t) => {
  for (const path of ['../geometry', './panel', 'node:fs']) {
    const { first } = await launch(
      t,
      `import '${path}';export function state(){return {}}`,
      ''
    )
    assert.match(first.failure, /Unknown controller module/)
  }
})
test('a second plugin can use its own view and state without a sheet', async (t) => {
  const { first, send } = await launch(
    t,
    'let n=0;export function state(){return {count:n}};export function increment(){n++}',
    `import React from 'react'
   import {useController} from './controller.generated'
   export default function Counter(){
     const {state,actions}=useController()
     return <button onClick={actions.increment}>{state.count}</button>
   }`
  )
  assert.deepEqual(first.fields, ['count'])
  assert.deepEqual(first.names, ['increment'])
  assert.deepEqual(
    (await send([first.tree[0].props.onClick])).tree[0].children,
    ['1']
  )
})

test('shared controls pass data and event handles through the same isolated renderer', async (t) => {
  const { first, send } = await launch(
    t,
    'let gap=5;export function state(){return {gap}};export function update(n){gap=n}',
    `import React from 'react'
import { Surface, Toolbar, NumberField, Button } from '@zoo/ui'
import {useController} from './controller.generated'
export default function Editor(){
 const {state,actions}=useController()
 return <Surface><Toolbar><NumberField label="Gap" value={state.gap} onChange={actions.update}/><Button onClick={()=>actions.update(5)}>Reset</Button></Toolbar></Surface>
}`
  )
  const controls = (reply) => reply.tree[0].children[0].children
  const [field, button] = controls(first)
  assert.equal(field.tag, 'number-field')
  assert.equal(
    controls(await send([field.props.onChange, 12]))[0].props.value,
    12
  )
  assert.equal(controls(await send([button.props.onClick]))[0].props.value, 5)
})

test('the view can import its generated hook by controller filename', async (t) => {
  const { first, send } = await launch(
    t,
    'let value=0; export function state(){return {value}}; export function increment(){value++}',
    `import React from 'react'
    import {useController} from './logic.generated'
    export default function View(){
      const {state,actions}=useController()
      return <button onClick={()=>actions.increment()}>{state.value}</button>
    }`
  )
  assert.equal(first.failure, undefined)
  const result = await send([first.tree[0].props.onClick])
  assert.deepEqual(result.tree[0].children, ['1'])
})
