# Theme-independent appearance

Components choose a visual role. `src/semanticColors.css` maps that role to the
light/dark palette, and `tailwind.config.js` exposes opacity-capable utilities.
A theme change updates CSS variables without changing component class lists.

## Interface palettes

In **Settings → User → App**, **Theme** controls Light, Dark, or System.
**Color palette** changes the interface surfaces, text, and borders in both
modes. Default uses the original neutral colors. Blueprint, Sandstone, and
Evergreen each supply a different set of shades. The palette leaves the 3D
background, model materials, and status colors alone.

To supply a palette from a bundled Plankton extension, contribute a
`ColorPalette` to [`colorPalettesFacet`](../../src/lib/themes/registry/contract.ts).
Use a stable ID, a display label, and OKLCH channels ordered from light to
dark as in the [built-in palettes](../../src/lib/themes/registry/palettes.ts).
Check both modes. The same shade can serve as a background in one mode
and text in the other.

The first contribution in Plankton precedence order wins a duplicate ID.
`default` is reserved. If a saved palette is unavailable, the interface uses
Default and retains the saved ID so the palette can return automatically.

## Semantic roles

Use surface utilities such as `bg-default` and `bg-2`, foreground utilities such
as `text-default` and `text-2`, and border colors such as `b-4`.

The definitions are the source of truth:

- [semanticColors.css](../../src/semanticColors.css) assigns the palette values
  for each role in light and dark themes.
- [tailwind.config.js](../../tailwind.config.js) defines the utility names,
  aliases, and opacity support.

Background, text, and border levels are independent scales. Choose the role,
not a numeric inversion of a raw color. Keep accents such as `bg-primary` and
intent colors such as warnings when they express the component's meaning.

```tsx
<div className="border b-4/50 bg-2 text-default hover:bg-3/60" />
```

`border-2` still sets border width. Use `b-*` for border color.
`border-bg-*` matches a background role and supports opacity, such as
`border-bg-2/50`. Use `outline-color-4/50` for outline color; legacy
`outline-2` through `outline-5` also overlap Tailwind outline widths.

Prefer existing roles. If several components need a missing role, add a shared
role and document its intent and both theme mappings before using it. Raw
palette values belong in central themes, syntax palettes, or intentional data
and geometry colors. A local `zds/prefer-theme-utilities` suppression must explain
an exceptional UI use; there is no automatic color replacement because context
is needed to choose the right role.

Warnings initially cover editor-mode UI and its shared tabs and empty-state
components, in JSX strings/templates and CSS `@apply`. Test fixtures and central
palette definitions are excluded. Extend the scope as components migrate. The
existing lint command rejects warnings, so migrated code should be warning-free.

## Accents

Use `ActionButton` with `variant="accent"` for a prominent call to action.
Both themes use white text on a slightly darker shade of the primary blue
for contrast. The regular `primary` variant uses a neutral surface.

Use the same badge in an Area wherever it appears. Keep the status label and
icon visible. The paired classes in `semanticColors.css` set both ink and fill.

| Class | Use | Light | Dark |
| --- | --- | --- | --- |
| `status-iris` | New job, changes requested, shared history | Purple on lavender | Lavender on plum |
| `status-slate` | Pending job or review, open invoice | Slate on mist | Pale slate on charcoal |
| `status-production` | Active job | Cobalt on light blue | Light blue on translucent blue |
| `status-pine` | Completed job | Pine on pale green | Sea green on deep pine |
| `status-blue` | Aquarium pending review | Cobalt on light blue | Pale blue on navy |
| `status-mint` | Aquarium published | Green on mint | Mint on deep green |
| `status-rose` | Rejected or sync blocked | Red on blush | Pink on burgundy |

Use `text-link` for inline actions on neutral surfaces. It resolves to deep
blue in light mode and a lighter primary tint in dark mode. Feature Tree plane
labels use their own blue, red and green pairs, independent of canvas colors.

Default Zookeeper actions pair bright green with evergreen in light mode and
a lighter green surface in dark mode. The blue chat setting keeps its own
foreground and background. Success notifications use the same bright green
in both themes regardless of the chat setting.

