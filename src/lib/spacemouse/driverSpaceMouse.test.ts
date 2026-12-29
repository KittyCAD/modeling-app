import type * as ThreeDconnexion from '@3dconnexion/3dconnexionjs/build/3dconnexion.module.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isDesktop } from '@src/lib/isDesktop'
import { Signal } from '@src/lib/signal'
import {
  Box3,
  Euler,
  Matrix4,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  Vector3,
} from 'three'
import { DriverSpaceMouseController } from '@src/lib/spacemouse/driverSpaceMouse'
import { SpaceMouseController } from '@src/lib/spacemouse/spaceMouseController'

vi.mock('@3dconnexion/3dconnexionjs/build/3dconnexion.module.js', () => ({
  default: FakeDriver,
}))
vi.mock('@src/lib/isDesktop', () => ({ isDesktop: vi.fn(() => false) }))

class FakeDriver {
  static instances: FakeDriver[] = []
  connect = vi.fn(() => 1)
  create3dmouse = vi.fn()
  update3dcontroller = vi.fn()
  delete3dmouse = vi.fn()
  close = vi.fn()

  constructor(readonly client: DriverSpaceMouseController) {
    FakeDriver.instances.push(this)
  }
}

function waitForFakeDriver() {
  return vi.waitFor(() => {
    const sdk = FakeDriver.instances[0]
    if (!sdk) throw new Error('The SpaceMouse SDK did not initialize.')
    return sdk
  })
}

async function connectFakeDriver(driver: DriverSpaceMouseController) {
  const connection = driver.connect()
  const sdk = await waitForFakeDriver()
  sdk.client.onConnect()
  sdk.client.on3dmouseCreated()
  await expect(connection).resolves.toBeUndefined()
  return sdk
}

