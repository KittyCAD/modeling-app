import raw from '@src/lib/docs/pages.jsonl?raw'

type Article = {
  path: string
  title: string
  body: string
  excerpt: string
  keywords: string
}

export const topics = [
  {
    name: 'Zoo Design Studio',
    path: '/docs/zoo-design-studio',
    description: 'Getting started, sketching, modeling and Zookeeper',
  },
  {
    name: 'KCL language',
    path: '/docs/kcl',
    description: 'Syntax, examples and language reference',
  },
  {
    name: 'KCL standard library',
    path: '/docs/kcl-std',
    description: 'Functions, modules, types and constants',
  },
  {
    name: 'API reference',
    path: '/docs/developer-tools/api',
    description: 'Endpoints, parameters and operations',
  },
  {
    name: 'CLI manual',
    path: '/docs/developer-tools/cli',
    description: 'Zoo commands and flags',
  },
  {
    name: 'Glossary',
    path: '/docs/glossary',
    description: 'Engineering and CAD terminology',
  },
  {
    name: 'FAQs',
    path: '/docs/faq',
    description: 'Answers about Zoo products, accounts and manufacturing',
  },
  {
    name: 'Developer tools',
    path: '/docs/developer-tools',
    description: 'Integrations, tutorials and enterprise setup',
  },
]

function topicFor(path: string) {
  if (path.startsWith('/docs/faq#')) return 'FAQs'
  if (path.startsWith('/docs/kcl-lang')) return 'KCL language'
  return (
    topics.find(
      (topic) => path === topic.path || path.startsWith(topic.path + '/')
    )?.name ?? 'Developer tools'
  )
}

function plainText(markdown: string) {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/[#*_~|`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export const pages = raw
  .trimEnd()
  .split('\n')
  .map((line) => {
    const article: Article = JSON.parse(line)
    return { ...article, topic: topicFor(article.path) }
  })
export type Page = (typeof pages)[number]
export const byPath = new Map(pages.map((page) => [page.path, page]))

// This module is lazy. Index once and share the text across all placements and client calls.
const index = pages.map((page) => {
  const text = plainText(page.body)
  return {
    page,
    title: page.title.toLowerCase(),
    context: [page.topic, page.keywords, page.excerpt].join(' ').toLowerCase(),
    text,
    lower: text.toLowerCase(),
  }
})

const stopWords = new Set('a an the how to do i can in with is what'.split(' '))

export function searchDocs(query: string) {
  const phrase = query.toLowerCase().trim().replace(/\s+/g, ' ')
  if (!phrase) return []
  const words = phrase.split(/(?:\s+|::|[?,!]+)/).filter(Boolean)
  const keywords = words.filter((word) => !stopWords.has(word))
  const terms = [...new Set(keywords.length ? keywords : words)]
  if (!terms.length) return []
  return index
    .flatMap(({ page, title, context, text, lower }) => {
      let score =
        title === phrase
          ? 100
          : title.startsWith(phrase)
            ? 50
            : title.includes(phrase)
              ? 35
              : 0
      let match = lower.indexOf(phrase)
      if (match >= 0) score += 5
      for (const term of terms) {
        if (title.includes(term)) score += 12
        else if (context.includes(term)) score += 4
        else {
          const at = lower.indexOf(term)
          if (at < 0) return []
          if (match < 0) match = at
        }
      }
      // Prefer the introduction for title matches. For body hits, start at a nearby sentence.
      const at = title.includes(phrase) ? 0 : match
      const sentence = text.lastIndexOf('. ', at)
      const start =
        at < 320
          ? 0
          : sentence > at - 220
            ? sentence + 2
            : text.lastIndexOf(' ', at - 100) + 1
      const excerpt =
        match < 0
          ? page.excerpt.slice(0, 480)
          : (start && start !== sentence + 2 ? '…' : '') +
            text.slice(start, start + 480).trim() +
            (text.length > start + 480 ? '…' : '')
      return [
        {
          path: page.path,
          title: page.title,
          topic: page.topic,
          excerpt,
          score,
        },
      ]
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.title.length - b.title.length ||
        a.path.localeCompare(b.path)
    )
}
