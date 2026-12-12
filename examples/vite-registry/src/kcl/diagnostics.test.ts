import assert from 'node:assert/strict'
import { test } from 'node:test'
import { editorDiagnostics } from './diagnostics.ts'

test('KCL diagnostics select the source token after a multibyte comment', () => {
  const code = '// 😃\nx = )'
  const result = editorDiagnostics(code, [
    { sourceRange: [12, 13, 0], severity: 'Fatal', message: 'Unexpected token: )' },
    { sourceRange: [0, 1, 1], severity: 'Warning', message: 'From an imported module' },
  ])

  assert.equal(result.length, 1)
  assert.equal(code.slice(result[0].from, result[0].to), ')')
  assert.equal(result[0].severity, 'error')
})
