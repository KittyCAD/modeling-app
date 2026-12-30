import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { provide, Registry } from 'plankton'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { createActor, toPromise } from 'xstate'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createWorkspaceCommands } from '@src/lib/workspaces/registry/clientCommands'
import { createApplicationActivity } from '@src/lib/zookeeper/applicationActivity'
import { chatBlocker } from '@src/lib/zookeeper/chatActivity'
import { connectApplication } from '@src/lib/zookeeper/applicationAutomation'
import { ActivityGroup } from '@src/lib/zookeeper/components/ApplicationActivity'
import { SimulationSettings } from '@src/lib/zookeeper/components/SimulationSettings'
import { signal } from '@preact/signals-core'
import { applicationInputs } from '@src/lib/zookeeper/registry/applicationInputs'
import { ControllableSetupWebSocket } from '@src/lib/zookeeper/testUtils'
import {
  ZookeeperManagerStates,
  zookeeperDefaultContext,
  zookeeperManagerMachine,
} from '@src/lib/zookeeper/zookeeperManagerMachine'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
  ControllableSetupWebSocket.instances.length = 0
})

async function setup(cloud = false) {
  const put = vi.fn(async (_permission: string) => {})
  const preferences = new Map<string, { permission: string; version: number }>()
  const api = vi.fn(async (_url: string, init: RequestInit) => {
    const account =
      new Headers(init.headers).get('Authorization') === 'Bearer other-token'
        ? 'other'
        : 'account'
    if (init.method === 'PUT') {
      const { permission, version } = JSON.parse(String(init.body))
      await put(permission)
      if ((preferences.get(account)?.version ?? 0) !== version)
        return new Response(null, { status: 409 })
      preferences.set(account, { permission, version: version + 1 })
    }
    return Response.json(
      preferences.get(account) ?? { permission: 'ask', version: 0 }
    )
  })
  vi.stubGlobal('fetch', api)
  const projects = createProjectSessionService(testFileOperations)
  const opening = projects.openProject({
    storage: cloud ? { type: 'cloud', projectId: 'manifold' } : undefined,
    metadata: { title: 'Manifold', readWriteAccess: true },
    contents: { path: '/manifold', name: 'Manifold', children: [] },
  })
  const registry = new Registry()
  await registry.configure([provide(projectSessionService, projects)])
  onTestFinished(() => registry.dispose())
  const activity = createApplicationActivity()
  const session = { token: 'token', active: true, responding: true }
  const accountId = signal('account')
  const transport = connectApplication(
    {
      connect: (deps) =>
        createWorkspaceCommands({
          ...deps,
          selection: signal(undefined),
          context: () => undefined,
        }),
    },
    {
      accountId,
      inputs: applicationInputs(registry),
      projects,
      opening,
      activity,
      files: testFileOperations,
      activeGroup: () => undefined,
      isCurrent: () => session.active,
      conversationId: () => 'chat',
      isResponding: () => session.responding,
      getApiToken: () => session.token,
      confirm: () => false,
      resume: vi.fn(),
    }
  )
  vi.stubGlobal('WebSocket', ControllableSetupWebSocket)
  const socket = new WebSocket('ws://example.invalid')
  const server = ControllableSetupWebSocket.instances[0]
  server.open()
  transport.advertise(socket)
  const catalog = JSON.parse(server.sentPayloads[0])
  const projectId = cloud ? 'cloud:manifold' : 'local:/manifold'
  const start = (id: string) => transport.prepareTurn?.(id, 'chat', projectId)
  onTestFinished(() => transport.endTurn?.())
  await start('turn')
  function request(
    args: Record<string, unknown> = { project_id: projectId },
    id = 'consent-' + crypto.randomUUID()
  ) {
    act(() => {
      transport.handleRequest(socket, {
        client_command_request: {
          command_id: 'simulation.request_consent',
          arguments: args,
          request_id: id,
          catalog_revision: 1,
        },
      })
    })
    return id
  }
  async function response(id: string) {
    return waitFor(() => {
      const match = server.sentPayloads
        .filter((frame) => typeof frame === 'string')
        .map((frame) => JSON.parse(frame))
        .find((reply) => reply.request_id === id)
      expect(match).toBeDefined()
      return match
    })
  }
  return {
    accountId,
    catalog,
    api,
    preferences,
    projectId,
    put,
    request,
    response,
    session,
    server,
    socket,
    start,
    transport,
    turn: activity.turn('chat', 'turn'),
  }
}

