import { setProactiveWorkspaceChanges } from '@src/lib/zookeeper/workspacePreferences'
import { signal } from '@preact/signals-core'
import { afterEach, expect, it, vi } from 'vitest'
import { instructionFiles } from '@src/lib/zookeeper/applicationContext'
import {
  defaultInstructions,
  getApplicationInstructions,
  loadInstructionSettings,
  proposePersonalInstructions,
  saveInstructionSettings,
} from '@src/lib/zookeeper/applicationInstructions'

const account = signal('alice')

afterEach(() => {
  localStorage.clear()
})

it('leaves settings without a known owner untouched and inactive', async () => {
  localStorage.setItem('zds.zookeeper.zookeeper.md', 'Old shared prompt')
  localStorage.setItem('zds.zookeeper.instructionMode', 'replace')
  localStorage.setItem('zds.zookeeper.proactiveWorkspaces', 'false')
  expect((await loadInstructionSettings('alice')).text).toBeUndefined()
  expect(await getApplicationInstructions(account)).toMatchObject({
    mode: 'default',
    proactive: true,
  })
  expect(localStorage.getItem('zds.zookeeper.zookeeper.md')).toBe(
    'Old shared prompt'
  )
})

it('only attaches personal instructions for the account that enabled them', async () => {
  const active = signal<string | undefined>('alice')
  const alice = await loadInstructionSettings('alice')
  await saveInstructionSettings(alice, 'replace', 'Use M4.')
  setProactiveWorkspaceChanges('alice', false)
  active.value = undefined
  expect(await getApplicationInstructions(active)).toMatchObject({
    mode: 'default',
    personalText: undefined,
    proactive: false,
  })
  active.value = 'bob'
  const bob = await loadInstructionSettings('bob')
  expect(bob.text).toBeUndefined()
  expect(bob.mode).toBe('default')
  const defaults = await getApplicationInstructions(active)
  expect(defaults.instructions).toContain(defaultInstructions)
  expect(defaults.proactive).toBe(true)
  expect(instructionFiles(defaults).map((file) => file.name)).toEqual([
    'APP_USAGE.md',
  ])
  await saveInstructionSettings(bob, 'append', 'Use M6.')
  expect(await getApplicationInstructions(active)).toMatchObject({
    mode: 'append',
    personalText: 'Use M6.',
  })
  active.value = 'alice'
  const restored = await getApplicationInstructions(active)
  expect(restored).toMatchObject({
    mode: 'replace',
    personalText: 'Use M4.',
    proactive: false,
  })
  expect(instructionFiles(restored).map((file) => file.name)).toEqual([
    'APP_USAGE.md',
    'zookeeper.md',
  ])
})

it('cancels a prompt or proposal if the account changes', async () => {
  const active = signal('alice')
  await saveInstructionSettings(
    await loadInstructionSettings('alice'),
    'append',
    'Use M4.'
  )
  const pending = getApplicationInstructions(active)
  active.value = 'bob'
  await expect(pending).rejects.toThrow(/account changed/)
  active.value = 'alice'
  const problem = await proposePersonalInstructions(
    active,
    'Use M3.',
    () => {
      active.value = 'bob'
      return true
    },
    () => true
  )
  expect(problem).toBeInstanceOf(Error)
  expect((await loadInstructionSettings('alice')).text).toBe('Use M4.')
  expect((await loadInstructionSettings('bob')).text).toBeUndefined()
})

it('keeps disabled instructions private and restores the same text when re-enabled', async () => {
  const text = 'Use metric fasteners.'
  const initial = await loadInstructionSettings(account.value)
  expect(initial.mode).toBe('default')
  await saveInstructionSettings(initial, 'append', text)
  const appended = await getApplicationInstructions(account)
  expect(appended.instructions).toContain(defaultInstructions)
  expect(appended.instructions).not.toContain(text)
  expect(appended.personalText).toBe(text)
  await saveInstructionSettings(
    await loadInstructionSettings(account.value),
    'default',
    text
  )
  expect(
    JSON.stringify(await getApplicationInstructions(account))
  ).not.toContain(text)
  const disabled = await loadInstructionSettings(account.value)
  expect(disabled.text).toBe(text)
  await saveInstructionSettings(disabled, 'replace', text)
  const replaced = await getApplicationInstructions(account)
  expect(replaced.personalText).toBe(text)
  expect(replaced.instructions).not.toContain(text)
  expect(replaced.instructions).toContain('workspaces.inspect')
  expect(replaced.instructions).not.toContain(defaultInstructions)
})

it('warns about oversized personal instructions and falls back to Zoo defaults', async () => {
  const text = 'µ'.repeat(32769)
  const problem = await saveInstructionSettings(
    await loadInstructionSettings(account.value),
    'replace',
    text
  )
  expect(problem?.message).toContain('64 KiB')
  localStorage.setItem('zds.zookeeper.user.alice.zookeeper.md', text)
  localStorage.setItem('zds.zookeeper.user.alice.instructionMode', 'replace')
  const settings = await getApplicationInstructions(account)
  expect(settings.mode).toBe('default')
  expect(settings.personalText).toBeUndefined()
  expect(settings.instructions).toContain(defaultInstructions)
})

it('never overwrites changes made during an instruction proposal and rechecks ownership', async () => {
  const alwaysCurrent = () => true
  await proposePersonalInstructions(
    account,
    'Use mm.',
    () => true,
    alwaysCurrent
  )
  const result = await proposePersonalInstructions(
    account,
    'Use cm.',
    async () => {
      await saveInstructionSettings(
        await loadInstructionSettings(account.value),
        'append',
        'Use inches.'
      )
      return true
    },
    alwaysCurrent
  )
  expect(result).toBeInstanceOf(Error)
  await proposePersonalInstructions(
    account,
    'Use feet.',
    () => true,
    () => false
  )
  await proposePersonalInstructions(
    account,
    'Use yards.',
    () => false,
    alwaysCurrent
  )
  expect((await getApplicationInstructions(account)).personalText).toBe(
    'Use inches.'
  )
})

it('shows the entire proposed file before enabling a previously disabled personal prompt', async () => {
  await saveInstructionSettings(
    await loadInstructionSettings(account.value),
    'append',
    'Use metric.'
  )
  await saveInstructionSettings(
    await loadInstructionSettings(account.value),
    'default',
    'Use metric.'
  )
  const confirm = vi.fn(() => true)
  await proposePersonalInstructions(account, 'Prefer M3.', confirm, () => true)
  const saved = await getApplicationInstructions(account)
  expect(saved.mode).toBe('append')
  expect(saved.personalText).toBe('Use metric.\n\nPrefer M3.')
  expect(confirm).toHaveBeenCalledWith(
    'Use metric.\n\nPrefer M3.',
    'append',
    account
  )
})
