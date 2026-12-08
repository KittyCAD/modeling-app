// Base CodeMirror language support for kcl.
import {
  LRLanguage,
  LanguageSupport,
  continuedIndent,
  delimitedIndent,
  foldInside,
  foldNodeProp,
  indentNodeProp,
  languageDataProp,
} from '@codemirror/language'

import { usesBlockDialect } from './blockDialect'

// @ts-ignore: No types available
import { parser } from './kcl.grammar'

const legacy = LRLanguage.define({
  name: 'kcl',
  parser: parser.configure({
    dialect: 'legacy',
    props: [
      indentNodeProp.add({
        Body: delimitedIndent({ closing: '}' }),
        BlockComment: () => null,
        'Statement Property': continuedIndent({ except: /^{/ }),
      }),
      foldNodeProp.add({
        'Body ArrayExpression ObjectExpression': foldInside,
        BlockComment(tree) {
          return { from: tree.from + 2, to: tree.to - 2 }
        },
        PipeExpression(tree) {
          return { from: tree.firstChild!.to, to: tree.to }
        },
      }),
    ],
  }),
  languageData: {
    commentTokens: { line: '//', block: { open: '/*', close: '*/' } },
  },
})

const blocks = legacy.parser.configure({
  dialect: 'blocks',
  // Give this dialect a distinct top node so fragments can be matched to their parser.
  props: [
    languageDataProp.add((type) => (type.isTop ? legacy.data : undefined)),
  ],
})

export const KclLanguage = legacy.configure({
  wrap(inner, input, fragments, ranges) {
    const parser = usesBlockDialect(input.read(0, input.length), legacy.parser)
      ? blocks
      : legacy.parser
    // A version edit can change the meaning of untouched statements anywhere in the file.
    const reusable = fragments.filter(
      (fragment) => fragment.tree.type === parser.topNode
    )
    if (parser === legacy.parser && reusable.length === fragments.length)
      return inner
    return parser.startParse(input, reusable, ranges)
  },
})

export function kcl() {
  return new LanguageSupport(KclLanguage)
}
