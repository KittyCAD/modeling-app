---
name: style-for-plankton
description: Style or review Zoo Design Studio (ZDS) Workspace Areas and shared chrome in modeling-app. Use for Shininess (Flat, Subtle, Polished), themes, ActionButton, Area pickers, responsive Projects and Libraries lists, Manufacture, Account and Billing, Modeling, Zookeeper and Recent Chats, or workspace motion.
---

# Style for Plankton

Start with the closest existing Area and its rendered states. Identify which element owns the visual problem before editing. For example, excess margins in a wide list can come from a content width cap, uneven edges from scrollbar space, and a header border from the parent tile outline.

Paths below are relative to the active modeling-app checkout. Follow its current tokens and components when they evolve. Treat the measurements here as baselines for comparable layouts. Preserve the user's explicit design choices.

## Style for Subtle first

**Subtle is the default and the primary design target.** Start in Subtle, make the hierarchy, spacing, contrast and interaction states work in light and dark themes, and use it for the main review screenshots. Flat and Polished are secondary. Unless the user targets one explicitly, give them a compatibility check when shared surfaces change. Keep the Subtle design intact if a secondary finish needs an adjustment.

Shininess is an app setting (`app.shininess` in `src/lib/settings/initialSettings.tsx`). `src/Root.tsx` puts `data-shininess` on the document root. Write Subtle as the base CSS, including when the attribute is absent. Keep the same sizing, hit targets, semantic colors and focus feedback across finishes. Let Areas and buttons inherit their shared treatment.

| Finish | Treatment |
| --- | --- |
| Subtle | Continuous Area surface, quiet header fade, clean button fills. Use spacing and contrast for hierarchy. |
| Flat | Remove the decorative header gradient. Retain the focus glow, readable surfaces and interaction states. |
| Polished | Use the shared header sheen, bottom reflection and 1px rim in `AreaHeader.module.css`. Dark surfaces get a quieter edge fade. `ActionButton.module.css` supplies glints and inset shading on enabled filled buttons and hover. Keep quiet icon and ghost controls clear at rest. |

Keep decorative layers out of hit testing and forced colors. For changes to Shininess itself, check persistence in `src/lib/settings/settingsUtils.spec.ts` and Light, Dark and System rendering in `e2e/playwright/composer.spec.ts`. Check viewer-specific themes and collapsed rails when changing shared finishes. Avoid adding per-Area shine, shadows or button gradients to reproduce Polished.

## Choose where to change the UI

- For one Area, keep styles with its feature. Compare `src/lib/designAreas/Design.tsx`, `DesignAreas.tsx`, and `DesignAreas.module.css` for lists and empty states, `RecentChats.tsx` for compact previews, and `src/lib/zookeeper/components/HomeComposer.tsx` for the Home Zookeeper prompt.
- For a new Area or changes to its binding, use the repo's `author-area` guidance. Use `design-with-plankton` for contribution and resource ownership. Preserve stable Area IDs, saved layouts, per-instance state, and existing commands during visual work. Keep visual demos local to each instance.
- Change shared chrome or button defaults only when the request has that scope. For a new visual direction, show a representative Area first and consult the user on broad choices before rolling it out across the app.

## Workspace chrome

Inspect `src/lib/workspaces/geometry.ts`, `AreaHeader.module.css`, `WorkspaceHost.tsx`, `WorkspaceTabs.tsx`, and `src/lib/searchablePicker/SearchablePicker.tsx`.

