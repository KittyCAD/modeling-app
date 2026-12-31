import { isArray } from '@src/lib/utils'
import { tsxLanguage, typescriptLanguage } from '@codemirror/lang-javascript'
import {
  children,
  findPluginDeclaration,
  readPluginMetadata,
  readString,
} from '@src/lib/personalPlugins/metadata'

/** Messages are Studio-owned. Never interpolate a guest value into an agent hint. */
export const rules = {
  'theme/fixed-color':
    'Use the Studio text color or a sheet swatch instead of a fixed UI color.',
  'accessibility/label':
    'Give this control a visible label or an accessible name.',
  'permissions/notify':
    'Declare ui.notify before calling zds.ui.notify. Studio still requires approval.',
  'layout/overflow':
    'Controls extend beyond the available width. Let the toolbar wrap.',
  'theme/contrast':
    'Increase the contrast between control text and its background.',
  'runtime/failed':
    'Preview execution failed. Check the local error and rebuild.',
  'runtime/slow':
    'A preview interaction took more than 250 ms. Move expensive work out of the interaction.',
} as const
export type Rule = keyof typeof rules
export interface Finding {
  rule: Rule
  from: number
  to: number
  fix?: { from: number; to: number; insert: string; title: string }
}

/** A replacement build or an unmount can invalidate an observation before it arrives. */
export function currentFindings<T>(
  revision: unknown,
  batch?: { revision: unknown; findings: readonly T[] }
): readonly T[] {
  return batch && batch.revision === revision ? batch.findings : []
}

export function fixedColor(value: string) {
  return (
    /^(?:#|rgba?\(|hsla?\(|oklch\((?!var\()|[a-z]+$)/i.test(value) &&
    !/^(?:inherit|currentcolor|transparent|unset|initial|none|revert)$/i.test(
      value
    )
  )
}

export function checkSource(path: string, source: string): Finding[] {
  const findings: Finding[] = []
  const jsx = path.endsWith('.tsx') || path.endsWith('.jsx')
  const tree = (jsx ? tsxLanguage : typescriptLanguage).parser.parse(source)
  const declaration = /\.zds\.[jt]s$/i.test(path)
    ? findPluginDeclaration(source)
    : undefined
  const metadata =
    declaration && !(declaration instanceof Error)
      ? readPluginMetadata(source, declaration.metadata)
      : undefined
  const permissions =
    metadata && !(metadata instanceof Error) ? metadata.permissions : undefined
  const missing = isArray(permissions) && !permissions.includes('ui.notify')
  tree.iterate({
    enter(ref) {
      const { from, to, name } = ref
      if (
        name === 'CallExpression' &&
        missing &&
        source.slice(from, ref.node.firstChild?.to) === 'zds.ui.notify'
      ) {
        findings.push({ rule: 'permissions/notify', from, to })
      }
      if (name === 'JSXSelfClosingTag' || name === 'JSXOpenTag') {
        const tag = ref.node
        const builtin = tag.getChild('JSXBuiltin')
        const kind = builtin && source.slice(builtin.from, builtin.to)
        if (kind === 'input' || kind === 'button') {
          const attrs = tag
            .getChildren('JSXAttribute')
            .map((a) => source.slice(a.from, a.firstChild?.to))
          const declared = attrs.some((attr) =>
            [
              'aria-label',
              'aria-labelledby',
              'title',
              'id',
              'children',
            ].includes(attr)
          )
          // Dynamic spreads, children and external labels need a mounted check.
          const empty =
            name === 'JSXSelfClosingTag' ||
            tag.nextSibling?.name === 'JSXCloseTag'
          let wrapped = false
          for (
            let parent = tag.parent?.parent;
            parent;
            parent = parent.parent
          ) {
            const outer = parent.getChild('JSXOpenTag')?.getChild('JSXBuiltin')
            if (outer && source.slice(outer.from, outer.to) === 'label') {
              wrapped = true
              break
            }
          }
          if (
            empty &&
            !declared &&
            !wrapped &&
            !source.slice(from, to).includes('...') &&
            !/type=["']hidden["']/.test(source.slice(from, to))
          )
            findings.push({ rule: 'accessibility/label', from, to })
        }
      }
      if (name !== 'JSXAttribute') return
      const attr = ref.node
      if (source.slice(from, attr.firstChild?.to) !== 'style') return
      const object = attr.getChild('JSXEscape')?.getChild('ObjectExpression')
      if (!object) return
      const props = object.getChildren('Property')
      for (const prop of props) {
        const [key, , value] = children(prop)
        if (
          !key ||
          value?.name !== 'String' ||
          !['color', 'background', 'backgroundColor', 'borderColor'].includes(
            source.slice(key.from, key.to)
          )
        )
          continue
        const color = readString(source, value)
        if (!color || !fixedColor(color)) continue
        const finding: Finding = {
          rule: 'theme/fixed-color',
          from: value.from,
          to: value.to,
        }
        if (
          props.length === 1 &&
          children(object).every((child) =>
            ['{', '}', ',', 'Property'].includes(child.name)
          ) &&
          !source.slice(from, to).includes('/')
        ) {
          finding.fix = {
            from:
              source[from - 1] === ' ' && /\s/.test(source[to] ?? '')
                ? from - 1
                : from,
            to,
            insert: '',
            title: 'Inherit Studio colors',
          }
        }
        findings.push(finding)
      }
    },
  })
  return findings
}
