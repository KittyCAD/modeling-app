---
name: style-for-plankton
description: Style or review Zoo Design Studio (ZDS) Workspace Areas and shared workspace chrome in modeling-app. Use for ActionButton variants, dark mode and focus, spacing and scrollbar margins, responsive lists and toolbars, empty states, tab and panel transitions, Account and Billing forms, Modeling viewer chrome and ribbon layout, and Zookeeper welcomes, prompt focus, chat messages, reasoning cards and motion.
---

# Style for Plankton

Start with the closest existing Area and its rendered states. Identify which element owns the visual problem before editing. For example, excess margins in a wide list can come from a content width cap, uneven edges from scrollbar space, and a header border from the parent tile outline.

Paths below are relative to the active modeling-app checkout. Follow its current tokens and components when they evolve. Treat the measurements here as baselines for comparable layouts. Preserve the user's explicit design choices.

## Choose where to change the UI

- For one Area, keep styles with its feature. Compare `src/lib/designAreas/Design.tsx`, `DesignAreas.tsx`, and `DesignAreas.module.css` for lists and empty states, `RecentChats.tsx` for compact previews, and `src/lib/zookeeper/components/HomeComposer.tsx` for the Home Zookeeper prompt.
- For a new Area or changes to its binding, use the repo's `author-area` guidance. Use `design-with-plankton` for contribution and resource ownership. Preserve stable Area IDs, saved layouts, per-instance state, and existing commands during visual work. Keep visual demos local to each instance.
- Change shared chrome or button defaults only when the request has that scope. For a new visual direction, show a representative Area first and consult the user on broad choices before rolling it out across the app.

## Workspace chrome

Inspect `src/lib/workspaces/geometry.ts`, `AreaHeader.module.css`, `WorkspaceHost.tsx`, `WorkspaceTabs.tsx`, and `src/lib/searchablePicker/SearchablePicker.tsx`.

- Match outer Workspace padding to the interior gutter (4px). Use shared geometry for the 12px Area radius, drag previews and snapping. Preserve the larger invisible resize target. Keep expanded Areas and their headers free of inset outlines. Reserve the faint inset outline (4% black in light mode, 5% white in dark mode) for collapsed rails and preview tiles.
- Use the same canvas color for gutters, dividers and the active tab base. In dark mode the canvas (`#222325`) is lighter than the Area fill (about `#1A1A1A`). In light mode the canvas (`#E4E5E6`) is darker than the Area fill. Match the dark Arrange grid cells to the Area fill.
- Keep the active tab's rounded top corners and curved joins into the gutter. Fade the 5% Zoo Blue tint and 1px blue border at 30% opacity toward the open bottom edge.
- By default, keep the 36px Area header continuous with the body, without a solid fill or bottom divider. Fade the neutral gradient to transparent from 2% opacity on unfocused dark headers and 3% on focused dark headers and all light headers. Give collapsed rails and auto-revealed overlay headers a `bg-default` surface for readability.
- Use a 13px medium title with slightly tighter tracking (−0.01em). Size the idle picker to the label so its subdued caret sits next to the title. Truncate long titles, brighten the caret on hover or focus, and let the field expand for search.
- On focus within, fade in a 12% radial glow near the upper left. Use Zoo Blue by default. Match both Zookeeper Areas to the selected chat accent (`text-chat`). Target `data-area-type` (`home.composer` and `ttc`) so the color follows the Area across layouts. Keep Recent Chats and the active tab blue. Preserve the focused control’s own ring.
- On fine pointers with hover, fade in the collapse control on Area hover or focus within. Reserve its space and keep it visible on touch devices.
- Use short transitions for feedback (140ms for the focus glow, collapse control and list hover, 150ms for picker feedback). Respect reduced motion and avoid animating layout dimensions.
- Let the host supply the title, icon, picker and collapse affordance. Avoid a second title in the body. Put header actions such as a requested demo toggle in `AreaMenu`. Keep task controls in the body.

## Workspace motion

