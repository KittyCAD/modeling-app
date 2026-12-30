import { expect, it } from 'vitest'
import { checkSource, currentFindings } from '@src/lib/personalPlugins/quality'

it('fixes only a single fixed style and preserves behavior and dynamic swatches', () => {
  const text = `<button style={{ color: '#fff' }} onClick={actions.spread}>Spread</button>`
  const [finding] = checkSource('view.tsx', text)
  expect(finding.rule).toBe('theme/fixed-color')
  const fix = finding.fix!
  expect(text.slice(0, fix.from) + fix.insert + text.slice(fix.to)).toBe(
    '<button onClick={actions.spread}>Spread</button>'
  )
  expect(
    checkSource('view.tsx', `<button style={{color:swatch(1)}}>Part</button>`)
  ).toEqual([])
  expect(
    checkSource(
      'view.tsx',
      `<button style={{color:'red', padding:5}}>Part</button>`
    )[0].fix
  ).toBeUndefined()
})
it('checks actual notification calls without evaluating the module', () => {
  const entry = `export default {metadata:{permissions:[]},activate(zds){zds.ui.notify('ok')}}`
  expect(checkSource('hello.zds.ts', entry)[0].rule).toBe('permissions/notify')
  expect(
    checkSource('hello.zds.ts', entry.replace('[]', "['ui.notify']"))
  ).toEqual([])
  expect(
    checkSource(
      'hello.zds.ts',
      entry.replace("zds.ui.notify('ok')", "'zds.ui.notify()'")
    )
  ).toEqual([])
})
it('drops diagnostics after another revision takes ownership', () => {
  const revision = Symbol()
  const batch = { revision, findings: ['old'] }
  expect(currentFindings(revision, batch)).toEqual(['old'])
  expect(currentFindings(Symbol(), batch)).toEqual([])
})
