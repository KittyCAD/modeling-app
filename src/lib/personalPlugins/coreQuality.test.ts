import { globSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import postcss from 'postcss'
import { expect, it } from 'vitest'
import {
  checkSource,
  fixedColor,
  rules,
} from '@src/lib/personalPlugins/quality'

/** Printed reports use ink on paper. Only screen controls follow Studio's theme. */
function screenColors(css: string) {
  const errors: number[] = []
  postcss.parse(css).walkDecls((decl) => {
    for (
      let node = decl.parent;
      node;
      node = node.type === 'root' ? undefined : node.parent
    ) {
      if (
        node.type === 'atrule' &&
        node.name === 'media' &&
        node.params === 'print'
      )
        return
    }
    if (
      /^(color|background|background-color|border-color)$/.test(decl.prop) &&
      fixedColor(decl.value)
    )
      errors.push(decl.source?.start?.line ?? 1)
  })
  return errors
}

it('keeps fixed UI colors and empty controls out of core plugin surfaces', () => {
  const owners = globSync([
    'src/lib/*/registry/index.ts',
    'src/registry/plugins/*/index.ts',
  ])
    .filter((path) => readFileSync(path, 'utf8').includes('createZdsPlugin('))
    .map((path) =>
      path.startsWith(join('src', 'lib'))
        ? dirname(dirname(path))
        : dirname(path)
    )
  expect(owners).toContain(join('src', 'lib', 'billOfMaterials'))
  const errors: string[] = []
  for (const owner of owners) {
    for (const file of globSync(
      ['**/*.tsx', '**/*.css', '**/*.zds.ts', '**/*.zds.js'],
      { cwd: owner }
    )) {
      if (/\.(test|spec)\.|(^|[/\\])fixtures[/\\]/.test(file)) continue
      const path = join(owner, file)
      const text = readFileSync(path, 'utf8')
      if (file.endsWith('.css')) {
        for (const line of screenColors(text))
          errors.push(path + ':' + line + ' ' + rules['theme/fixed-color'])
      } else {
        for (const finding of checkSource(path, text))
          errors.push(
            path +
              ':' +
              text.slice(0, finding.from).split('\n').length +
              ' ' +
              rules[finding.rule]
          )
      }
    }
  }
  expect(errors).toEqual([])
})
it('detects a dark-only stylesheet and an unnamed button while allowing printed ink and inherited styles', () => {
  expect(
    screenColors('button {color:#eee} @media print {body{background:white}}')
  ).toEqual([1])
  expect(screenColors('button {color:var(--ink)}')).toEqual([])
  expect(
    checkSource('Panel.tsx', '<button/>').map((item) => item.rule)
  ).toEqual(['accessibility/label'])
  expect(checkSource('Panel.tsx', '<label>Gap<input /></label>')).toEqual([])
})
