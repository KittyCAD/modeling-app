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

import { usesBlocksKcl4Dialect } from './blockDialect'

// @ts-ignore: No types available
import { parser } from './kcl.grammar'

const legacyUpToKcl3 = LRLanguage.define({
  name: 'kcl',
  parser: parser.configure({
    dialect: 'legacyUpToKcl3',
    props: [
      indentNodeProp.add({
        Body: delimitedIndent({ closing: '}' }),
        BlockComment: () => null,
        'Statement Property': continuedIndent({ except: /^{/ }),
      }),
      foldNodeProp.add({
        'Body ArrayExpression ObjectExpression': foldInside,
        BlockComment(tree, state) {
          const closed = state.sliceDoc(tree.to - 2, tree.to) === '*/'
          return { from: tree.from + 2, to: closed ? tree.to - 2 : tree.to }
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

const blocksKcl4 = legacyUpToKcl3.parser.configure({
  dialect: 'blocksKcl4',
  // Give this dialect a distinct top node so fragments can be matched to their parser.
  props: [
    languageDataProp.add((type) =>
      type.isTop ? legacyUpToKcl3.data : undefined
    ),
  ],
})

export const KclLanguage = legacyUpToKcl3.configure({
  wrap(inner, input, fragments, ranges) {
    const parser = usesBlocksKcl4Dialect(
      input.read(0, input.length),
      legacyUpToKcl3.parser
    )
      ? blocksKcl4
      : legacyUpToKcl3.parser
    // A version edit can change the meaning of untouched statements anywhere in the file.
    const reusable = fragments.filter(
      (fragment) => fragment.tree.type === parser.topNode
    )
    if (
      parser === legacyUpToKcl3.parser &&
      reusable.length === fragments.length
    )
      return inner
    return parser.startParse(input, reusable, ranges)
  },
})

export function kcl() {
  return new LanguageSupport(KclLanguage)
}
