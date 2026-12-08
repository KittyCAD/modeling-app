import { stringify } from 'smol-toml'
import {
  findPluginHeader,
  parsePluginManifest,
  type PluginManifest,
} from '@src/lib/communityPlugins/source'
import { isErr } from '@src/lib/trap'
import { isArray, isRecord } from '@src/lib/utils'

export type BuilderBlock =
  | {
      kind: 'command'
      id: string
      title: string
      message: string
      settingId?: string
    }
  | { kind: 'setting'; id: string; title: string; default: string }

type SourceEdit = { from: number; to: number; insert: string }

const blocksStart = '// @zds-builder blocks\n'
const blocksEnd = '\n// @zds-builder end blocks'
const blockId = /^[a-z][a-z0-9-]{0,63}$/

function manifestText(manifest: PluginManifest) {
  const text = stringify({
    id: manifest.id,
    name: manifest.name,
    description: manifest.description ?? '',
    api_version: manifest.apiVersion,
    permissions: [...manifest.permissions],
  })
  const header = `/* @zds-plugin\n${text.trimEnd()}\n*/`
  const parsed = parsePluginManifest(header)
  if (text.includes('*/'))
    return new Error(
      'Plugin metadata cannot contain a closing comment marker (*/).'
    )
  return isErr(parsed) ? parsed : header
}

/** Metadata edits replace the manifest while leaving the activation source intact. */
export function editBuilderManifest(
  source: string,
  manifest: PluginManifest
): SourceEdit | Error {
  const header = findPluginHeader(source)
  if (!header) return new Error('Add a plugin manifest in Code first.')
  const replacement = manifestText(manifest)
  if (isErr(replacement)) return replacement
  const from = header[0].indexOf('/*')
  return { from, to: header[0].length, insert: replacement }
}

const blockType =
  "{ kind: 'setting'; id: string; title: string; default: string } | { kind: 'command'; id: string; title: string; message: string; settingId?: string }"

export function createBuilderSource(path: string | undefined): string {
  const ts = !path?.toLowerCase().endsWith('.js')
  return `/* @zds-plugin
id = "my-plugin"
name = "My plugin"
description = ""
api_version = 1
permissions = []
*/
${ts ? "import type { Activate } from '@zoo/zds-plugin'\n\n" : ''}${ts ? `type Block = ${blockType}` : `/** @typedef {${blockType}} Block */`}

${blocksStart}${ts ? 'const blocks: readonly Block[] = ' : '/** @type {readonly Block[]} */\nconst blocks = '}[]${blocksEnd}

${ts ? '' : "/** @type {import('@zoo/zds-plugin').Activate} */\n"}const activate${ts ? ': Activate' : ''} = (zds) => {
  const settings = blocks.filter((block) => block.kind === 'setting')
  if (settings.length) {
    zds.contribute('settings', {
      fields: Object.fromEntries(settings.map((block) => [
        block.id,
        { title: block.title, type: 'string'${ts ? ' as const' : ''}, default: block.default },
      ])),
    })
  }
  for (const block of blocks) {
    if (block.kind !== 'command') continue
    zds.contribute('command', {
      id: block.id,
      title: block.title,
      run: () => zds.ui.notify(
        block.settingId ? zds.settings.getString(block.settingId) : block.message
      ),
    })
  }
}

export default activate
`
}

function readBlock(value: unknown): BuilderBlock | Error {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !blockId.test(value.id) ||
    typeof value.title !== 'string' ||
    !value.title.trim() ||
    value.title.length > 120
  )
    return new Error(
      'Blocks need a lowercase ID and a title of at most 120 characters.'
    )
  const { id, title } = value
  if (
    value.kind === 'setting' &&
    typeof value.default === 'string' &&
    value.default.length <= 1000 &&
    Object.keys(value).every((key) =>
      ['kind', 'id', 'title', 'default'].includes(key)
    )
  )
    return { kind: 'setting', id, title, default: value.default }
  if (
    value.kind === 'command' &&
    typeof value.message === 'string' &&
    value.message.length <= 1000 &&
    (value.settingId === undefined || typeof value.settingId === 'string') &&
    Object.keys(value).every((key) =>
      ['kind', 'id', 'title', 'message', 'settingId'].includes(key)
    )
  )
    return {
      kind: 'command',
      id,
      title,
      message: value.message,
      ...(value.settingId === undefined ? {} : { settingId: value.settingId }),
    }
  return new Error(
    'Use Code to edit blocks outside the Builder’s supported fields.'
  )
}

function parseBlocks(value: unknown): readonly BuilderBlock[] | Error {
  if (!isArray(value) || value.length > 32)
    return new Error('Builder supports up to 32 blocks.')
  const blocks: BuilderBlock[] = []
  for (const item of value) {
    const block = readBlock(item)
    if (isErr(block)) return block
    if (
      blocks.some((other) => other.kind === block.kind && other.id === block.id)
    )
      return new Error(`A ${block.kind} already uses the ID “${block.id}”.`)
    blocks.push(block)
  }
  const commands = blocks.filter((block) => block.kind === 'command')
  const settingIds = new Set(
    blocks.filter((block) => block.kind === 'setting').map(({ id }) => id)
  )
  if (commands.length + Number(settingIds.size > 0) > 32)
    return new Error('A plugin may register up to 32 contributions.')
  if (
    commands.some(
      (block) => block.settingId && !settingIds.has(block.settingId)
    )
  )
    return new Error(
      'A command uses this setting. Change the command’s message before removing or renaming the setting.'
    )
  return blocks
}

/** Only the marked data literal is editable. Source outside this range may be handwritten. */
export function readBuilderBlocks(
  source: string
):
  | { blocks: readonly BuilderBlock[]; from: number; to: number }
  | Error
  | undefined {
  const start = source.indexOf(blocksStart)
  if (start === -1) return undefined
  const end = source.indexOf(blocksEnd, start + blocksStart.length)
  if (end < 0 || source.indexOf(blocksStart, start + blocksStart.length) !== -1)
    return new Error('The Builder block markers are incomplete or duplicated.')
  const declaration = source.slice(start + blocksStart.length, end)
  const prefix =
    /^(?:\/\*\* @type \{readonly Block\[\]\} \*\/\n)?const blocks(?:: readonly Block\[\])? = /.exec(
      declaration
    )
  if (!prefix) return new Error('Use Code to edit this block declaration.')
  const from = start + blocksStart.length + prefix[0].length
  try {
    const blocks = parseBlocks(JSON.parse(source.slice(from, end)))
    return isErr(blocks) ? blocks : { blocks, from, to: end }
  } catch {
    return new Error(
      'Builder blocks must be a JSON array. Fix the block data in Code to edit it here.'
    )
  }
}

export function editBuilderBlocks(
  source: string,
  next: readonly BuilderBlock[]
): SourceEdit | Error {
  const current = readBuilderBlocks(source)
  if (!current) return new Error('This file has no Builder block declaration.')
  if (isErr(current)) return current
  const checked = parseBlocks(next)
  if (isErr(checked)) return checked
  return {
    from: current.from,
    to: current.to,
    insert: JSON.stringify(checked, null, 2),
  }
}
