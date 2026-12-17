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
export function createLocalModelLoader() {
  const backface = uniform(new Color()).setGroup(renderGroup)
  const loader = new GLTFLoader().register(() => backfaceColorPlugin(backface))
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
// This makes GLTFLoader build double-sided materials.
function backfaceColorPlugin(backfaceColor: Node<'color'>): GLTFLoaderPlugin {
  return {
    name: 'zoo_backface_color',
    getMaterialType: () => ModelMaterial,
    extendMaterialParams: (_materialIndex, params) => {
      params.side = DoubleSide
      params.backfaceColor = backfaceColor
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

type ModelMaterialParameters = MeshStandardNodeMaterialParameters & {
  backfaceColor?: Node<'color'> | null
}

class ModelMaterial extends MeshStandardNodeMaterial {
  // If any property of a material holds a node, such as colorNode, three.js
  // updates all its meshes in every frame, even if they haven't changed. That is
  // slow on models with thousands of faces. Its check loops over the material's
  // properties with for...in, which skips # fields but not TypeScript "private"
  // ones, so the backface color node is using # instead of private.
  #backfaceColor: Node<'color'> | null

  constructor({
    backfaceColor = null,
    ...parameters
  }: ModelMaterialParameters = {}) {
    super(parameters)
    this.#backfaceColor = backfaceColor
  }

  // Part of the shader cache key, so it has to differ from the base class.
  static get type() {
    return 'ModelMaterial'
  }

  copy(source: this) {
    super.copy(source)
    this.#backfaceColor = source.#backfaceColor
    return this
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

/** The engine omits empty B-rep arrays, e.g. solids in a sketch-only model. */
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
