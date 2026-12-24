import { uuidv4 } from '@src/lib/utils'
import { MAX_IMPLICIT_BODIES } from '@src/lib/engineConnection/implicitLimits'

const VERSION = 1
const MAX_FIELD_BYTES = 512 * 1024
const MAX_FIELD_ENVELOPE_CHARS = 1024 * 1024
const MAX_SELECTION_BYTES = 4 * 1024 * 1024
const MAX_SELECTION_ENVELOPE_CHARS =
  Math.ceil(MAX_SELECTION_BYTES / 3) * 4 + 1024 + MAX_IMPLICIT_BODIES * 40
const NEGOTIATION_TIMEOUT_MS = 1_500
const SNAPSHOT_TIMEOUT_MS = 10_000

const FAILURE_REASONS = [
  'unsupported',
  'unrenderable',
  'empty_scene',
  'failed',
  'stale',
  'protocol',
  'retired',
] as const

type FailureReason = (typeof FAILURE_REASONS)[number]
export type ImplicitEvaluation = 'succeeded_and_drained' | 'failed'

interface SnapshotIdentity {
  request_id: string
  execution_token: string
  version: typeof VERSION
}

export type ImplicitSnapshotOutcome = SnapshotIdentity &
  (
    | {
        type: 'implicit_snapshot_result'
        bytes: number
        field: string
        native_solids: number
      }
    | {
        type: 'implicit_snapshot_error'
        reason: FailureReason
        failed_command_id?: string
      }
  )

interface PendingSnapshot extends SnapshotIdentity {
  evaluation: ImplicitEvaluation
  timeout: ReturnType<typeof setTimeout>
  resolve: (result: ImplicitSnapshotOutcome) => void
}

export interface ImplicitSelectionGlb {
  omittedBodyIds?: string[]
  decode: () => Uint8Array<ArrayBuffer> | null
  buildMs: number
}

type Vector = [number, number, number]

export interface ImplicitAnnularCaps {
  body_id: string
  inner_radius_mm: number
  outer_radius_mm: number
  caps: [
    { face_id: string; center_mm: Vector; outward: Vector },
    { face_id: string; center_mm: Vector; outward: Vector },
  ]
}

export type ImplicitSelectionResult =
  | ImplicitSelectionGlb
  | { unsupported: true; annularCaps?: ImplicitAnnularCaps[] }

function parseAnnularCaps(value: unknown): ImplicitAnnularCaps[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > 128) return
  const isRecord = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null
  const positive = (v: unknown): v is number =>
    typeof v === 'number' && Number.isFinite(v) && v > 0
  const vector = (v: unknown): v is Vector =>
    Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
  const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const cap = (v: unknown): v is ImplicitAnnularCaps['caps'][0] =>
    isRecord(v) &&
    typeof v.face_id === 'string' &&
    v.face_id.length > 0 &&
    vector(v.center_mm) &&
    vector(v.outward) &&
    Math.abs(dot(v.outward, v.outward) - 1) < 1e-6
  const bodies = new Set<string>()
  const faces = new Set<string>()
  const parsed: ImplicitAnnularCaps[] = []
  for (const row of value) {
    if (!isRecord(row)) return
    const { body_id, inner_radius_mm, outer_radius_mm, caps } = row
    if (
      typeof body_id !== 'string' ||
      !body_id ||
      bodies.has(body_id) ||
      !positive(inner_radius_mm) ||
      !positive(outer_radius_mm) ||
      inner_radius_mm >= outer_radius_mm ||
      !Array.isArray(caps) ||
      caps.length !== 2
    )
      return
    const [a, b] = caps
    if (
      !cap(a) ||
      !cap(b) ||
      a.face_id === b.face_id ||
      faces.has(a.face_id) ||
      faces.has(b.face_id) ||
      Math.abs(dot(a.outward, b.outward) + 1) >= 1e-6
    )
      return
    const [x, y, z] = a.center_mm
    const axis: Vector = [
      x - b.center_mm[0],
      y - b.center_mm[1],
      z - b.center_mm[2],
    ]
    const length = Math.hypot(...axis)
    if (
      !positive(length) ||
      Math.abs(dot(axis, a.outward) / length - 1) >= 1e-6
    )
      return
    bodies.add(body_id)
    faces.add(a.face_id)
    faces.add(b.face_id)
    parsed.push({ body_id, inner_radius_mm, outer_radius_mm, caps: [a, b] })
  }
  return parsed
}

interface PendingSelection extends SnapshotIdentity {
  promise: Promise<ImplicitSelectionResult | null>
  timeout: ReturnType<typeof setTimeout>
  resolve: (result: ImplicitSelectionResult | null) => void
}

