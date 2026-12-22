import { ImplicitFieldTransport } from '@src/lib/engineConnection/implicitTransport'
import { afterEach, expect, it, vi } from 'vitest'

function transport() {
  const sent: Record<string, unknown>[] = []
  const protocolError = vi.fn()
  const field = new ImplicitFieldTransport(
    (wire) => sent.push(JSON.parse(wire)),
    protocolError
  )
  return { field, protocolError, sent }
}

const ready = JSON.stringify({ type: 'implicit_field_ready', version: 1 })

function result(request: Record<string, unknown>, field = '{"body":"ø"}') {
  return {
    ...request,
    type: 'implicit_snapshot_result',
    version: 1,
    native_solids: 0,
    bytes: new TextEncoder().encode(field).byteLength,
    field,
  }
}

afterEach(() => vi.useRealTimers())

it('waits for an affirmative version and consumes a matching token once', async () => {
  const { field, protocolError, sent } = transport()
  expect(field.enabled).toBe(false)
  expect(await field.pull('succeeded_and_drained')).toBeUndefined()
  const readiness = field.waitForReady()
  expect(field.receive(ready)).toBe(true)
  expect(await readiness).toBe(true)

  field.begin('begin')
  const snapshot = field.pull('succeeded_and_drained')
  expect(sent).toEqual([
    {
      type: 'implicit_snapshot',
      request_id: expect.any(String),
      execution_token: 'begin',
      evaluation: 'succeeded_and_drained',
    },
  ])
  field.receive(JSON.stringify(result(sent[0])))
  expect(await snapshot).toMatchObject({
    type: 'implicit_snapshot_result',
    execution_token: 'begin',
    field: '{"body":"ø"}',
    native_solids: 0,
  })
  expect(await field.pull('succeeded_and_drained')).toBeUndefined()
  expect(protocolError).not.toHaveBeenCalled()
})

it('retains an unsupported command ID from failed evaluation without a field', async () => {
  const { field, sent } = transport()
  field.receive(ready)
  field.begin('begin')
  const snapshot = field.pull('failed')
  const request = sent[0]
  field.receive(
    JSON.stringify({
      ...request,
      type: 'implicit_snapshot_error',
      reason: 'unsupported',
      failed_command_id: 'unsupported-member',
      version: 1,
    })
  )
  expect(await snapshot).toMatchObject({
    reason: 'unsupported',
    failed_command_id: 'unsupported-member',
    execution_token: 'begin',
  })
})

it('rejects a field response to a failed evaluation', async () => {
  const { field, protocolError, sent } = transport()
  field.receive(ready)
  field.begin('begin')
  const snapshot = field.pull('failed')
  field.receive(JSON.stringify(result(sent[0])))
  expect(await snapshot).toMatchObject({ reason: 'protocol' })
  expect(protocolError).toHaveBeenCalledOnce()
})

it('drops obsolete replies after invalidating the active execution', async () => {
  const { field, protocolError, sent } = transport()
  field.receive(ready)
  field.begin('old')
  const old = field.pull('succeeded_and_drained')
  field.invalidate()
  expect(await old).toMatchObject({ reason: 'stale' })
  field.begin('new')
  const current = field.pull('succeeded_and_drained')
  field.receive(JSON.stringify(result(sent[0])))
  field.receive(JSON.stringify(result(sent[1])))
  expect(await current).toMatchObject({
    type: 'implicit_snapshot_result',
    execution_token: 'new',
  })
  expect(protocolError).not.toHaveBeenCalled()
})

it.each([
  { execution_token: 'different-attempt' },
  { bytes: 1 },
  { native_solids: 1 },
])(
  'rejects a corrupt reply before exposing its field (%o)',
  async (corruption) => {
    const { field, protocolError, sent } = transport()
    field.receive(ready)
    field.begin('begin')
    const snapshot = field.pull('succeeded_and_drained')
    field.receive(JSON.stringify({ ...result(sent[0]), ...corruption }))
    expect(await snapshot).toMatchObject({ reason: 'protocol' })
    expect(protocolError).toHaveBeenCalledOnce()
  }
)

it('admits exact optional cap metadata and keeps body picks for a malformed packet', async () => {
  const { field, sent } = transport()
  field.receive(JSON.stringify({ ...JSON.parse(ready), selection_glb: true }))
  field.begin('current')
  const snapshot = field.pull('succeeded_and_drained')
  field.receive(JSON.stringify(result(sent[0])))
  await snapshot
  const disc = {
    body_id: 'disc',
    inner_radius_mm: 3,
    outer_radius_mm: 6,
    caps: [
      { face_id: 'start', center_mm: [0, 0, 0], outward: [0, 0, -1] },
      { face_id: 'end', center_mm: [0, 0, 2], outward: [0, 0, 1] },
    ],
  }
  for (const [packet, expected] of [
    [[disc], { unsupported: true, annularCaps: [disc] }],
    [[disc, disc], { unsupported: true }],
  ]) {
    const selection = field.pullSelection('current')
    field.receive(
      JSON.stringify({
        ...sent.at(-1),
        version: 1,
        type: 'implicit_selection_glb_error',
        reason: 'unsupported',
        annular_caps: packet,
      })
    )
    expect(await selection).toEqual(expected)
  }
})

it('retires outstanding replies when the socket closes', async () => {
  const { field } = transport()
  field.receive(ready)
  field.begin('begin')
  const snapshot = field.pull('succeeded_and_drained')
  field.close()
  expect(await snapshot).toMatchObject({ reason: 'retired' })
  expect(field.enabled).toBe(false)
})