function setup(
  camera: PerspectiveCamera | OrthographicCamera = new PerspectiveCamera(
    45,
    1.6,
    0.1,
    1000
  )
) {
  camera.position.set(0, 0, 100)
  const canvas = document.createElement('canvas')
  canvas.tabIndex = 0
  document.body.appendChild(canvas)
  const cameraChange = new Signal()
  const controls = {
    camera,
    target: new Vector3(),
    domElement: canvas,
    localCameraMode: true,
    canRotate: true,
    enablePan: true,
    enableZoom: true,
    isDragging: false,
    isFovAnimationInProgress: false,
    cameraChange,
    recordManualFraming: vi.fn(),
    onCameraChange: vi.fn(() => cameraChange.dispatch()),
  }
  const scene = {
    getBounds: () =>
      new Box3(new Vector3(-20, -30, -40), new Vector3(10, 20, 30)),
    getSelectionBounds: () => undefined,
  }
  const disconnected = vi.fn()
  const driver = new DriverSpaceMouseController(controls, scene, disconnected)
  canvas.focus()
  return { driver, controls, scene, camera, canvas, disconnected }
}

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  FakeDriver.instances = []
  vi.mocked(isDesktop).mockReturnValue(false)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe('SpaceMouse connection', () => {
  function setupController() {
    const { driver, controls, scene, canvas } = setup()
    driver.dispose()
    const controller = new SpaceMouseController(controls, scene)
    return { controller, controls, canvas }
  }

  it('connects on desktop without taking keyboard focus from an editor', async () => {
    vi.mocked(isDesktop).mockReturnValue(true)
    const { controller } = setupController()
    const editor = document.createElement('input')
    document.body.appendChild(editor)
    editor.focus()

    const connection = controller.autoConnect()
    const sdk = await waitForFakeDriver()
    sdk.client.onConnect()
    sdk.client.on3dmouseCreated()
    await connection
    expect(editor).toHaveFocus()
    controller.dispose()
  })

  it.each(['prompt', 'unsupported'])(
    'connects on a viewport click when browser permission is %s',
    async (state) => {
      vi.useFakeTimers()
      vi.stubGlobal('navigator', {
        permissions: {
          query: vi.fn(() =>
            state === 'unsupported'
              ? Promise.reject(new TypeError('Unknown permission'))
              : Promise.resolve({ state })
          ),
        },
      })
      const { controller, canvas } = setupController()
      await controller.autoConnect()
      expect(FakeDriver.instances).toHaveLength(0)

      canvas.click()
      // The browser can hold the connection while the permission prompt is open.
      await vi.advanceTimersByTimeAsync(6000)
      expect(FakeDriver.instances).toHaveLength(1)
      const sdk = FakeDriver.instances[0]
      sdk.client.onConnect()
      sdk.client.on3dmouseCreated()
      expect(sdk.create3dmouse).toHaveBeenCalledWith(
        canvas,
        'Zoo Design Studio'
      )
      controller.dispose()
    }
  )

  it('skips browser connections when loopback permission was denied', async () => {
    vi.stubGlobal('navigator', {
      permissions: { query: vi.fn().mockResolvedValue({ state: 'denied' }) },
    })
    const { controller, canvas } = setupController()
    await controller.autoConnect()
    canvas.click()
    await Promise.resolve()
    expect(FakeDriver.instances).toHaveLength(0)
    controller.dispose()
  })

  it('connects in a browser with loopback permission already granted', async () => {
    const query = vi.fn().mockResolvedValue({ state: 'granted' })
    vi.stubGlobal('navigator', {
      permissions: { query },
    })
    const { controller } = setupController()
    const connection = controller.autoConnect()
    const sdk = await waitForFakeDriver()
    sdk.client.onConnect()
    sdk.client.on3dmouseCreated()
    await connection
    expect(query).toHaveBeenCalledWith({
      name: 'loopback-network',
    })
    controller.dispose()
  })

  it('retries when 3DxWare starts late and cancels pending retries on disposal', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(isDesktop).mockReturnValue(true)
    const { controller } = setupController()
    const initialConnection = controller.autoConnect()
    const first = await waitForFakeDriver()

    await vi.advanceTimersByTimeAsync(6_000)
    await initialConnection
    expect(first.close).toHaveBeenCalledOnce()
    expect(FakeDriver.instances).toHaveLength(2)

    const retry = FakeDriver.instances[1]
    retry.client.onConnect()
    retry.client.on3dmouseCreated()
    await Promise.resolve()
    retry.client.onDisconnect('Driver stopped')
    expect(vi.getTimerCount()).toBe(1)
    controller.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reconnects after losing the browser driver while loopback permission is granted', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const query = vi.fn().mockResolvedValue({ state: 'granted' })
    vi.stubGlobal('navigator', { permissions: { query } })
    const { controller } = setupController()
    const connection = controller.autoConnect()
    const first = await waitForFakeDriver()
    first.client.onConnect()
    first.client.on3dmouseCreated()
    await connection

    first.client.onDisconnect('Driver stopped')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(FakeDriver.instances).toHaveLength(2)
    const retry = FakeDriver.instances[1]
    retry.client.onConnect()
    retry.client.on3dmouseCreated()
    await Promise.resolve()

    query.mockResolvedValue({ state: 'denied' })
    retry.client.onDisconnect('Driver stopped')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(query).toHaveBeenCalledTimes(3)
    expect(FakeDriver.instances).toHaveLength(2)
    controller.dispose()
  })

  it('skips streamed views', async () => {
    vi.mocked(isDesktop).mockReturnValue(true)
    const { controller, controls } = setupController()
    controls.localCameraMode = false
    await controller.autoConnect()
    expect(FakeDriver.instances).toHaveLength(0)
    controller.dispose()
  })

  it('ignores a pending browser permission check after disposal', async () => {
    const permission = Promise.withResolvers<{ state: PermissionState }>()
    vi.stubGlobal('navigator', {
      permissions: { query: vi.fn(() => permission.promise) },
    })
    const { controller, canvas } = setupController()
    const connection = controller.autoConnect()
    controller.dispose()
    permission.resolve({ state: 'prompt' })
    await connection
    canvas.click()
    await Promise.resolve()
    expect(FakeDriver.instances).toHaveLength(0)
  })
})

