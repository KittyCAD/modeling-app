# Plankton for Rust

Plankton composes application extensions and manages the resources they share.
This standalone prototype requires Rust 1.88 and has no runtime crate dependencies.

Run the document workspace example from the repository root.

```sh
cargo run --manifest-path packages/plankton-rust/Cargo.toml --example document_workspace
```

The editor receives the document's title signal at construction and contributes
the title to the panel list. A subscriber prints updates after document edits,
sidebar replacement, a diagnostics feature flag, and outline plugin toggles. The plugin can turn its
outline off, let the document change, and restore the outline for the current
title. See the [example](examples/document_workspace.rs).

## Contracts

A `Facet` marker type declares its `Input`, `Output`, and combiner.
`Binding::new::<Panels>` accepts a `Source<Panels::Input>`, which any matching
zero-argument function or closure implements. `registry.get::<Panels>()` returns
`Panels::Output`. Use a distinct marker for each contract and group related
markers in a module. Adapter types can refer to `<Panels as Facet>::Input` and
the other associated types directly.

A `Service` marker declares a capability, which can be a trait object such as
`dyn FileAccess`. Register an implementation with `Binding::provide::<Files>`.
`resolve` returns `Missing`, `Ready(ServiceHandle<_>)`, or `Conflict` with provider origins.
`required` requires one provider. `optional` allows absence and reports conflicts.
Subscribe to `registry.debug_service::<S>()` for the missing, ready, and conflict
states with effective provider origins, keys, and precedence. The observation
reads metadata without resolving or calling the service.

