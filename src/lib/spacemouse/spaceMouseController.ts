import { isDesktop } from '@src/lib/isDesktop'
import { report, reportRejection } from '@src/lib/trap'
import {
  DriverSpaceMouseController,
  type SpaceMouseCameraControls,
  type SpaceMouseScene,
} from '@src/lib/spacemouse/driverSpaceMouse'

const INITIAL_RETRY_DELAY_MS = 1_000
const MAX_RETRY_DELAY_MS = 30_000

export class SpaceMouseController {
  private driver: DriverSpaceMouseController | null = null
  private disposed = false
  private hasClickedViewport = false
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private retryDelayMs = INITIAL_RETRY_DELAY_MS

  constructor(
    private readonly cameraControls: SpaceMouseCameraControls,
    private readonly scene: SpaceMouseScene
  ) {}

  async autoConnect(): Promise<void> {
    if (this.disposed || !this.cameraControls.localCameraMode) return
    if (isDesktop()) return this.connect()

    let permission: PermissionState | 'unsupported' = 'unsupported'
    try {
      const result = await navigator.permissions.query({
        // @ts-expect-error Chrome's loopback permission is not in lib.dom yet.
        name: 'loopback-network',
      })
      permission = result.state
    } catch {
      // Browsers without this permission query can try on the first click.
    }
    if (this.disposed) return
    if (
      permission === 'granted' ||
      (permission === 'unsupported' && this.hasClickedViewport)
    ) {
      return this.connect()
    }
    if (permission !== 'denied') {
      this.cameraControls.domElement.addEventListener(
        'click',
        this.connectOnViewportClick,
        { once: true }
      )
    }
  }

  private connectOnViewportClick = () => {
    this.hasClickedViewport = true
    this.connect(true).catch(reportRejection)
  }

  private async connect(fromViewportClick = false): Promise<void> {
    if (this.disposed || this.driver || !this.cameraControls.localCameraMode)
      return
    const driver = new DriverSpaceMouseController(
      this.cameraControls,
      this.scene,
      (reason) => this.retryConnection(driver, reason)
    )
    this.driver = driver
    // Leave time for the browser's permission prompt before timing out.
    const result = await driver.connect(fromViewportClick ? 60_000 : undefined)
    if (this.driver !== driver) return
    if (result) this.retryConnection(driver, result.message)
    else this.retryDelayMs = INITIAL_RETRY_DELAY_MS
  }

  private retryConnection(driver: DriverSpaceMouseController, reason: string) {
    if (this.driver !== driver) return
    this.disconnect()
    const delay = this.retryDelayMs
    if (delay === INITIAL_RETRY_DELAY_MS) report(reason)
    this.retryDelayMs = Math.min(delay * 2, MAX_RETRY_DELAY_MS)
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined
      this.autoConnect().catch(reportRejection)
    }, delay)
  }

  private disconnect() {
    const driver = this.driver
    this.driver = null
    driver?.dispose()
  }

  dispose() {
    this.disposed = true
    clearTimeout(this.retryTimer)
    this.cameraControls.domElement.removeEventListener(
      'click',
      this.connectOnViewportClick
    )
    this.disconnect()
  }
}
