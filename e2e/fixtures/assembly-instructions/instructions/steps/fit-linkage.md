## Slide the bench assembly onto the crankpin

Bring the pinned piston and rod in together from the slotted side. Keep the piston above the deck and the large eye below it. Line up the large eye with the exposed crankpin, then slide the group straight along +Y so the rod passes through the deck slot and the eye slips over the pin.

```zoo-scene
{
  "parts": [
    "crankcase.kcl",
    "main-bearing.kcl",
    "crankshaft.kcl",
    {
      "part": "connecting-rod.kcl",
      "from": [
        0,
        -40,
        0
      ]
    },
    {
      "part": "piston.kcl",
      "from": [
        0,
        -40,
        0
      ]
    },
    {
      "part": "wrist-pin.kcl",
      "from": [
        0,
        -40,
        0
      ]
    }
  ],
  "camera": [
    1.5,
    -2.5,
    1.5
  ]
}
```
