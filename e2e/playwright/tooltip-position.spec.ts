import { expect, test } from '@e2e/playwright/zoo-test'

test(
  'Tooltip popovers stay anchored when native CSS anchor positioning is unavailable',
  { tag: ['@web', '@browsers'] },
  async ({ page }) => {
    await page.setBodyDimensions({ width: 1200, height: 500 })

    await page.evaluate(() => {
      const nativeSupports = CSS.supports.bind(CSS)
      Object.defineProperty(CSS, 'supports', {
        configurable: true,
        value: (property: string, value?: string) => {
          const declaration =
            value === undefined ? property : `${property}: ${value}`
          if (
            declaration.includes('position-anchor') ||
            declaration.includes('anchor(')
          ) {
            return false
          }
          return value === undefined
            ? nativeSupports(property)
            : nativeSupports(property, value)
        },
      })
    })
    await page.addStyleTag({
      content:
        '[role="tooltip"][popover] { position-anchor: none !important; }',
    })

    const accountButton = page.getByTestId('user-sidebar-toggle')
    await expect(accountButton).toBeVisible()

    await accountButton.evaluate((button: HTMLButtonElement) => {
      button.addEventListener('mouseleave', (event) => {
        const { x, y, width, height } = button.getBoundingClientRect()
        console.debug(
          `User menu mouseleave at ${event.clientX},${event.clientY} (button ${x},${y} ${width}x${height})`,
          `hasRelatedTarget=${event.relatedTarget !== null} focused=${document.hasFocus()}`
        )
      })
    })
    await accountButton.hover()

    const tooltip = page.getByRole('tooltip').filter({ hasText: 'User menu' })
    await expect(tooltip).toBeVisible()

    const boxes = await Promise.all([
      accountButton.boundingBox(),
      tooltip.boundingBox(),
    ])
    const [triggerBox, tooltipBox] = boxes

    expect(triggerBox).not.toBeNull()
    expect(tooltipBox).not.toBeNull()
    if (!triggerBox || !tooltipBox) return

    expect(
      Math.abs(
        tooltipBox.x + tooltipBox.width - (triggerBox.x + triggerBox.width)
      )
    ).toBeLessThanOrEqual(2)
    expect(
      Math.abs(tooltipBox.y - (triggerBox.y + triggerBox.height))
    ).toBeLessThanOrEqual(2)
  }
)