/** Private, versioned extension. One instance owns one opted-in socket. */
export class ImplicitFieldTransport {
  private readonly ready = Promise.withResolvers<boolean>()
  private acknowledged = false
  private closed = false
  private executionToken: string | undefined
  private pending: PendingSnapshot | undefined
  private selectionSupported = false
  private selectionToken: string | undefined
  private selection: PendingSelection | undefined

  constructor(
    private readonly send: (wire: string) => void,
    private readonly protocolError: () => void
  ) {}

  get enabled() {
    return this.acknowledged && !this.closed
  }

  async waitForReady() {
    if (this.closed) {
      return false
    }
    if (this.acknowledged) {
      return true
    }
    const result = Promise.withResolvers<boolean>()
    const timeout = setTimeout(() => {
      this.close()
      result.resolve(false)
    }, NEGOTIATION_TIMEOUT_MS)
    try {
      return await Promise.race([this.ready.promise, result.promise])
    } finally {
      clearTimeout(timeout)
    }
  }

  begin(executionToken: string) {
    this.invalidate()
    this.executionToken = executionToken
  }

  invalidate() {
    this.executionToken = undefined
    this.selectionToken = undefined
    this.finishSelection(null)
    this.finishError('stale')
  }

  close() {
    this.closed = true
    this.executionToken = undefined
    this.selectionToken = undefined
    this.finishSelection(null)
    this.ready.resolve(false)
    this.finishError('retired')
  }

  async pull(
    evaluation: ImplicitEvaluation
  ): Promise<ImplicitSnapshotOutcome | undefined> {
    const execution_token = this.executionToken
    if (!this.enabled || !execution_token) {
      return undefined
    }
    if (this.pending) {
      return this.failure(this.pending, 'protocol')
    }

    const request: SnapshotIdentity = {
      request_id: uuidv4(),
      execution_token,
      version: VERSION,
    }
    const { promise, resolve } =
      Promise.withResolvers<ImplicitSnapshotOutcome>()
    this.pending = {
      ...request,
      resolve,
      evaluation,
      timeout: setTimeout(() => this.failProtocol(), SNAPSHOT_TIMEOUT_MS),
    }
    try {
      this.send(
        JSON.stringify({
          type: 'implicit_snapshot',
          request_id: request.request_id,
          execution_token,
          evaluation,
        })
      )
    } catch {
      this.finishError('retired')
    }
    return promise
  }

  async pullSelection(execution_token: string) {
    if (
      !this.enabled ||
      !this.selectionSupported ||
      execution_token !== this.selectionToken
    )
      return null
    if (this.selection) return this.selection.promise
    const { promise, resolve } =
      Promise.withResolvers<ImplicitSelectionResult | null>()
    const request_id = uuidv4()
    this.selection = {
      promise,
      request_id,
      execution_token,
      version: VERSION,
      resolve,
      timeout: setTimeout(
        () => this.finishSelection(null),
        SNAPSHOT_TIMEOUT_MS
      ),
    }
    try {
      this.send(
        JSON.stringify({
          type: 'implicit_selection_glb',
          request_id,
          execution_token,
        })
      )
    } catch {
      this.finishSelection(null)
    }
    return promise
  }

  private finishSelection(result: ImplicitSelectionResult | null) {
    const pending = this.selection
    if (!pending) return
    this.selection = undefined
    clearTimeout(pending.timeout)
    pending.resolve(result)
  }

  private receiveSelection(message: Record<string, unknown>) {
    const pending = this.selection
    if (!pending || message.request_id !== pending.request_id) return
    if (
      message.type === 'implicit_selection_glb_error' &&
      message.version === VERSION &&
      message.execution_token === pending.execution_token &&
      pending.execution_token === this.selectionToken &&
      message.reason === 'unsupported'
    ) {
      const annularCaps = parseAnnularCaps(message.annular_caps)
      this.finishSelection(
        annularCaps ? { unsupported: true, annularCaps } : { unsupported: true }
      )
      return
    }
    if (
      message.type !== 'implicit_selection_glb_result' ||
      message.version !== VERSION ||
      message.execution_token !== pending.execution_token ||
      pending.execution_token !== this.selectionToken ||
      message.native_solids !== 0 ||
      typeof message.bytes !== 'number' ||
      !Number.isSafeInteger(message.bytes) ||
      message.bytes <= 0 ||
      message.bytes > MAX_SELECTION_BYTES ||
      typeof message.glb !== 'string' ||
      message.glb.length !== Math.ceil(message.bytes / 3) * 4 ||
      typeof message.build_ms !== 'number' ||
      !Number.isFinite(message.build_ms) ||
      message.build_ms < 0
    ) {
      this.finishSelection(null)
      return
    }
    const omitted = message.omitted_body_ids ?? []
    if (
      !Array.isArray(omitted) ||
      omitted.length > MAX_IMPLICIT_BODIES ||
      !omitted.every((id) => typeof id === 'string' && id.length === 36)
    ) {
      this.finishSelection(null)
      return
    }
    const { glb, bytes: byteLength, build_ms: buildMs } = message
    this.finishSelection({
      buildMs,
      omittedBodyIds: omitted,
      decode: () => {
        try {
          const binary = atob(glb)
          if (binary.length !== byteLength) return null
          const bytes = new Uint8Array(binary.length)
          for (let i = 0; i < binary.length; i++)
            bytes[i] = binary.charCodeAt(i)
          return bytes
        } catch {
          return null
        }
      },
    })
  }

