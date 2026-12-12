import MarkdownIt from 'markdown-it'

const renderer = new MarkdownIt({ html: false, breaks: true, linkify: true })
const originalImage = renderer.renderer.rules.image!
function removeAttribute(token: Parameters<typeof renderer.renderer.renderToken>[0][number], name: string) {
  const index = token.attrIndex(name)
  if (index >= 0) return token.attrs?.splice(index, 1)[0]?.[1]
}

renderer.renderer.rules.image = (tokens, index, options, context, self) => {
  const token = tokens[index]
  const source = removeAttribute(token, 'src')
  if (source) token.attrSet('data-project-image', source)
  return originalImage(tokens, index, options, context, self)
}

renderer.renderer.rules.link_open = (tokens, index, options, context, self) => {
  const token = tokens[index]
  const href = token.attrGet('href') ?? ''
  if (/^https?:\/\/|^mailto:/i.test(href)) {
    token.attrSet('target', '_blank')
    token.attrSet('rel', 'noopener noreferrer')
  } else {
    removeAttribute(token, 'href')
    token.attrSet('data-project-link', href)
    token.attrSet('href', '#')
  }
  return self.renderToken(tokens, index, options)
}

export function renderMarkdown(source: string) {
  return renderer.render(source)
}
