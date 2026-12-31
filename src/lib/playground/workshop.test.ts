import { addBuildings } from '@src/lib/playground/buildings'
import { clearPath } from '@src/lib/playground/route'
import { addWorkshop } from '@src/lib/playground/workshop'
import { keyboardProject } from '@src/lib/playground/workshopProject'
import { canWalk, places } from '@src/lib/playground/world'
import {
  Box3,
  BoxGeometry,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PointLight,
  Scene,
  Vector3,
} from 'three'
import { expect, it, onTestFinished, vi } from 'vitest'

it('offers the same bench reach for the hint, E and direct clicks', () => {
  const mock = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(null)
  const canvas = document.createElement('canvas')
  canvas.dataset.playgroundLooking = 'true'
  const camera = new PerspectiveCamera(61, 1.6)
  const controller = new AbortController()
  const inspect = vi.fn()
  const nearby = vi.fn()
  const workshop = addWorkshop(
    new Scene(),
    camera,
    canvas,
    controller.signal,
    inspect,
    undefined,
    nearby
  )
  onTestFinished(() => {
    mock.mockRestore()
    controller.abort()
    workshop.dispose()
  })
  function approach(x: number, z: number) {
    camera.position.set(x, 1.7, z)
    camera.lookAt(5.5, 1.2, -5.1)
    camera.updateMatrixWorld()
    workshop.view()
    workshop.view()
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' }))
    canvas.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
  }
  approach(5.5, -1)
  approach(3, -4)
  approach(5.5, -6.1)
  expect(inspect).not.toHaveBeenCalled()
  expect(nearby.mock.calls).toEqual([[false]])
  approach(places.Workshop.x, places.Workshop.z)
  expect(inspect).toHaveBeenCalledTimes(2)
  approach(6.6, -4.4)
  expect(inspect).toHaveBeenCalledTimes(4)
  approach(5.5, -3)
  expect(inspect).toHaveBeenCalledTimes(4)
  expect(nearby.mock.calls).toEqual([[false], [true], [false]])
})

it('focuses one model at real bench scale, then clears it on a project switch', () => {
  const mock = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(null)
  const root = new Scene()
  const walls = addBuildings(root)
  const canvas = document.createElement('canvas')
  const camera = new PerspectiveCamera(61, 1.6)
  const controller = new AbortController()
  const inspect = vi.fn()
  const workshop = addWorkshop(root, camera, canvas, controller.signal, inspect)
  const lamp = root.getObjectByName('Bench light')
  const mat = root.getObjectByName('Cutting mat')
  if (
    !(lamp instanceof PointLight) ||
    !(mat instanceof Mesh) ||
    !(mat.material instanceof MeshBasicMaterial) ||
    !mat.material.map
  ) {
    throw new Error('Missing bench lighting or cutting mat')
  }
  const disposeMat = vi.spyOn(mat.material.map, 'dispose')
  onTestFinished(() => {
    mock.mockRestore()
    controller.abort()
    workshop.dispose()
    expect(root.children).not.toContain(lamp)
    expect(disposeMat).toHaveBeenCalledOnce()
  })
  const enter = () =>
    canvas.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyE', cancelable: true })
    )
  expect(enter()).toBe(true)
  expect(inspect).not.toHaveBeenCalled()
  const { x, z } = places.Workshop
  expect(canWalk(x, z, walls)).toBe(true)
  expect(clearPath({ x: 5.5, z: 2 }, { x: 5.5, z: -4 }, walls)).toBe(true)
  camera.position.set(x, 1.7, z)
  expect(enter()).toBe(false)
  expect(inspect).toHaveBeenCalledOnce()
  function part(x: number, y: number, z: number) {
    const box = new BoxGeometry(x, y, z)
      .translate(0.4, -1.6, 0.87)
      .toNonIndexed()
    const positions = new Float32Array(box.getAttribute('position').array)
    return {
      positions,
      normals: new Float32Array(box.getAttribute('normal').array),
      colors: new Float32Array(positions.length).fill(1),
    }
  }
  workshop.update({ ...keyboardProject, focused: true })
  expect(root.getObjectByName(keyboardProject.title)).toBeUndefined()
  workshop.setGeometry(part(0.0645, 0.0331, 0.0816))
  const model = root.getObjectByName(keyboardProject.title)
  if (!(model instanceof Mesh)) throw new Error('Missing engine mesh')
  const bounds = new Box3().setFromObject(model, true)
  expect(bounds.min.y).toBeCloseTo(1.132)
  expect(bounds.getCenter(new Vector3()).x).toBeCloseTo(5.5)
  const discarded = vi.spyOn(model.geometry, 'dispose')
  const size = new Box3().setFromObject(model, true).getSize(new Vector3())
  expect(size.x / 0.0025).toBeCloseTo(64.5)
  expect(size.z / 0.0025).toBeCloseTo(81.6)
  expect(size.y / 0.0025).toBeCloseTo(33.1)
  const initial = workshop.view().position.clone()
  workshop.setGeometry(part(4, 2, 7))
  expect(discarded).toHaveBeenCalledOnce()
  expect(root.children).not.toContain(model)
  const large = root.getObjectByName(keyboardProject.title)!
  const fitted = new Box3().setFromObject(large, true).getSize(new Vector3())
  expect(fitted.z).toBeLessThanOrEqual(0.52)
  expect(fitted.x / fitted.z).toBeCloseTo(4 / 7)
  expect(workshop.view().position.equals(initial)).toBe(false)
  expect(workshop.view()).not.toBe(camera)
  workshop.update({
    title: 'Canoe',
    file: 'main.kcl',
    keyboard: false,
    focused: false,
  })
  expect(workshop.context()?.project).toBe('Canoe')
  expect(workshop.view()).toBe(camera)
  expect(root.children).not.toContain(large)
  workshop.setGeometry(part(0.025, 0.004, 0.02))
  expect(root.getObjectByName('Canoe')).toBeDefined()
  workshop.setGeometry(null)
  expect(root.getObjectByName('Canoe')).toBeUndefined()
  expect(root.getObjectByName('Bench light')).toBe(lamp)
  expect(disposeMat).not.toHaveBeenCalled()
  controller.abort()
  expect(enter()).toBe(true)
})