it.each(['allow_once', 'always_allow', 'never'] as const)(
  'allows switching after local consent when the server delivers attachments (%s)',
  async (decision) => {
    const { turn, request, response, transport } = await setup()
    const blocked = () =>
      chatBlocker(
        {
          projectPath: '/manifold',
          queue: signal([]),
          hasPendingWork: signal(true),
          currentConversationId: signal('chat'),
          awaitingHistorySelection: false,
          isClearingChat: signal(false),
          savingResults: transport.savingResults,
          pendingConsent: transport.pendingConsent,
        },
        '/other'
      )
    expect(blocked()).toBeUndefined()
    const id = request()
    expect(blocked()).toMatch(/permission/)
    turn.simulation.peek()?.choose(decision)
    expect(blocked()).toMatch(/permission/)
    expect(await response(id)).toMatchObject({ result: { decision } })
    expect(blocked()).toBeUndefined()
    transport.detach?.()
    expect(blocked()).toBeUndefined()
    transport.endTurn?.()
    expect(blocked()).toBeUndefined()
  }
)

it.each(['allow_once', 'always_allow', 'never'] as const)(
  'protects a cloud simulation choice through the permission check (%s)',
  async (decision) => {
    const { turn, request, response, transport } = await setup(true)
    const id = request()
    expect(transport.savingResults?.peek()).toBe(false)
    expect(transport.pendingConsent?.peek()).toBe(true)
    turn.simulation.peek()?.choose(decision)
    expect(transport.pendingConsent?.peek()).toBe(true)
    expect(await response(id)).toMatchObject({ result: { decision } })
    expect(transport.pendingConsent?.peek()).toBe(false)
    expect(transport.savingResults?.peek()).toBe(false)
  }
)

it('accepts a new simulation request after returning without reviving an old choice', async () => {
  const { turn, request, response, session, transport, put } = await setup()
  const before = request()
  const stale = turn.simulation.peek()
  session.active = false
  transport.detach?.()
  expect(await response(before)).toMatchObject({ status: 'rejected' })
  expect(await response(request())).toMatchObject({ status: 'rejected' })
  session.active = true
  const after = request()
  stale?.choose('always_allow')
  expect(put).not.toHaveBeenCalled()
  expect(turn.simulation.peek()?.requestId).toBe(after)
  turn.simulation.peek()?.choose('allow_once')
  expect(await response(after)).toMatchObject({
    result: { decision: 'allow_once' },
  })
})

it('does not approve a choice still being checked when the user leaves and returns', async () => {
  const { turn, request, response, session, transport } = await setup()
  const id = request()
  turn.simulation.peek()?.choose('allow_once')
  session.active = false
  transport.detach?.()
  session.active = true
  expect(await response(id)).toMatchObject({ status: 'rejected' })
  expect(transport.savingResults?.peek()).toBe(false)
})

it('shows the server parameters only for the pending request', async () => {
  const { catalog, turn, projectId, request, response } = await setup()
  expect(catalog.commands).toContainEqual(
    expect.objectContaining({
      id: 'simulation.request_consent',
      input_schema: expect.objectContaining({
        properties: expect.objectContaining({
          summary: expect.objectContaining({ type: 'string' }),
        }),
      }),
    })
  )
  const user = userEvent.setup()
  render(<ActivityGroup turn={turn} />)
  const id = request({
    project_id: projectId,
    summary: 'Structural · calculix\nForce on hubWall · X 200 N, Y 0 N, Z 0 N',
  })
  expect(screen.getByText(/Force on hubWall/)).toHaveTextContent(
    'X 200 N, Y 0 N, Z 0 N'
  )
  await user.click(screen.getByRole('button', { name: 'Allow Once' }))
  expect(await response(id)).toMatchObject({
    result: { decision: 'allow_once' },
  })
  request()
  expect(screen.getByText('Run this simulation?')).toBeVisible()
  expect(screen.queryByText(/Force on hubWall/)).toBeNull()
})

