# CNC design review

Use the local Fruit Loops tools when asked about CNC features, machinability, or a proposed machining change.

1. Discover `fruit_loops.analyze`, `fruit_loops.query`, and `fruit_loops.compare`. Analyze the original KCL model or the selected body. Omit the cutter for a general review. Use a supplied diameter for a tool-specific check. Save the report ID and intended body for comparison.
2. Query the relevant finding or feature, then open its record for measurements, faces, and KCL references. Verify the referenced code before naming a controlling variable. Without a cutter, report the measured pocket depth and the diameter implied by the depth-ratio threshold when relevant.
3. Explain the measured issue, its rule and assumptions, and the improvement that fits the stated design intent. Preserve distinctions among pass, flagged, conditional, and not evaluated. Limit conclusions to the checks the report covers.
4. Apply only modifications the user has authorized. Preserve the stated constraints and use the normal KCL editing and execution workflow.
5. After the revised model is ready, analyze the same intended body with the same manufacturing parameters. Use the new report to inspect details, then compare the original and revised report IDs. Report the measured change and any remaining finding or coverage limit. Repeat this sequence for further authorized modifications.

The project models a synthetic rectangular stock with one open pocket. The stock height and footprint are fixed unless the user explicitly authorizes changing them. Moving the pocket floor requires permission because it changes cavity depth.