it.each([new ArrayBuffer(1), ' '.repeat(1024 * 1024 + 1)])(
  'rejects binary or oversized data on the guarded socket',
  async (invalidEnvelope) => {
    const { field, protocolError } = transport()
    field.receive(ready)
    field.begin('begin')
    const snapshot = field.pull('succeeded_and_drained')
    expect(field.receive(invalidEnvelope)).toBe(true)
    expect(await snapshot).toMatchObject({ reason: 'protocol' })
    expect(protocolError).toHaveBeenCalledOnce()
  }
)

it('never enables a late hello after the negotiation deadline', async () => {
  vi.useFakeTimers()
  const { field } = transport()
  const readyOutcome = field.waitForReady()
  await vi.advanceTimersByTimeAsync(1500)
  expect(await readyOutcome).toBe(false)
  field.receive(ready)
  expect(field.enabled).toBe(false)
})

it('loads selection only after field success and discards an obsolete GLB', async () => {
  const { field, protocolError, sent } = transport()
  field.receive(JSON.stringify({ ...JSON.parse(ready), selection_glb: true }))
  field.begin('first')
  expect(await field.pullSelection('first')).toBeNull()
  const snapshot = field.pull('succeeded_and_drained')
  field.receive(JSON.stringify(result(sent[0])))
  await snapshot
  const stale = field.pullSelection('first')
  const glb = (request: Record<string, unknown>) =>
    JSON.stringify({
      ...request,
      type: 'implicit_selection_glb_result',
      version: 1,
      bytes: 4,
      glb: 'Z2xURg==',
      omitted_body_ids: ['00000000-0000-0000-0000-000000000001'],
      build_ms: 1,
      native_solids: 0,
    })
  field.begin('second')
  expect(await stale).toBeNull()

  const next = field.pull('succeeded_and_drained')
  field.receive(JSON.stringify(result(sent[2])))
  await next
  const current = field.pullSelection('second')
  field.receive(glb(sent[1]))
  field.receive(glb(sent[3]))
  const response = await current
  expect(response).toMatchObject({
    buildMs: 1,
    omittedBodyIds: ['00000000-0000-0000-0000-000000000001'],
  })
  expect(response && 'decode' in response && response.decode()).toEqual(
    Uint8Array.of(103, 108, 84, 70)
  )
  expect(protocolError).not.toHaveBeenCalled()
})

it('drops a retired large-scene selector and admits the current partial GLB with 960 omissions', async () => {
  const { field, protocolError, sent } = transport()
  field.receive(JSON.stringify({ ...JSON.parse(ready), selection_glb: true }))
  const fieldPayload = '{"version":2,"revision":1}' + ' '.repeat(480 * 1024)
  const omittedBodyIds = Array.from(
    { length: 960 },
    (_, i) => `00000000-0000-0000-0000-${i.toString(16).padStart(12, '0')}`
  )
  const byteLength = 4 * 1024 * 1024
  const glb = btoa('glTF' + '\0'.repeat(byteLength - 4))
  const selectionResult = (
    request: Record<string, unknown>,
    omitted: string[] = omittedBodyIds
  ) =>
    JSON.stringify({
      ...request,
      type: 'implicit_selection_glb_result',
      version: 1,
      bytes: byteLength,
      glb,
      omitted_body_ids: omitted,
      build_ms: 2,
      native_solids: 0,
    })

  field.begin('old')
  const oldField = field.pull('succeeded_and_drained')
  field.receive(JSON.stringify(result(sent[0], fieldPayload)))
  expect(await oldField).toMatchObject({ execution_token: 'old' })
  const oldSelection = field.pullSelection('old')
  field.invalidate()
  expect(await oldSelection).toBeNull()

  field.begin('current')
  const currentField = field.pull('succeeded_and_drained')
  field.receive(JSON.stringify(result(sent[0], fieldPayload)))
  field.receive(JSON.stringify(result(sent[2], fieldPayload)))
  expect(await currentField).toMatchObject({ execution_token: 'current' })
  const currentSelection = field.pullSelection('current')
  field.receive(selectionResult(sent[1], omittedBodyIds.slice(0, 200)))
  field.receive(selectionResult(sent[3]))
  const selected = await currentSelection
  expect(selected).toMatchObject({ buildMs: 2, omittedBodyIds })
  const decoded = selected && 'decode' in selected ? selected.decode() : null
  expect(decoded?.byteLength).toBe(byteLength)
  expect(decoded?.slice(0, 4)).toEqual(Uint8Array.of(103, 108, 84, 70))
  expect(protocolError).not.toHaveBeenCalled()

  const oversizedSelection = field.pullSelection('current')
  const extraIds = Array.from(
    { length: 65 },
    (_, i) =>
      `00000000-0000-0000-0000-${(960 + i).toString(16).padStart(12, '0')}`
  )
  field.receive(selectionResult(sent[4], [...omittedBodyIds, ...extraIds]))
  expect(await oversizedSelection).toBeNull()
  expect(protocolError).not.toHaveBeenCalled()
})

it.each([
  ['current', 'unsupported', { unsupported: true }],
  ['stale', 'unsupported', null],
  ['current', 'failed', null],
])(
  'only admits a matching unsupported selector reply (%s, %s)',
  async (token, reason, expected) => {
    const { field, sent } = transport()
    field.receive(JSON.stringify({ ...JSON.parse(ready), selection_glb: true }))
    field.begin('current')
    const snapshot = field.pull('succeeded_and_drained')
    field.receive(JSON.stringify(result(sent[0])))
    await snapshot
    const selection = field.pullSelection('current')
    field.receive(
      JSON.stringify({
        ...sent[1],
        version: 1,
        type: 'implicit_selection_glb_error',
        execution_token: token,
        reason,
      })
    )
    expect(await selection).toEqual(expected)
  }
)
