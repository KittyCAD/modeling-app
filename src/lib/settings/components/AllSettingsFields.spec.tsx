import { TestNavigation } from '@src/test-setup/navigation'
import { SettingsNavigation } from '@src/lib/settings/SettingsNavigation'
import { AllSettingsFields } from '@src/lib/settings/components/AllSettingsFields'
import { Setting } from '@src/lib/settings/Setting'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

const send = vi.fn()
const unit = new Setting<string>({ defaultValue: 'mm', validate: () => true })
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    auth: {
      useAuthState: () => ({
        matches: (state: string) => state === 'loggedIn',
        context: { user: { id: 'test' } },
      }),
    },
    registry: { optional: () => undefined, get: () => [] },
    settings: {
      send,
      useSettings: () => ({
        app: {
          theme: new Setting<unknown>({
            defaultValue: 'dark',
            validate: () => true,
            hideOnLevel: 'project',
          }),
          namedViews: new Setting<unknown>({
            defaultValue: {},
            validate: () => true,
            hideOnLevel: 'user',
          }),
        },
        plugins: {
          slicer: new Setting<unknown>({
            defaultValue: false,
            validate: () => true,
          }),
        },
        modeling: {
          enableSSAO: new Setting<unknown>({
            defaultValue: true,
            validate: () => true,
            hideOnLevel: 'project',
          }),
          cameraOrbit: new Setting<unknown>({
            defaultValue: 'spherical',
            validate: () => true,
            hideOnLevel: 'project',
          }),
          showSketchGrid: new Setting<unknown>({
            defaultValue: true,
            validate: () => true,
          }),
          defaultUnit: unit,
        },
      }),
    },
    userFeatures: { useContext: () => ({}) },
  }),
}))
vi.mock('@src/routes/Onboarding/utils', () => ({
  useOnboardingStartPending: () => false,
}))

function openSettings(hash = '') {
  render(
    <TestNavigation initialEntries={[`/home/settings?tab=user${hash}`]}>
      <SettingsNavigation>
        <AllSettingsFields level="user" projectPath={undefined} />
      </SettingsNavigation>
    </TestNavigation>
  )
}

test('opens App and shows only the selected settings category', () => {
  openSettings()
  expect(screen.queryByRole('button', { name: /plugins/i })).toBeNull()
  expect(screen.getByRole('button', { name: /app/i })).toHaveAttribute(
    'aria-current',
    'true'
  )
  expect(screen.getByTestId('theme')).toBeVisible()
  expect(screen.queryByTestId('defaultUnit')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Modeling' }))
  expect(screen.getByRole('button', { name: 'Modeling' })).toHaveAttribute(
    'aria-current',
    'true'
  )
  expect(screen.queryByTestId('theme')).toBeNull()
  expect(screen.getByTestId('defaultUnit')).toBeVisible()
})

test('names each Modeling checkbox by its setting', () => {
  openSettings('#enableSSAO')
  expect(screen.getByRole('checkbox', { name: /enable SSAO/i })).toBeChecked()
  expect(
    screen.getByRole('checkbox', { name: /show sketch grid/i })
  ).toBeChecked()
})

test('a setting link opens its category instead of App', () => {
  openSettings('#defaultUnit')
  expect(screen.getByTestId('defaultUnit')).toBeVisible()
  expect(screen.queryByTestId('theme')).toBeNull()
})

test('skips categories with only stored data when following a project category link', () => {
  render(
    <TestNavigation initialEntries={['/settings?tab=project#category-app']}>
      <SettingsNavigation>
        <AllSettingsFields level="project" projectPath="/project" />
      </SettingsNavigation>
    </TestNavigation>
  )
  expect(screen.queryByRole('button', { name: /^app$/i })).toBeNull()
  expect(screen.getByRole('button', { name: 'Modeling' })).toHaveAttribute(
    'aria-current',
    'true'
  )
  expect(screen.getByTestId('defaultUnit')).toBeVisible()
})

test('About omits the desktop updater on web', () => {
  openSettings('#settings-about')
  expect(screen.getByText('About Design Studio')).toBeVisible()
  expect(screen.queryByText('Check for Updates')).toBeNull()
})

test('About can still check for updates on desktop', () => {
  const agent = vi
    .spyOn(navigator, 'userAgent', 'get')
    .mockReturnValue('Electron')
  const appCheckForUpdates = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('electron', { appCheckForUpdates })
  try {
    openSettings('#settings-about')
    fireEvent.click(screen.getByText('Check for Updates'))
    expect(appCheckForUpdates).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
    agent.mockRestore()
  }
})

test('read-only projects still allow category navigation', () => {
  render(
    <TestNavigation initialEntries={['/settings?tab=project#settings-about']}>
      <SettingsNavigation>
        <AllSettingsFields
          level="project"
          projectPath="/project"
          projectReadOnly
        />
      </SettingsNavigation>
    </TestNavigation>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Modeling' }))
  expect(screen.getByTestId('defaultUnit')).toBeVisible()
  expect(
    screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
  ).toEqual(['Units', 'Grid & Snapping'])
  for (const input of screen.getAllByRole('textbox'))
    expect(input).toBeDisabled()
})

test('groups visible Modeling settings and keeps linked settings in their subsection', () => {
  openSettings('#enableSSAO')
  expect(
    screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
  ).toEqual(['Units', 'Camera & Navigation', 'Rendering', 'Grid & Snapping'])
  expect(screen.getByRole('region', { name: 'Rendering' })).toContainElement(
    screen.getByTestId('enableSSAO')
  )
})

vi.mock('@src/lib/zookeeper/applicationInstructions', () => ({
  defaultInstructions: 'instructions',
  instructionsChanged: 'changed',
  loadInstructionSettings: async () => ({ mode: 'append', text: 'saved' }),
  saveInstructionSettings: vi.fn(),
}))
test('keeps unsaved personal instructions while browsing categories', async () => {
  openSettings('#zookeeperInstructions')
  const input = await screen.findByLabelText('Personal instructions')
  fireEvent.change(input, { target: { value: 'unsaved text' } })
  fireEvent.click(screen.getByRole('button', { name: 'Modeling' }))
  expect(input).not.toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Zookeeper' }))
  expect(await screen.findByLabelText('Personal instructions')).toHaveValue(
    'unsaved text'
  )
})

test('reset clears a project override even when it matches the user setting', () => {
  unit.user = 'in'
  unit.project = 'in'
  try {
    render(
      <TestNavigation initialEntries={['/settings?tab=project#defaultUnit']}>
        <SettingsNavigation>
          <AllSettingsFields level="project" projectPath="/project" />
        </SettingsNavigation>
      </TestNavigation>
    )
    fireEvent.click(
      screen.getByRole('button', { name: /reset to user preference/i })
    )
    expect(send).toHaveBeenCalledWith({
      type: 'set.modeling.defaultUnit',
      data: { level: 'project', value: undefined },
    })
  } finally {
    unit.user = undefined
    unit.project = undefined
  }
})
