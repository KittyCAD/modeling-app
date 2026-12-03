import { type Locator, type Page, test } from '@playwright/test'
import { SIDEBAR_BUTTON_SUFFIX } from '@src/lib/constants'
import type { ToolbarModeName } from '@src/lib/toolbar'
import {
  checkIfPaneIsOpen,
  closePane,
  openPane,
} from '@e2e/playwright/lib/paneSupport'
import { doAndWaitForImageDiff } from '@e2e/playwright/lib/imageAssertions'
import { expect } from '@playwright/test'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import { type baseUnitLabels } from '@src/lib/settings/settingsTypes'
import {
  openLogsPane,
  openVariablesPane,
} from '@e2e/playwright/lib/paneSupport'

type LengthUnitLabel = (typeof baseUnitLabels)[keyof typeof baseUnitLabels]

export class ToolbarFixture {
  public page: Page

  locator!: Locator
  projectName!: Locator
  fileName!: Locator
  extrudeButton!: Locator
  loftButton!: Locator
  sweepButton!: Locator
  filletButton!: Locator
  chamferButton!: Locator
  shellButton!: Locator
  holeButton!: Locator
  revolveButton!: Locator
  offsetPlaneButton!: Locator
  helixButton!: Locator
  splitButton!: Locator
  translateButton!: Locator
  patternCircularButton!: Locator
  patternLinearButton!: Locator
  gdtFlatnessButton!: Locator
  gdtDatumButton!: Locator
  startSketchBtn!: Locator
  insertButton!: Locator
  lineBtn!: Locator
  tangentialArcBtn!: Locator
  circleBtn!: Locator
  rectangleBtn!: Locator
  lengthConstraintBtn!: Locator
  exitSketchBtn!: Locator
  debugPaneBtn!: Locator
  /** The sidebar button for the Feature Tree pane */
  featureTreeId = DefaultLayoutPaneID.FeatureTree
  /** The pane element for the Feature Tree */
  featureTreePane!: Locator
  gizmo!: Locator
  gizmoDisabled!: Locator
  experimentalFeaturesMenu!: Locator
  loadButton!: Locator
  /** User button for the user sidebar menu */
  userSidebarButton!: Locator
  /** Project button for the project's settings */
  projectSidebarToggle!: Locator
  signOutButton!: Locator
  /** Selection indicator text in the status bar */
  selectionStatus!: Locator

  constructor(page: Page) {
    this.page = page

    this.locator = page.getByTestId('toolbar')
    this.projectName = page.getByTestId('app-header-project-name')
    this.fileName = page.getByTestId('app-header-file-name')
    this.extrudeButton = page.getByTestId('extrude')
    this.loftButton = page.getByTestId('loft')
    this.sweepButton = page.getByTestId('sweep')
    this.filletButton = page.getByTestId('fillet3d')
    this.chamferButton = page.getByTestId('chamfer3d')
    this.shellButton = page.getByTestId('shell')
    this.holeButton = page.getByTestId('hole')
    this.revolveButton = page.getByTestId('revolve')
    this.offsetPlaneButton = page.getByTestId('plane-offset')
    this.helixButton = page.getByTestId('helix')
    this.splitButton = page.getByTestId('split')
    this.translateButton = page.getByTestId('translate')
    this.patternCircularButton = page.getByTestId('pattern-circular-3d')
    this.patternLinearButton = page.getByTestId('pattern-linear-3d')
    this.gdtFlatnessButton = page.getByTestId('gdt-flatness')
    this.gdtDatumButton = page.getByTestId('gdt-datum')
    this.startSketchBtn = page.getByTestId('sketch')
    this.insertButton = page.getByTestId('insert')
    this.lineBtn = page.getByTestId('line')
    this.tangentialArcBtn = page.getByTestId('tangential-arc')
    this.circleBtn = page.getByTestId('circle-center')
    this.rectangleBtn = page.getByTestId('corner-rectangle')
    this.lengthConstraintBtn = page.getByTestId('constraint-length')
    this.exitSketchBtn = page.getByTestId('sketch-exit')
    this.debugPaneBtn = page.locator('[id="debug-button-holder"]')
    this.loadButton = page.getByTestId('add-file-to-project-pane-button')

    this.featureTreePane = page.locator('#operations-list-pane')

    // Note to test writers: having two locators like this is preferable to one
    // which changes another el property because it means our test "signal" is
    // completely decoupled from the elements themselves. It means the same
    // element or two different elements can represent these states.
    this.gizmo = page.getByTestId('gizmo')
    this.gizmoDisabled = page.getByTestId('gizmo-disabled')

    this.experimentalFeaturesMenu = page.getByTestId(
      'experimental-features-menu'
    )

    this.userSidebarButton = page.getByTestId('user-sidebar-toggle')
    this.projectSidebarToggle = page.getByTestId('project-sidebar-toggle')
    this.signOutButton = page.getByTestId('user-sidebar-sign-out')

    this.selectionStatus = page.getByTestId('selection-status')
  }

