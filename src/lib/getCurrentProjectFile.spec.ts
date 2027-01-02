import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import { v4 as uuidv4 } from 'uuid'

import getCurrentProjectFile from '@src/lib/getCurrentProjectFile'
import { buildTheWorldAndNoEngineConnection } from '@src/unitTestUtils'
import { describe, expect, test } from 'vitest'

describe('getCurrentProjectFile', () => {
  test('with explicit open file with space (URL encoded)', async () => {
    const { instance } = await buildTheWorldAndNoEngineConnection()
    const name = `kittycad-modeling-projects-${uuidv4()}`
    const tmpProjectDir = path.join(os.tmpdir(), name)

    await fs.mkdir(tmpProjectDir, { recursive: true })
    await fs.writeFile(path.join(tmpProjectDir, 'i have a space.kcl'), '')

    const state = await getCurrentProjectFile(
      path.join(tmpProjectDir, 'i%20have%20a%20space.kcl'),
      instance
    )

    expect(state).toBe(path.join(tmpProjectDir, 'i have a space.kcl'))

    await fs.rm(tmpProjectDir, { recursive: true, force: true })
  })

  test('with explicit open file with space', async () => {
    const { instance } = await buildTheWorldAndNoEngineConnection()
    const name = `kittycad-modeling-projects-${uuidv4()}`
    const tmpProjectDir = path.join(os.tmpdir(), name)

    await fs.mkdir(tmpProjectDir, { recursive: true })
    await fs.writeFile(path.join(tmpProjectDir, 'i have a space.kcl'), '')

    const state = await getCurrentProjectFile(
      path.join(tmpProjectDir, 'i have a space.kcl'),
      instance
    )

    expect(state).toBe(path.join(tmpProjectDir, 'i have a space.kcl'))

    await fs.rm(tmpProjectDir, { recursive: true, force: true })
  })

  test.each(['pocket-pocket2.step', 'Bracket.STP'])(
    'defaults a new %s wrapper to mesh and preserves an existing wrapper',
    async (fileName) => {
      const { instance } = await buildTheWorldAndNoEngineConnection()
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'step-open-'))
      const file = path.join(dir, fileName)
      const wrapper = file + '.kcl'
      try {
        await fs.writeFile(file, 'original STEP bytes')
        expect(await getCurrentProjectFile(file, instance)).toBe(wrapper)
        expect(await fs.readFile(wrapper, 'utf8')).toContain(
          `@(targetRepresentation = mesh)\nimport "${fileName}" as `
        )

        const custom = `@(targetRepresentation = brep)\nimport "${fileName}" as custom`
        await fs.writeFile(wrapper, custom)
        expect(await getCurrentProjectFile(file, instance)).toBe(wrapper)
        expect(await fs.readFile(wrapper, 'utf8')).toBe(custom)
        expect(await fs.readFile(file, 'utf8')).toBe('original STEP bytes')
      } finally {
        await fs.rm(dir, { recursive: true, force: true })
      }
    }
  )

  test('wraps a versioned Creo part file', async () => {
    const { instance } = await buildTheWorldAndNoEngineConnection()
    const name = `kittycad-modeling-projects-${uuidv4()}`
    const tmpProjectDir = path.join(os.tmpdir(), name)
    const creoFile = path.join(tmpProjectDir, 'bracket.prt.2')
    const wrapperFile = `${creoFile}.kcl`

    await fs.mkdir(tmpProjectDir, { recursive: true })
    await fs.writeFile(creoFile, '')

    try {
      const state = await getCurrentProjectFile(creoFile, instance)

      expect(state).toBe(wrapperFile)
      await expect(fs.readFile(wrapperFile, 'utf8')).resolves.toContain(
        'import "bracket.prt.2"'
      )
    } finally {
      await fs.rm(tmpProjectDir, { recursive: true, force: true })
    }
  })

  test('with source path dot', async () => {
    const { instance } = await buildTheWorldAndNoEngineConnection()
    const name = `kittycad-modeling-projects-${uuidv4()}`
    const tmpProjectDir = path.join(os.tmpdir(), name)
    await fs.mkdir(tmpProjectDir, { recursive: true })

    // Set the current directory to the temp project directory.
    const originalCwd = process.cwd()
    process.chdir(tmpProjectDir)

    try {
      const state = await getCurrentProjectFile('.', instance)

      if (state instanceof Error) {
        throw state
      }

      expect(state.replace('/private', '')).toBe(
        path.join(tmpProjectDir, 'main.kcl')
      )
    } finally {
      process.chdir(originalCwd)
      await fs.rm(tmpProjectDir, { recursive: true, force: true })
    }
  })

  test('with main.kcl not existing', async () => {
    const { instance } = await buildTheWorldAndNoEngineConnection()
    const name = `kittycad-modeling-projects-${uuidv4()}`
    const tmpProjectDir = path.join(os.tmpdir(), name)
    await fs.mkdir(tmpProjectDir, { recursive: true })

    try {
      const state = await getCurrentProjectFile(tmpProjectDir, instance)

      expect(state).toBe(path.join(tmpProjectDir, 'main.kcl'))
    } finally {
      await fs.rm(tmpProjectDir, { recursive: true, force: true })
    }
  })

  test('opens mixed-case KCL files but prefers lowercase extensions in a directory', async () => {
    const { instance } = await buildTheWorldAndNoEngineConnection()
    const name = `kittycad-modeling-projects-${uuidv4()}`
    const tmpProjectDir = path.join(os.tmpdir(), name)
    await fs.mkdir(tmpProjectDir, { recursive: true })
    try {
      await fs.mkdir(path.join(tmpProjectDir, 'folder.kcl'))
      const mixed = path.join(tmpProjectDir, 'model.KcL')
      await fs.writeFile(mixed, '')
      expect(await getCurrentProjectFile(tmpProjectDir, instance)).toBe(mixed)

      await fs.writeFile(path.join(tmpProjectDir, 'other.kcl'), '')
      const state = await getCurrentProjectFile(tmpProjectDir, instance)

      expect(state).toBe(path.join(tmpProjectDir, 'other.kcl'))

      // make sure we didn't create a main.kcl file
      await expect(
        fs.access(path.join(tmpProjectDir, 'main.kcl'))
      ).rejects.toThrow()
    } finally {
      await fs.rm(tmpProjectDir, { recursive: true, force: true })
    }
  })
})
