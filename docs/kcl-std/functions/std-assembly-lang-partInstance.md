---
title: "assembly::lang::partInstance"
subtitle: "Function in std::assembly::lang"
excerpt: "Create a PartInstance for placement and mating in an assembly."
layout: manual
---

Create a PartInstance for placement and mating in an assembly.

**Added in KCL 4.0.**

```kcl
assembly::lang::partInstance(@of: Part): PartInstance
```



### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `of` | [`Part`](/docs/kcl-std/types/std-assembly-Part) | An abstract definition of a Part for use in one or more Assemblies. A Part cannot be modified after it is defined. This guarantees that all PartInstances of the same Part remain identical to each other. To alter the topology of a Part, edit the source Solid prior to defining the Part. | Yes |

### Returns

[`PartInstance`](/docs/kcl-std/types/std-assembly-lang-PartInstance) - An immutable concrete instance of a Part for placement and mating within an Assembly. A PartInstance is guaranteed to always be topologically identical to all others of the same Part. To alter the topology of a PartInstance, edit the Solid prior to defining the Part.