  get logoLink() {
    return this.page.getByTestId('app-logo')
  }

  startSketchPlaneSelection = async () =>
    doAndWaitForImageDiff(this.page, () => this.startSketchBtn.click(), 500)

  selectDefaultPlane = async (
    plane: 'Front plane' | 'Top plane' | 'Right plane'
  ) => {
    const isFtOpen = await this.checkIfFeatureTreePaneIsOpen()
    if (!isFtOpen) {
      await this.openFeatureTreePane()
    }
    await this.page.getByRole('button', { name: plane }).click()
    if (!isFtOpen) {
      await this.closeFeatureTreePane()
    }
    await this.page.waitForTimeout(1000)
  }

  startSketchOnDefaultPlane = async (
    plane: 'Front plane' | 'Top plane' | 'Right plane'
  ) => {
    await this.startSketchPlaneSelection()
    await this.selectDefaultPlane(plane)
    await expect(this.exitSketchBtn).toBeEnabled()
  }

  waitUntilSketchingReady = async () => {
    await expect(this.gizmoDisabled).toBeVisible()
  }

  expectSelection = async (selectionText: string) => {
    await expect(this.selectionStatus).toContainText(selectionText)
  }

  startSketchThenCallbackThenWaitUntilReady = async (
    cb: () => Promise<void>
  ) => {
    await this.startSketchBtn.click()
    await cb()
    await this.waitUntilSketchingReady()
  }

  exitSketch = async () => {
    await this.exitSketchBtn.click()
    await expect(this.startSketchBtn).toBeVisible()
    await expect(this.startSketchBtn).not.toBeDisabled()
  }

  editSketch = async (operationIndex = 0) => {
    await test.step(`Editing sketch`, async () => {
      await this.openFeatureTreePane()
      const operation = await this.getFeatureTreeOperation(
        'Sketch',
        operationIndex
      )
      await operation.dblclick()
      // One of the rare times we want to allow a arbitrary wait
      // this is for the engine animation, as it takes 500ms to complete
      await this.page.waitForTimeout(600)
      await expect(this.exitSketchBtn).toBeEnabled()
      await this.closeFeatureTreePane()
    })
  }
  private _getMode = () =>
    this.page.locator('[data-current-mode]').getAttribute('data-current-mode')
  expectToolbarMode = {
    toBe: (mode: ToolbarModeName) => expect.poll(this._getMode).toEqual(mode),
    not: {
      toBe: (mode: ToolbarModeName) =>
        expect.poll(this._getMode).not.toEqual(mode),
    },
  }

