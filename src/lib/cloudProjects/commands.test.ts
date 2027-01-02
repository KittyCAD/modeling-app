import { runCommand } from '@src/lib/commands/operation'
import { createCloudLibraryCommand } from '@src/lib/cloudProjects/commands'
import { createRemoteProjectLibrary } from '@src/lib/cloudProjects/runtime/api'
import type { CommandBarContext } from '@src/machines/commandBarMachine'
import toast from 'react-hot-toast'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn() } }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('offers organization ownership to members and lets the API authorize creation', async () => {
  const createLibrary = vi.fn(async () => {})
  const command = createCloudLibraryCommand({
    enabled: () => true,
    organization: () => ({ name: 'Design team' }),
    createLibrary,
  })
  const scope = command.args?.scope
  if (scope?.inputType !== 'options' || typeof scope.options !== 'function')
    throw new Error('Expected library owner options')
  expect(
    scope.options({ argumentsToSubmit: {} }).map((option) => option.value)
  ).toEqual(['personal', 'organization'])
  expect(scope.valueSummary?.('organization')).toBe('Design team')
  await runCommand(command, { name: '  Designs  ', scope: 'organization' })
  expect(createLibrary).toHaveBeenCalledWith('Designs', 'organization')
})

it.each([
  {
    status: 403,
    error_code: 'Forbidden',
    message: 'Only organization admins can create organization libraries.',
  },
  {
    status: 409,
    error_code: 'Conflict',
    message: 'A library with this name already exists for this owner.',
  },
])(
  'returns the API error for the Command Bar to display ($status)',
  async ({ status, error_code, message }) => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({ error_code, message }, { status })
    )
    vi.stubGlobal('fetch', fetchMock)
    const command = createCloudLibraryCommand({
      enabled: () => true,
      organization: () => ({ name: 'Design team' }),
      createLibrary: (name, scope) =>
        createRemoteProjectLibrary(
          { enabled: true, baseUrl: 'https://api.test' },
          name,
          scope
        ),
    })
    const result = await runCommand(command, {
      name: 'Designs',
      scope: 'organization',
    })
    expect(result).toBeInstanceOf(Error)
    expect(result).toMatchObject({ status, message })
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(toast.success).not.toHaveBeenCalled()
  }
)

it('creates personal libraries without an organization and rejects blank names', async () => {
  const createLibrary = vi.fn(async () => {})
  const command = createCloudLibraryCommand({
    enabled: () => true,
    organization: () => undefined,
    createLibrary,
  })
  await expect(runCommand(command, { name: '   ' })).resolves.toMatchObject({
    message: expect.stringContaining('valid library name'),
  })
  expect(createLibrary).not.toHaveBeenCalled()
  await runCommand(command, { name: 'Personal designs' })
  expect(createLibrary).toHaveBeenCalledWith('Personal designs', 'personal')
})

it('counts Unicode code points when validating and creating a cloud library', async () => {
  const createLibrary = vi.fn(async () => {})
  const command = createCloudLibraryCommand({
    enabled: () => true,
    organization: () => undefined,
    createLibrary,
  })
  const name = command.args?.name
  if (name?.inputType !== 'string' || !name.validation) {
    throw new Error('Expected library name validation')
  }
  const context = {} as CommandBarContext
  const atLimit = { name: `${'a'.repeat(254)}📐` }
  const overLimit = { name: `a${atLimit.name}` }

  expect(await name.validation({ data: atLimit, context })).toBe(true)
  await runCommand(command, atLimit)
  expect(createLibrary).toHaveBeenCalledWith(atLimit.name, 'personal')

  expect(await name.validation({ data: overLimit, context })).toBe(
    'Enter a library name between 1 and 255 characters.'
  )
  await expect(runCommand(command, overLimit)).resolves.toMatchObject({
    message: expect.stringContaining('valid library name'),
  })
  expect(createLibrary).toHaveBeenCalledOnce()
})
