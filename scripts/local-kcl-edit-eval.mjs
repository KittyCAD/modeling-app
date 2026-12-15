import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium } from 'playwright'
import { createServer } from 'vite'
import viteTsconfigPaths from 'vite-tsconfig-paths'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const server = await createServer({
  configFile: false,
  root,
  plugins: [viteTsconfigPaths()],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
})
const basic = (
  sketch,
  region,
  body,
  unit = 'mm'
) => `@settings(kclVersion = 3.0, defaultLengthUnit = ${unit})
${sketch} = sketch(on = XY) {
  circle1 = circle(start = [var 12${unit}, var 0${unit}], center = [var 0${unit}, var 0${unit}])
}
${region} = region(segments = [${sketch}.circle1])${body ? `\n${body} = extrude(${region}, length = 30${unit})` : ''}`

const cases = [
  {
    name: 'extrude-1',
    code: basic('profileA', 'diskRegion'),
    selection: 'Selected Profile: diskRegion',
    prompt: 'Pull this profile out by 15 mm',
    expect: /extrude\(diskRegion, length = 15mm\)/,
  },
  {
    name: 'extrude-2',
    code: basic('s1', 'myRegion', null, 'in'),
    selection: 'Selected Profile: myRegion',
    prompt: 'Extrude the selected sketch 0.75 in',
    expect: /extrude\(myRegion, length = 0\.75in\)/,
  },
  {
    name: 'extrude-3',
    code: basic('circleSketch', 'annulus', null, 'cm'),
    selection: 'Selected Profile: annulus',
    prompt: 'Make the selected region 2 cm deep',
    expect: /extrude\(annulus, length = 2cm\)/,
  },
  {
    name: 'extrude-4',
    code: basic('profileOne', 'ringRegion'),
    selection: 'Selected Profile: ringRegion',
    prompt: 'Turn this 2D profile into a 7 mm tall solid',
    expect: /extrude\(ringRegion, length = 7mm\)/,
  },
  {
    name: 'extrude-5',
    code: basic('sketch42', 'plateRegion'),
    selection: 'Selected Profile: plateRegion',
    prompt: 'Extrude plateRegion by 4.5mm',
    expect: /extrude\(plateRegion, length = 4\.5mm\)/,
  },
  {
    name: 'extrude-existing-name',
    code: `${basic('profileB', 'regionB')}
priorRegion = region(segments = [profileB.circle1])
extrude001 = extrude(priorRegion, length = 30mm)`,
    selection: 'Selected Profile: regionB',
    prompt: 'Extrude the selected profile by 3 mm',
    expect: /^extrude002 = extrude\(regionB, length = 3mm\)$/,
  },
  {
    name: 'extrude-long-code',
    code: `${basic('longSketch', 'longRegion')}
${Array.from({ length: 210 }, (_, index) => `padding${index.toString().padStart(3, '0')} = ${index}mm`).join('\n')}`,
    selection: 'Selected Profile: longRegion',
    prompt: 'Extrude this profile by 3 mm',
    expect: /^extrude001 = extrude\(longRegion, length = 3mm\)$/,
  },
  {
    name: 'shell-1',
    code: basic('outerSketch', 'outerRegion', 'tubeSolid'),
    selection:
      'Selected Body: tubeSolid; Selected Face: faceId(tubeSolid, index = 3)',
    prompt: 'Hollow this part with 2 mm wall thickness',
    expect:
      /shell\(tubeSolid, faces = \[faceId\(tubeSolid, index = 3\)\], thickness = 2mm\)/,
  },
  {
    name: 'shell-2',
    code: basic('s1', 'r1', 'firstBody', 'in'),
    selection:
      'Selected Body: firstBody; Selected Face: faceId(firstBody, index = 5)',
    prompt: 'Shell the selected solid, removing this face, to 0.125 in',
    expect:
      /shell\(firstBody, faces = \[faceId\(firstBody, index = 5\)\], thickness = 0\.125in\)/,
  },
  {
    name: 'shell-3',
    code: basic('roundSketch', 'disk', 'housing'),
    selection:
      'Selected Body: housing; Selected Face: faceId(housing, index = 2)',
    prompt: 'Make this a hollow housing with 1.5mm walls',
    expect:
      /shell\(housing, faces = \[faceId\(housing, index = 2\)\], thickness = 1\.5mm\)/,
  },
  {
    name: 'shell-4',
    code: basic('profile77', 'r77', 'extrudedTube'),
    selection:
      'Selected Body: extrudedTube; Selected Face: faceId(extrudedTube, index = 0)',
    prompt: 'Remove the selected face and keep a 3 mm wall',
    expect:
      /shell\(extrudedTube, faces = \[faceId\(extrudedTube, index = 0\)\], thickness = 3mm\)/,
  },
  {
    name: 'shell-existing-name',
    code: basic('profileC', 'regionC', 'shell001'),
    selection:
      'Selected Body: shell001; Selected Face: faceId(shell001, index = 2)',
    prompt: 'Hollow this part with 1 mm walls',
    expect:
      /^shell002 = shell\(shell001, faces = \[faceId\(shell001, index = 2\)\], thickness = 1mm\)$/,
  },
  {
    name: 'fillet-1',
    code: basic('bracketSketch', 'bracketRegion', 'bracketBlank'),
    selection:
      'Selected Body: bracketBlank; Selected Edge: { sideFaces = [faceId(bracketBlank, index = 2), faceId(bracketBlank, index = 6)] }',
    prompt: 'Round this edge to a 1 mm radius',
    expect:
      /fillet\(bracketBlank, edges = \[\{ sideFaces = \[faceId\(bracketBlank, index = 2\), faceId\(bracketBlank, index = 6\)\] \}\], radius = 1mm\)/,
  },
  {
    name: 'fillet-2',
    code: basic('s2', 'r2', 'solid2', 'cm'),
    selection:
      'Selected Body: solid2; Selected Edge: { sideFaces = [faceId(solid2, index = 5), faceId(solid2, index = 1)] }',
    prompt: 'Add a 0.5 cm fillet to the selected edge',
    expect:
      /fillet\(solid2, edges = \[\{ sideFaces = \[faceId\(solid2, index = 5\), faceId\(solid2, index = 1\)\] \}\], radius = 0\.5cm\)/,
  },
  {
    name: 'fillet-3',
    code: basic('cupSketch', 'cupRegion', 'cupBody'),
    selection:
      'Selected Body: cupBody; Selected Edge: { sideFaces = [faceId(cupBody, index = 0), faceId(cupBody, index = 4)] }',
    prompt: 'Put a 3mm round on this edge',
    expect:
      /fillet\(cupBody, edges = \[\{ sideFaces = \[faceId\(cupBody, index = 0\), faceId\(cupBody, index = 4\)\] \}\], radius = 3mm\)/,
  },
  {
    name: 'fillet-4',
    code: basic('profile7', 'region7', 'body7'),
    selection:
      'Selected Body: body7; Selected Edge: { sideFaces = [faceId(body7, index = 1), faceId(body7, index = 3)] }',
    prompt: 'Fillet the highlighted edge by 2.25 mm',
    expect:
      /fillet\(body7, edges = \[\{ sideFaces = \[faceId\(body7, index = 1\), faceId\(body7, index = 3\)\] \}\], radius = 2\.25mm\)/,
  },
  {
    name: 'fillet-existing-name',
    code: basic('profileD', 'regionD', 'fillet001'),
    selection:
      'Selected Body: fillet001; Selected Edge: { sideFaces = [faceId(fillet001, index = 1), faceId(fillet001, index = 2)] }',
    prompt: 'Round the selected edge by 2 mm',
    expect:
      /^fillet002 = fillet\(fillet001, edges = \[\{ sideFaces = \[faceId\(fillet001, index = 1\), faceId\(fillet001, index = 2\)\] \}\], radius = 2mm\)$/,
  },
  {
    name: 'appearance-selected-face',
    code: `${basic('blockSketch', 'blockRegion', 'block')}\nappearance001 = appearance(block, color = "#00FF00")`,
    selection:
      'Selected Body: block; Selected Face: faceId(block, index = 4)',
    prompt: 'change the colour of this to white',
    expect: /^appearance002 = appearance\(block, color = "#FFFFFF"\)$/,
  },
  {
    name: 'appearance-selected-body',
    code: basic('shapeSketch', 'shapeRegion', 'shapeBody'),
    selection: 'Selected Body: shapeBody',
    prompt: 'make this blue',
    expect: /^appearance001 = appearance\(shapeBody, color = "#0000FF"\)$/,
  },
  {
    name: 'appearance-color-wording',
    code: basic('partSketch', 'partRegion', 'partBody'),
    selection: 'Selected Body: partBody',
    prompt: 'Set this part color to orange',
    expect: /^appearance001 = appearance\(partBody, color = "#FFA500"\)$/,
  },
  {
    name: 'appearance-hex',
    code: basic('caseSketch', 'caseRegion', 'caseBody'),
    selection:
      'Selected Body: caseBody; Selected Face: faceId(caseBody, index = 1)',
    prompt: 'Change the colour of this to #A1B2C3',
    expect: /^appearance001 = appearance\(caseBody, color = "#A1B2C3"\)$/,
  },
  {
    name: 'unsupported-1',
    code: basic('s3', 'r3', 'body3'),
    selection: 'Selected Body: body3',
    prompt: 'Make this red and blue',
    expect: /^$/,
  },
  {
    name: 'unsupported-2',
    code: basic('s4', 'r4'),
    selection: 'Selected Profile: r4',
    prompt: 'What is a fillet?',
    expect: /^$/,
  },
]