describe('SpaceMouse local camera', () => {
  it('applies translation and rotation together and reads subsequent mouse changes', () => {
    const { driver, camera, controls } = setup()
    const rotation = new Quaternion().setFromEuler(new Euler(0.2, 0.3, 0.4))
    const pan = new Vector3(20, 0, 0).applyQuaternion(rotation)
    const position = new Vector3(0, 0, 70).applyQuaternion(rotation).add(pan)
    const matrix = new Matrix4().compose(
      position,
      rotation,
      new Vector3(1, 1, 1)
    )
    driver.setViewMatrix(matrix.toArray())

    expect(camera.position.distanceTo(position)).toBeLessThan(1e-8)
    expect(camera.quaternion.angleTo(rotation)).toBeLessThan(1e-7)
    expect(controls.target.distanceTo(pan)).toBeLessThan(1e-8)
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(70)
    expect(
      camera.up.distanceTo(new Vector3(0, 1, 0).applyQuaternion(rotation))
    ).toBeLessThan(1e-8)
    expect(controls.onCameraChange).toHaveBeenCalledOnce()
    expect(controls.recordManualFraming).toHaveBeenCalledOnce()

    camera.position.set(30, 50, 70)
    expect(new Matrix4().fromArray(driver.getViewMatrix()).elements).toEqual(
      camera.matrixWorld.elements
    )
    expect(
      new Vector3()
        .setFromMatrixPosition(new Matrix4().fromArray(driver.getViewMatrix()))
        .toArray()
    ).toEqual([30, 50, 70])
    driver.dispose()
  })

  it('records a dolly as manual framing and leaves an orbit eligible for auto-fit', () => {
    const { driver, controls, camera } = setup()
    const orbit = new Matrix4().makeRotationX(0.5)
    orbit.setPosition(camera.position.clone().applyMatrix4(orbit))
    driver.setViewMatrix(orbit.toArray())

    expect(camera.position.y).not.toBe(0)
    expect(controls.target.length()).toBeLessThan(1e-8)
    expect(controls.recordManualFraming).not.toHaveBeenCalled()

    const dolly = orbit.setPosition(camera.position.clone().multiplyScalar(0.5))
    driver.setViewMatrix(dolly.toArray())
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(50)
    expect(controls.recordManualFraming).toHaveBeenCalledOnce()
    driver.dispose()
  })

  it('uses current projection, zoom and actual scene bounds', () => {
    const { driver, controls } = setup()
    const camera = new OrthographicCamera(-80, 80, 50, -50, -1000, 1000)
    camera.position.set(0, 0, 100)
    camera.zoom = 2
    controls.camera = camera
    expect(driver.getPerspective()).toBe(false)
    expect(driver.getViewExtents()).toEqual([-40, -25, -1000, 40, 25, 1000])
    driver.setViewExtents([-20, -12.5, -1000, 20, 12.5, 1000])
    expect(camera.zoom).toBe(4)
    expect(controls.recordManualFraming).toHaveBeenCalledOnce()
    expect([camera.left, camera.right, camera.top, camera.bottom]).toEqual([
      -80, 80, 50, -50,
    ])
    expect(driver.getModelExtents()).toEqual([-20, -30, -40, 10, 20, 30])
    expect(driver.getSelectionEmpty()).toBe(true)
    driver.dispose()
  })

  it.each([0.5, 1, 2])(
    'uses the SDK vertical field of view at aspect ratio %s',
    (aspect) => {
      const camera = new PerspectiveCamera(45, aspect, 0.1, 1000)
      const { driver, controls } = setup(camera)
      expect(driver.getFov()).toBeCloseTo(Math.PI / 4)
      driver.setFov(Math.PI / 3)
      expect(camera.fov).toBeCloseTo(60)
      expect(controls.recordManualFraming).toHaveBeenCalledOnce()
      const frustum = driver.getViewFrustum()
      expect(2 * Math.atan(frustum[3] / frustum[4])).toBeCloseTo(Math.PI / 3)
      driver.dispose()
    }
  )

  it('preserves a target pan and ignores a repeated SDK target write', () => {
    const { driver, controls, camera } = setup()
    driver.setTarget([10, 20, 0])
    driver.setTarget([10, 20, 0])

    expect(camera.position.toArray()).toEqual([10, 20, 100])
    expect(controls.target.toArray()).toEqual([10, 20, 0])
    expect(controls.recordManualFraming).toHaveBeenCalledOnce()
    driver.dispose()
  })

  it('reports Z-up and the front view looking toward positive Y', () => {
    const { driver } = setup()
    const coordinateSystem = new Matrix4().fromArray(
      driver.getCoordinateSystem()
    )
    expect(
      new Vector3(0, 0, 1).transformDirection(coordinateSystem).toArray()
    ).toEqual([0, 1, 0])
    expect(
      new Vector3(1, 0, 0).transformDirection(coordinateSystem).toArray()
    ).toEqual([1, 0, 0])
    const frontView = new Matrix4().fromArray(driver.getFrontView())
    expect(
      new Vector3(0, 0, -1).transformDirection(frontView).toArray()
    ).toEqual([0, 1, 0])
    expect(
      new Vector3(0, 1, 0).transformDirection(frontView).toArray()
    ).toEqual([0, 0, 1])
    driver.dispose()
  })

  it('obeys the camera rotation lock while allowing translation', () => {
    const { driver, camera, controls } = setup()
    controls.canRotate = false
    expect(driver.getViewRotatable()).toBe(false)
    driver.setViewMatrix(
      new Matrix4().makeRotationX(0.5).setPosition(10, 20, 100).toArray()
    )
    expect(camera.position.toArray()).toEqual([0, 0, 100])
    driver.setViewMatrix(new Matrix4().makeTranslation(10, 20, 100).toArray())
    expect(camera.position.toArray()).toEqual([10, 20, 100])
    driver.dispose()
  })

  it('leaves the SDK construction-plane reader unsupported in free 3D views', async () => {
    const { driver } = setup(
      new OrthographicCamera(-50, 50, 50, -50, -1000, 1000)
    )
    const { default: Sdk } = await vi.importActual<typeof ThreeDconnexion>(
      '@3dconnexion/3dconnexionjs/build/3dconnexion.module.js'
    )
    expect(new Sdk(driver)).toHaveProperty(
      ['clientFnRead', 'view.constructionPlane'],
      undefined
    )
    driver.dispose()
  })

  it('ignores input after focus loss, in streamed mode and after disposal', () => {
    const { driver, controls, camera, canvas } = setup()
    const move = new Matrix4().makeTranslation(10, 20, 100).toArray()
    canvas.blur()
    driver.setViewMatrix(move)
    canvas.focus()
    controls.localCameraMode = false
    driver.setViewMatrix(move)
    controls.localCameraMode = true
    driver.dispose()
    driver.setViewMatrix(move)
    expect(camera.position.toArray()).toEqual([0, 0, 100])
    expect(canvas.tabIndex).toBe(0)
    expect(canvas.hasAttribute('id')).toBe(false)
  })

  it('ignores malformed input without poisoning the shared camera', () => {
    const { driver, camera, controls } = setup()
    driver.setViewMatrix([1, 2, 3])
    driver.setViewMatrix(new Array<number>(16).fill(Number.NaN))
    driver.setFov(Number.NaN)
    expect(camera.position.toArray()).toEqual([0, 0, 100])
    expect(controls.onCameraChange).not.toHaveBeenCalled()
    expect(controls.recordManualFraming).not.toHaveBeenCalled()
    driver.dispose()
  })
})

