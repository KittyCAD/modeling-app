import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileResource } from '../file-system/contract.ts'
import { markdownPath } from './paths.ts'
import { renderMarkdown } from './render.ts'

test('relative Markdown paths stay inside the opened folder', () => {
  const fs = { async list() { return [] }, async read() { return new Uint8Array() } }
  const folder = { kind: 'folder', id: 'project', name: 'Project', path: ['project'], fs } as const
  const file: FileResource = { kind: 'file', id: 'notes', name: 'notes.md', path: ['project', 'docs', 'notes.md'], fs, folder }
  assert.deepEqual(markdownPath(file, '../cover%20art.png'), ['cover art.png'])
  for (const invalid of ['../../other.txt', '%2e%2e/%2e%2e/other.txt', '%2Fetc/passwd', 'https://example.test/a']) {
    assert.equal(markdownPath(file, invalid), undefined)
  }
})

test('the preview keeps project references inert until the view resolves them', () => {
  const markup = renderMarkdown('# Draft\n\n[Notes](../notes.md) ![Cover](cover.png)\n\n<script>alert(1)</script>\n\n[Unsafe](javascript:alert)')
  assert.match(markup, /<h1>Draft<\/h1>/)
  assert.match(markup, /data-project-link="\.\.\/notes\.md"/)
  assert.match(markup, /data-project-image="cover\.png"/)
  assert.doesNotMatch(markup, /<script\b|\ssrc=|href="javascript:/i)
})
