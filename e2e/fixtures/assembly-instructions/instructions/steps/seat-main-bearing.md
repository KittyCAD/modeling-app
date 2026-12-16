## Seat the main bearing

Set the crankcase foot flat. From the open side of the frame, slide the sleeve into the rear boss along +Y, with the wide lip facing the opening. Bring the lip up to the boss face without forcing it: the nominal CAD pose overlaps that face by 0.1 mm and does not specify a press fit.

```zoo-scene
{
  "parts": [
    "crankcase.kcl",
    {
      "part": "main-bearing.kcl",
      "from": [
        0,
        -28,
        0
      ]
    }
  ],
  "camera": [
    1,
    -2.5,
    1.2
  ]
}
```
