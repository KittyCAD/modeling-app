import { readFileSync } from 'node:fs'
import { Window } from 'happy-dom'
import { markdownToPlainText } from '../src/lib/markdown/plainText.ts'

globalThis.document = new Window().document
const pages = JSON.parse(readFileSync(0, 'utf8'))
for (const page of pages) {
  page.text = markdownToPlainText(page.body).replace(/\s+/g, ' ')
}
process.stdout.write(JSON.stringify(pages))