describe('SpaceMouse connection lifecycle', () => {
  it('navigates from the fresh camera pose after a view reset', async () => {
    vi.useFakeTimers()
    const { driver, controls, camera } = setup()
    const sdk = await connectFakeDriver(driver)

    camera.position.x = 50
    controls.onCameraChange()
    const resetView = new Matrix4().fromArray(sdk.client.getViewMatrix())
    sdk.client.onStartMotion()
    vi.advanceTimersToNextFrame()
    expect(sdk.update3dcontroller).toHaveBeenLastCalledWith({
      frame: { time: expect.any(Number) },
    })
    sdk.client.setViewMatrix(resetView.setPosition(51, 0, 100).toArray())
    expect(camera.position.x).toBe(51)
    driver.dispose()
  })

  it('resumes a held puck when focus returns from the view menu', async () => {
    vi.useFakeTimers()
    const { driver, canvas } = setup()
    const sdk = await connectFakeDriver(driver)

    sdk.client.onStartMotion()
    vi.advanceTimersToNextFrame()
    sdk.update3dcontroller.mockClear()

    const menu = document.createElement('button')
    document.body.appendChild(menu)
    menu.focus()
    vi.advanceTimersToNextFrame()
    expect(sdk.update3dcontroller).not.toHaveBeenCalled()

    canvas.focus()
    vi.advanceTimersToNextFrame()
    expect(sdk.update3dcontroller).toHaveBeenCalledExactlyOnceWith({
      frame: { time: expect.any(Number) },
    })
    driver.dispose()
  })

  const busyFlags: Array<'isDragging' | 'isFovAnimationInProgress'> = [
    'isDragging',
    'isFovAnimationInProgress',
  ]

  it.each(busyFlags)(
    'resumes held-puck motion after %s without another motion-start event',
    async (busyFlag) => {
      const frames = new Map<number, FrameRequestCallback>()
      let frameId = 0
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
        (callback) => {
          frames.set(++frameId, callback)
          return frameId
        }
      )
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
        frames.delete(id)
      })
      const nextFrame = (time: number) => {
        const scheduled = frames.entries().next().value
        expect(scheduled).toBeDefined()
        if (!scheduled) throw new Error('No SpaceMouse frame scheduled')
        const [id, callback] = scheduled
        frames.delete(id)
        callback(time)
      }
      const { driver, controls, camera } = setup()
      const sdk = await connectFakeDriver(driver)
      sdk.update3dcontroller.mockClear()

      sdk.client.onStartMotion()
      controls[busyFlag] = true
      nextFrame(16)
      driver.setViewMatrix(new Matrix4().makeTranslation(10, 20, 100).toArray())
      expect(sdk.update3dcontroller).not.toHaveBeenCalled()
      expect(camera.position.toArray()).toEqual([0, 0, 100])
      expect(frames.size).toBe(1)

      controls[busyFlag] = false
      nextFrame(32)
      expect(sdk.update3dcontroller).toHaveBeenCalledWith({
        frame: { time: 32 },
      })

      driver.onStopMotion()
      expect(frames.size).toBe(0)
      controls[busyFlag] = true
      sdk.client.onStartMotion()
      nextFrame(48)
      controls[busyFlag] = false
      nextFrame(64)
      expect(sdk.update3dcontroller).toHaveBeenLastCalledWith({
        frame: { time: 64 },
      })
      driver.dispose()
      expect(frames.size).toBe(0)
    }
  )

  it('refreshes a held gesture after mouse navigation before accepting more input', async () => {
    vi.useFakeTimers()
    const { driver, controls, camera } = setup()
    const sdk = await connectFakeDriver(driver)
    // Navlib reads the camera at motion start, then keeps its own cached pose.
    const cached = new Matrix4().fromArray(driver.getViewMatrix())
    sdk.update3dcontroller.mockImplementation(
      (update: { frame?: { time?: number } }) => {
        if (update.frame?.time === undefined) return
        const position = new Vector3().setFromMatrixPosition(cached)
        cached.setPosition(position.add(new Vector3(1, 0, 0)))
        sdk.client.setViewMatrix(cached.toArray())
      }
    )
    sdk.client.onStartMotion()
    vi.advanceTimersToNextFrame()
    expect(camera.position.x).toBe(1)

    controls.isDragging = true
    camera.position.x += 50
    controls.target.x += 50
    controls.onCameraChange()
    sdk.client.setViewMatrix(cached.toArray())
    expect(camera.position.x).toBe(51)
    vi.advanceTimersToNextFrame()
    expect(sdk.update3dcontroller).not.toHaveBeenCalledWith({ motion: false })

    controls.isDragging = false
    sdk.update3dcontroller.mockClear()
    vi.advanceTimersToNextFrame()
    sdk.client.setViewMatrix(cached.toArray())
    vi.advanceTimersToNextFrame()
    expect(camera.position.x).toBe(51)
    expect(sdk.update3dcontroller).toHaveBeenNthCalledWith(1, {
      motion: false,
    })
    expect(sdk.update3dcontroller).toHaveBeenNthCalledWith(2, {
      frame: { time: expect.any(Number) },
    })

    cached.fromArray(sdk.client.getViewMatrix())
    vi.advanceTimersToNextFrame()
    expect(camera.position.x).toBe(52)
    vi.advanceTimersToNextFrame()
    expect(camera.position.x).toBe(53)
    driver.dispose()
  })

  it.each(['the next gesture', 'a replacement controller'] as const)(
    'recovers with %s when the driver never responds to the refresh',
    async (recovery) => {
      vi.useFakeTimers()
      const { driver, controls, camera, disconnected } = setup()
      const sdk = await connectFakeDriver(driver)

      sdk.client.onStartMotion()
      camera.position.x = 10
      controls.onCameraChange()
      vi.advanceTimersToNextFrame()
      expect(sdk.update3dcontroller).toHaveBeenLastCalledWith({ motion: false })

      if (recovery === 'a replacement controller') {
        sdk.client.onConnect()
        sdk.client.on3dmouseCreated()
      } else {
        sdk.client.onStopMotion()
      }
      camera.position.x = 20
      controls.onCameraChange()
      const move = new Matrix4().makeTranslation(21, 0, 100).toArray()
      sdk.client.setViewMatrix(move)
      expect(camera.position.x).toBe(20)

      sdk.client.getViewMatrix()
      sdk.client.onStartMotion()
      vi.advanceTimersToNextFrame()
      expect(sdk.update3dcontroller).toHaveBeenLastCalledWith({
        frame: { time: expect.any(Number) },
      })
      sdk.client.setViewMatrix(move)
      expect(camera.position.x).toBe(21)
      expect(disconnected).not.toHaveBeenCalled()
      driver.dispose()
    }
  )

  it('waits for controller creation rather than only the websocket', async () => {
    const { driver, canvas } = setup()
    const connected = vi.fn()
    const connection = driver.connect().then(connected)
    const sdk = await waitForFakeDriver()
    sdk.client.onConnect()
    expect(sdk.create3dmouse).toHaveBeenCalledWith(canvas, 'Zoo Design Studio')
    expect(connected).not.toHaveBeenCalled()
    sdk.client.on3dmouseCreated()
    await connection
    expect(connected).toHaveBeenCalledWith(undefined)
    driver.dispose()
  })

  it('fails when the service never creates a controller', async () => {
    vi.useFakeTimers()
    const { driver } = setup()
    const connection = driver.connect(100)
    await waitForFakeDriver()
    await vi.advanceTimersByTimeAsync(100)
    expect(await connection).toBeInstanceOf(Error)
    driver.dispose()
  })

  it('cancels pending work and closes sessions that arrive after disposal', async () => {
    const { driver } = setup()
    const connection = driver.connect()
    const sdk = await waitForFakeDriver()
    driver.dispose()
    expect(await connection).toBeInstanceOf(Error)
    sdk.client.onConnect()
    sdk.client.on3dmouseCreated()
    expect(sdk.create3dmouse).not.toHaveBeenCalled()
    expect(sdk.close).toHaveBeenCalled()
  })

  it('does not open a driver session when disabled during connection', async () => {
    vi.mocked(isDesktop).mockReturnValue(true)
    const { driver, controls, scene } = setup()
    driver.dispose()
    const controller = new SpaceMouseController(controls, scene)
    const connection = controller.autoConnect()
    controller.dispose()
    await connection
    expect(FakeDriver.instances).toHaveLength(0)
  })
})
