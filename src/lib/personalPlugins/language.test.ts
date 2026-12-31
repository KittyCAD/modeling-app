import { expect, it } from 'vitest'
import {
  createLanguageProject,
  viewProject,
} from '@src/lib/personalPlugins/language'
import hello from '@src/lib/personalPlugins/examples/hello.zds.ts?raw'

it('checks Hello offline, offers SDK completions and reports the location of an invalid method', () => {
  const service = createLanguageProject()
  const file = '/entry.ts'
  const program = `import type {PluginAPI} from '@zoo/zds-plugin'
declare const zds: PluginAPI
zds.ui.`
  try {
    service.update(new Map([[file, hello]]))
    expect(service.diagnostics(file)).toEqual([])
    service.update(new Map([[file, program]]))
    expect(service.complete(file, { line: 2, character: 7 })).toContainEqual(
      expect.objectContaining({ label: 'notify' })
    )
    service.update(new Map([[file, program + 'send()']]))
    expect(service.diagnostics(file)).toContainEqual(
      expect.objectContaining({
        code: 2339,
        range: expect.objectContaining({ start: { line: 2, character: 7 } }),
      })
    )
  } finally {
    service.dispose()
  }
})

it('updates action types and definitions from the current controller before a preview', () => {
  const service = createLanguageProject()
  const path = '/panel.tsx'
  const view =
    "import {useController} from './controller.generated'\nconst {actions}=useController()\nactions."
  function update(extra: string, expr = '') {
    service.update(
      viewProject(
        'layout.ts',
        new Map([
          [path, view + expr],
          ['/layout.ts', 'export function state(){return {gap:5}}\n' + extra],
        ])
      )
    )
  }
  const cursor = { line: 2, character: 8 }
  try {
    update('export const secret=1')
    expect(service.complete(path, cursor)).toEqual([])
    update('export function spread(gap:number){}')
    expect(service.complete(path, cursor).map((item) => item.label)).toEqual([
      'spread',
    ])
    update('export function spread(gap:number){}', "spread('oops')")
    expect(service.diagnostics(path).map((item) => item.code)).toEqual([2345])
    expect(service.definition(path, { line: 2, character: 10 })?.file).toBe(
      '/layout.ts'
    )
    update('')
    expect(service.complete(path, cursor)).toEqual([])
  } finally {
    service.dispose()
  }
})

it('types drawing gestures in the view', () => {
  const project = createLanguageProject()
  try {
    project.update(
      viewProject(
        'logic.ts',
        new Map([
          ['/logic.ts', 'export function state(){return {}}'],
          [
            '/view.tsx',
            `
 import React from 'react'
 import {Drawing} from '@zoo/ui'
 const panel=<Drawing label="Map" width={20} height={30} shapes={[]} onGesture={drag=>drag.dx+drag.dy}/>
 `,
          ],
        ])
      )
    )
    expect(project.diagnostics('/view.tsx')).toEqual([])
  } finally {
    project.dispose()
  }
})

it('checks the complete desktop example against the same SDK as a new editor', () => {
  const files = import.meta.glob<string>(
    '/scripts/laser-builder/planner/*.{ts,tsx}',
    { eager: true, query: '?raw', import: 'default' }
  )
  const modules = new Map(
    Object.entries(files).map(([name, text]) => [
      name.slice(name.lastIndexOf('/')),
      text,
    ])
  )
  expect(modules.size).toBe(6)
  const service = createLanguageProject()
  try {
    service.update(viewProject('controller.ts', modules))
    for (const path of modules.keys())
      expect(service.diagnostics(path), path).toEqual([])
  } finally {
    service.dispose()
  }
})

it('types the generated hook named for the declared controller', () => {
  const service = createLanguageProject()
  try {
    service.update(
      viewProject(
        'designController.ts',
        new Map([
          ['/designController.ts', 'export function state(){return {size:3}}'],
          [
            '/view.tsx',
            "import {useController} from './designController.generated'\nconst size:number=useController().state.size",
          ],
        ])
      )
    )
    expect(service.diagnostics('/view.tsx')).toEqual([])
  } finally {
    service.dispose()
  }
})

it('accepts keyed editor controls and flatMap in the preview runtime', () => {
  const service = createLanguageProject()
  try {
    service.update(
      viewProject(
        'logic.ts',
        new Map([
          ['/logic.ts', 'export function state() {return {}}'],
          [
            '/view.tsx',
            `import React from 'react'
import { Toolbar } from '@zoo/ui'
const controls = [1, 2].flatMap(i => [<Toolbar key={i}>Group</Toolbar>])`,
          ],
        ])
      )
    )
    expect(service.diagnostics('/view.tsx')).toEqual([])
  } finally {
    service.dispose()
  }
})
