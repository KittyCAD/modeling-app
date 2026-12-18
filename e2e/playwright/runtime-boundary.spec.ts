import { expect, test } from '@e2e/playwright/zoo-test'

function rectangle(
  name: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number
) {
  return `${name} = sketch(on = XY) {
  a = line(start = [var ${x0}mm, var ${y0}mm], end = [var ${x1}mm, var ${y0}mm])
  b = line(start = [var ${x1}mm, var ${y0}mm], end = [var ${x1}mm, var ${y1}mm])
  c = line(start = [var ${x1}mm, var ${y1}mm], end = [var ${x0}mm, var ${y1}mm])
  d = line(start = [var ${x0}mm, var ${y1}mm], end = [var ${x0}mm, var ${y0}mm])
  coincident([a.end, b.start])
  coincident([b.end, c.start])
  coincident([c.end, d.start])
  coincident([d.end, a.start])
}
${name}Region = region(segments = [${name}.a, ${name}.b, ${name}.c, ${name}.d])`
}

const cases = [
  {
    name: 'open-sheet boundary',
    body: 'sheet',
    y: 0,
    camera: { x: 32, y: -36, z: 25 },
    lookAt: { x: 10, y: 0, z: 6 },
    faceQuery: 'boundaryOf = wallsOf(',
    disambiguation: 'regionIndex(0)',
    count: 4,
    geometry: `
profile = sketch(on = XY) {
  line1 = line(start = [var 0mm, var 0mm], end = [var 20mm, var 0mm])
}
sheet = extrude(profile.line1, length = 12mm, bodyType = SURFACE)
`,
  },
  {
    name: 'hole rim on a plate',
    body: 'plate',
    y: 10,
    camera: { x: 34, y: -24, z: 63 },
    lookAt: { x: 20, y: 15, z: 10 },
    faceQuery: 'boundaryOf = capsOf(',
    disambiguation: 'boundaryLoop = INNER',
    count: 8,
    geometry: `
${rectangle('outline', 0, 0, 40, 30)}
${rectangle('first', 8, 10, 16, 19)}
${rectangle('second', 24, 12, 32, 20)}
base = extrude(outlineRegion, length = 12mm)
firstTool = extrude(firstRegion, length = 30mm) |> translate(z = -5mm)
secondTool = extrude(secondRegion, length = 30mm) |> translate(z = -5mm)
plate = subtract([base], tools = [firstTool, secondTool])[0]
`,
  },
]

for (const fixture of cases) {
  test(`Surface Extrude targets the clicked ${fixture.name} @localRenderer @web`, async ({
    page,
    homePage,
    scene,
    editor,
    toolbar,
    modelingDialog,
  }) => {
    const extrusionTargets: string[] = []
    page.on('websocket', (socket) => {
      if (!new URL(socket.url()).pathname.endsWith('/ws/modeling/commands'))
        return
      socket.on('framesent', ({ payload }) => {
        if (typeof payload !== 'string') return
        const request = JSON.parse(payload)
        for (const { cmd } of request.requests ?? [request]) {
          if (
            cmd?.type === 'extrude' &&
            cmd.distance === 6 &&
            typeof cmd.target === 'string'
          ) {
            extrusionTargets.push(cmd.target)
          }
        }
      })
    })

    await page.setBodyDimensions({ width: 1200, height: 800 })
    await homePage.goToModelingScene()
    await scene.settled()
    await scene.waitForExecutionDoneAfter(() =>
      editor.replaceCode(
        '',
        `@settings(kclVersion = 3.0, defaultLengthUnit = mm, experimentalFeatures = allow)
${fixture.geometry}`
      )
    )
    await editor.closePane()
    await scene.moveCameraTo(fixture.camera, fixture.lookAt)

    const findTopEdge = (height: number) =>
      page.evaluate(
        async ({ height, bodyName, edgeY }) => {
          const manager = document.querySelector('[data-testid="stream"]')
            ?.playwrightModeling?.behavior.presentation.value?.playwrightModel
          if (!manager) throw new Error('No active modeling view')
          const solid = manager.variables[bodyName]
          const body =
            solid?.type === 'Solid'
              ? manager.sceneInfra.localRenderer?.edgeSelectionTopology(
                  solid.value.id
                )?.body
              : undefined
          if (!body)
            throw new Error(`Could not find the topology of ${bodyName}`)
          for (const [id] of body.edges) {
            const result = await manager.engineCommandManager.sendSceneCommand({
              type: 'modeling_cmd_req',
              cmd_id: crypto.randomUUID(),
              cmd: { type: 'curve_get_end_points', curve_id: id },
            })
            const response = Array.isArray(result) ? result[0] : result
            if (
              !response ||
              !('resp' in response) ||
              response.resp.type !== 'modeling'
            )
              continue
            const command = response.resp.data.modeling_response
            if (command.type !== 'curve_get_end_points') continue
            if (
              [command.data.start, command.data.end].every(
                ({ y, z }) =>
                  Math.abs(y - edgeY) < 1e-6 && Math.abs(z - height) < 1e-6
              )
            )
              return id
          }
          throw new Error('Could not find the top boundary edge')
        },
        { height, bodyName: fixture.body, edgeY: fixture.y }
      )

    const picked = await findTopEdge(12)
    await toolbar.extrudeButton.click()
    await modelingDialog.selection('Profiles').click()
    const [click] = await scene.findEntity('edge', picked)
    await click()
    await toolbar.expectSelection('1 edge')
    await modelingDialog.fillInput('length', '6')
    await modelingDialog.options('body type').selectOption({ label: 'Surface' })
    await modelingDialog.options('method').selectOption({ label: 'New' })
    await modelingDialog.submit()
    await scene.settled()

    await editor.expectEditor.toContain('edgesOf(')
    await editor.expectEditor.toContain(fixture.faceQuery)
    await editor.expectEditor.toContain(fixture.disambiguation)
    await editor.expectEditor.toContain(
      `expectCandidateCount = ${fixture.count}`
    )
    await expect.poll(() => extrusionTargets).toEqual([picked])

    extrusionTargets.length = 0
    await scene.waitForExecutionDoneAfter(() =>
      editor.replaceCodeByTyping('length = 12mm', 'length = 16mm')
    )
    const rebuilt = await findTopEdge(16)
    await expect.poll(() => extrusionTargets).toEqual([rebuilt])
  })
}
