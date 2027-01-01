const assets = import.meta.glob<string>(
  '/node_modules/pdfjs-dist/{cmaps/*.bcmap,standard_fonts/*.{pfb,ttf},wasm/*.wasm}',
  { eager: true, query: '?url&no-inline', import: 'default' }
)

const directories = {
  cMapUrl: 'cmaps',
  standardFontDataUrl: 'standard_fonts',
  wasmUrl: 'wasm',
}

export class PdfBinaryDataFactory {
  async fetch({
    kind,
    filename,
  }: {
    kind: keyof typeof directories
    filename: string
  }): Promise<Uint8Array> {
    const url =
      assets[`/node_modules/pdfjs-dist/${directories[kind]}/${filename}`]
    if (!url) return Promise.reject(new Error('Missing PDF rendering asset'))
    const response = await fetch(url)
    if (!response.ok)
      return Promise.reject(new Error('Unable to load PDF rendering asset'))
    return new Uint8Array(await response.arrayBuffer())
  }
}