- For collapse and expand, use the View Transition in `WorkspaceHost.tsx` and `AreaHeader.module.css`. Animate the affected panel group over 100ms ease-in-out. Clip to the Area radius, center content at its natural size (`object-fit: none`), and keep the short 22ms reveal at the handoff. Suppress root snapshots so the surrounding UI stays still and the 4px gutters stay clear.
- During Arrange, keep resize feedback close to the pointer. Ease `flex-grow` over 50ms and drag previews over 75ms. Tab reordering uses a separate 140ms ease-out transform.
- For switching tabs, opening a new tab or closing the active tab, follow `tabTransition.ts` and `WorkspaceTabs.module.css`. Slide and crossfade only `[data-workspace-canvas]` over 120ms ease-in-out. A later tab enters from the right and an earlier tab from the left. Limit travel to `min(8%, 64px)`, clip at the canvas and blend with `plus-lighter`. Keep the tab strip, status bar and overlays stationary.
- Preserve normal navigation and modifier clicks. Skip motion for reduced motion, unsupported transitions or an unchanged tab. If the destination is superseded or takes longer than 150ms to become active, release the transition and let navigation finish. Test rapid switches, closing the last tab and repeated collapse in nested splits.

## Modeling

- For the `kcl.modeling` Area, follow `useModelingHeader` in `src/lib/kcl/modeling/KclScene.tsx`. Replace the neutral header gradient with the viewer's flat background and retain the blue focus glow. Use `getThemeBackgroundColor` locally and `getViewportBackgroundColor` with `getViewportTheme` for streams. Retro CAD and Phosphor use black with dark-theme controls even in a light app. Scope overrides to the attached header and clean them up on detach.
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
- See `.shortcutScroll` and `.shortcuts` in `src/lib/designAreas/DesignAreas.module.css`. Interface uses left-aligned, equal-weight shortcuts in an auto-fit grid with a 13rem minimum track that can shrink to the available width. It caps the grid at `calc(min(100cqi, 52rem) - 2 * var(--content-inset))` and removes inline padding from the grid. For pinned toolbars, see how `.listArea` extends the list to the edges and centers each row.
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
- Compare rendered states in both themes. Useful checks include Interface buttons, Recent Chats previews, Design rows and sort controls, the Area picker and the Zookeeper field. Check portaled menus separately because they may inherit the global palette.

## Buttons

Use background contrast to define buttons. Reserve gradients and decorative emphasis for intentional focal points.

Use `src/components/ActionButton.tsx` with an explicit `variant`. Omitting it selects legacy styling. Check `actionButtonStyles.ts` and `ActionButton.module.css` before adding overrides.

| Role | Treatment |
| --- | --- |
| `primary` | Zoo Blue with white text for the main action. Use the shared contrast-adjusted fill. |
| `secondary` | Grey for supporting actions and equal peers. Interface gives all six destinations equal weight. |
| `secondary` with `iconOnly` | Transparent at rest. Preserve a square hit target and hover fill. Apply the same behavior when a labeled button collapses via CSS using `--secondary-button-bg: transparent`. |
| `ghost` | Quiet controls such as sort direction and preview toggles. |
| `zookeeper` | Use `bg-chat text-on-chat` for Send and Queue. The Chat color scheme setting supplies both colors. |
| `destructive` | Reserve for destructive actions. |

Use `sm` (28px) for dense toolbars, `md` (32px) for ordinary and empty-state actions, and `lg` (40px) for larger targets. Keep the shared 6px radius, hover, pressed, disabled and focus-visible states. Give icon buttons an accessible name, hide decorative icons from assistive tech, and keep the primary fill when labels collapse. Keep DOM and visual order aligned.

## Zookeeper

Read [Zookeeper welcomes, prompts and conversation](references/zookeeper.md) before editing either Area. The global composer (`home.composer`) and project chat (`ttc`) use the same live prompt controls. The Home preview uses project chat with the Home project picker. Keep the elephant in the welcome and omit avatars and author labels from the transcript. Follow the reference for chat colors, prompt focus, Copy visibility, reasoning states and transitions. Preserve each variant’s layout, line limit and actions.

## List toolbars

