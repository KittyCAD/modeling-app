# Local modeling workflow comparison

| Workflow | Warm time p50 / p95 | Median input / output tokens | Estimated provider cost p50 |
| --- | ---: | ---: | ---: |
| ZK baseline | 17.04 / 161.01 s | 120,869 / 574 | $0.01293 |
| Mini writes KCL | 6.07 / 8.57 s | 506 / 36 | $0 |
| Mini selects ZDS command | 0.49 / 0.66 s | 200 / 9 | $0 |

The ZK baseline measures a full turn. Both mini rows measure model inference
only, so the times are not directly comparable as end-to-end latency. The mini
paths still incur a model download on a fresh browser; provider cost excludes
device compute and bandwidth.
