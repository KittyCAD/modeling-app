import { afterEach, expect, it, vi } from 'vitest'
import {
  defaultInstructions,
  getApplicationInstructions,
  loadInstructionSettings,
  proposePersonalInstructions,
  saveInstructionSettings,
} from '@src/lib/zookeeper/applicationInstructions'

afterEach(() => {
  localStorage.clear()
})

it('keeps disabled instructions private and restores the same text when re-enabled', async () => {
  const text = 'Use metric fasteners.'
  const initial = await loadInstructionSettings()
  expect(initial.mode).toBe('default')
  await saveInstructionSettings(initial, 'append', text)
  const appended = await getApplicationInstructions()
  expect(appended.instructions).toContain(defaultInstructions)
  expect(appended.instructions).not.toContain(text)
  expect(appended.personalText).toBe(text)
  await saveInstructionSettings(
    await loadInstructionSettings(),
    'default',
    text
  )
  expect(JSON.stringify(await getApplicationInstructions())).not.toContain(text)
  const disabled = await loadInstructionSettings()
  expect(disabled.text).toBe(text)
  await saveInstructionSettings(disabled, 'replace', text)
  const replaced = await getApplicationInstructions()
  expect(replaced.personalText).toBe(text)
  expect(replaced.instructions).not.toContain(text)
  expect(replaced.instructions).toContain('workspaces.inspect')
  expect(replaced.instructions).not.toContain(defaultInstructions)
})

it('warns about oversized personal instructions and falls back to Zoo defaults', async () => {
  const text = 'µ'.repeat(32769)
  const problem = await saveInstructionSettings(
    await loadInstructionSettings(),
    'replace',
    text
  )
  expect(problem?.message).toContain('64 KiB')
  localStorage.setItem('zds.zookeeper.zookeeper.md', text)
  localStorage.setItem('zds.zookeeper.instructionMode', 'replace')
  const settings = await getApplicationInstructions()
  expect(settings.mode).toBe('default')
  expect(settings.personalText).toBeUndefined()
  expect(settings.instructions).toContain(defaultInstructions)
})

it('never overwrites changes made during an instruction proposal and rechecks ownership', async () => {
  const alwaysCurrent = () => true
  await proposePersonalInstructions('Use mm.', () => true, alwaysCurrent)
  const result = await proposePersonalInstructions(
    'Use cm.',
    async () => {
      await saveInstructionSettings(
        await loadInstructionSettings(),
        'append',
        'Use inches.'
      )
      return true
    },
    alwaysCurrent
  )
  expect(result).toBeInstanceOf(Error)
  await proposePersonalInstructions(
    'Use feet.',
    () => true,
    () => false
  )
  await proposePersonalInstructions('Use yards.', () => false, alwaysCurrent)
  expect((await getApplicationInstructions()).personalText).toBe('Use inches.')
})

it('shows the entire proposed file before enabling a previously disabled personal prompt', async () => {
  await saveInstructionSettings(
    await loadInstructionSettings(),
    'append',
    'Use metric.'
  )
  await saveInstructionSettings(
    await loadInstructionSettings(),
    'default',
    'Use metric.'
  )
  const confirm = vi.fn(() => true)
  await proposePersonalInstructions('Prefer M3.', confirm, () => true)
  const saved = await getApplicationInstructions()
  expect(saved.mode).toBe('append')
  expect(saved.personalText).toBe('Use metric.\n\nPrefer M3.')
  expect(confirm).toHaveBeenCalledWith('Use metric.\n\nPrefer M3.', 'append')
})
