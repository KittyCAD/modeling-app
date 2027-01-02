import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { KclVersion } from '@rust/kcl-lib/bindings/KclVersion'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import {
  getKclLanguageVersion,
  isAtLeastKclV3,
  programUsesKclV3,
} from '@src/lang/kclLanguageVersion'
import { newKclFile } from '@src/lang/project'
import type { Program } from '@src/lang/wasm'
import { parse } from '@src/lang/wasm'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import { isKclVersionAvailable } from '@src/lib/kclVersionRange'
import { err } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { beforeAll, describe, expect, it } from 'vitest'

const WASM_PATH = join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
let instanceInThisFile: ModuleType | undefined

beforeAll(async () => {
  instanceInThisFile = await loadAndInitialiseWasmInstance(WASM_PATH)
})

const getInstance = (): ModuleType => {
  if (!instanceInThisFile) {
    throw new Error('Expected wasm instance to be initialized')
  }
  return instanceInThisFile
}

it('creates KCL 3 entry points for new projects', () => {
  const instance = getInstance()
  const code = newKclFile(undefined, 'mm', instance)
  if (err(code)) {
    throw code
  }
  expect(getKclLanguageVersion(code, instance)).toBe('3.0')
})

it('requires stable KCL 3 for new sample projects', () => {
  const samples = join(process.cwd(), 'public/kcl-samples')
  // These projects still need Engine fixes. Remove each exception when it migrates.
  const pending = new Set([
    'crash-box',
    'enclosure',
    'exhaust-manifold',
    'hex-nut-with-chamfer',
    'usb-c',
  ])
  for (const entry of readdirSync(samples, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue
    }
    const path = join(samples, entry.name, 'main.kcl')
    const code = readFileSync(path, 'utf8')
    const version = getKclLanguageVersion(code, getInstance())
    if (pending.has(entry.name) && version === '2.0') {
      continue
    }
    expect(version, path).toBe('3.0')
  }
})

const parseProgram = (code: string): Node<Program> => {
  const result = parse(code, getInstance())
  if (err(result)) {
    throw result
  }
  if (!result.program) {
    throw new Error('Expected parse to return a program')
  }
  return result.program
}

describe('isAtLeastKclV3', () => {
  it.each<[KclVersion, boolean]>([
    ['1.0', false],
    ['2.0', false],
    ['3.0-preview', true],
    ['3.0', true],
  ])('returns %s -> %s', (version, expected) => {
    expect(isAtLeastKclV3(version)).toBe(expected)
  })

  it('treats missing versions as pre-3.0', () => {
    expect(isAtLeastKclV3(null)).toBe(false)
    expect(isAtLeastKclV3(undefined)).toBe(false)
  })
})

describe('getKclLanguageVersion', () => {
  it.each<[string, KclVersion]>([
    ['', '1.0'],
    ['x = 1', '1.0'],
    ['@settings(defaultLengthUnit = mm)\nx = 1', '1.0'],
    ['@settings(kclVersion = 1.0)\nx = 1', '1.0'],
    ['@settings(kclVersion = 2.0)\nx = 1', '2.0'],
    ['@settings(kclVersion = "3.0-preview")\nx = 1', '3.0-preview'],
    ['@settings(kclVersion = 3.0)\nx = 1', '3.0'],
    ['@settings(kclVersion = "3.0")\nx = 1', '3.0'],
  ])('resolves %j to %s using Wasm', (code, expected) => {
    expect(getKclLanguageVersion(code, getInstance())).toBe(expected)
    expect(getKclLanguageVersion(parseProgram(code), getInstance())).toBe(
      expected
    )
  })

  it('returns parse diagnostics and no version when there is no root program', () => {
    const result = parse('@settings(kclVersion = 3.0)\nx =', getInstance())
    if (err(result)) {
      throw result
    }
    expect(result.program).toBeNull()
    expect(result.kclVersion).toBeNull()
    expect(result.errors.length).toBeGreaterThan(0)
  })

  it.each([
    '@settings(kclVersion = "abcd")',
    '@settings(kclVersion = 2.0)\nx =',
  ])('does not supply a fallback for invalid source: %s', (code) => {
    expect(getKclLanguageVersion(code, getInstance())).toBeInstanceOf(Error)
  })
})

describe('isKclVersionAvailable Wasm bridge', () => {
  it('passes a range to Rust and returns its boolean result', () => {
    const range = { addedIn: '2.0', removedIn: '3.0' }
    expect(isKclVersionAvailable('2.0', range, getInstance())).toBe(true)
    expect(isKclVersionAvailable('3.0', range, getInstance())).toBe(false)
  })

  it('surfaces invalid-boundary errors from Rust', () => {
    expect(() =>
      isKclVersionAvailable('3.0', { addedIn: 'invalid' }, getInstance())
    ).toThrow()
  })
})

describe('programUsesKclV3', () => {
  it('returns true for a stable 3.0 program', () => {
    const program = parseProgram(`@settings(kclVersion = 3.0)
x = 1`)
    expect(programUsesKclV3(program, getInstance())).toBe(true)
  })

  it('returns true for a 3.0-preview program', () => {
    const program = parseProgram(`@settings(kclVersion = "3.0-preview")
x = 1`)
    expect(programUsesKclV3(program, getInstance())).toBe(true)
  })

  it('returns false for a 2.0 program', () => {
    const program = parseProgram(`@settings(kclVersion = 2.0)
x = 1`)
    expect(programUsesKclV3(program, getInstance())).toBe(false)
  })

  it('returns false for a program without settings', () => {
    const program = parseProgram(`x = 1`)
    expect(programUsesKclV3(program, getInstance())).toBe(false)
  })

  it('returns false for settings without a kclVersion', () => {
    const program = parseProgram(`@settings(defaultLengthUnit = in)
x = 1`)
    expect(programUsesKclV3(program, getInstance())).toBe(false)
  })
})