Bevy's reflection registry also uses types to identify registrations. Here the
marker selects a contribution list through `TypeId`, and `Any` lets the registry
store lists with different input types. The associated type determines the list's
element type at both insertion and lookup. Factories use definition identity or
an explicit key, so two Factories can export the same type and still have
independent lifetimes. [Bevy TypeRegistry](https://docs.rs/bevy_reflect/latest/bevy_reflect/struct.TypeRegistry.html)
· [Rust std::any](https://doc.rust-lang.org/std/any/)

## Runtime tokens

Use `FacetToken::new` or `ServiceToken::new` when the application creates a
contract at runtime. A clone refers to the same contract. Each new token
gets its own identity, even when its name and Rust types match another token.

```rust
let left = FacetToken::new("panels", |values: Vec<String>| values);
let right = FacetToken::new("panels", |values: Vec<String>| values);
registry.configure(vec![left.bind(|| "outline".into()).into()]).await?;

assert_eq!(left.get(&registry.snapshot()), ["outline"]);
assert!(right.get(&registry.snapshot()).is_empty());
```

Tokens can be observed and inspected through `observe` and `debug`.
Use `token.input()` to declare a Facet dependency and
`token.bind_from_facets(inputs, source)` to contribute to a runtime Facet.
A runtime service uses `provide`, `resolve`, `required`, and `optional` with the
same provider selection and call guards as a marker-based service.

## Service calls

A service lookup returns an owned `ServiceHandle<T>`. Use `call` for synchronous
methods and `call_async` for methods that borrow the provider across an await.

```rust
let document = registry.required::<ActiveDocument>()?;
document.call(|document| document.title.set("assembly.kcl".into()))?;
```

The handle lends the implementation to the callback. Calls return
`ServiceCallError` while a Facet source or combiner runs, including calls made
through a previously resolved handle or an older snapshot. Async calls check
each poll. The guard applies across registries on the current thread and
survives nested Facet reads. It also rejects registry mutations during evaluation,
including attempts to resume pending cleanup from a captured snapshot.

This boundary covers calls through service handles. Providers choose what
owned values and capabilities their methods return. For reactive Facet inputs,
share a `ReadSignal<T>` through a constructor dependency or obtain it from a
service before entering the Facet source.

## Signals and subscriptions

Declare which signals can invalidate a binding with `depending_on`. Share a
`ReadSignal<T>` with consumers that need to read or declare a dependency on the
value. Keep the writable `Signal<T>` with the code that owns updates.
Use `ReadSignal::subscribe` to listen to writes directly.

```rust
let title = Signal::new(String::from("sketch.kcl"));
let view = title.read_only();
let source = view.clone();
let panel = Binding::new::<Panels>(move || source.get()).depending_on(&view);
```

`Observation::subscribe` calls the listener with a fresh output when an effective
binding changes or a declared signal is written. Use `get` to read the current
value on demand. Keep the returned guard for as long as the listener should run.
Each `set` invalidates dependents, including writes of equal values. A source
can read any state, and callers declare explicitly which reads should trigger
notifications.

Notifications run synchronously. During reconciliation the registry queues
invalidations and delivers them after cleanup and startup finish. If acquisition
fails, writes to shared signals still take effect and subscribers read the
previously published graph. Facet sources and combiners should remain pure.
Subscriptions installed by an instance can be dropped in its startup cleanup.
Use `Observation::map` to derive a value from the same snapshot. The projection
shares the original observation's invalidations, so subscribers can receive
equal projected values. Keep projections free of effects.

## Facet dependencies

Use `Binding::from_facets` when a contribution depends on another Facet's
combined value. Declare each input with `facet_input` and use `zip` to read more
than one.

```rust
let total = Binding::from_facets::<Total, _>(
    facet_input::<Width>().zip(facet_input::<Height>()),
    |(width, height)| width * height,
);
```

Inputs are read from the snapshot being evaluated, including when reading an old
snapshot after replacement. The registry rejects cycles among effective bindings
before publication. A signal write or graph change invalidates each dependent
Facet once per notification batch, including when several dependency paths
reach the same Facet.

## Plugins

`create_plugin` combines a factory, a scoped slot, and a record in the
`Plugins` facet. The factory takes typed constructor dependencies and builds
the extensions for the slot. Plugins start enabled by default. Set
`PluginSpec::enabled_by_default` to `false` to mount the record with an empty
slot. Constructor dependencies stay mounted while the plugin is disabled.
Declare resources that should follow the toggle in child factories.

Use `registry.get::<Plugins>()` to find a plugin's metadata and controller.
The controller exposes an `active` observation and takes `&mut Registry` for
`enable`, `disable`, and `toggle`. Await these operations to finish cleanup.
Activity follows the published graph. A failed
acquisition preserves the previous state, and a cleanup failure after disabling
leaves the plugin inactive. Records remain discoverable while disabled.
An activity subscriber receives updates when its own plugin's enabled state
changes.

## Scoped slots

A factory can call `scope.slot(initial_children)` during construction. It
installs the returned extension among its own children and can share the
`ScopedSlot` handle through a contract such as a service. A controller installed
alongside its slot stays available while the slot is empty.

The controller passes `&mut Registry` when it calls `ScopedSlot::replace`. The
handle is tied to the registry and acquired instance that created it. It works
while that instance owns the slot as a direct child, including through a static
group. Removing and reacquiring the owner invalidates the old handle.

For a signal-driven feature gate, subscribe in the owner's startup hook and
drop the subscription in its cleanup hook. The listener calls
`ScopedSlot::request_replace` to queue new children. The host calls
`registry.apply_queued_replacements().await` at its next update boundary. The
drain finishes any pending reconciliation, applies the latest queued request
per slot, and discards requests for removed owners and slots. An applied
replacement can still fail and report the usual registry errors.

## Planning and inspection

Call `plan(&roots)` to preview the declared extensions. It flattens groups,
selects the first occurrence of each declaration, and lists dependencies before
their consumers. Each item includes its path in the input. The dry run
reports declared cycles and leaves constructor-created children and source
values for runtime.

Call `registry.inspect()` for the currently published graph, including children
returned by constructors. It lists selected items and counts factories,
installed bindings, and facets with contributions. Binding counts include
contributions shadowed by a key. Use `registry.debug::<F>()` to observe the
selected contributions for a Facet in precedence order. It reports origins,
keys, and precedence without evaluating sources. Changes to selected bindings
can notify debug subscribers. Writes to a source signal invalidate the Facet's
value observation. Use `snapshot.debug::<F>()` to read metadata from a captured
graph. Inspection includes both an item's
current path and its origin, which preserves a retained factory's original
acquisition path. `snapshot.inspect()` reads the inventory captured with that
snapshot.

## Ownership and lifecycle

A constructor declares a concrete dependency with `factory.dependency("name")`.
The constructor receives an owned `Rc<T>` and can keep it in its exports, sources,
or lifecycle callbacks. Combine multiple dependencies with `zip`, and use
`map` if a named struct reads better than a tuple. Constructors and callbacks
can capture owned application state. Their `'static` bound means the captures
cannot borrow short-lived locals. The registry can drop them as soon as their
owners and all other references are gone.

An `Observation<T>` is an owned handle that samples the current graph when
read. Constructors may capture observations and first read them in startup
hooks. A snapshot keeps one graph available for reads across several Facets.
Sources still evaluate on demand, so data captured by a source can change
between reads of the same snapshot.

Factory construction and startup are synchronous. Register cleanup with
`on_dispose` or `on_start_with_cleanup` for synchronous callbacks. Use
`on_dispose_async` or `on_start_with_async_cleanup` for callbacks that return
futures.

Await `configure`, `replace`, and `dispose` to finish reconciliation. The
registry acquires and publishes the new graph before awaiting removed instances'
cleanup. It awaits startup cleanup before disposal, children before owners,
and consumers before dependencies. New instances start after cleanup, then
subscribers receive queued updates. Constructor failures roll back new instances
and preserve the previous graph. Cleanup and startup errors are collected and
leave the committed graph in place.

The registry keeps settlement work if the calling future is dropped. Call
`finish_pending().await` to resume it, or let the next mutation finish it first.
If that work returns an error, the next mutation returns that error before
starting its own changes. Once shutdown begins, it is terminal.
Await `dispose` to finish shutdown. Dropping the registry can run cleanup that
completes immediately in graph order. Cleanup that suspends needs an executor
and an explicit await.

Retaining a snapshot or a service handle can extend the life of a Rust value
beyond registry removal. Keep resources that need a deterministic shutdown
boundary behind an explicit cleanup hook. Lifecycle failure reporting covers
errors returned from hooks. Panics follow ordinary Rust unwinding.

This prototype uses a single-threaded registry. The application supplies its
executor.

## Testing

CI runs the suite with Nextest and runs the compile-fail examples separately.
Use the same commands from the crate directory.

```sh
cargo nextest run --locked
cargo test --locked --doc
```

The property tests generate small dependency graphs and sequences of root
changes. They check plans and mounted instances against an independent
reachability model. To run a focused mutation check locally, install
`cargo-mutants` and run the following command.

```sh
cargo mutants --test-tool nextest --file src/planner.rs
```
