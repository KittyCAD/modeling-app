import { commonmarkLanguage } from '@codemirror/lang-markdown'
import type { SyntaxNode } from '@lezer/common'
import { parseComposition } from '@src/lib/assemblyInstructions/guide'
import fsZds from '@src/lib/fs-zds'
import type { PageEngine } from '@src/lib/javascriptPages/engine'
import type { PageBlock } from '@src/lib/javascriptPages/script'
import type { CurrentAssembly } from '@src/lib/javascriptPages/execute'
import type { ProjectSourcesService } from '@src/lib/projectSession/next/contract'

export interface GuideSources {
  projectRoot: string
  read: (path: string, signal: AbortSignal) => Promise<Uint8Array>
  capture: ProjectSourcesService['capture']
  currentAssembly?: CurrentAssembly
}
import { getRelativePathIfContained } from '@src/lib/paths'
import { isErr } from '@src/lib/trap'

function standaloneLink(paragraph: SyntaxNode | null, source: string) {
  const link = paragraph?.getChild('Link')
  if (!link || link.from !== paragraph?.from || link.to !== paragraph.to) return
  const url = link.getChild('URL')
  if (!url) return
  const value = source.slice(url.from, url.to).replace(/^<(.*)>$/, '$1')
  let path: string
  try {
    path = decodeURIComponent(value)
  } catch {
    return
  }
  if (/^[\/]|[:\\?#\u0000-\u001f]/.test(path)) return
  return path
}

export function parseGuideIndex(source: string) {
  const root = commonmarkLanguage.parser.parse(source).topNode
  const steps: string[] = []
  const intro: string[] = []
  let assembly: string | undefined
  let end = 0
  for (let node = root.firstChild; node; node = node.nextSibling) {
    if (node.name === 'Paragraph') {
      const link = standaloneLink(node, source)
      if (!link || !/\.kcl$/i.test(link)) continue
      if (assembly) return new Error('guide.md must link to one KCL assembly.')
      assembly = link
    } else if (node.name === 'OrderedList') {
      for (const item of node.getChildren('ListItem')) {
        const path = standaloneLink(
          item.getChild('Paragraph'),
          source
        )?.replace(/^\.\//, '')
        if (
          !path ||
          !/^steps\/.+\.md$/i.test(path) ||
          /\/\/|(?:^|\/)\.{1,2}(?:\/|$)/.test(path)
        )
          return new Error(
            'guide.md needs a numbered list of links to Markdown files under steps/.'
          )
        if (steps.includes(path))
          return new Error('guide.md repeats ' + path + '.')
        steps.push(path)
      }
    } else continue
    intro.push(source.slice(end, node.from))
    end = node.to
  }
  if (!assembly || !steps.length)
    return new Error(
      'guide.md needs a standalone link to a KCL assembly and a numbered list of step links.'
    )
  intro.push(source.slice(end))
  return { assembly, steps, introduction: intro.join('\n\n').trim() }
}

export function parseStepMarkdown(
  source: string,
  file: string
): PageBlock[] | Error {
  const blocks: PageBlock[] = []
  let end = 0
  const addText = (text: string) => {
    if (text.trim()) blocks.push({ text: text.trim() })
  }
  const root = commonmarkLanguage.parser.parse(source).topNode
  for (const fence of root.getChildren('FencedCode')) {
    const info = fence.getChild('CodeInfo')
    if (!info || source.slice(info.from, info.to) !== 'zoo-scene') continue
    const code = fence.getChild('CodeText')
    if (!code || fence.getChildren('CodeMark').length !== 2)
      return new Error(file + ': expected a complete zoo-scene block.')
    let data: unknown
    try {
      data = JSON.parse(source.slice(code.from, code.to))
    } catch {
      return new Error(file + ': invalid JSON in zoo-scene.')
    }
    const scene = parseComposition(data)
    if (isErr(scene)) return new Error(file + ': ' + scene.message)
    addText(source.slice(end, fence.from))
    blocks.push({ scene })
    end = fence.to
  }
  addText(source.slice(end))
  if (!blocks.length) return new Error(file + ': empty step.')
  return blocks
}

export async function readMarkdownGuide(
  manifest: string,
  contents: string,
  sources: GuideSources,
  engine: PageEngine,
  signal: AbortSignal
) {
  const index = parseGuideIndex(contents)
  if (isErr(index)) return index
  const { assembly, steps, introduction } = index
  const folder = fsZds.dirname(manifest)
  const entry = fsZds.join(folder, assembly)
  if (getRelativePathIfContained(sources.projectRoot, entry) === undefined)
    return new Error('The guide must reference a KCL assembly in this project.')
  const read = async (path: string) =>
    new TextDecoder().decode(await sources.read(path, signal))
  const blocks: PageBlock[] = introduction ? [{ text: introduction }] : []
  for (const step of steps) {
    const text = await read(fsZds.join(folder, step))
    const stepBlocks = parseStepMarkdown(text, step)
    if (isErr(stepBlocks)) return stepBlocks
    blocks.push(...stepBlocks)
  }
  const page = { blocks }
  if (!blocks.some((block) => 'scene' in block)) return { page }
  const geometry = await engine.geometry({
    ...sources,
    src: entry,
    contents: await read(entry),
    signal,
  })
  return isErr(geometry) ? geometry : { page, geometry }
}
