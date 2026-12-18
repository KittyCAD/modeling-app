---
title: "assembly::part"
subtitle: "Function in std::assembly"
excerpt: "Create a part definition by consuming a solid. Finish modeling the solid before calling `part()` because it cannot be reused afterward."
layout: manual
---

Create a part definition by consuming a solid. Finish modeling the solid before calling `part()` because it cannot be reused afterward.

**Added in KCL 4.0.**

```kcl
assembly::part(@body: Solid): Part
```



### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `body` | [`Solid`](/docs/kcl-std/types/std-types-Solid) | A solid is a collection of extruded surfaces. | Yes |

### Returns

[`Part`](/docs/kcl-std/types/std-assembly-Part) - An abstract part definition. Not likely to be specific to Assemblies.



