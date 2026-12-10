import { useEffect, useState } from 'react'
import fsZds from '@src/lib/fs-zds'
import { useProjectMarkdownFiles } from '@src/lib/markdown/ProjectMarkdownFiles'

export function useSlideTheme(enabled = true) {
  const files = useProjectMarkdownFiles()
  const [loaded, setLoaded] = useState<{ files: typeof files; css: string }>()
  useEffect(() => {
    if (!enabled || !files) return
    let active = true
    const name = fsZds.basename(files.source).replace(/\.[^.]+$/, '')
    void files.read(encodeURIComponent(name + '.css')).then((bytes) => {
      if (active && bytes) {
        setLoaded({ files, css: scopedRules(new TextDecoder().decode(bytes)) })
      }
    })
    return () => {
      active = false
    }
  }, [enabled, files])
  return enabled && loaded?.files === files ? loaded?.css : undefined
}

function scopedRules(css: string): string {
  try {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(css)
    return serialize(sheet.cssRules)
  } catch {
    return ''
  }
}

// Keep document-wide at-rules such as @import and @font-face out of the canvas.
function serialize(rules: CSSRuleList): string {
  return Array.from(rules, (rule) => {
    if (rule instanceof CSSStyleRule) {
      const selector = rule.selectorText.replace(
        /\[src\s*[*^$|~]?=[^\]]+\]/g,
        (attribute) =>
          `:is(${attribute}, ${attribute.replace('[src', '[data-project-image')})`
      )
      return `${selector} { ${rule.style.cssText} }`
    }
    if (rule instanceof CSSMediaRule)
      return `@media ${rule.conditionText} { ${serialize(rule.cssRules)} }`
    if (rule instanceof CSSSupportsRule)
      return `@supports ${rule.conditionText} { ${serialize(rule.cssRules)} }`
    return ''
  }).join('\n')
}
