---
name: design-with-plankton
description: "Use when designing or substantially changing a ZDS subsystem, cross-concern dependency, shared capability, Plankton contract, or resource lifetime. Identify existing owners, choose the smallest contract, and review the resulting architecture."
---

# Design ZDS systems with Plankton

Keep domain operations in ordinary functions and objects. Use Plankton for
assembly, shared dependencies, and lifetimes. Identify contributions, owned
resources, and changing inputs. Only redesign Plankton or add a registry
when the task establishes a missing capability.

Read the [package guide](../../../packages/plankton/README.md) and relevant
contracts and consumers before choosing the wiring. The
[document workspace example](../../../packages/plankton/src/examples/document-workspace.ts)
shows several concepts together. The app's
[input helpers](../../../src/registry/inputs.ts) provide declared observations;
they are application helpers, not additional package primitives.

## Establish ownership before choosing the wiring

Trace a requested action from a real consumer to the code that owns the state
it changes. Search for existing contracts, registrations, and implementations
on the target branch. For a stack, also check the immediate base and the final
tree for overlapping work, including similar components under different names.

Name what the feature owns, what it can reuse, and what should survive its
removal. Manufacturing owns quotes, Projects owns browsing, and Workspace
owns tab selection.

### Where should per-user data live?

For files that follow the signed-in user across projects on this device, use
the resources extension's [`personalStorage` Factory](../../../src/lib/resources/registry/personal.ts).
Check the [popup dismissal example](../../../docs/app/architecture.md#save-files-per-user)
before adding a `localStorage` key or building file paths. Verify that switching
accounts or environments keeps each user's data separate.

### One Area or several?

Should users be able to place, resize, or close these views independently?
Projects and Project Files can sit side by side as separate Areas. A jobs list,
submission form, and receipt are steps within one Manufacturing Area. Switch
views in the initiating pane. Check that a second pane keeps its place and
the saved layout stays unchanged.

### Investigate a second implementation

When registrations, visibility checks, components, or services overlap, trace
the constraint back to its owner. Before copying a file browser, find where it
assumes the selected project. Distinguish a missing project binding, which
Workspace detects, from an empty file list, which the Area detects. The Area
can supply both views.

Trace existing operations through selection, persistence, undo, and plugin
removal. Extend the owner only as far as the workflow needs. For example,
chat can ask Workspace to reveal its Area. Workspace decides placement,
focus, and persistence. Test a user-created layout with the contributor
disabled and enabled again.

## Give the concern a home and a small public contract

Keep domain code, components, settings, and tests in `src/lib/<concern>/`.
Put tokens and types in `registry/contract.ts` and assembly in
`registry/index.ts`. Split larger adapters into neighboring files. Reuse
shared contracts in `src/registry/contracts` without moving unrelated files.

The app [discovers registry entrypoints](../../../src/registry/registry.ts)
through `src/lib/*/registry/index.ts`. Its default export is an Extension,
often an array. Include plugins there explicitly. Subdirectories aren't
installed automatically. Use the [ZDS plugin helper](../../../src/registry/createZdsPlugin.ts)
for settings and feature-controlled activation.

Keep the domain implementation usable without the Registry. Supply ordinary
capabilities to its constructor; let `registry/` adapt injected exports and live
observations to those capabilities. Avoid turning a domain object into a service
locator or placing implementation code in a global wiring directory.

Before importing another concern, identify the fixed resource, optional
capability, contributed behaviors, or changing state needed. Let the consumer
define the smallest useful contract and providers implement it. Keep genuinely
inseparable behavior together.

For example, the [cloud library adapter](../../../src/lib/cloudProjects/registry/library.ts)
supplies entries, loading state, and operations through the
[Home](../../../src/registry/contracts/homeProjects.ts) and
[project-library](../../../src/registry/contracts/projectLibraries.ts) contracts.
Neither consumer needs to orchestrate the cloud backend.

## Choose the wiring from the behavior

Before adding a Facet, name two independent contributors and explain how
their inputs combine. Several views reading one jobs list still have one
provider. Before adding a Service, name its provider, capability, and shared
invariant or lifetime. Check whether an existing dependency supplies it.

| The subsystem needs… | Use… | Check… |
| --- | --- | --- |
| Commands, language support, views, or configuration with no owned resources | An array of `contribute(facet, () => value)` Bindings | Reuse an existing Facet when its meaning fits. |
| An instance that needs setup, shared identity, or cleanup | `factory({ dependencies, create })` | Name its exports and the event that ends its lifetime. |
| A particular resource during construction, retained while the consumer lives | A dependency on the resource's Factory | `create` receives its actual exports, including any live signals they contain. |
| Aggregated configuration or a selected Service that may appear, disappear, or change | The contract's `observations` Factory | Read its exports after `create`; do not capture one selected provider as a permanent dependency. |
| Several features to supply configuration | A `Facet<I, O>` and its combiner | Define the empty case and whether ordering or duplicate keys matter. |
| A capability selected through application composition | `service<T>()` and `provide(token, capability)` | Missing and conflicting providers need explicit behavior. Constructor injection alone needs no Service token. |
| Content that can be replaced while its owner stays alive | A Slot or a Factory's replaceable children | Replacement must preserve the owner's resources and captured dependencies. |
| An installable plugin or a flag-controlled feature | Existing plugin or feature-gate helpers | Decide which controls remain available while the content is disabled. |

Registry configuration publishes static Bindings together. Use a Factory
for Bindings that capture its resources.

Keep shared tokens in a contract module that providers and consumers can import
without importing each other's implementations. Preserve token types with
`contract` and derive contribution shapes with `InputOf` rather than duplicating
interfaces. `contribute` takes a source function even for constant values;
accepting a plain function value would be ambiguous with a source to execute.

## Give each shared interaction one owner

Keep workflow decisions outside React. A component can render choices, manage
focus and menu state, start a request, and cancel it when the view goes away.
Put eligibility, ranking, target selection, and writes in ordinary functions
that a command or test can call without mounting the component. Pass the
operation its target and cancellation signal. After an await, check that the
target still matches before changing it.

When several surfaces show the same facts, compute them once for the resource
they describe. For example, the status bar, Area headers, and CodeMirror share
[one diagnostic report per Editor Area group](../../../src/lib/editorProblems/diagnostics.ts).
Each surface can choose which details to display. Test provider removal with
two surfaces open and test cancellation directly on the operation.

Let contributors report facts or supply operations. The system coordinating
the interaction combines those inputs and decides what the user sees. Keep
predicates synchronous and free of side effects when the answer is already
available. Introduce asynchronous decisions only for work that requires them.

For example, an editor and a quote form can each contribute a callback that
reports unsaved work. Neither needs route details to answer that question.
Workspace can collect the warnings and ask once, even when closing a tab also
triggers navigation. Test both cancellation and success. Cancellation must
preserve every draft. Each feature can clear its own state once the switch
succeeds.

## Constructor inputs versus changing inputs

For a known constructor resource, import its Factory and declare
`dependencies: { files: fileOperationsExtension }`. Use the injected `files`
inside `create`; do not defer the lookup through a callback just to wait for
startup. Dependencies are acquired first and shared until their last dependent
is removed. See the [project-session constructor](../../../src/lib/projectSession/registry/index.ts).

For a changing input, use an existing contract's `observations`, or declare a
consumer-specific dependency with `observe(facet)` or `observeService(token)`
from the app input helpers. Facet observations expose `.value`; Service
observations expose `.current.value` and `.required()`. The former permits
absence; the latter rejects it. Conflicting Service providers remain errors.

Create lazy `computed` projections in the consumer when it needs a particular
setting or derived value. Upstream contracts need not anticipate every useful
projection. Do not read an observation, including through `.peek()` or
`.required()`, during `create`. A Factory receives injected dependencies and an
optional scope with `origin`, `observe`, and `replace`; it has no general resolver.

Return `start` for effects, subscriptions, and background work that read those
observations. It runs after the new configuration is visible and removed
resources finish cleanup. Return cleanup from `start` to stop that work; use
`dispose` to release resources acquired by `create`. Avoid consumer
`queueMicrotask` startup workarounds. The
[cursor preference consumer](../../../src/lib/cursorBlinking/registry/index.ts)
shows a consumer-owned projection and a reversible DOM effect.

An event or command can read a live input when invoked; it needs no startup
effect merely to defer that read. In components using `useSignals`, read the
Registry directly rather than constructing a `computed` just to unwrap it.

## Separate identity, selection, and lifetime

Name what identifies a resource, what selects it for display, and what releases
it. A profile edit can replace a user object while the account stays the same.
A tab can lose focus while its project remains open. Track the identity that
actually owns a draft and handle changes to metadata or credentials separately.

When an operation has an explicit target, bind it to that resource. Where two
instances can coexist, start an operation on A, select B, then finish it.
Check that only A changes. Repeat with A closed before completion and check
that late results cannot affect B or a reopened A.

### Check Plankton lifetimes

Before implementing, describe what survives each relevant change: project
switching, a feature toggle, a provider change, or replacement of child content.
Use the actual domain names, such as document, connection, or session.

- Give Factories stable identities. A repeated key retains the selected instance;
  it does not rerun `create` or swap its captured dependency instances. Reacquire
  the owner when those constructor dependencies must change.
- Bindings' optional keys are local to a Facet and apply after precedence. Do not
  use them as resource lifetime identifiers or silently resolve competing Service
  providers by declaration order.
- Replacing children preserves the owner, but removes children and dependencies
  no longer needed elsewhere. Grouping arrays adds no owner. Diagnostic paths
  describe occurrences and can change when arrays are regrouped.
- Keep Facet sources and combiners free of side effects. Put work in domain
  methods or lifecycle callbacks. Readonly TypeScript types do not prove purity,
  and an arbitrary combiner need not be associative or commutative.
- `create` is synchronous. Failed acquisition releases new resources and leaves
  the old configuration installed; it cannot undo arbitrary external writes.
  Async work started afterward must ignore late results when its owner is gone.
- The Registry rejects overlapping reconfiguration. Reuse the existing
  [feature-gate helper](../../../src/lib/projectSession/next/feature.ts) for
  coordinated toggles instead of adding independent replacement loops.

## Migrate a subsystem and check the result

Map each old registration, lookup, subscription, and cleanup to the choices
above. Keep the domain implementation when it still fits; replace the assembly
and lifecycle wiring. Choose a real migration seam for released behavior, and
keep old and new ownership from running simultaneously. Do not expand a design
request into an application-wide migration.

Exercise one real consumer through the proposed API. Verify that constructor
inputs infer correctly, static registrations remain readable, and replacing a
provider has the intended effect on existing consumers. Revisit any wrapper that
only renames an array, forwards a lookup, or requires repeated manual scheduling.

Check existing coverage, then test observable behavior at the lowest useful
level: shared dependency lifetime, retained owners, provider changes, failed
setup, complete cleanup, and late async completion where relevant. Use generated
histories when several updates interact; use focused examples for regressions.
Inject lightweight test Factories. If a module eagerly imports real defaults,
mock the unrelated module boundary so unit tests do not require generated WASM;
injection alone does not stop those imports. Use integration tests for the real
wiring, and prefer existing coverage to new CI E2E tests.

## Review the architecture of the final diff

Trace imports, registrations, and call sites. Check which concerns own writes
and cancellation, what survives feature removal, and whether each Facet or
Service has a clear purpose. Can instances operate independently? Can selection,
presentation, or metadata change without losing work? Look for duplicates that
expose a missing capability and remove unnecessary wrappers or lifecycle steps.

Correct problems within scope and flag unresolved ownership decisions for
review. Keep the explanation proportional to the change.

Follow repository verification guidance. Explain the resulting contributions,
constructor dependencies, changing inputs, and cleanup in ordinary language,
along with the checks and any remaining limitations. For a design-only request,
show that wiring for review before implementation.
