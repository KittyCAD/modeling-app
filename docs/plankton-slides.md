# Plankton from the bottom up <span class="plankton-slides-marker" aria-hidden="true"></span>

How extensions fit together in Zoo Design Studio

---

`plankton` is a library for composing applications from extensions. We made it to put extensibility at the core of Zoo Design Studio. It's like if [CodeMirror](https://codemirror.net/)'s extension system were wired up with Signals.

First we'll go through how the core primitives interact, then we'll walk through the registry lifecycle, and we'll end with an example.

---

## Registry

The core class of `plankton` is a Registry. Users of the library configure a registry instance with extensions, and the registry will build out the extension tree and wire up its dependencies.

Once configured, callers can then interact with the values and methods provided by those extensions through a number of methods on the registry instance. A configured registry can be reconfigured from the root, have subtrees updated, or be disposed of permanently.

---

## What's an extension?

In `plankton`, the most basic extension is an empty array: `[]`.

When you want to get fancy, an extension can be any of these.

- a **Binding**, which contributes to an extensible value
- a **Factory**, which has a lifecycle and can acquire resources and return a Subtree of extensions
- an array of extensions, which can itself contain arrays (recursive types ftw)

First we'll talk about working with Bindings, then Factories.

---

## Bindings and Contracts

A Binding registers a contribution. The two helpers you'll usually reach for are:

1. `contribute(facet, () => value)`, which adds one input to a Facet
2. `provide(service, implementation)`, which registers a provider for a Service

**Contracts** give extensions a place to import the Facets and Services they share. The extension that calls `contribute(panels, ...)` and the view that calls `registry.observe(panels)` both use the same Facet object, `panels`. That shared object is the token.

In ZDS you'll usually find these definitions in `registry/contract.ts`, so other extensions can import them without pulling in their implementations.

---

## Facets

The core extension primitive in `plankton` is a Facet, [the same as CodeMirror](https://marijnhaverbeke.nl/blog/facets.html). Please read that post by the way, it's excellent.

A Facet is just a typed reducer. If you want a list, your combiner can return the array of contributions as-is. You can define your own combiner, including what it returns when the array is empty.

A contribution's source function can read **Signals**. When those Signals change, the Facet's output updates too. You can get that output as a live Signal with `registry.observe(facet)`.

---

## Services

If a Facet is supposed to resolve a single provider, that's a **Service**. `registry.optional(service)` allows a missing provider, and `registry.required(service)` throws if it's missing. Both throw if there are competing providers.

It's common in ZDS to see services that expose methods on some hidden internal reactive state.

---

## Factories

Some extensions also need resources of their own. A panel might subscribe to document changes and need to unsubscribe when it's removed.

**Factories** acquire resources and can depend on other Factories. A Factory can return child extensions, which form a **Subtree**. The Registry can replace that subtree while keeping the Factory and its resources alive. The Factory can also return a `dispose` callback to clean up its resources when the instance is removed.

Two named specializations of Factories are **Slots** and **Plugins**.

---

## Slots and Plugins

**Slots** are just dumb Factories, a name we give Factories whose only job is to hold some replaceable children, without needing the dependency or lifecycle machinery.

**Plugins** use a controller Service to toggle the contents of a Slot at runtime. The controller and plugin metadata stay available while the content is disabled. They were such a useful common composition of `plankton` primitives that we made core helpers to build them.

---

## "plugstentionregisters"

Finding the right language for these concepts has been hard 🫠.

While technically "extensions" and "plugins" are distinct concepts, it's fine to colloquially refer to all extensions as "plugins".

As we adopt `plankton` more completely in ZDS, plugins are likely to become far more common than always-on extensions. Most subsystems can be modeled as "core plugins", and we intend to implement a permissions API to enable restricted "user plugins" `soon-horse.jpg`.

---

## Registry lifecycle

So what happens when you call `await registry.configure(extensions)`?

1. The Registry works through the extensions, preparing Bindings and creating the Factory instances it needs. Dependencies come first so their exports are ready to pass into `create`.
2. If setup succeeds, it publishes the new configuration all at once. If setup fails, it cleans up the new instances and keeps the previous configuration active.
3. It cleans up the instances that got removed, then calls `start` on the new ones.

If a Factory is still in the tree with the same identity and dependencies, its instance sticks around. That's also how `replace(owner, items)` can swap out children while the owner stays alive.

---

## Example: ZDS editors extension 1/2

In the new project shell, the editors Factory keeps track of open documents and their views. One Binding puts the editor API in the tree.

```ts
provide(editorsService, service)
```

The project shell gets that API with `registry.required(editorsService)`. The document owns its text and undo history, so you can switch how you look at it without reopening it.

---

## Example: ZDS editors extension 2/2

How does the editors extension know what to do with a Markdown file? The Markdown extension tells it.

```ts
contribute(editorLanguagesFacet, () => language)
contribute(editorViewsFacet, () => preview)
```

The first Binding says how to recognize Markdown. The second says how to show the preview. KCL contributes Modeling the same way, and Save uses a different Facet to attach to every document.

---

## Thinking with `plankton`

Say you're adding a new feature. Start with what the feature needs to do.

- **Got something to register?** Start with a Binding. Use a Facet when several features can chip in, and a Service when you need one provider.
- **Got something to keep alive?** Use a Factory. If another Factory needs that exact resource in `create`, declare it as a dependency.
- **Could the value or provider change later?** Use the contract's `observations`. Read them in `start` or when a command actually runs.

The `$design-with-plankton` skill has the full checklist and examples from ZDS.
