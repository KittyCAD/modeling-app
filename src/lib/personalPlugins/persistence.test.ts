import { isPluginId } from '@src/lib/personalPlugins/source'
import {
  createManagedPluginSnapshot,
  isInstallationId,
  isSnapshotReference,
  parsePluginPreferences,
  serializePluginPreferences,
  type PluginPreferences,
} from '@src/lib/personalPlugins/persistence'
import { pluginStorageFixture } from '@src/lib/personalPlugins/testSupport'
import { requireSuccess } from '@src/lib/editors/testViews'
import fc from 'fast-check'
import { parse as parseToml } from 'smol-toml'
import { describe, expect, it } from 'vitest'

const id = '650c2238-e165-4707-b67d-045eebae7cdb'
function preferences(reference = 'a'.repeat(64)): PluginPreferences {
  const pluginId = 'hello'
  if (
    !isPluginId(pluginId) ||
    !isInstallationId(id) ||
    !isSnapshotReference(reference)
  )
    throw new Error('Invalid fixture')
  return {
    version: 1,
    settings: [],
    installations: [
      {
        id,
        pluginId,
        name: 'Hello',
        enabled: true,
        grants: ['ui.notify'],
        source: { kind: 'snapshot', reference },
      },
    ],
  }
}

describe('installed plugin preferences', () => {
  it('round-trips the managed reference and grants without serializing source text', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 15 }), {
          minLength: 64,
          maxLength: 64,
        }),
        (digits) => {
          const reference = digits.map((digit) => digit.toString(16)).join('')
          const original = preferences(reference)
          const serialized = serializePluginPreferences(original)
          const parsedToml = parseToml(serialized)
          expect(parsedToml.installations).toEqual([
            {
              id,
              plugin_id: 'hello',
              name: 'Hello',
              enabled: true,
              source: { kind: 'snapshot', reference },
            },
          ])
          expect(parsePluginPreferences(serialized)).toEqual(original)
        }
      )
    )
  })

  it.each([
    'version = 2\ninstallations = []\ngrants = []',
    'version = 1\ninstallations = []\n[[grants]]\ninstallation_id = "missing"\npermissions = ["ui.notify"]',
    'broken = [',
    serializePluginPreferences(preferences()).replace(
      'a'.repeat(64),
      '../outside.zds.ts'
    ),
  ])(
    'fails closed for unsupported or corrupt stored preferences',
    async (contents) => {
      const fixture = pluginStorageFixture(contents)
      expect(await fixture.storage.load()).toBeInstanceOf(Error)
      expect(fixture.contents).toBe(contents)
    }
  )

  it('rejects duplicate installation identities and unsupported grants', () => {
    const duplicate = preferences()
    expect(
      parsePluginPreferences(
        serializePluginPreferences({
          ...duplicate,
          installations: [
            ...duplicate.installations,
            ...duplicate.installations,
          ],
        })
      )
    ).toBeInstanceOf(Error)
    expect(
      parsePluginPreferences(
        serializePluginPreferences(duplicate).replace(
          'ui.notify',
          'network.request'
        )
      )
    ).toBeInstanceOf(Error)
  })

  it('detects stale writes without overwriting another window', async () => {
    const fixture = pluginStorageFixture()
    const first = requireSuccess(await fixture.storage.load())
    const second = requireSuccess(await fixture.storage.load())
    const oldSource = requireSuccess(await createManagedPluginSnapshot('first'))
    const newSource = requireSuccess(
      await createManagedPluginSnapshot('second')
    )
    requireSuccess(
      await fixture.storage.save(
        preferences(oldSource.reference),
        first.token,
        oldSource
      )
    )
    expect(
      await fixture.storage.save(
        preferences(newSource.reference),
        second.token,
        newSource
      )
    ).toBeInstanceOf(Error)
    expect([...fixture.files.keys()]).toEqual([
      fixture.snapshotPath(oldSource.reference),
    ])
    expect(await fixture.storage.readSnapshot(oldSource.reference)).toBe(
      'first'
    )
  })

  it('copies exact UTF-8 source and refuses a changed managed copy', async () => {
    const fixture = pluginStorageFixture()
    const source = '\uFEFF// Reviewed café 🐝 with """\r\n'
    const snapshot = requireSuccess(await createManagedPluginSnapshot(source))
    requireSuccess(
      await fixture.storage.save(
        preferences(snapshot.reference),
        null,
        snapshot
      )
    )
    expect(fixture.contents).not.toContain('Reviewed')
    expect(await fixture.storage.readSnapshot(snapshot.reference)).toBe(source)
    fixture.files.set(
      fixture.snapshotPath(snapshot.reference),
      new TextEncoder().encode('changed')
    )
    await expect(
      fixture.storage.readSnapshot(snapshot.reference)
    ).rejects.toThrow('differs from the approved copy')
  })

  it('can reopen the original installation after a partial write during an identical reinstall', async () => {
    const fixture = pluginStorageFixture()
    const source = requireSuccess(await createManagedPluginSnapshot('original'))
    const original = preferences(source.reference)
    const installed = requireSuccess(
      await fixture.storage.save(original, null, source)
    )
    for (const fail of [fixture.failSourceWrites, fixture.failWrites]) {
      fail(new Error('Disk full'))
      expect(
        await fixture.storage.save(original, installed.token, source)
      ).toBeInstanceOf(Error)
      fail(undefined)
      expect(requireSuccess(await fixture.storage.load())).toEqual(installed)
      expect(await fixture.storage.readSnapshot(source.reference)).toBe(
        'original'
      )
      expect([...fixture.files.keys()]).toEqual([
        fixture.snapshotPath(source.reference),
      ])
    }
  })

  it('leaves the installed reference and source in place when replacement fails', async () => {
    const fixture = pluginStorageFixture()
    const oldSource = requireSuccess(
      await createManagedPluginSnapshot('before')
    )
    const newSource = requireSuccess(await createManagedPluginSnapshot('after'))
    const installed = requireSuccess(
      await fixture.storage.save(
        preferences(oldSource.reference),
        null,
        oldSource
      )
    )
    for (const fail of [fixture.failSourceWrites, fixture.failWrites]) {
      fail(new Error('Disk full'))
      expect(
        await fixture.storage.save(
          preferences(newSource.reference),
          installed.token,
          newSource
        )
      ).toBeInstanceOf(Error)
      expect(fixture.contents).toBe(installed.token)
      expect(await fixture.storage.readSnapshot(oldSource.reference)).toBe(
        'before'
      )
      expect(fixture.files.has(fixture.snapshotPath(newSource.reference))).toBe(
        false
      )
      fail(undefined)
    }
    const updated = requireSuccess(
      await fixture.storage.save(
        preferences(newSource.reference),
        installed.token,
        newSource
      )
    )
    expect(fixture.files.has(fixture.snapshotPath(oldSource.reference))).toBe(
      false
    )
    expect(await fixture.storage.readSnapshot(newSource.reference)).toBe(
      'after'
    )
    requireSuccess(
      await fixture.storage.save(
        { ...updated.preferences, installations: [] },
        updated.token
      )
    )
    expect(fixture.files.size).toBe(0)
  })
})
