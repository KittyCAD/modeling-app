export const LOCAL_WEBGPU_GTAO_USE_NORMAL_MRT = true
export const LOCAL_WEBGPU_GTAO_USE_DENOISE = true
export const LOCAL_WEBGPU_GTAO_SAMPLES = 16
export const LOCAL_WEBGPU_EDGE_LINE_WIDTH_PX = 2
export const LOCAL_WEBGPU_SKETCH_LINE_WIDTH_PX = 2
export const LOCAL_EDGE_PICK_RADIUS_PX = 6
/** The model never moves, so skip three.js's per-frame world matrix update. */
export const LOCAL_WEBGPU_FREEZE_SCENE_MATRICES = true
/**
 * Draw the faces that share a material as one mesh, because drawing a mesh for
 * each of thousands of faces is slow. See DrawnFaces.
 */
export const LOCAL_WEBGPU_BATCH_FACES = true
