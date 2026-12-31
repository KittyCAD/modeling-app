# Pocket Rally

Adapted from Max’s `src/lib/play/rally/` in `KittyCAD/modeling-app`, branch `max/play-spike`, commit `3e95d8d2ffa6bfea844d59962ee79574dcb45678`.

The race rules and road renderer come from that source. This Play project replaces the React shell with a DOM adapter, fits the canvas to the Play frame and uses a local rally car in place of a KCL export. The sandbox does not provide the KCL loader.

`game.json` retains the original twelve-row course for its title, initial grid and record migration. New races use `generateRows` in `race.ts`. Each difficulty shuffles eleven barrier counts after an open starting row. Each row has one `*` coin, `X` barriers and `.` for open lanes. Shift toggles turbo for double points on full rows. Two hits end the race.

Keep `game.ts` as the entry point and preserve the first-frame ready call, view and pause hooks, and `exitPortal()` to return to Pinewater Lake. The host owns Tab chat. Keep dependencies local.

The MIT License (MIT)

Copyright (c) 2023 The Zoo Authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
