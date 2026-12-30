import type { ViewportRendering } from '@src/lib/settings/viewportRendering'
import { reportRejection } from '@src/lib/trap'
import { DoubleSide, NeutralToneMapping } from 'three'
import { diffuseColor, frontFacing, select } from 'three/tsl'
import {
  MeshStandardNodeMaterial,
  type MeshStandardNodeMaterialParameters,
  type Node,
  type NodeBuilder,
  type WebGPURenderer,
} from 'three/webgpu'
import {
  GLTFLoader,
  type GLTFLoaderPlugin,
  type GLTFParser,
} from 'three/examples/jsm/loaders/GLTFLoader.js'

export function setModelToneMapping(renderer: WebGPURenderer) {
  renderer.toneMapping = NeutralToneMapping
  renderer.toneMappingExposure = 1
}

export function createModelGltfLoader(
  backfaceColor: Node<'color'>,
  style: ModelStyle | null = null
) {
  const plugin = modelMaterialPlugin(backfaceColor, style)
  return new GLTFLoader().register(() => plugin).register(sharedMaterialsPlugin)
}

// The glTF materials are single-sided, but the engine draws the backs of faces
// in the backface color, which shows on open surfaces.
// This makes GLTFLoader build double-sided materials. It also gives them the
// rendering style.
function modelMaterialPlugin(
  backfaceColor: Node<'color'>,
  style: ModelStyle | null
): GLTFLoaderPlugin {
  return {
    name: 'zoo_model_material',
    getMaterialType: () => ModelMaterial,
    extendMaterialParams: (_materialIndex, params) => {
      params.side = DoubleSide
      params.backfaceColor = backfaceColor
      params.style = style
      return null
    },
  }
}

// The engine exports a material for each solid, even if they are all the same.
// This makes GLTFLoader create only one material for each distinct definition.
function sharedMaterialsPlugin(parser: GLTFParser): GLTFLoaderPlugin {
  const firstIndexByDefinition = new Map<string, number>()
  return {
    name: 'zoo_shared_materials',
    loadMaterial: (materialIndex) => {
      const definition = JSON.stringify(parser.json.materials[materialIndex])
      const firstIndex = firstIndexByDefinition.get(definition) ?? materialIndex
      firstIndexByDefinition.set(definition, firstIndex)
      // Returning null makes GLTFLoader load the material as usual.
      return firstIndex === materialIndex
        ? null
        : parser.getDependency('material', firstIndex)
    },
  }
}

/** The rendering style of model materials, shared by all of them. */
type ModelStyle = {
  /** The current style, read when a material's shader is built. */
  current: () => ViewportRendering
  /** Turns a material's lit color into the given style's color. */
  output: (style: ViewportRendering, lit: Node<'vec4'>) => Node<'vec4'>
}

type ModelMaterialParameters = MeshStandardNodeMaterialParameters & {
  backfaceColor?: Node<'color'> | null
  style?: ModelStyle | null
}

export class ModelMaterial extends MeshStandardNodeMaterial {
  // If any property of a material holds a node, such as colorNode, three.js
  // updates all its meshes in every frame, even if they haven't changed. That is
  // slow on models with thousands of faces. Its check loops over the material's
  // properties with for...in, which skips # fields but not TypeScript "private"
  // ones, so the backface color node uses # instead of private. For the same
  // reason the style is applied in setupOutput() rather than set as outputNode:
  // three.js checks the material's properties while the shader is built.
  #backfaceColor: Node<'color'> | null
  #style: ModelStyle | null

  constructor({
    backfaceColor = null,
    style = null,
    ...parameters
  }: ModelMaterialParameters = {}) {
    super(parameters)
    this.#backfaceColor = backfaceColor
    this.#style = style
  }

  // Part of the shader cache key, so it has to differ from the base class.
  static get type() {
    return 'ModelMaterial'
  }

  // Each style is compiled into its own shader, so the default style's shader
  // has none of the others' work. three.js reads this key again only after
  // needsUpdate, which rebuildModelShaders() sets when the style changes.
  customProgramCacheKey() {
    return `${super.customProgramCacheKey()}:${this.#style?.current() ?? ''}`
  }

  copy(source: this) {
    super.copy(source)
    this.#backfaceColor = source.#backfaceColor
    this.#style = source.#style
    return this
  }

  setupOutput(builder: NodeBuilder, outputNode: Node<'vec4'>) {
    const style = this.#style
    return super.setupOutput(
      builder,
      style ? style.output(style.current(), outputNode) : outputNode
    )
  }

  setupDiffuseColor(builder: NodeBuilder) {
    super.setupDiffuseColor(builder)
    if (this.#backfaceColor) {
      diffuseColor.rgb.assign(
        select(frontFacing, diffuseColor.rgb, this.#backfaceColor)
      )
    }
  }
}

export async function requestModelDevice() {
  const hasNavigatorGpu = typeof navigator !== 'undefined' && !!navigator.gpu
  const adapter = hasNavigatorGpu
    ? await navigator.gpu.requestAdapter({
        powerPreference: 'high-performance',
      })
    : null

  // Without a WebGPU device, three.js renders the same scene through WebGL 2.
  return adapter
    ? await adapter
        .requestDevice({
          requiredLimits: {
            // TODO: Chunk geometry so large models work on
            // adapters with lower per-buffer limits.
            maxBufferSize: adapter.limits.maxBufferSize,
          },
        })
        .catch((error: unknown) => {
          reportRejection(error)
          return undefined
        })
    : undefined
}