- Reuse `src/lib/designAreas/ListSort.tsx` and `ListSearch.tsx`. In Design and Manufacturing, keep the visual and Tab order aligned from left to right. Place the ghost direction button first, then the sort dropdown with its chevron, the search field and the actions. Keep the two sort controls transparent at rest with separate hover states. Default to Recent and name the direction button for the action it performs.
- Keep search visible on populated lists. Use a 28px rounded `bg-2` field with a leading magnifier. Filter as the user types, ignoring case and surrounding spaces. Escape clears a nonempty query and keeps focus in the field. Preserve the selected sort and return the list to the top on a query change.
- Match the text people can read in each row, including formatted dates, counts and fallback labels. Design searches project names and titles, Last Edited, file count, Local or Cloud and sync status. Manufacturing searches job number, name, Submitted, Last Updated and status. Recent Chats (`zookeeper.recent`) searches project names and conversation summaries. Keep New Chat aligned at the right of the field and preserve unread, status and draft indicators.
- Let Area width determine button layout. Keep icons and labels while they fit, hide icons first, then use icon buttons with accessible names at narrow widths. Typing or focusing search should leave the action buttons in place. Test with Alphabetical selected because it needs more room than Recent.
- In Design, follow search with Refresh, the library filter, Import Project and the primary Create Project split button. Keep Create Project from Sample in its dropdown. In Manufacturing, put Manufacturing Portal before the primary Submit a New Job.
- For Design actions, hide decorative icons below 39rem and switch to icon-only below 33rem. Manufacturing uses 34.5rem and 30rem. Preserve the split button’s menu affordance.

## Lists that resize with the Area

Use container queries on the Area's available space. Two copies can have different widths on the same screen.

- Let data lists fill wide Areas. Use a bounded measure for focused content such as the Zookeeper prompt. For compact lists, start with 10px horizontal and 6px vertical insets and a 4px gap. Keep the toolbar pinned above a scrolling list using grid rows `auto minmax(0, 1fr)`. Let long lists scroll without an arbitrary display limit.
- Stack date labels in `text-2` above the values in the default text color. Use `text-xs tabular-nums` for both lines. Design uses Last Edited. Manufacturing uses Submitted and Last Updated.
- Keep row margins even. Put breathing room inside the row, especially after the last value. Match thumbnail left, top and bottom insets (4px). In Design and Manufacturing, omit row dividers. Use spacing, rounded hover surfaces (10px), medium-weight names and smaller secondary metadata to distinguish entries. Keep thumbnails proportional.
- Give entries a 1px inset `outline-color-4` on hover, a `bg-2/50` fill when expanded and a 2px inset keyboard focus outline. Extend the summary button across the row with `.rowToggle::after`. A click, Enter or Space toggles one expanded row at a time. Keep nested actions independently operable.
- In Design, place Rename by the title, Delete Project at the lower left and Duplicate Project and Open Project at the lower right. Double-click opens the original project through the same action as Open Project. Check busy and permission states. Test the last visible row so expansion between clicks cannot redirect the second click to Delete or another project.
- Keep useful information as width shrinks. Design's wide order is thumbnail, name, edited date, file count, location. Below 41rem the date moves under the name. Below 30rem count stacks above location. Below 23rem details stack beside the image. Below 17rem place the full-width 4:3 thumbnail above all text. Grow rows with their content and keep the image visible. Use these transitions where the content needs them.
- Manufacturing stacks the job number above the name beside the image, followed by both dates and the status at right. Pair color with an icon and text. In review is amber, In production blue, Shipped green. Below 40rem move dates under the details, below 27.5rem drop the badge below them, below 22rem stack dates and below 17rem put the thumbnail on top. Preserve reading order and the expanded View Job Details preview.

## Empty states and verification

For a truly empty list, remove irrelevant sort, search and duplicate controls. Center a muted 40px Area icon, short medium-weight heading and relevant actions with 12px gaps. Put the primary action first and secondary next, wrapping into a centered stack when narrow. Keep loading and zero search results distinct. Leave search available to clear an unmatched query.

- Design pairs “Start designing with CAD.” with Create Project and Import Project. Keep the library filter available in the real empty state.
- Manufacturing pairs the factory icon and “Want to manufacture a part?” with Submit a New Job and Manufacturing Portal.

For header changes, check picker search, collapse and expand, auto-hide, touch and reduced motion. Inspect light and dark themes, keyboard focus, hover, text contrast, long names and real scroll overflow. Resize across the affected breakpoints, including a short Area, a very narrow column and a wide split. Check that input, selection and focus survive resizing. Confirm that pinned controls stay visible and rows do not shift when scrolling starts.

Run relevant tests and the repository checks in `CONTRIBUTING.md`. For visual work, show contrasting widths when useful and identify any sample data, simulated behavior or unverified states.
