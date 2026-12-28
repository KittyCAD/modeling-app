import type {
  Camera,
  Texture,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
} from 'three'
import {
  LOCAL_WEBGPU_GTAO_SAMPLES,
  LOCAL_WEBGPU_GTAO_USE_DENOISE,
  LOCAL_WEBGPU_GTAO_USE_NORMAL_MRT,
} from '@src/clientSideScene/localRenderer/config'
import type DenoiseNode from 'three/examples/jsm/tsl/display/DenoiseNode.js'
import { denoise } from 'three/examples/jsm/tsl/display/DenoiseNode.js'
import type GTAONode from 'three/examples/jsm/tsl/display/GTAONode.js'
import { ao } from 'three/examples/jsm/tsl/display/GTAONode.js'
import { mrt, normalView, output, pass, vec3, vec4 } from 'three/tsl'
import {
  type Node,
  type PassNode,
  RenderPipeline,
  type WebGPURenderer,
} from 'three/webgpu'

// The installed typings omit support for reconstructing normals from depth.
type CreateAmbientOcclusion = (
  depthNode: Node,
  normalNode: Node | null,
  camera: Camera
) => GTAONode
export type AmbientOcclusionPipeline = {
  camera: PerspectiveCamera | OrthographicCamera
  pipeline: RenderPipeline
  scenePass: PassNode
  aoPass: GTAONode
  denoisePass: DenoiseNode | null
  denoiseNoiseTexture: Texture | null
}
export function configureAmbientOcclusion(
  radius: number,
  aoPass: GTAONode,
  denoisePass?: DenoiseNode | null
) {
  aoPass.radius.value = radius
  aoPass.thickness.value = radius * 3
  aoPass.scale.value = 1
  aoPass.samples.value = LOCAL_WEBGPU_GTAO_SAMPLES
  if (denoisePass) {
    denoisePass.depthPhi.value = radius * 3
  }
}

export function disposeAmbientOcclusionPipeline(
  effect: AmbientOcclusionPipeline | null
) {
  effect?.pipeline.dispose()
  effect?.scenePass.dispose()
  effect?.aoPass.dispose()
  effect?.denoiseNoiseTexture?.dispose()
  effect?.denoisePass?.dispose()
}

export function createAmbientOcclusionPipeline(
  renderer: WebGPURenderer,
  scene: Scene,
  camera: PerspectiveCamera | OrthographicCamera,
  radius: number
): AmbientOcclusionPipeline {
  // GTAO expects a regular depth texture. The renderer itself can keep
  // using MSAA, but this intermediate pass must be single-sampled.
  const scenePass = pass(scene, camera, {
    samples: 0,
  })
  if (LOCAL_WEBGPU_GTAO_USE_NORMAL_MRT) {
    scenePass.setMRT(
      mrt({
        output,
        normal: normalView,
      })
    )
  }
  const scenePassColor = LOCAL_WEBGPU_GTAO_USE_NORMAL_MRT
    ? scenePass.getTextureNode('output')
    : scenePass.getTextureNode()
  const scenePassNormal = LOCAL_WEBGPU_GTAO_USE_NORMAL_MRT
    ? scenePass.getTextureNode('normal')
    : null
  const scenePassDepth = scenePass.getTextureNode('depth')
  const aoPass = (ao as CreateAmbientOcclusion)(
    scenePassDepth,
    scenePassNormal,
    camera
  )
  aoPass.resolutionScale = 0.5
  const denoisePass = LOCAL_WEBGPU_GTAO_USE_DENOISE
    ? denoise(
        aoPass.getTextureNode(),
        scenePassDepth,
        scenePassNormal as Node,
        camera
      )
    : null
  const denoiseNoiseTexture = denoisePass
    ? (denoisePass.noiseNode as unknown as { value: Texture }).value
    : null
  configureAmbientOcclusion(radius, aoPass, denoisePass)

  const pipeline = new RenderPipeline(renderer)
  pipeline.outputColorTransform = false
  // DenoiseNode produces vec4, but the bundled declaration omits its
  // TempNode output type.
  const aoOutput = denoisePass
    ? vec4(denoisePass as unknown as Node<'vec4'>)
    : aoPass.getTextureNode()
  // Preserve some indirect light even at maximum occlusion while leaving
  // enough contrast to make the setting visibly effective.
  const ambientOcclusion = aoOutput.r.mul(0.8).add(0.2)
  pipeline.outputNode = scenePassColor.mul(vec4(vec3(ambientOcclusion), 1))

  return {
    camera,
    pipeline,
    scenePass,
    aoPass,
    denoisePass,
    denoiseNoiseTexture,
  }
}
