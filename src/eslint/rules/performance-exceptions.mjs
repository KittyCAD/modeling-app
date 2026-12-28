import { exceptionCategory } from './performance-policy.mjs'

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      invalid:
        'Performance exceptions need a supported functional category and a specific reason of at least 20 characters. Each comment covers only the immediately adjacent site.',
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const text = comment.value.trim()
          if (!text.startsWith('zds-performance-exception')) continue
          if (!exceptionCategory(text)) {
            context.report({ loc: comment.loc, messageId: 'invalid' })
          }
        }
      },
    }
  },
}
