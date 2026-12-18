import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { provide, Registry } from 'plankton'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createWorkspaceCommands } from '@src/lib/workspaces/registry/clientCommands'
import { createApplicationActivity } from '@src/lib/zookeeper/applicationActivity'
import { connectApplication } from '@src/lib/zookeeper/applicationAutomation'
import { ActivityGroup } from '@src/lib/zookeeper/components/ApplicationActivity'
import { ZookeeperSettings } from '@src/lib/zookeeper/components/ZookeeperSettings'
import {
  simulationPreference,
  simulationPreferenceKey,
} from '@src/lib/zookeeper/simulationConsent'
import { ControllableSetupWebSocket } from '@src/lib/zookeeper/testUtils'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
  ControllableSetupWebSocket.instances.length = 0
})

async function setup() {
  const projects = createProjectSessionService(testFileOperations)
  const opening = projects.openProject({
    metadata: { title: 'Manifold', readWriteAccess: true },
    contents: { path: '/manifold', name: 'Manifold', children: [] },
  })
  const registry = new Registry()
  await registry.configure([provide(projectSessionService, projects)])
  onTestFinished(() => registry.dispose())
  const activity = createApplicationActivity()
  const session = { token: 'token', active: true, responding: true }
  const transport = connectApplication(
    {
      connect: (deps) =>
        createWorkspaceCommands({ ...deps, context: () => undefined }),
    },
    {
      accountId: 'account',
      registry,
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
  const projectId = 'local:/manifold'
  const start = (id: string) => transport.prepareTurn?.(id, 'chat', projectId)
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
        .map((frame) => JSON.parse(frame))
        .find((reply) => reply.request_id === id)
      expect(match).toBeDefined()
      return match
    })
  }
  const project = opening.project.peek()
  const key = simulationPreferenceKey('account', project)
  return {
    catalog,
    key,
    project,
    projectId,
    request,
    response,
    session,
    server,
    start,
    transport,
    turn: activity.turn('chat', 'turn'),
  }
}

it('asks on the originating turn, applies Allow Once once and uses Settings for future requests', async () => {
  const { catalog, key, project, request, response, turn, server } =
    await setup()
  expect(catalog.commands).toContainEqual(
    expect.objectContaining({
      id: 'simulation.request_consent',
      input_schema: {
        type: 'object',
        properties: { project_id: { type: 'string' } },
        required: ['project_id'],
        additionalProperties: false,
      },
    })
  )
  const user = userEvent.setup()
  render(
    <>
      <ActivityGroup turn={turn} />
      <ZookeeperSettings simulationKey={key} />
    </>
  )
  const setting = screen.getByRole('combobox', {
    name: 'Simulation permission',
  })
  expect(setting).toHaveValue('ask')
  const once = request()
  expect(
    screen.getByText('Would you like me to run a simulation for this?')
  ).toBeVisible()
  expect(server.sentPayloads).toHaveLength(1)
  await user.click(screen.getByRole('button', { name: 'Allow Once' }))
  expect(await response(once)).toMatchObject({
    status: 'succeeded',
    result: { decision: 'allow_once' },
  })
  expect(setting).toHaveValue('ask')
  const always = request()
  await user.click(screen.getByRole('button', { name: 'Always Allow' }))
  expect(await response(always)).toMatchObject({
    result: { decision: 'always_allow' },
  })
  expect(setting).toHaveValue('always_allow')
  expect(simulationPreference(simulationPreferenceKey('other', project))).toBe(
    'ask'
  )
  expect(
    simulationPreference(
      simulationPreferenceKey('account', {
        ...project,
        contents: { ...project.contents, path: '/other' },
      })
    )
  ).toBe('ask')
  expect(
    simulationPreference(
      simulationPreferenceKey('account', project, crypto.randomUUID())
    )
  ).toBe('ask')
  expect(await response(request())).toMatchObject({
    result: { decision: 'always_allow' },
  })
  await user.selectOptions(setting, 'ask')
  expect(localStorage.getItem(key)).toBeNull()
  const never = request()
  await user.click(screen.getByRole('button', { name: 'Never' }))
  expect(await response(never)).toMatchObject({ result: { decision: 'never' } })
  expect(setting).toHaveValue('never')
  expect(await response(request())).toMatchObject({
    result: { decision: 'never' },
  })
  expect(screen.queryByRole('button', { name: 'Allow Once' })).toBeNull()
})

it('rejects generic calls, extra arguments, the wrong project, overlaps and reused IDs', async () => {
  const { request, response, projectId, turn, server } = await setup()
  for (const id of [
    request(undefined, 'tool-call'),
    request(undefined, 'consent-00000000-0000-1000-8000-000000000000'),
    request({ project_id: projectId, decision: 'always_allow' }),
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
  const { key, request, response, turn } = await setup()
  const id = request()
  const stale = turn.simulation.peek()
  request(undefined, id)
  expect(turn.simulation.peek()).toBeUndefined()
  expect(await response(id)).toMatchObject({ status: 'rejected' })
  const next = request()
  stale?.choose('always_allow')
  expect(simulationPreference(key)).toBe('ask')
  turn.simulation.peek()?.choose('allow_once')
  expect(await response(next)).toMatchObject({
    result: { decision: 'allow_once' },
  })
})

it.each([
  'cancel',
  'disconnect',
  'next turn',
  'account',
  'project',
  'complete',
])('discards a stale choice after %s', async (reason) => {
  const { key, request, response, session, server, start, transport, turn } =
    await setup()
  const id = request()
  const stale = turn.simulation.peek()
  expect(stale).toBeDefined()
  if (reason === 'cancel') transport.endTurn?.()
  if (reason === 'disconnect') server.close()
  if (reason === 'next turn') await start('next')
  if (reason === 'account') session.token = 'new-token'
  if (reason === 'project') session.active = false
  if (reason === 'complete') session.responding = false
  stale?.choose('always_allow')
  expect(turn.simulation.peek()).toBeUndefined()
  expect(simulationPreference(key)).toBe('ask')
  if (reason === 'disconnect') expect(server.sentPayloads).toHaveLength(1)
  else expect(await response(id)).toMatchObject({ status: 'rejected' })
})