it('allows one run without saving and synchronizes persistent choices with Settings', async () => {
  const { catalog, api, turn, request, response } = await setup()
  expect(catalog.commands).toContainEqual(
    expect.objectContaining({ id: 'simulation.request_consent' })
  )
  const user = userEvent.setup()
  render(
    <>
      <ActivityGroup turn={turn} />
      <SimulationSettings accountId="account" token="token" />
    </>
  )
  const setting = screen.getByRole('combobox', {
    name: 'Simulation permissions',
  })
  await waitFor(() => expect(setting).toHaveValue('ask'))
  const once = request()
  await user.click(screen.getByRole('button', { name: 'Allow Once' }))
  expect(await response(once)).toMatchObject({
    result: { decision: 'allow_once' },
  })
  expect(api.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true)
  const always = request()
  await user.click(screen.getByRole('button', { name: 'Always Allow' }))
  expect(await response(always)).toMatchObject({
    result: { decision: 'always_allow' },
  })
  expect(api).toHaveBeenCalledWith(
    expect.stringContaining('/user/zookeeper/simulation-permission'),
    expect.objectContaining({
      method: 'PUT',
      headers: expect.objectContaining({ Authorization: 'Bearer token' }),
      body: JSON.stringify({ permission: 'always_allow', version: 0 }),
    })
  )
  await waitFor(() => expect(setting).toHaveValue('always_allow'))
  await user.selectOptions(setting, 'never')
  await waitFor(() => expect(setting).toHaveValue('never'))
  await user.selectOptions(setting, 'ask')
  await waitFor(() => expect(setting).toHaveValue('ask'))
})

it('serializes chat and Settings writes for the same account and rejects a superseded approval', async () => {
  const { put, turn, request, response } = await setup()
  const user = userEvent.setup()
  const first = Promise.withResolvers<undefined>()
  put.mockReturnValueOnce(first.promise)
  render(
    <>
      <ActivityGroup turn={turn} />
      <SimulationSettings accountId="account" token="refreshed-token" />
    </>
  )
  const setting = screen.getByRole('combobox')
  await waitFor(() => expect(setting).toHaveValue('ask'))
  const id = request()
  await user.click(screen.getByRole('button', { name: 'Always Allow' }))
  await user.selectOptions(setting, 'never')
  expect(setting).toBeDisabled()
  expect(put.mock.calls).toEqual([['always_allow']])
  first.resolve(undefined)
  expect(await response(id)).toMatchObject({ status: 'rejected' })
  await waitFor(() => expect(setting).toHaveValue('never'))
  expect(put.mock.calls).toEqual([['always_allow'], ['never']])
})

it.each(['never', 'always_allow'])(
  'rejects a delayed chat approval after another tab saves %s',
  async (permission) => {
    const { put, preferences, request, response, turn } = await setup()
    const first = Promise.withResolvers<undefined>()
    put.mockReturnValueOnce(first.promise)
    const id = request()
    turn.simulation.peek()?.choose('always_allow')
    await waitFor(() => expect(put).toHaveBeenCalledOnce())
    preferences.set('account', { permission, version: 1 })
    first.resolve(undefined)
    expect(await response(id)).toMatchObject({ status: 'rejected' })
    expect(turn.notice.peek()).toContain('changed elsewhere')
    expect(put).toHaveBeenCalledOnce()
    expect(preferences.get('account')?.permission).toBe(permission)
  }
)

it('reloads a conflicting setting without overwriting the newer choice', async () => {
  const { preferences, put } = await setup()
  const user = userEvent.setup()
  render(<SimulationSettings accountId="account" token="token" />)
  const setting = screen.getByRole('combobox')
  await waitFor(() => expect(setting).toHaveValue('ask'))
  preferences.set('account', { permission: 'never', version: 1 })
  await user.selectOptions(setting, 'always_allow')
  await waitFor(() => expect(setting).toHaveValue('never'))
  expect(screen.getByRole('alert')).toHaveTextContent('changed elsewhere')
  expect(put).toHaveBeenCalledOnce()
})

it('checks the saved version when a committed PUT loses its response', async () => {
  const { preferences, put, turn, request, response } = await setup()
  put.mockImplementationOnce(async () => {
    preferences.set('account', { permission: 'always_allow', version: 1 })
    throw new TypeError('Response lost')
  })
  const id = request()
  turn.simulation.peek()?.choose('always_allow')
  expect(await response(id)).toMatchObject({
    result: { decision: 'always_allow' },
  })
  expect(turn.notice.peek()).toContain('set to Always Allow')
  expect(put).toHaveBeenCalledOnce()
})

it('rejects an ambiguous approval if the account has since changed again', async () => {
  const { preferences, put, turn, request, response } = await setup()
  put.mockImplementationOnce(async () => {
    preferences.set('account', { permission: 'always_allow', version: 3 })
    throw new TypeError('Response lost')
  })
  const id = request()
  turn.simulation.peek()?.choose('always_allow')
  expect(await response(id)).toMatchObject({ status: 'rejected' })
  expect(turn.notice.peek()).toContain('changed elsewhere')
  expect(put).toHaveBeenCalledOnce()
})