  selectTangentialArc = async () => {
    await this.page.getByRole('button', { name: 'caret down arcs:' }).click()
    await expect(
      this.page.getByTestId('dropdown-three-point-arc')
    ).toBeVisible()
    await this.page.getByTestId('dropdown-tangential-arc').click()
  }
  selectCenterRectangle = async () => {
    await this.page
      .getByRole('button', { name: 'caret down rectangles:' })
      .click()
    await expect(
      this.page.getByTestId('dropdown-center-rectangle')
    ).toBeVisible()
    await this.page.getByTestId('dropdown-center-rectangle').click()
  }
  selectBoolean = async (operation: 'union' | 'subtract' | 'intersect') => {
    await this.page
      .getByRole('button', { name: 'caret down booleans: open menu' })
      .click()
    const operationTestId = `dropdown-boolean-${operation}`
    await expect(this.page.getByTestId(operationTestId)).toBeVisible()
    await this.page.getByTestId(operationTestId).click()
  }
  selectTransform = async (
    operation:
      | 'translate'
      | 'rotate'
      | 'scale'
      | 'clone'
      | 'mirror3d'
      | 'appearance'
      | 'delete'
  ) => {
    await this.page
      .getByRole('button', { name: 'caret down transform: open menu' })
      .click()
    const operationTestId = `dropdown-${operation}`
    await expect(this.page.getByTestId(operationTestId)).toBeVisible()
    await this.page.getByTestId(operationTestId).click()
  }
  selectSurface = async (
    operation:
      | 'blend-surface'
      | 'flip-surface'
      | 'join-surfaces'
      | 'delete-face'
  ) => {
    await this.page
      .getByRole('button', { name: 'caret down surface: open menu' })
      .click()
    const operationTestId = `dropdown-${operation}`
    await expect(this.page.getByTestId(operationTestId)).toBeVisible()
    await this.page.getByTestId(operationTestId).click()
  }
  selectGdtFlatness = async () => {
    await this.page
      .getByRole('button', { name: 'caret down gdt: open menu' })
      .click()
    await expect(this.page.getByTestId('dropdown-gdt-flatness')).toBeVisible()
    await this.page.getByTestId('dropdown-gdt-flatness').click()
  }

  selectCircleThreePoint = async () => {
    await this.page.getByRole('button', { name: 'caret down circles:' }).click()
    await expect(
      this.page.getByTestId('dropdown-circle-three-points')
    ).toBeVisible()
    await this.page.getByTestId('dropdown-circle-three-points').click()
  }
  selectArc = async () => {
    await this.page.getByRole('button', { name: 'caret down arcs:' }).click()
    await expect(this.page.getByTestId('dropdown-tangential-arc')).toBeVisible()
    await this.page.getByTestId('dropdown-tangential-arc').click()
  }
  selectThreePointArc = async () => {
    await this.page.getByRole('button', { name: 'caret down arcs:' }).click()
    await expect(
      this.page.getByTestId('dropdown-three-point-arc')
    ).toBeVisible()
    await this.page.getByTestId('dropdown-three-point-arc').click()
  }
  selectLine = async () => {
    await this.page
      .getByRole('button', { name: 'line Line', exact: true })
      .click()
  }

  private get zookeeperWorkspace() {
    return this.page.getByRole('main', { name: 'Conversation workspace' })
  }

  async closePane(paneId: DefaultLayoutPaneID) {
    if (paneId !== DefaultLayoutPaneID.Zookeeper)
      return closePane(this.page, paneId + SIDEBAR_BUTTON_SUFFIX)
    if (await this.zookeeperWorkspace.isVisible())
      await this.zookeeperWorkspace
        .getByRole('button', { name: 'Close conversation workspace' })
        .click()
  }

  async openPane(paneId: DefaultLayoutPaneID) {
    if (paneId !== DefaultLayoutPaneID.Zookeeper)
      return openPane(this.page, paneId + SIDEBAR_BUTTON_SUFFIX)

    const thumbnail = this.page
      .getByTestId('zookeeper-active-project')
      .getByRole('button', { name: /^Open / })
    await expect(this.zookeeperWorkspace.or(thumbnail).first()).toBeVisible()
    if (await this.zookeeperWorkspace.isVisible()) return

    const hasQuestion =
      (await thumbnail.getAttribute('data-question-thumbnail')) !== null
    await thumbnail.click()
    if (hasQuestion && !(await this.zookeeperWorkspace.isVisible()))
      await thumbnail.click()
    await expect(this.zookeeperWorkspace).toBeVisible()
  }

  async checkIfPaneIsOpen(paneId: DefaultLayoutPaneID) {
    return paneId === DefaultLayoutPaneID.Zookeeper
      ? this.zookeeperWorkspace.isVisible()
      : checkIfPaneIsOpen(this.page, paneId + SIDEBAR_BUTTON_SUFFIX)
  }

  async openFeatureTreePane() {
    return this.openPane(this.featureTreeId)
  }

