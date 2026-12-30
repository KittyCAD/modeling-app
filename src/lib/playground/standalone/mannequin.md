# Keeper anatomy asset

The adult human base and clothing guide derive from the MakeHuman Community's [MPFB 2.0.18 asset data](https://github.com/makehumancommunity/mpfb2/tree/33c2ef9af463d4e3c245026dfb5e27902584102c/src/mpfb/data), snapshot `33c2ef9af463d4e3c245026dfb5e27902584102c` from 2026-12-29. [The upstream manifest](https://github.com/makehumancommunity/mpfb2/blob/33c2ef9af463d4e3c245026dfb5e27902584102c/src/mpfb/blender_manifest.toml) gives the version.

## License

[CC0 1.0 Universal](https://github.com/makehumancommunity/mpfb2/blob/33c2ef9af463d4e3c245026dfb5e27902584102c/LICENSE.ASSETS.md) applies to the MPFB core assets. [Section C of the MPFB license](https://github.com/makehumancommunity/mpfb2/blob/33c2ef9af463d4e3c245026dfb5e27902584102c/LICENSE.md#c-the-license-for-the-bundled-assets) covers meshes, morph targets, rigs and associated mesh data. The MakeHuman team released the HM08 base mesh under CC0 in September 2020. Its header credits Data Collection AB, Joel Palmius and Jonas Hauquier. The conversion uses only asset data. No MPFB add-on code is included.

## Original data and conversion

- Start with the [HM08 base mesh](https://github.com/makehumancommunity/mpfb2/blob/33c2ef9af463d4e3c245026dfb5e27902584102c/src/mpfb/data/3dobjs/base.obj) and its UVs, joint markers and tights helper.
- Apply the [adult female shape targets](https://github.com/makehumancommunity/mpfb2/tree/33c2ef9af463d4e3c245026dfb5e27902584102c/src/mpfb/data/targets/macrodetails) using the three source files ending in `-female-young.target.gz`. Blend their vertex deltas with weights 0.84, 0.07 and 0.09 for the upstream `caucasian`, `african` and `asian` prefixes, respectively. Apply 0.38 of each [left and right eye-scale increase](https://github.com/makehumancommunity/mpfb2/tree/33c2ef9af463d4e3c245026dfb5e27902584102c/src/mpfb/data/targets/eyes). Translate the lowest foot vertex to ground level, then scale the body to 1.70 m tall with +Y up and +Z forward.
- Use the [game-engine rig](https://github.com/makehumancommunity/mpfb2/blob/33c2ef9af463d4e3c245026dfb5e27902584102c/src/mpfb/data/rigs/standard/rig.game_engine.json) with its [weights](https://github.com/makehumancommunity/mpfb2/blob/33c2ef9af463d4e3c245026dfb5e27902584102c/src/mpfb/data/rigs/standard/weights.game_engine.json). Fit 53 parent-first pivots to the transformed joint markers. Keep the strongest four influences per vertex, normalize and quantize their weights to a sum of 255.
- Retain the body and separate clothing helper, triangulate quads, split vertices at UV seams and preserve smooth normals across them. Store positions in tenths of a millimeter, normals as signed normalized bytes and UVs as normalized unsigned 16-bit values. The two surfaces contain 26,756 and 5,300 triangles respectively. Facial and accessory landmarks are derived from the fitted geometry.

This notice concerns the base data only. The reference illustrations are separate creative inputs.