it('refreshes Settings and withdraws the prompt on a Never notification from another tab', async () => {
  const { preferences, turn, request, response } = await setup()
  render(<SimulationSettings accountId="account" token="token" />)
  const setting = screen.getByRole('combobox')
  await waitFor(() => expect(setting).toHaveValue('ask'))
  const id = request()
  const stale = turn.simulation.peek()
  preferences.set('account', { permission: 'never', version: 1 })
  const tab = new BroadcastChannel('zookeeper-simulation-permissions')
  onTestFinished(() => tab.close())
  tab.postMessage('account')
  await waitFor(() => expect(setting).toHaveValue('never'))
  await waitFor(() => expect(turn.simulation.peek()).toBeUndefined())
  stale?.choose('allow_once')
  expect(await response(id)).toMatchObject({ status: 'rejected' })
})

it.each(['allow_once', 'always_allow'] as const)(
  'checks for revocation when a tab missed the notification (%s)',
  async (choice) => {
    const { preferences, put, turn, request, response } = await setup()
    const id = request()
    preferences.set('account', { permission: 'never', version: 1 })
    turn.simulation.peek()?.choose(choice)
    expect(await response(id)).toMatchObject({ status: 'rejected' })
    expect(put).not.toHaveBeenCalled()
    expect(turn.notice.peek()).not.toContain('Allowed')
  }
)

it('withdraws a pending prompt only when Never is saved for its account', async () => {
  const { turn, request, response } = await setup()
  const user = userEvent.setup()
  const view = render(
    <SimulationSettings key="other" accountId="other" token="other-token" />
  )
  const id = request()
  const stale = turn.simulation.peek()
  const other = screen.getByRole('combobox')
  await waitFor(() => expect(other).toHaveValue('ask'))
  await user.selectOptions(other, 'never')
  await waitFor(() => expect(other).toHaveValue('never'))
  expect(turn.simulation.peek()).toBe(stale)
  view.rerender(
    <SimulationSettings key="account" accountId="account" token="token" />
  )
  const setting = screen.getByRole('combobox')
  await waitFor(() => expect(setting).toBeEnabled())
  await user.selectOptions(setting, 'never')
  await waitFor(() => expect(turn.simulation.peek()).toBeUndefined())
  stale?.choose('allow_once')
  expect(await response(id)).toMatchObject({ status: 'rejected' })
})

it.each([true, false])(
  'finishes the save notice after chat stops (success: %s)',
  async (success) => {
    const { put, transport, turn, request, response } = await setup()
    const save = Promise.withResolvers<undefined>()
    put.mockReturnValueOnce(save.promise)
    const id = request()
    turn.simulation.peek()?.choose('always_allow')
    expect(turn.notice.peek()).toContain('Saving')
    transport.endTurn?.()
    await waitFor(() => expect(put).toHaveBeenCalledOnce())
    if (success) save.resolve(undefined)
    else save.reject(new TypeError('Response lost'))
    expect(await response(id)).toMatchObject({ status: 'rejected' })
    expect(turn.notice.peek()).toContain(
      success ? 'set to Always Allow' : 'Could not save'
    )
  }
)

it('keeps an old save from approving or overwriting the resumed turn', async () => {
  const { put, transport, start, turn, request, response } = await setup()
  const first = Promise.withResolvers<undefined>()
  put.mockReturnValueOnce(first.promise)
  const old = request()
  turn.simulation.peek()?.choose('always_allow')
  transport.endTurn?.()
  await start('turn')
  const next = request()
  turn.simulation.peek()?.choose('never')
  first.resolve(undefined)
  expect(await response(old)).toMatchObject({ status: 'rejected' })
  expect(await response(next)).toMatchObject({ result: { decision: 'never' } })
  expect(turn.notice.peek()).toContain('set to Never')
})