  async waitForFeatureTreeToBeBuilt() {
    await this.openFeatureTreePane()
    await expect(this.page.getByText('Building feature tree')).not.toBeVisible()
    await this.closeFeatureTreePane()
  }
  async closeFeatureTreePane() {
    await this.closePane(this.featureTreeId)
  }
  async checkIfFeatureTreePaneIsOpen() {
    return this.checkIfPaneIsOpen(this.featureTreeId)
  }
  async selectUnit(unit: LengthUnitLabel) {
    await this.page.getByTestId('units-menu').click()
    const optionLocator = this.page.getByRole('button', { name: unit })
    await expect(optionLocator).toBeVisible()
    await optionLocator.click()
  }

  /**
   * Get a specific operation button from the Feature Tree pane.
   * Index is 0-based.
   */
  async getFeatureTreeOperation(operationName: string, operationIndex: number) {
    await this.openFeatureTreePane()
    await expect(this.featureTreePane).toBeVisible()
    return this.featureTreePane
      .getByRole('button', {
        name: operationName,
      })
      .nth(operationIndex)
  }

  async openFeatureTreeOperationContextMenu(
    operationName: string,
    operationIndex: number
  ) {
    const operationButton = await this.getFeatureTreeOperation(
      operationName,
      operationIndex
    )
    const operationRow = operationButton.locator(
      'xpath=ancestor::*[@data-testid="feature-tree-operation-item"][1]'
    )
    await operationRow.click({ button: 'right' })
  }

  /**
   * Get a specific sketch solve group caret button from the Feature Tree pane.
   * Index is 0-based.
   */
  async getFeatureTreeOperationGroupCaret(index: number) {
    await this.openFeatureTreePane()
    await expect(this.featureTreePane).toBeVisible()
    return this.featureTreePane.getByTestId('operation-group-caret').nth(index)
  }

  getDefaultPlaneVisibilityButton(plane: 'XY' | 'XZ' | 'YZ' = 'XY') {
    const index = plane === 'XZ' ? 0 : plane === 'XY' ? 1 : 2
    return this.featureTreePane
      .getByTestId('feature-tree-visibility-toggle')
      .nth(index)
  }

  /**
   * View source on a specific operation in the Feature Tree pane.
   * @param operationName The name of the operation type
   * @param operationIndex The index out of operations of this type
   */
  async viewSourceOnOperation(operationName: string, operationIndex: number) {
    const operationButton = await this.getFeatureTreeOperation(
      operationName,
      operationIndex
    )
    const viewSourceMenuButton = this.page.getByRole('button', {
      name: 'View KCL source code',
    })

    await operationButton.click({ button: 'right' })
    await expect(viewSourceMenuButton).toBeVisible()
    await viewSourceMenuButton.click()
  }

  /**
   * Go to definition on a specific operation in the Feature Tree pane
   */
  async goToDefinitionOnOperation(
    operationName: string,
    operationIndex: number
  ) {
    const operationButton = await this.getFeatureTreeOperation(
      operationName,
      operationIndex
    )
    const goToDefinitionMenuButton = this.page.getByRole('button', {
      name: 'View function definition',
    })

    await operationButton.click({ button: 'right' })
    await expect(goToDefinitionMenuButton).toBeVisible()
    await goToDefinitionMenuButton.click()
  }

  async removeFeatureTreeOperation(operationButton: Locator) {
    const removeOperationMenuButton = this.page.getByRole('button', {
      name: 'Remove operation',
    })

    await operationButton.click({ button: 'right' })
    await expect(removeOperationMenuButton).toBeVisible()
    await removeOperationMenuButton.click()
  }

  async fireTtcPrompt(prompt: string) {
    await this.openPane(DefaultLayoutPaneID.Zookeeper)
    await expect(
      this.page.getByTestId('ml-ephant-conversation-input')
    ).toBeVisible()
    await this.page.getByTestId('ml-ephant-conversation-input').fill(prompt)
    await this.page.getByTestId('ml-ephant-conversation-input-button').click()
  }

  openVariablesPane = () => openVariablesPane(this.page)

  openLogsPane = () => openLogsPane(this.page)

  openPanes = async (paneIds: string[]) => {
    return test?.step(`Setting ${paneIds} panes to be open`, async () => {
      for (const paneId of paneIds) {
        await openPane(this.page, paneId + SIDEBAR_BUTTON_SUFFIX)
      }
    })
  }
}
