import type { KclTask } from './bridge'
import type { ToyKind } from './toys'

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
export type GameVersion = { version: number; summary: string }
export type GameRevision = GameVersion & {
  script: string
  style: string
  history: GameVersion[]
}
export type StudioRequest =
  | { type: 'world' }
  | { type: 'restore'; id: string; version: number; target: number }
  | {
      type: 'design'
      id: string
      version: number
      prompt: string
      context: string
      history: Exchange[]
    }
export type AgentRequest =
  | StudioRequest
  | { type: 'status' }
  | { type: 'login' | 'cancel'; id: string }
  | {
      type: 'turn'
      id: string
      prompt: string
      scene: SceneSummary
      history: Exchange[]
    }
export type AgentResponse =
  | { ok: false; error: string }
  | { ok: true; type: 'status'; signedIn: boolean }
  | { ok: true; type: 'cancelled' }
  | { ok: true; type: 'turn'; decision: Decision }
  | {
      ok: true
      type: 'world'
      revision?: GameRevision
      say: string
      command?: string
      cad?: KclTask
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