it.each(['same', 'project changed', 'account changed'])(
  'prepares consent on the original interrupted exchange (%s)',
  async (scenario) => {
    const {
      accountId,
      turn,
      transport,
      socket,
      server,
      projectId,
      request,
      response,
    } = await setup()
    const old = request()
    const stale = turn.simulation.peek()
    transport.endTurn?.()
    expect(await response(old)).toMatchObject({ status: 'rejected' })
    const logic =
      zookeeperManagerMachine.implementations.actors[
        ZookeeperManagerStates.ContinueCheck
      ]
    if (!logic || !('transition' in logic))
      throw new Error('Missing resume actor')
    const actor = createActor(logic, {
      input: {
        context: {
          ...zookeeperDefaultContext({ input: { clientCommands: transport } }),
          ws: socket,
          conversationId: 'chat',
          conversation: {
            exchanges: [
              {
                request: {
                  type: 'user',
                  content: 'Inspect',
                  correlation_id: 'turn',
                  project_id: projectId,
                },
                responses: [],
                deltasAggregated: '',
              },
            ],
          },
        },
        event: {
          type: ZookeeperManagerStates.ContinueCheck,
          projectName: 'Manifold',
          projectId:
            scenario === 'project changed' ? 'local:/another' : projectId,
          projectFiles: [],
        },
      },
    })
    const result = toPromise(actor)
    const before = server.sentPayloads.length
    actor.start()
    if (scenario === 'account changed') accountId.value = 'other'
    if (scenario !== 'same') {
      await expect(result).rejects.toThrow()
      expect(server.sentPayloads).toHaveLength(before)
      return
    }
    await result
    expect(server.sentPayloads).toHaveLength(before + 2)
    const next = request()
    stale?.choose('allow_once')
    expect(turn.simulation.peek()?.requestId).toBe(next)
    turn.simulation.peek()?.choose('allow_once')
    expect(await response(next)).toMatchObject({
      result: { decision: 'allow_once' },
    })
  }
)

it('does not acknowledge Always Allow if saving fails', async () => {
  const { put, turn, request, response } = await setup()
  put.mockRejectedValueOnce(new TypeError('Network error'))
  const id = request()
  turn.simulation.peek()?.choose('always_allow')
  expect(await response(id)).toMatchObject({ status: 'rejected' })
  expect(turn.notice.peek()).toContain('Could not save')
})

it('rejects generic calls, extra arguments, the wrong project, overlaps and reused IDs', async () => {
  const { request, response, projectId, turn, server } = await setup()
  for (const id of [
    request(undefined, 'tool-call'),
    request(undefined, 'consent-00000000-0000-1000-8000-000000000000'),
    request({ project_id: projectId, decision: 'always_allow' }),
    request({ project_id: projectId, summary: { decision: 'allow_once' } }),
    request({ project_id: projectId, summary: '  ' }),
    request({ project_id: projectId, summary: 'x'.repeat(16385) }),
    request({ project_id: 'local:/another' }),
  ])
    expect(await response(id)).toMatchObject({ status: 'rejected' })
  expect(turn.simulation.peek()).toBeUndefined()
  const original = request()
  const pending = turn.simulation.peek()
  expect(await response(request())).toMatchObject({ status: 'rejected' })
  pending?.choose('allow_once')
  expect(await response(original)).toMatchObject({ status: 'succeeded' })
  request(undefined, original)
  await waitFor(() => {
    const replies = server.sentPayloads
      .map((frame) => JSON.parse(frame))
      .filter((reply) => reply.request_id === original)
    expect(replies.map((reply) => reply.status)).toEqual([
      'succeeded',
      'rejected',
    ])
  })
  expect(turn.simulation.peek()).toBeUndefined()
})

it('withdraws a duplicated pending request and ignores its old buttons', async () => {
  const { api, request, response, turn } = await setup()
  const id = request()
  const stale = turn.simulation.peek()
  request(undefined, id)
  expect(turn.simulation.peek()).toBeUndefined()
  expect(await response(id)).toMatchObject({ status: 'rejected' })
  const next = request()
  stale?.choose('always_allow')
  expect(api).not.toHaveBeenCalled()
  turn.simulation.peek()?.choose('allow_once')
  expect(await response(next)).toMatchObject({
    result: { decision: 'allow_once' },
  })
})

it.each([
  'cancel',
  'detach',
  'disconnect',
  'next turn',
  'account',
  'project',
  'complete',
])('discards a stale choice after %s', async (reason) => {
  const { api, request, response, session, server, start, transport, turn } =
    await setup()
  const id = request()
  const stale = turn.simulation.peek()
  expect(stale).toBeDefined()
  if (reason === 'cancel') transport.endTurn?.()
  if (reason === 'detach') transport.detach?.()
  if (reason === 'disconnect') server.close()
  if (reason === 'next turn') await start('next')
  if (reason === 'account') session.token = 'new-token'
  if (reason === 'project') session.active = false
  if (reason === 'complete') session.responding = false
  stale?.choose('always_allow')
  expect(turn.simulation.peek()).toBeUndefined()
  expect(api).not.toHaveBeenCalled()
  if (reason === 'disconnect') expect(server.sentPayloads).toHaveLength(1)
  else expect(await response(id)).toMatchObject({ status: 'rejected' })
})
