## Lower the cylinder over the piston

Hold the cylinder with its flange down and center the bore over the piston. Lower it straight along −Z without cocking it. Check that the flange rests flat on the deck.

```zoo-scene
{
  "parts": [
    "crankcase.kcl",
    "main-bearing.kcl",
    "crankshaft.kcl",
    "connecting-rod.kcl",
    "piston.kcl",
    "wrist-pin.kcl",
    {
      "part": "cylinder.kcl",
      "from": [
        0,
        0,
        32
      ]
    }
  ],
  "camera": [
    1.6,
    -2.4,
    1.35
  ]
}
```
