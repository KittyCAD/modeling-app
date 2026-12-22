---
title: "assembly::assembly"
subtitle: "Function in std::assembly"
excerpt: "Execute a block once and return an `assembly::AssemblyDefinition`."
layout: manual
---

Execute a block once and return an `assembly::AssemblyDefinition`.

**Added in KCL 4.0.**

```kcl
assembly::assembly(block: Block): AssemblyDefinition
```

Each call gives the block fresh local bindings and makes the [assembly
language](/docs/kcl-std/modules/std-assembly-lang) available. A saved block
keeps the names visible where it was written. The block can be empty.
Its last expression runs, but its value is ignored.

The block cannot define `id` or `meta`, communicate with the modeling engine,
or execute another assembly block. Create any geometry before the call.

This example uses the same spacer twice. The preview shows the source
spacer because defining the assembly does not place geometry in the scene.

### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `block` | [`Block`](/docs/kcl-std/types/std-types-Block) | Supply a trailing block as in `assembly::assembly() {}` or pass a saved block with `block = saved`. | Yes |

### Returns

[`AssemblyDefinition`](/docs/kcl-std/types/std-assembly-AssemblyDefinition) - A reusable description of an assembly created by `assembly::assembly()`.


### Examples

```kcl
@settings(kclVersion = "4.0-preview")

profile = sketch(on = XY) {
  rim = circle(center = [0mm, 0mm], start = [10mm, 0mm])
}
disk = extrude(region(segments = [profile.rim]), length = 3mm)
spacer = assembly::part(disk)

fn define(body: Block): assembly::AssemblyDefinition {
  return assembly::assembly(block = body)
}

pair = define() {
  first = partInstance(spacer)
  second = partInstance(spacer)
}

```


![Rendered example of assembly::assembly 0](/kcl-test-outputs/serial_test_example_fn_std-assembly-assembly0.png)


