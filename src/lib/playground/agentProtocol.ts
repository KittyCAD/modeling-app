import type { KclTask } from '@src/lib/playground/bridge'
import type { KeeperAppearance } from '@src/lib/playground/keeperAppearance'
import type { ToyKind } from '@src/lib/playground/toys'

// Shared with the CLI host, which runs outside the renderer and the app registry.
export const paints = {
  orange: '#ff6236',
  red: '#e4392e',
  yellow: '#ffc529',
  blue: '#217dd9',
  green: '#43b077',
  purple: '#9264dc',
  pink: '#ef6597',
  teal: '#16bdba',
}
export const toyKinds = [
  'ramp',
  'pins',
  'target',
  'hoop',
  'spring',
] as const satisfies readonly ToyKind[]
const actions = [
  'reply',
  'build',
  'buildTest',
  'test',
  'stay',
  'follow',
  'undo',
  'generate',
  'import',
  'export',
] as const
export type Decision = {
  action: (typeof actions)[number]
  say: string
  kind: ToyKind | 'none'
  paint: keyof typeof paints
  power: number
}
export type SceneSummary = {
  location: string
  following: boolean
  objects: { kind: ToyKind; color: keyof typeof paints }[]
  selected?: ToyKind
  results: { player?: string; zookeeper?: string }
  testing: boolean
  availableSpots: number
}
export type Exchange = { prompt: string; reply: string }
export type ChatSummary = {
  id: string
  title: string
  updatedAt: number
  archived: boolean
}
export type ChatTurn = Exchange & { includeInContext: boolean; turnId?: string }
export type ChatRequest = { type: 'chat' } & (
  | { action: 'list'; resume?: string | null }
  | { action: 'open'; chatId: string }
  | { action: 'append'; chatId: string; turn: ChatTurn }
  | { action: 'archive'; chatId: string; archived: boolean }
)
export type GameVersion = { version: number; summary: string }
export const referenceLimits = {
  count: 6,
  each: 3 * 1024 * 1024,
  total: 12 * 1024 * 1024,
}
export type WorldPatch = {
  base: number
  json: Record<string, unknown>
  styles?: Record<string, string>
  // Compiled replacement factories. Executable only inside the game sandbox.
  layers?: string
}
// A portal id names a single portable directory, never an arbitrary path.
export function isPortalId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    /^[a-z][a-z0-9-]{0,47}$/.test(id) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(id)
  )
}

// A project suggestion names one sibling folder, never a path or device.
export function isPortalProjectName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._()&'-]{0,127}$/u.test(value) &&
    !/[. ]$/.test(value) &&
    !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(value)
  )
}

export type PlayTools = {
  portalProjects?: Record<string, string>
  controls?: string[]
  travel?: { id: string; label: string }[]
  objects?: boolean
}
export type GameRevision = GameVersion & {
  tools?: PlayTools
  project?: { id: string; name: string; legacy?: true }
  script: string
  style: string
  history: GameVersion[]
  // A running world can opt in. The full compiled script remains the fallback.
  patch?: WorldPatch
}
// Public, transient updates for one design turn. Never part of the chat archive.
export type AgentProgress = {
  id: string
  plan?: string
  status: string
  stage?: { token: string; script: string }
}
export type StudioRequest =
  | { type: 'world' }
  | { type: 'source'; version: number }
  | {
      type: 'apply'
      id: string
      version: number
      stage?: true
      changes: Record<string, string | null>
      summary: string
      say: string
    }
  | { type: 'steer'; id: string; prompt: string }
  | {
      type: 'stageVisibility'
      id: string
      token: string
      sequence: number
      visible: boolean
    }
  | { type: 'stageResult'; id: string; token: string; error?: string }
  | { type: 'restore'; id: string; version: number; target: number }
  | {
      type: 'design'
      id: string
      version: number
      sharedKeeper?: KeeperAppearance
      prompt: string
      context: string
      history: Exchange[]
      references?: string[]
      // Opt in only when this viewport can validate and reuse a staged game.
      stage?: true
    }
