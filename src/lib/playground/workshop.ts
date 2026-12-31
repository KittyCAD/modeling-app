import { addBlueprint } from '@src/lib/playground/bench'
import { macroKeyboard } from '@src/lib/playground/macroKeyboard'
import { addTools } from '@src/lib/playground/workshopTools'
import {
  type BenchDisplay,
  type BenchGeometry,
  keyboardProject,
} from '@src/lib/playground/workshopProject'
import { locationName, placeLabel } from '@src/lib/playground/world'
import { texture, workshopSurfaces } from '@src/lib/playground/workshopSurfaces'
import * as T from 'three'

export function addWorkshop(
  scene: T.Scene,
  camera: T.PerspectiveCamera,
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  inspectBench?: () => void,
  renderer?: T.WebGLRenderer,
  benchNearby?: (nearby: boolean) => void
) {
  const disposeSurfaces = workshopSurfaces(scene)
  const drawing = addBlueprint(scene, renderer)
  // Window and timber reflections on turned metal without another scene light.
  const metal = texture(256, 256, (ctx) => {
    const light = ctx.createLinearGradient(114, 0, 140, 256)
    const tones = [
      '#fffbe9',
      '#879bae',
      '#e8faff',
      '#97adc6',
      '#39424f',
      '#797677',
      '#d1b994',
      '#988673',
      '#EEE0CF',
    ]
    tones.forEach((tone, i) => light.addColorStop(i / (tones.length - 1), tone))
    ctx.fillStyle = light
    ctx.fillRect(0, 0, 256, 256)
    const rim = ctx.createRadialGradient(128, 124, 64, 128, 124, 130)
    rim.addColorStop(0, '#11192c00')
    rim.addColorStop(0.9, '#11192caa')
    rim.addColorStop(1, '#fff7dbb0')
    ctx.fillStyle = rim
    ctx.fillRect(0, 0, 256, 256)
    const glint = ctx.createRadialGradient(75, 69, 5, 75, 69, 45)
    glint.addColorStop(0, '#fff')
    glint.addColorStop(1, '#ffffff00')
    ctx.fillStyle = glint
    ctx.fillRect(0, 0, 256, 256)
  })
  addTools(scene, metal)
  let demo: T.Group | undefined
  let model: T.Mesh<T.BufferGeometry, T.MeshPhongMaterial> | undefined
  const target = new T.Vector3(5.5, 1.167, -5.1)
  let diagonal = 0.27
  const shade = texture(128, 128, (c) => {
    const shadow = c.createRadialGradient(64, 64, 30, 64, 64, 64)
    shadow.addColorStop(0, '#041516cc')
    shadow.addColorStop(1, '#04151600')
    c.fillStyle = shadow
    c.fillRect(0, 0, 128, 128)
  })
  const shadow = new T.MeshBasicMaterial({
    map: shade,
    transparent: true,
    depthWrite: false,
  })
  function contact(x: number, y: number, z: number, w: number, d: number) {
    const mesh = new T.Mesh(new T.PlaneGeometry(w, d), shadow)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.set(x, y, z)
    scene.add(mesh)
    return mesh
  }
  const footprint = contact(target.x, 1.1315, target.z, 1, 1)
  footprint.visible = false
  contact(6.518, 1.122, -5.092, 0.7, 0.66)
  contact(4.314, 1.122, -5.021, 0.66, 0.64)
  let project: BenchDisplay = {
    title: 'Workbench',
    file: '',
    keyboard: false,
    focused: false,
  }
  drawing.update(project)
  function clearModel() {
    if (!model) return
    scene.remove(model)
    model.geometry.dispose()
    model.material.dispose()
    model = undefined
  }
  function setGeometry(data: BenchGeometry | null) {
    clearModel()
    if (demo) demo.visible = !!project.demo
    footprint.visible = !!project.demo
    diagonal = 0.27
    target.y = 1.167
    if (project.demo) {
      if (!demo) {
        demo = macroKeyboard(metal)
        demo.name = keyboardProject.title
        demo.scale.setScalar(0.0025)
        demo.position.set(target.x, 1.132, target.z)
        scene.add(demo)
      }
      footprint.scale.set(0.245, 0.295, 1)
    } else if (data) {
      const geometry = new T.BufferGeometry()
      geometry.setAttribute(
        'position',
        new T.BufferAttribute(data.positions, 3)
      )
      geometry.setAttribute('normal', new T.BufferAttribute(data.normals, 3))
      geometry.setAttribute('color', new T.BufferAttribute(data.colors, 3))
      geometry.computeBoundingBox()
      const bounds = geometry.boundingBox!
      const size = bounds.getSize(new T.Vector3())
      const center = bounds.getCenter(new T.Vector3())
      // Engine glTF is Y-up in metres. Keep the mat's scale until the part outgrows it.
      const scale = Math.min(
        2.5,
        0.51 / size.z,
        0.45 / size.y,
        0.65 / size.length()
      )
      diagonal = Math.max(0.005, size.length() * scale)
      const material = new T.MeshPhongMaterial({
        vertexColors: true,
        specular: 0x353535,
        shininess: 38,
        side: T.DoubleSide,
      })
      model = new T.Mesh(geometry, material)
      model.name = project.title
      model.receiveShadow = true
      model.scale.setScalar(scale)
      target.y = 1.132 + (size.y * scale) / 2
      model.position.copy(target).addScaledVector(center, -scale)
      scene.add(model)
      footprint.visible = true
      footprint.scale.set(
        Math.max(size.x * scale * 1.45, diagonal * 0.13),
        Math.max(size.z * scale * 1.45, diagonal * 0.13),
        1
      )
    }
    drawing.update(project, model?.geometry)
  }
  const inspection = new T.PerspectiveCamera(36, 1, 0.005, 40)
  let yaw = -0.37
  let elevation = 0.93
  let drag: { id: number; x: number; y: number } | undefined
  function inside() {
    const { x, z } = camera.position
    return locationName(x, z) === placeLabel('Workshop')
  }
  const bench = new T.Box3(
    new T.Vector3(4.85, 1.12, -5.6),
    new T.Vector3(6.15, 1.285, -4.79)
  )
  function withinReach() {
    const { x, z } = camera.position
    const edgeX = T.MathUtils.clamp(x, bench.min.x, bench.max.x)
    return inside() && Math.hypot(x - edgeX, z - bench.max.z) <= 1.4
  }
  let lastNearby: boolean | undefined
  function view() {
    const nearby = withinReach()
    if (nearby !== lastNearby) {
      lastNearby = nearby
      benchNearby?.(nearby)
    }
    if (!project.focused || !nearby) return camera
    const width = canvas.clientWidth || 1
    const height = canvas.clientHeight || 1
    const small = width <= 680
    const offset = small ? 0 : 150
    const distance =
      diagonal *
      Math.max(
        small ? 3.7 : 1.85,
        (1.9 * height) / Math.max(1, width - 2 * offset)
      )
    // Widen the field on narrow screens so orbiting never backs into the pegboard.
    const radius = Math.min(distance, 0.445)
    inspection.near = Math.min(0.005, radius / 10)
    inspection.zoom = radius / distance
    inspection.position
      .setFromSphericalCoords(radius, Math.PI / 2 - elevation, yaw)
      .add(target)
    inspection.lookAt(target)
    inspection.setViewOffset(
      width,
      height,
      offset,
      small ? height * 0.22 : 0,
      width,
      height
    )
    return inspection
  }
  const print = new T.Box3(
    new T.Vector3(4.7, 1.61, -5.61),
    new T.Vector3(6.3, 2.5, -5.57)
  )
  function inspect(e: Event) {
    e.preventDefault()
    e.stopImmediatePropagation()
    canvas.blur()
    inspectBench?.()
  }
  if (inspectBench) {
    const events = { signal, capture: true }
    canvas.addEventListener(
      'keydown',
      (e) => {
        if (
          e.code === 'KeyE' &&
          !e.altKey &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.repeat &&
          withinReach()
        )
          inspect(e)
      },
      events
    )
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0 || !withinReach()) return
        if (project.focused) {
          e.preventDefault()
          e.stopImmediatePropagation()
          canvas.setPointerCapture(e.pointerId)
          drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
          return
        }
        const bounds = canvas.getBoundingClientRect()
        const point = new T.Vector2()
        if (canvas.dataset.playgroundLooking !== 'true') {
          point.set(
            (2 * (e.clientX - bounds.left)) / bounds.width - 1,
            1 - (2 * (e.clientY - bounds.top)) / bounds.height
          )
        }
        const ray = new T.Raycaster()
        ray.setFromCamera(point, camera)
        if (
          ray.ray.intersectsBox(bench) ||
          ray.ray.intersectsBox(print) ||
          (model && ray.intersectObject(model).length > 0)
        )
          inspect(e)
      },
      events
    )
    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (!drag || e.pointerId !== drag.id) return
        yaw -= (e.clientX - drag.x) * 0.009
        elevation = T.MathUtils.clamp(
          elevation + (e.clientY - drag.y) * 0.009,
          0.21,
          1.55
        )
        drag.x = e.clientX
        drag.y = e.clientY
      },
      events
    )
    canvas.addEventListener(
      'lostpointercapture',
      () => {
        drag = undefined
      },
      events
    )
  }
  return {
    view,
    setGeometry,
    update: (next: BenchDisplay) => {
      const changed =
        next.title !== project.title ||
        next.file !== project.file ||
        next.demo !== project.demo
      project = next
      if (changed) setGeometry(null)
      if (!next.focused) drag = undefined
    },
    context() {
      if (!inside()) return
      return {
        project: project.title,
        entrypoint: project.file,
        actions: 'benchWheel.ts and benchWheel.css',
        tools:
          'workshopTools.ts, solderingIron.ts, workshopInterior.ts, workshopSurfaces.ts and workshopStorage.ts',
      }
    },
    dispose() {
      clearModel()
      drawing.dispose()
      disposeSurfaces()
      metal.dispose()
      shade.dispose()
    },
  }
}
