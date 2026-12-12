import type { ZookeeperSnippetProvider } from '@src/lib/zookeeper/registry/exchangeSnippets'
import {
  parseComposition,
  type CatalogEntry,
  type Composition,
} from '@src/lib/assemblyInstructions/guide'
import { isArray, isRecord } from '@src/lib/utils'
import { isErr } from '@src/lib/trap'

export const assemblyGuideEntry = 'instructions/assembly.js'

const guidePromptPrefix = 'Create an interactive assembly guide for '
const catalogHeading =
  'Installed occurrences (id, center and size in CAD millimeters, Z up):'

export function assemblyGuidePrompt(assembly: string, catalog: CatalogEntry[]) {
  const example = {
    title: 'Assembly guide',
    steps: [
      {
        title: 'Install the part',
        text: 'Describe the placement and alignment.',
        scene: {
          parts: [{ part: catalog[0].id, from: [0, 0, 25] }],
          camera: [1, -2, 1],
        },
      },
    ],
  }
  return [
    guidePromptPrefix +
      JSON.stringify(assembly) +
      '. Inspect this assembly and its imports. Choose the installation order yourself, accounting for access and subassemblies. Keep each instruction short. Use only specifications supported by the project.',
    'Reply with one JSON object matching the example below. ZDS will save instructions/assembly.js and one JavaScript module per step under instructions/steps/. Return the data in your final chat response; the app handles all project writes. Leave the model untouched.',
    JSON.stringify(example),
    'Each scene independently lists all visible occurrences using the exact catalog IDs. An ID string keeps the part installed. Use {part: id, from: [x,y,z]} for each arriving part, using its real insertion axis and a relative offset in CAD millimeters. camera is the direction from target to viewer. Use section: {normal: [x,y,z], offset: mm, parts: [id]} where it reveals an internal fit. Use meaningful geometry-based values, not the example offset.',
    catalogHeading,
    JSON.stringify(catalog),
  ].join('\n\n')
}

export interface AuthoredStep {
  title: string
  text: string
  scene: Composition
}
export interface AuthoredGuide {
  title: string
  steps: AuthoredStep[]
}

function readGuideData(reply: string): unknown {
  try {
    const fenced =
      /(?:^|\n)```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```(?:\s|$)/i.exec(reply)
    return JSON.parse(fenced?.[1] ?? reply.trim())
  } catch {
    return new Error(
      'Zookeeper did not return a readable guide. Try generating it again.'
    )
  }
}

export const assemblyGuideSnippet: ZookeeperSnippetProvider = (prompt) => {
  if (
    !prompt.startsWith(guidePromptPrefix) ||
    !prompt.includes('\n\n' + catalogHeading + '\n\n')
  )
    return
  const end = prompt.indexOf('. Inspect this assembly and its imports.')
  if (end < 0) return
  let file: unknown
  try {
    file = JSON.parse(prompt.slice(guidePromptPrefix.length, end))
  } catch {
    return
  }
  if (typeof file !== 'string') return
  return {
    requestLabel: 'Generate assembly guide for ' + file,
    responseLabel: (reply) => {
      if (reply === undefined) return 'Assembly guide data'
      const data = readGuideData(reply)
      if (!isRecord(data) || !isArray(data.steps) || !data.steps.length) return
      const count = data.steps.length
      return 'Assembly guide · ' + count + (count === 1 ? ' step' : ' steps')
    },
  }
}

export function parseGuideReply(
  reply: string,
  catalog: CatalogEntry[]
): AuthoredGuide | Error {
  const data = readGuideData(reply)
  if (isErr(data)) return data
  if (
    !isRecord(data) ||
    typeof data.title !== 'string' ||
    !data.title.trim() ||
    !isArray(data.steps) ||
    !data.steps.length
  )
    return new Error('The guide needs a title and at least one step.')
  const ids = new Set(catalog.map((part) => part.id))
  const steps: AuthoredStep[] = []
  for (const [i, step] of data.steps.entries()) {
    if (
      !isRecord(step) ||
      typeof step.title !== 'string' ||
      !step.title.trim() ||
      typeof step.text !== 'string' ||
      !step.text.trim()
    )
      return new Error('Step ' + (i + 1) + ' needs a heading and instructions.')
    const scene = parseComposition(step.scene)
    if (isErr(scene)) return new Error('Step ' + (i + 1) + ': ' + scene.message)
    const missing = scene.parts.find(({ part }) => !ids.has(part))
    if (missing)
      return new Error(
        'Step ' + (i + 1) + ' references an unknown part: ' + missing.part
      )
    steps.push({ title: step.title, text: step.text, scene })
  }
  return { title: data.title, steps }
}
