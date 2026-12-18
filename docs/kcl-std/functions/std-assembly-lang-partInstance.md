---
title: "assembly::lang::partInstance"
subtitle: "Function in std::assembly::lang"
excerpt: "Create a concrete instance of a Part for use in an assembly"
layout: manual
---

Create a concrete instance of a Part for use in an assembly

**Added in KCL 4.0.**

```kcl
assembly::lang::partInstance(@of: Part): PartInstance
```



### Arguments

| Name | Type | Description | Required |
|----------|------|-------------|----------|
| `of` | [`Part`](/docs/kcl-std/types/std-assembly-Part) | An abstract part definition. Not likely to be specific to Assemblies. | Yes |

### Returns

[`PartInstance`](/docs/kcl-std/types/std-assembly-lang-PartInstance) - A concrete instance of a part.



