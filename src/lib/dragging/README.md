# Model-driven dragging

Start with the changes a drag can make to the model. For example, a Tab can
move to any position in its strip. [Tab reordering](../workspaces/tabDrag.ts)
predicts how far each Tab would move for every possible order. The preview
uses those offsets while the live order stays unchanged until release.

## Adding an interaction

1. Give [`prepareDrag`](gesture.ts) the legal actions at the start of the drag.
   For each action, `project` returns a stable key, the result to preview and
   commit, and the dragged item's predicted rectangle. Return `undefined` for
   an unreachable outcome.
2. Define `distance` in pixels. Smaller values win. The current choice gets a
   small advantage to prevent jitter. Return an empty candidate list outside
   the drop region so releasing there cancels the edit.
3. Use [`createGesture`](gesture.ts) to preview the selected result, clear the
   preview, and commit once on a valid release. [`capturePointer`](pointer.ts)
   handles browser events. React views can use [`useGesture`](useGesture.ts)
   to cancel when the model changes or the view unmounts.

[Area placement](../workspaces/areaDrag.ts) shows why the action matters.
In a two-pane layout, swapping an Area with its neighbor and placing it to
the right can produce the same rectangle. The pointer's position within the
target distinguishes a center swap from an edge split. Moving freely inside
a gap instead computes a new position on every pointer move.

## Prior work

Joshua Horowitz, Andrew Blinn, and Jeffrey Heer introduced the idea of using
possible future states to derive drag interactions in
[Declarative Dragging](https://doi.org/10.1145/3830398.3830556).
Their [project site](https://declarative-dragging.github.io/) includes
interactive examples. ZDS measures prospective layouts directly, so a drag
can preview different arrangements without mounting extra Editors or scenes.

```bibtex
@inproceedings{horowitz2026declarative,
  title     = {Declarative Dragging},
  author    = {Horowitz, Joshua and Blinn, Andrew and Heer, Jeffrey},
  booktitle = {Proceedings of the 39th Annual ACM Symposium on
               User Interface Software and Technology},
  series    = {UIST '26},
  year      = {2026},
  articleno = {168},
  numpages  = {16},
  location  = {Detroit, Michigan, USA},
  publisher = {Association for Computing Machinery},
  address   = {New York, NY, USA},
  isbn      = {9798400728563},
  doi       = {10.1145/3830398.3830556},
  url       = {https://doi.org/10.1145/3830398.3830556}
}
```
