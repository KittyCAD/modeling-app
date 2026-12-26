import type { SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import { guideDrawing } from '@src/lib/workInstructions/guideDrawing'
import {
  dimension,
  duration,
  type Plan,
} from '@src/lib/workInstructions/sequence'

export function escapeText(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export async function guide(
  model: SolidModel,
  plan: Plan,
  warnings: string[][],
  signal: AbortSignal,
  onProgress: (n: number) => void
) {
  const view = guideDrawing(model)
  const pages: string[] = []
  const safe = escapeText

  try {
    for (const [index, step] of plan.steps.entries()) {
      signal.throwIfAborted()
      const part = model.parts.find((p) => p.key === step.part)
      if (!part) {
        return Promise.reject(new Error('The assembly changed. Try again.'))
      }
      const { image, detail } = view.draw(plan.steps, index, part)
      pages.push(
        '<article><header><b>ZOO &nbsp; / &nbsp; ' +
          safe(plan.title) +
          '</b><span>Rev ' +
          safe(plan.revision) +
          ' · ' +
          (index + 1) +
          ' / ' +
          plan.steps.length +
          '</span></header>' +
          '<h1>' +
          safe(step.title) +
          '</h1><p>' +
          safe(part.label) +
          ' · ' +
          dimension(part) +
          ' · ' +
          duration(step.seconds) +
          '</p>' +
          (detail
            ? '<div class="views"><b>Location · X-ray</b><b>Part detail</b></div>'
            : '') +
          '<img alt="' +
          safe(part.label) +
          (detail
            ? ' in blue, shown through the assembly on the left and separately on the right'
            : ' in blue') +
          '" src="' +
          image +
          '">' +
          '<h3>' +
          (step.kind === 'place'
            ? `Assembly · from ${step.from}`
            : 'Inspection') +
          '</h3><p>' +
          safe(step.instruction) +
          '</p>' +
          (step.tool
            ? `<h3>Tools and materials</h3><p>${safe(step.tool)}</p>`
            : '') +
          '<section><label><input type="checkbox"> ' +
          safe(step.check || 'Define the required check before use.') +
          '</label></section>' +
          warnings[index]
            .map((w) => `<p class="warning">${safe(w)}</p>`)
            .join('') +
          '<footer>Draft for review · Verify the sequence, tooling and safety requirements before use.</footer></article>'
      )
      onProgress(index + 1)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  } finally {
    view.dispose()
  }
  signal.throwIfAborted()
  const css =
    'body{font:16px/1.5 system-ui;color:#1b293e;background:#edf2f8;margin:0}article{max-width:780px;margin:24px auto;padding:32px 46px;background:white;break-after:page}article:last-child{break-after:auto}header{display:flex;justify-content:space-between;border-bottom:1px solid #bbc5d3;padding-bottom:14px;color:#415579}h3{font-size:14px;margin-bottom:2px;color:#205ab6}p,section,header,h1{overflow-wrap:anywhere;white-space:pre-line}p,h1{margin:4px 0 12px}h1{margin-top:18px}.views{display:grid;grid-template-columns:62.5% 37.5%;font-size:13px;color:#365576;break-after:avoid}.views b{padding:6px 0;text-align:center}img{display:block;width:100%;height:auto;object-fit:contain;border-radius:5px}section{background:#ecf6ef;padding:12px;margin:14px 0}footer{font-size:12px;border-top:1px solid #ccd5df;padding-top:10px;color:#52657f}.warning{color:#8a4d02}@media print{body{background:white}article{padding:0;margin:0;max-width:none}img,.views{width:100%;max-width:60vh;margin:auto}section{border:1px solid #222}header,section,img{break-inside:avoid}}'
  return new Blob(
    [
      '<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; img-src data:; style-src &#39;unsafe-inline&#39;"><meta name="viewport" content="width=device-width"><title>' +
        safe(plan.title) +
        '</title><style>' +
        css +
        '</style><body>',
      ...pages,
      '</body></html>',
    ],
    { type: 'text/html' }
  )
}
