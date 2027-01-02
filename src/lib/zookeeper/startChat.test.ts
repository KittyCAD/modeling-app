import { expect, it, vi } from 'vitest'
import { startChat } from '@src/lib/zookeeper/startChat'

it('delivers a Home attachment to the chosen project without creating another', async () => {
  const visit = vi.fn()
  const project = { kind: 'cloud' as const, id: 'one' }
  const files = [new File(['x'], 'example.txt')]
  await startChat({ visit }, () => true, 'inspect', files, undefined, project)
  expect(visit).toHaveBeenCalledWith({ project, prompt: 'inspect', files })
})
it('never delivers a prompt from a previous account', async () => {
  const visit = vi.fn()
  expect(await startChat({ visit }, () => false, 'old')).toBe(false)
  expect(visit).not.toHaveBeenCalled()
})

it('passes the temporary title and the original draft through Home navigation', async () => {
  const visit = vi.fn()
  const create = vi.fn(async () => ({
    path: '/new',
    address: { type: 'local' as const, path: '/new' },
  }))
  await startChat(
    { visit },
    () => true,
    'a 2in plate $finish',
    [],
    { label: 'Local', create },
    undefined,
    'a 2in plate with a matte finish'
  )
  expect(create).toHaveBeenCalledWith({
    name: expect.stringMatching(/^Untitled /),
    units: 'in',
  })
  expect(visit).toHaveBeenCalledWith(
    expect.objectContaining({
      initialTitle: expect.stringMatching(/^Untitled /),
      prompt: 'a 2in plate $finish',
      prepared: 'a 2in plate with a matte finish',
    })
  )
})
