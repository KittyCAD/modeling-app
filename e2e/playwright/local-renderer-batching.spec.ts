import { expect, test } from '@e2e/playwright/zoo-test'
import { LOCAL_WEBGPU_BATCH_FACES } from '@src/clientSideScene/localRenderer/config'

// A sketch block for a square, so the model below stays readable.
function square(name: string, x: number, y: number, size: number) {
  const [x1, y1] = [x + size, y + size]
  return `${name} = sketch(on = XY) {
  bottom = line(start = [var ${x}mm, var ${y}mm], end = [var ${x1}mm, var ${y}mm])
  right = line(start = [var ${x1}mm, var ${y}mm], end = [var ${x1}mm, var ${y1}mm])
  top = line(start = [var ${x1}mm, var ${y1}mm], end = [var ${x}mm, var ${y1}mm])
  left = line(start = [var ${x}mm, var ${y1}mm], end = [var ${x}mm, var ${y}mm])
  coincident([bottom.end, right.start])
  coincident([right.end, top.start])
  coincident([top.end, left.start])
  coincident([left.end, bottom.start])
}
`
}

// Faces made in different ways, any of which the engine could start to export
// differently. Curved transparent faces are left out: they're never batched.
const model = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)

${square('boxProfile', 0, 0, 10)}box = region(segments = [boxProfile.bottom, boxProfile.right])
  |> extrude(length = 10mm)
  |> patternLinear3d(instances = 3, distance = 15mm, axis = X)

cylinderProfile = sketch(on = XY) {
  perimeter = circle(start = [var 5mm, var 40mm], center = [var 0mm, var 40mm])
}
cylinder = region(segments = [cylinderProfile.perimeter])
  |> extrude(length = 15mm)
mirrored = mirror3d(cylinder, across = XZ)

ringProfile = sketch(on = XZ) {
  bottom = line(start = [var -40mm, var 20mm], end = [var -30mm, var 20mm])
  right = line(start = [var -30mm, var 20mm], end = [var -30mm, var 24mm])
  top = line(start = [var -30mm, var 24mm], end = [var -40mm, var 24mm])
  left = line(start = [var -40mm, var 24mm], end = [var -40mm, var 20mm])
  coincident([bottom.end, right.start])
  coincident([right.end, top.start])
  coincident([top.end, left.start])
  coincident([left.end, bottom.start])
}
ring = revolve(region(segments = [ringProfile.bottom, ringProfile.right]), axis = X)

${square('turnedProfile', 60, 0, 10)}turned = region(segments = [turnedProfile.bottom, turnedProfile.right])
  |> extrude(length = 10mm)
  |> translate(z = 20mm)
  |> rotate(yaw = 30deg)

${square('glassProfile', 60, 30, 10)}glass = region(segments = [glassProfile.bottom, glassProfile.right])
  |> extrude(length = 10mm)
  |> appearance(color = "#4FA3E0", opacity = 40)
`

// This test ensures batching works.
// If the engine's glTF exporter switches to a different structure (non-interleaved,
// indexed buffers, etc) batching can break. Rendering would still work, but only face
// by face so nothing would fail except it would be slower.
test(
  'batches every face the engine exports',
  { tag: '@web' },
  async ({ page, homePage, scene, editor }) => {
    test.skip(
      !LOCAL_WEBGPU_BATCH_FACES,
      'Faces are only batched with LOCAL_WEBGPU_BATCH_FACES'
    )
    await page.setBodyDimensions({ width: 1200, height: 800 })
    await homePage.goToModelingScene()
    await scene.settled()
    await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', model))
    await scene.waitForModelReady()

    type Attribute = {
      isInterleavedBufferAttribute?: boolean
      itemSize: number
      offset?: number
      data?: { stride: number }
    }
    type Face = {
      geometry: { attributes: Record<string, Attribute>; index: unknown }
      matrixWorld: { equals: (other: unknown) => boolean }
      material: { transparent: boolean }
    }
    type DrawnFaces = { faces: Face[]; batches: unknown[]; unbatched: Face[] }

    // The faces are merged into batches after the face depth bias.
    await expect
      .poll(() =>
        scene.streamWrapper.evaluate(
          (element) =>
            (
              element.playwrightScene!.sceneInfra!.localRenderer as unknown as {
                drawnFaces: unknown
              }
            ).drawnFaces !== null
        )
      )
      .toBe(true)
    const drawn = await scene.streamWrapper.evaluate((element) => {
      const faces = (
        element.playwrightScene!.sceneInfra!.localRenderer as unknown as {
          drawnFaces: DrawnFaces
        }
      ).drawnFaces
      // How each face is stored, to show what changed in the export.
      const describe = ({ geometry, matrixWorld, material }: Face) => ({
        attributes: Object.fromEntries(
          Object.entries(geometry.attributes).map(([name, attribute]) => [
            name,
            attribute.isInterleavedBufferAttribute
              ? `interleaved, stride ${attribute.data?.stride}, offset ${attribute.offset}`
              : `separate, ${attribute.itemSize} components`,
          ])
        ),
        indexed: geometry.index !== null,
        inWorldSpace: matrixWorld.equals(
          new (matrixWorld.constructor as new () => unknown)()
        ),
        transparent: material.transparent,
      })
      return {
        faces: faces.faces.length,
        batches: faces.batches.length,
        unbatched: faces.unbatched.slice(0, 3).map(describe),
      }
    })

    expect(drawn.faces).toBeGreaterThan(0)
    expect(drawn.batches).toBeGreaterThan(0)
    // If this fails, the engine exports faces in a way that canBatch in
    // faceBatches.ts doesn't batch, so they're drawn one by one, which is slow.
    expect(drawn.unbatched).toEqual([])
  }
)
