import type { ViewportRendering } from '@src/lib/settings/viewportRendering'
import { Color, DoubleSide, Group } from 'three'
import {
  GLTFLoader,
  type GLTFLoaderPlugin,
  type GLTFParser,
} from 'three/examples/jsm/loaders/GLTFLoader.js'
import {
  diffuseColor,
  frontFacing,
  select,
  uniform,
  renderGroup,
} from 'three/tsl'
import {
  MeshStandardNodeMaterial,
  type MeshStandardNodeMaterialParameters,
  type Node,
  type NodeBuilder,
} from 'three/webgpu'
import type {
  KITTYCAD_GLTF,
  KITTYCAD_GLTF_BREP,
} from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'

/** Decode a visual engine export with the modeling viewport's face materials. */
export function createLocalModelLoader(style?: ModelStyle) {
  const backface = uniform(new Color()).setGroup(renderGroup)
  const loader = new GLTFLoader().register(() =>
    modelMaterialPlugin(backface, style)
  )
  loader.register(sharedMaterialsPlugin)
  return {
    setBackfaceColor: (value: string) => {
      backface.value.set(value)
    },
    async parse(bytes: Uint8Array) {
      const buffer =
        bytes.buffer instanceof ArrayBuffer &&
        bytes.byteOffset === 0 &&
        bytes.byteLength === bytes.buffer.byteLength
          ? bytes.buffer
          : bytes.slice().buffer
      const gltf = (await loader.parseAsync(buffer, '')) as KITTYCAD_GLTF
      gltf.scene ??= new Group()
      fillEmptyBrepArrays(gltf)
      return gltf
    },
  }
}

// The glTF materials are single-sided, but the engine draws the backs of faces
// in the backface color, which shows on open surfaces.
// This makes GLTFLoader build double-sided materials. It also gives them the
// rendering style.
function modelMaterialPlugin(
  backfaceColor: Node<'color'>,
  style?: ModelStyle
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

function fillEmptyBrepArrays(gltf: KITTYCAD_GLTF) {
  const extensions = gltf.userData.gltfExtensions
  const brep: Partial<KITTYCAD_GLTF_BREP> | undefined =
    extensions?.KITTYCAD_boundary_representation
  if (!extensions || !brep) return
  extensions.KITTYCAD_boundary_representation = {
    solids: [],
    shells: [],
    faces: [],
    loops: [],
    edges: [],
    vertices: [],
    surfaces: [],
    curves3D: [],
    ...brep,
  }
}