  /** Returns whether this is consumed by the private extension. */
  receive(data: unknown): boolean {
    if (typeof data !== 'string') {
      // Guarded modeling and field replies are JSON. The native binary
      // preview/export decoder must never process bytes from this socket.
      this.failProtocol()
      return true
    }
    if (
      data.length > MAX_SELECTION_ENVELOPE_CHARS ||
      (data.length > MAX_FIELD_ENVELOPE_CHARS &&
        !/"type"\s*:\s*"implicit_selection_glb_result"/.test(data))
    ) {
      this.failProtocol()
      return true
    }
    if (!/"type"\s*:\s*"implicit_/.test(data)) {
      return false
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(data)
    } catch {
      this.failProtocol()
      return true
    }
    if (typeof parsed !== 'object' || parsed === null) {
      this.failProtocol()
      return true
    }
    const message = parsed as Record<string, unknown>
    if (
      typeof message.type !== 'string' ||
      !message.type.startsWith('implicit_')
    ) {
      return false
    }

    if (message.type === 'implicit_field_ready') {
      if (message.version === VERSION && !this.closed) {
        this.acknowledged = true
        this.selectionSupported = message.selection_glb === true
        this.ready.resolve(true)
      } else {
        this.failProtocol()
      }
      return true
    }

    if (
      message.type === 'implicit_selection_glb_result' ||
      message.type === 'implicit_selection_glb_error'
    ) {
      this.receiveSelection(message)
      return true
    }

    const pending = this.pending
    // Timed-out and superseded requests can still receive an ordered reply.
    if (!pending || message.request_id !== pending.request_id) {
      return true
    }
    if (
      message.version !== VERSION ||
      message.execution_token !== pending.execution_token ||
      pending.execution_token !== this.executionToken
    ) {
      this.failProtocol()
      return true
    }

    if (message.type === 'implicit_snapshot_error') {
      const reason = FAILURE_REASONS.find((reason) => message.reason === reason)
      if (reason) {
        this.finish({
          ...this.failure(pending, reason),
          failed_command_id:
            typeof message.failed_command_id === 'string'
              ? message.failed_command_id
              : undefined,
        })
        return true
      }
    }

    if (
      message.type === 'implicit_snapshot_result' &&
      pending.evaluation === 'succeeded_and_drained' &&
      message.native_solids === 0 &&
      typeof message.bytes === 'number' &&
      Number.isSafeInteger(message.bytes) &&
      message.bytes > 0 &&
      message.bytes <= MAX_FIELD_BYTES &&
      typeof message.field === 'string' &&
      message.field.length <= MAX_FIELD_BYTES &&
      new TextEncoder().encode(message.field).byteLength === message.bytes
    ) {
      this.selectionToken = pending.execution_token
      this.finish({
        type: 'implicit_snapshot_result',
        request_id: pending.request_id,
        execution_token: pending.execution_token,
        version: VERSION,
        bytes: message.bytes,
        field: message.field,
        native_solids: message.native_solids,
      })
      return true
    }

    this.failProtocol()
    return true
  }

  private failure(
    request: SnapshotIdentity,
    reason: FailureReason
  ): ImplicitSnapshotOutcome & { type: 'implicit_snapshot_error' } {
    return {
      type: 'implicit_snapshot_error',
      request_id: request.request_id,
      execution_token: request.execution_token,
      version: VERSION,
      reason,
    }
  }

  private finishError(reason: FailureReason) {
    if (this.pending) {
      this.finish(this.failure(this.pending, reason))
    }
  }

  private failProtocol() {
    this.selectionToken = undefined
    this.finishSelection(null)
    this.finishError('protocol')
    if (this.enabled) {
      this.protocolError()
    } else {
      this.close()
    }
  }

  private finish(result: ImplicitSnapshotOutcome) {
    const pending = this.pending
    if (!pending) {
      return
    }
    clearTimeout(pending.timeout)
    this.pending = undefined
    this.executionToken = undefined
    pending.resolve(result)
  }
}
