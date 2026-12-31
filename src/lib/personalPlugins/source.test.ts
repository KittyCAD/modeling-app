import {
  compilePlugin,
  parsePluginManifest,
} from '@src/lib/personalPlugins/source'
import { describe, expect, it } from 'vitest'

const metadata = (fields = 'apiVersion: 1, permissions: []') =>
  `{ id: 'hello', name: 'Hello', ${fields} }`

const plugin = (fields?: string) =>
  `export default { metadata: ${metadata(fields)}, activate() {} }`

describe('plugin source inspection', () => {
  it.each([
    "import fs from 'node:fs'; fs.readFileSync('a')",
    "import('other')",
    "require('other')",
  ])('reports runtime dependencies before activation: %s', async (prelude) => {
    expect(await compilePlugin(prelude + '\n' + plugin())).toEqual(
      expect.objectContaining({
        message: expect.stringContaining('Bundle private libraries'),
      })
    )
  })

  it.each([
    "dependencies: { other: '^1' }",
    'dependencies: []',
    "peerDependencies: ['other']",
  ])('explains the single-file rule for %s', (field) => {
    expect(
      parsePluginManifest(plugin('apiVersion: 1, permissions: [], ' + field))
    ).toEqual(
      expect.objectContaining({
        message: expect.stringContaining('Bundle private libraries'),
      })
    )
  })

  it.each(['1', '01.2.3', '1.0.0-beta', 'latest', '^1.2.3'])(
    'rejects a non-release label %s',
    (version) => {
      expect(
        parsePluginManifest(
          plugin(`apiVersion: 1, permissions: [], version: "${version}"`)
        )
      ).toBeInstanceOf(Error)
    }
  )

  it('reads the default object without executing the module', async () => {
    const result = await compilePlugin(`
const helper = () => { throw new Error('must not run') }
helper()
${plugin()}
`)
    expect(result).toMatchObject({
      manifest: {
        id: 'hello',
        name: 'Hello',
        apiVersion: 1,
        permissions: { kind: 'supported', permissions: [] },
      },
    })
  })

  it('accepts JS string escapes, comments, and trailing commas', () => {
    const source = String.raw`export default {
  metadata: {
    'id': "hello",
    name: 'Zoo\'s \u{1f98a}',
    description: '  One\nTwo */  ',
    apiVersion: 1,
    permissions: [/* required */ 'ui.notify',],
  },
  activate() {},
}`
    expect(parsePluginManifest(source)).toEqual({
      id: 'hello',
      name: "Zoo's 🦊",
      description: 'One\nTwo */',
      apiVersion: 1,
      permissions: { kind: 'supported', permissions: ['ui.notify'] },
    })
  })

  it.each([
    'apiVersion: 2, permissions: []',
    'apiVersion: 1, permissions: "network"',
    'apiVersion: 1, permissions: [], permission: "network"',
    'apiVersion: 1, permissions: [, "document.read"]',
    'apiVersion: 1, permissions: [...grants]',
    'apiVersion: 1, permissions: getGrants()',
    "apiVersion: 1, ['permissions']: []",
    'apiVersion: 1, get permissions() { return [] }',
    "apiVersion: 1, permissions: [], 'name': 'Other'",
    'apiVersion: 1, permissions: [], ...details',
  ])('rejects invalid metadata: %s', (fields) => {
    expect(parsePluginManifest(plugin(fields))).toBeInstanceOf(Error)
  })

  it.each([
    `// ${plugin()}\nexport default () => {}`,
    `${plugin()}\n${plugin()}`,
    `export default { get metadata() { return ${metadata()} }, activate() {} }`,
    `export default { ['metadata']: ${metadata()}, activate() {} }`,
    `export default { metadata: ${metadata()}, activate() {}, ...override }`,
    `export default { metadata: ${metadata()}, metadata: {}, activate() {} }`,
    `export default { metadata: ${metadata()}, get activate() { return () => {} } }`,
    `export default { metadata: ${metadata()} }`,
  ])('rejects ambiguous default exports: %s', (source) => {
    expect(parsePluginManifest(source)).toBeInstanceOf(Error)
  })

  it('reports TypeScript syntax errors without producing executable output', async () => {
    expect(await compilePlugin(plugin() + '\nconst broken = (')).toBeInstanceOf(
      Error
    )
  })

  it.each(['true', '42', '[]', JSON.stringify('a'.repeat(2001))])(
    'rejects an invalid description: %s',
    (description) => {
      expect(
        parsePluginManifest(
          plugin(`apiVersion: 1, permissions: [], description: ${description}`)
        )
      ).toBeInstanceOf(Error)
    }
  )
})