let context
try {
  await server.listen()
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  context = await chromium.launchPersistentContext(
    path.join(root, 'node_modules/.cache/local-modeling-benchmark'),
    { headless: true, ...(executablePath ? { executablePath } : {}) }
  )
  const page = await context.newPage()
  page.setDefaultTimeout(600_000)
  await page.goto('http://127.0.0.1:5173/scripts/local-kcl-edit-probe.html')
  await page.waitForFunction(() => !!window.runProbe)
  let passed = 0
  const selectedCases = cases.filter(
    ({ name }) =>
      !process.env.LOCAL_KCL_CASE || name === process.env.LOCAL_KCL_CASE
  )
  for (const { name, expect: expected, ...input } of selectedCases) {
    const started = Date.now()
    const result = await page.evaluate((input) => window.runProbe(input), {
      ...input,
      useSchema: process.env.LOCAL_KCL_NO_SCHEMA !== '1',
    })
    let append = ''
    try {
      append = JSON.parse(result.text).append
    } catch {}
    const oneAssignment = /^[A-Za-z_][A-Za-z0-9_]* = [^\n;]+$/.test(append)
    const ok = expected.test(append) && (append === '' || oneAssignment)
    if (ok) passed++
    console.log(
      JSON.stringify({
        name,
        ok,
        ms: Date.now() - started,
        append,
        usage: result.usage,
      })
    )
  }
  console.log(JSON.stringify({ passed, total: selectedCases.length }))
} finally {
  await context?.close()
  await server.close()
}