export const playExampleNames = Object.freeze({
  warehouse: 'Warehouse 01',
  pinewater: 'Pinewater Lake',
})
export type PlayExample = keyof typeof playExampleNames
export function isPlayExample(value: unknown): value is PlayExample {
  return typeof value === 'string' && Object.hasOwn(playExampleNames, value)
}

export type AgentRequest =
  | { type: 'createExample'; example: PlayExample }
  | ChatRequest
  | StudioRequest
  | { type: 'destination'; path: string[]; request: AgentRequest }
  | { type: 'status' }
  | { type: 'login' | 'cancel'; id: string }
  | {
      type: 'turn'
      id: string
      prompt: string
      scene: SceneSummary
      history: Exchange[]
    }
export type WrappedRequest = {
  type: 'project'
  projectRoot: string
  request: AgentRequest | { type: 'hasWorld' }
}
export type AgentResponse =
  | { ok: true; type: 'hasWorld'; exists: boolean }
  | { ok: true; type: 'example'; path: string }
  | { ok: true; type: 'source'; files: Record<string, string> }
  | {
      ok: true
      type: 'chat'
      chats: ChatSummary[]
      warning?: string
      conversation?: { id: string; turns: ChatTurn[] }
    }
  | { ok: false; error: string }
  | { ok: true; type: 'status'; signedIn: boolean }
  | { ok: true; type: 'cancelled' }
  | { ok: true; type: 'steered' }
  | { ok: true; type: 'staged' }
  | { ok: true; type: 'turn'; decision: Decision }
  | {
      ok: true
      type: 'world'
      revision?: GameRevision
      say: string
      command?: string
      cad?: KclTask
    }

export function restoreTarget(prompt: string, version: number) {
  const match =
    /^(?:please\s+)?(?:roll\s*back|revert|restore|go back|undo)(?:\s+(?:the )?(?:last|previous)(?: (?:edit|change|version|revision))?|(?:\s+to)?\s+v(?:ersion)?\s*(\d+))?[. !]*$/i.exec(
      prompt.trim()
    )
  return match ? (match[1] ? Number(match[1]) : version - 1) : undefined
}

const properties = {
  action: { type: 'string', enum: actions },
  say: { type: 'string' },
  kind: { type: 'string', enum: [...toyKinds, 'none'] },
  paint: { type: 'string', enum: Object.keys(paints) },
  power: { type: 'integer', minimum: 65, maximum: 125 },
}
export const decisionSchema = {
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
}
export function isDecision(input: unknown): input is Decision {
  if (!input || typeof input !== 'object') return false
  const d = input as Partial<Decision>
  return (
    Object.keys(input).length === decisionSchema.required.length &&
    !!d.action &&
    actions.includes(d.action) &&
    typeof d.say === 'string' &&
    !!d.say.trim() &&
    d.say.length <= 600 &&
    !!d.kind &&
    properties.kind.enum.includes(d.kind) &&
    (d.kind !== 'none' || (d.action !== 'build' && d.action !== 'buildTest')) &&
    typeof d.paint === 'string' &&
    Object.hasOwn(paints, d.paint) &&
    typeof d.power === 'number' &&
    Number.isInteger(d.power) &&
    d.power >= 65 &&
    d.power <= 125
  )
}

// The embedded CAD workspace accepts typed actions only.
export function routeDecision(
  d: Decision
):
  | { type: 'local'; command: string }
  | { type: 'cad'; task: KclTask }
  | { type: 'reply' } {
  switch (d.action) {
    case 'generate':
    case 'import':
    case 'export':
      return { type: 'cad', task: d.action }
    case 'reply':
      return { type: 'reply' }
    case 'build':
    case 'buildTest':
      return {
        type: 'local',
        command:
          'build ' +
          d.paint +
          ' ' +
          d.kind +
          (d.action === 'buildTest' ? ' and test at ' + d.power + '%' : ''),
      }
    case 'test':
      return {
        type: 'local',
        command:
          'test ' +
          (d.kind === 'none' ? 'it' : d.kind) +
          ' at ' +
          d.power +
          '%',
      }
    case 'stay':
    case 'follow':
    case 'undo':
      return { type: 'local', command: d.action }
  }
}