- Match outer Workspace padding to the interior gutter (4px). Use shared geometry for the 12px Area radius, drag previews and snapping. Preserve the larger invisible resize target. Keep expanded Areas and their headers free of inset outlines. Reserve the faint inset outline (4% black in light mode, 5% white in dark mode) for collapsed rails and preview tiles.
- Use the same canvas color for gutters, dividers and the active tab base. In dark mode the canvas (`#222325`) is lighter than the Area fill (about `#1A1A1A`). In light mode the canvas (`#E4E5E6`) is darker than the Area fill. Match the dark Arrange grid cells to the Area fill.
- Keep the active tab's rounded top corners and curved joins into the gutter. Fade the 5% Zoo Blue tint and 1px blue border at 30% opacity toward the open bottom edge.
- In Subtle, keep the 36px Area header continuous with the body. Fade a 3% neutral tint to transparent in both themes. Omit the bottom divider. Give collapsed rails and auto-revealed overlays a `bg-default` surface.
- Use a 13px medium title with slightly tighter tracking (−0.01em). Size the idle picker to the label so its subdued caret sits next to the title. Truncate long titles, brighten the caret on hover or focus, and let the field expand for search.
- On focus within, fade in a 12% radial glow near the upper left. Use Zoo Blue by default. Match `home.composer`, `ttc` and `zookeeper.recent` to `text-chat` via `data-area-type`. Keep the active tab blue and preserve each control’s focus ring.
- Use `AreaToggleIcon` with a 16px minus to collapse and plus to expand in a 28px target. On fine pointers reveal the control on hover or focus within. Reserve its space, keep badges visible, and show controls on touch. Check that the host button matches the CSS hook (`[data-collapse]`). In grouped 36px rails use 16px gaps horizontally and 4px vertically.
- Use 140ms for the focus glow, collapse control and list hover, 150ms for picker feedback. Prefer opacity and transforms for feedback. Keep moving list entries interactive as described under [Projects and Libraries](#projects-and-libraries).
- Let the host supply the title, icon, picker and collapse affordance. Avoid a second title in the body. Put header actions such as a requested demo toggle in `AreaMenu`. Keep task controls in the body.

### App header, status bar and pickers

- Match `src/lib/appHeader/AppHeaderView.tsx` and `src/lib/statusBar/StatusBar.tsx`. Use a 36px `bg-2` workspace header and a status bar at least 36px tall with 4px padding, 4px action gaps and 28px ghost controls. Keep labels compact, icons legible and hover fills local. Preserve desktop drag regions and window controls. Use “Open Manufacture workspace” for the `FactoryShortcut` tooltip.
- Keep workspace selection separate from Area selection. Follow `globalWorkspaceOptions` in `matching.ts` for Home, Design, Manufacture, Interface and Account. Legacy Home is retired. **Projects** is the `cad` Area. **Design** remains a workspace.
- For the Area picker, use `areaPickerGroups.ts` and `SearchablePicker.tsx`. Group compatible results under Universal, Design, Manufacture, Interface and Account, then Other if needed. Omit empty groups. Preserve the Code icon, keep hidden legacy assembly views out of the picker, and retain support for saved layouts.
- Use sticky headings, 13px options and 14rem columns in the grouped dropdown. Fit whole columns when possible, allow overflow, keep 8px viewport clearance and flip above the trigger if needed. Keep search, wheel navigation, arrow keys, active option and Enter in sync. Preserve the compact single list for ungrouped pickers.

## Workspace motion

- For collapse and expand, use the View Transition in `WorkspaceHost.tsx` and `AreaHeader.module.css`. Animate the affected panel group over 100ms ease-in-out. Clip to the Area radius, center content at its natural size (`object-fit: none`), and keep the short 22ms reveal at the handoff. Suppress root snapshots so the surrounding UI stays still and the 4px gutters stay clear.
- During Arrange, keep resize feedback close to the pointer. Ease `flex-grow` over 50ms and drag previews over 75ms. Tab reordering uses a separate 140ms ease-out transform.
- For switching tabs, opening a new tab or closing the active tab, follow `tabTransition.ts` and `WorkspaceTabs.module.css`. Slide and crossfade only `[data-workspace-canvas]` over 120ms ease-in-out. A later tab enters from the right and an earlier tab from the left. Limit travel to `min(8%, 64px)`, clip at the canvas and blend with `plus-lighter`. Keep the tab strip, status bar and overlays stationary.
- Preserve normal navigation and modifier clicks. Skip motion for reduced motion, unsupported transitions or an unchanged tab. If the destination is superseded or takes longer than 150ms to become active, release the transition and let navigation finish. Test rapid switches, closing the last tab and repeated collapse in nested splits.

## Modeling

- For the `kcl.modeling` Area, follow `useModelingHeader` in `src/lib/kcl/modeling/KclScene.tsx`. Set only the header’s `background-color` to the viewer background. Preserve the blue focus glow and let the shared CSS apply Polished sheen when selected. Use `getThemeBackgroundColor` locally and `getViewportBackgroundColor` with `getViewportTheme` for streams. Retro CAD and Phosphor use black with dark-theme controls even in a light app. Scope overrides to the attached header and clean them up on detach.
- Keep the floating Modeling ribbon in one rounded rectangle as it wraps. In `src/lib/kcl/machine/View.module.css`, keep the 4px side insets, 8px top inset, `bg-2` surface, thin `b-4` edge, 12px Area radius and soft shadow. Use `justify-content: center` on the toolbar’s direct flex list so partial rows center naturally. Keep the native button widths, separators and gaps from `src/components/Toolbar/ToolbarView.tsx`. Avoid fixed icon columns, row measurement and stepped outlines.
- Resize through a single row, a nearly full last row and a lone wrapped tool. Check split buttons, grouped constraints and More/Less. Keep dropdowns and messages unclipped, disabled controls inactive and the exposed canvas interactive.

## Account and Billing

Use `src/lib/account/Account.module.css`, `Profile.tsx`, `Billing.tsx` and `Invoices.tsx` as the references for settings-style Areas. Keep these treatments local to the Area.

- Give each pane its own full-width scroll viewport with balanced gutters. Center the content within 52rem, with 8px above and up to 16px on each side. Use 24px between sections, 12px within them and 4px between labels and values. Reserve faint separators for the balance and account deletion.
- Lead with a 64px avatar, name, email and secondary Edit details action. Omit empty optional values in read mode and keep all fields available when editing. Group organization and sign-in details. Collapse Delete account by default and show an existing deletion notice immediately.
- Match Settings controls and shared ActionButton variants. Use 32px `bg-2` inputs with 8px corners and a thin blue focus outline. Stack profile fields below 24rem. Keep Save changes and Cancel together in a sticky footer, returning them to normal flow below 12rem height or 15rem width so fields remain reachable.
- Align Off/On switches to the right of their labels. Use a neutral or Zoo Blue track and 140ms ease-in-out motion that respects Reduce Motion. Keep keyboard focus visible. Email preferences act immediately. Pay-as-you-go reflects the saved value until the user confirms the change.
- Group plan and balance in one 12px-radius `bg-2/60` panel with a restrained 10% Zoo Blue radial highlight at the upper left. Use primary Manage plan, equal-size tabular figures for available credits and recorded charges, quieter charges and smaller breakdown and renewal details.
- Use rounded 10px hover rows for payment methods and invoices. Pair card icons with readable details, a subtle Default badge and a named ghost removal control. Pair invoice status colors with text and right-align amounts. Below 21rem stack balance figures and wrap invoice actions. Check both themes, disabled actions, pending confirmations and narrow edit mode without changing account or billing behavior.

## Scrollbars and Area margins

- Let the native scroll viewport span the Area so the scrollbar sits at the outside edge. Center the content inside it. The host reveals scrollbars on scroll and fades them after 650ms of inactivity. Preserve reduced-motion and forced-color behavior. Avoid per-Area timers or permanently hiding scrollbars.
- For vertically scrolling lists, grids and conversations, use `scrollbar-width: thin` and `scrollbar-gutter: stable both-edges` on the element that actually scrolls. Apply this at narrow widths too. A faded scrollbar can still occupy space.
- Use the existing left inset as the target on both sides. Count the gutter toward that inset. Center the content with `margin-inline: auto` and size it from the outer Area container. Let a wider native gutter set the minimum inset on both sides. Avoid hard-coded scrollbar widths, which vary by platform and can be zero for overlay scrollbars.
- See `.shortcutScroll` and `.shortcuts` in `src/lib/designAreas/DesignAreas.module.css`. Interface uses three equal columns of left-aligned shortcuts. Tighten controls below 42rem and switch to auto-fit tracks below 21rem. It caps the grid at `calc(min(100cqi, 52rem) - 2 * var(--content-inset))` and removes inline padding from the grid. For pinned toolbars, see how `.listArea` extends the list to the edges and centers each row.
- Measure the left and right margins from the Area edges to the content. Hold width constant and vary height until scrolling starts and stops. Check a narrow pane, each column transition and a pane wider than the content cap. The content should stay centered and aligned with pinned controls.

## Dark mode and neutral contrast

Use light mode as the reference for the visual weight of grays. Compare the same control in the same state against its actual background. When tuning neutrals, preserve the Area fill, gutters, primary text, light theme and saturated accents such as Zoo Blue, Zookeeper green and job status colors.

Follow `docs/design-system/appearance.md`. Check the Workspace overrides in `src/lib/workspaces/AreaHeader.module.css` alongside the defaults in `src/semanticColors.css`. Keep dark adjustments scoped to Areas and collapsed rails. Reuse the semantic utilities so each component inherits the right values.

| Role | Dark Workspace treatment | Light contrast | Dark contrast |
| --- | --- | ---: | ---: |
| Secondary button fill, field fill, row and Area title hover | `bg-2` at 26% OKLCH lightness | 1.11:1 | 1.12:1 |
| Secondary, ghost and icon button hover | `bg-3` at 32.5% OKLCH lightness | 1.38:1 | 1.40:1 |
| Secondary labels and icons | `text-2` using chalkboard-50 | 6.32:1 | 7.12:1 |

These approximate ratios compare each role with a plain Area background. Use the fill ratios for visual comparison only. Check text, icons and focus indicators separately against the surfaces directly behind them, including on hover and press.

- Keep tertiary text quieter with `text-3` (chalkboard-60). Use `b-4` and `b-5` for neutral edges (33% and 26% dark OKLCH lightness). Use `b-4/50` for a faint separator where needed.
- Keep Area titles transparent at rest. Preserve the Area’s focus color and visible keyboard focus.
- Compare rendered states in both themes. Useful checks include Interface buttons, Recent Chats previews, Projects rows and sort controls, the Area picker and the Zookeeper field. Check portaled menus separately because they may inherit the global palette.

## Buttons

Use background contrast to define buttons. Reserve gradients and decorative emphasis for intentional focal points.

Use `src/components/ActionButton.tsx` with an explicit `variant`. Omitting it selects legacy styling. Check `actionButtonStyles.ts` and `ActionButton.module.css` before adding overrides.

| Role | Treatment |
| --- | --- |
| `primary` | Zoo Blue with white text for the main action. Use the shared contrast-adjusted fill. |
| `secondary` | Grey for supporting actions and equal peers. Interface gives all destinations equal weight. |
| `secondary` with `iconOnly` | Transparent at rest. Preserve a square hit target and hover fill. Apply the same behavior when a labeled button collapses via CSS using `--secondary-button-bg: transparent`. |
| `ghost` | Quiet controls such as sort direction and preview toggles. |
| `zookeeper` | Use `bg-chat text-on-chat` for Send and Queue. The Chat color scheme setting supplies both colors. |
| `destructive` | Reserve for destructive actions. |

Use `sm` (28px) for dense toolbars, `md` (32px) for ordinary and empty-state actions, and `lg` (40px) for larger targets. Keep the shared 6px radius, hover, pressed, disabled and focus-visible states. Give icon buttons an accessible name, hide decorative icons from assistive tech, and keep the primary fill when labels collapse. Keep DOM and visual order aligned.

## Zookeeper

Read [Zookeeper welcomes, prompts and conversation](references/zookeeper.md) before editing Zookeeper or Recent Chats (`zookeeper.recent`). The global composer (`home.composer`) and project chat (`ttc`) use the same live prompt controls. The Home preview uses project chat with the Home project picker. Keep the elephant in the welcome and omit avatars and author labels from the transcript. Follow the reference for chat colors, prompt focus, Copy visibility, reasoning states and transitions. Preserve each variant’s layout, line limit and actions.

## List toolbars

- Reuse `src/lib/designAreas/ListSort.tsx` and `ListSearch.tsx`. In Projects and Manufacturing, keep the visual and Tab order aligned from left to right. Place the ghost direction button first, then the sort dropdown with its chevron, the search field and the actions. Keep the two sort controls transparent at rest with separate hover states. Default to Recent and name the direction button for the action it performs.
- Keep search visible on populated lists. Use a 28px rounded `bg-2` field with a leading magnifier. Filter as the user types, ignoring case and surrounding spaces. Escape clears a nonempty query and keeps focus in the field. Preserve the selected sort and return the list to the top on a query change.
- Match the text people can read in each row, including formatted dates, counts and fallback labels. In Projects, search project names and titles, Edited, file count, Local or Cloud and sync status. Manufacturing searches job number, name, Submitted, Last Updated and status. Recent Chats (`zookeeper.recent`) searches project names and conversation summaries. Keep New Chat aligned at the right of the field and preserve unread, status and draft indicators.
- Let Area width determine button layout. Keep icons and labels while they fit, hide icons first, then use icon buttons with accessible names at narrow widths. Typing or focusing search should leave the action buttons in place. Test with Alphabetical selected because it needs more room than Recent.
- In Projects, follow search with Refresh, the library filter, Import Project and the primary Create Project split button. Keep Create Project from Sample in its dropdown. In Manufacturing, put Manufacturing Workspace before the primary Submit a New Job.
- In the Projects toolbar, hide decorative icons below 39rem and switch to icon-only below 33rem. Manufacturing uses 34.5rem and 30rem. Preserve the split button’s menu affordance.

## Lists that resize with the Area

Use container queries on the Area's available space. Two copies can have different widths on the same screen.

- Let data lists fill wide Areas. Use a bounded measure for focused content such as the Zookeeper prompt. For compact lists, start with 10px horizontal and 6px vertical insets and a 4px gap. Keep the toolbar pinned above a scrolling list using grid rows `auto minmax(0, 1fr)`. Let long lists scroll without an arbitrary display limit.
- Stack date labels in `text-2` above the values in the default text color. Use `text-xs tabular-nums` for both lines. Projects and Libraries use Edited. Manufacturing uses Submitted and Last Updated.
- Keep row margins even. Put breathing room inside the row, especially after the last value. Match thumbnail left, top and bottom insets (4px). In Projects and Manufacturing, omit row dividers. Use spacing, rounded hover surfaces (10px), medium-weight names and smaller secondary metadata to distinguish entries. Keep thumbnails proportional.
- Give entries a 1px inset `outline-color-4` on hover, a `bg-2/50` fill when expanded and a 2px inset keyboard focus outline. Extend the summary button across the row with `.rowToggle::after`. In Projects, a click, Enter or Space toggles one expanded row at a time. Keep nested actions independently operable.

### Projects and Libraries

- Share `projectDetails.ts`, `libraryListStyles.ts` and `DesignAreas.module.css` for the project summary. Mark the active project with a 6px Zoo Blue dot and `aria-current`. Selection expands actions independently of which project is open.
- In Projects (`Design.tsx`), show thumbnail, name, Edited, file count and location. Below 41rem move Edited under the name. Below 30rem stack count above location. Below 23rem stack details beside the image. Below 17rem put the full-width 4:3 thumbnail above the text.
- In the expanded row, right-align More project actions, Duplicate Project and Open Project. Group Rename Project, Manage in Libraries... and Delete Project in the anchored menu. Keep inline renaming, permission and busy states and delete confirmation. Manage in Libraries opens Libraries and focuses the selected project row. Double-click and Open Project share the original project destination and preserve the compatible workspace.
- Stretch the thumbnail alongside the summary and action bar with 4px top, left and bottom insets. Use a centered `object-fit: cover` crop inside the clipped 6px radius. Allow side cropping without distortion. Cap expanded width at `min(8.333rem, 35cqi)` and let actions wrap alongside. Keep the stacked 4:3 layout below 17rem.
- Follow `transitionProjectList` and `pauseProjectRows`. Animate the live row height, image width and grid columns together over 140ms ease-out so following rows glide. Restart interrupted rows from their current size. Snapshot overlays can intercept clicks. Pause movement while pressed, resume on release, cancellation or window blur, and reveal the action bar after expansion. Honor app and system reduced motion.
- Test rapid selection in both directions, including holding the pointer down while a narrow row moves. Check Enter, Space, nested buttons, the last visible row and double-click during scroll. A second click must still open the original project.
- In `src/lib/home/LibrariesArea.module.css` keep one column of project links. Omit the redundant location. Retain the shared Edited and file count hierarchy, a clear focused destination and the active dot. Stack library header controls below 56rem and use an icon-only create action below 28rem. Keep a usable scrolling list in short panes.

### Manufacturing and New Manufacturing Job

- Label live rows “Zoo Manufacturing” above the job identifier, with dates and status at right. Pair color with an icon and text. In review is amber, In production blue, Shipped green. Below 40rem move dates under the details, below 27.5rem drop the badge below them, below 22rem stack dates and below 17rem put the thumbnail on top. Preserve reading order. A click anywhere on a live row, Enter or Space opens details directly.
- Use `src/lib/manufacturing/registry/index.ts` for the Manufacture workspace. Global and project layouts share Projects above Files on the left, a viewer in the middle, Manufacturing above New Manufacturing Job on the right and a collapsed chat. Use the Modeling viewer for KCL. Keep the global starters and project-bound Areas aligned.
- Reuse `JobsList.tsx` for the compact Home preview and the full list in Manufacture.
  From Home, reveal the selected job in Manufacture even when the jobs pane was collapsed or removed.
  Inside Manufacture, open details in place and return with All jobs.
  Keep sample jobs separate from live navigation.
- Manufacturing Workspace opens a new global tab.
  Submit a New Job uses the active project or reuses a Manufacture tab from Home and asks before discarding unfinished work.
- In `FactoryArea.tsx`, `PartsStep.tsx` and `JobForm.tsx`, use Parts, Shipping and Review for new quotes.
  Start with an empty project KCL picker and configure each part separately.
  Direct uploads go to the web portal.
  Revisions start on Details and keep the existing delivery information.
- Center a scrollable form within 52rem, with 24px between sections and 12px within.
  Let controls wrap and fields stack as the pane narrows.

## Empty states and verification

For a truly empty list, remove irrelevant sort, search and duplicate controls. Center a muted 40px Area icon, short medium-weight heading and relevant actions with 12px gaps. Put the primary action first and secondary next, wrapping into a centered stack when narrow. Keep loading and zero search results distinct. Leave search available to clear an unmatched query.

- In Projects, pair “Start designing with CAD.” with Create Project and Import Project. Keep the library filter available in the real empty state.
- Manufacturing pairs the factory icon and “Want to manufacture a part?” with Submit a New Job and Manufacturing Workspace.

For header changes, check picker search, collapse and expand, auto-hide, touch and reduced motion. Inspect light and dark themes, keyboard focus, hover, text contrast, long names and real scroll overflow. Resize across the affected breakpoints, including a short Area, a very narrow column and a wide split. Check that input, selection and focus survive resizing. Confirm that pinned controls stay visible and rows do not shift when scrolling starts.

Run relevant tests and the repository checks in `CONTRIBUTING.md`. For visual work, show contrasting widths when useful and identify any sample data, simulated behavior or unverified states.
