# Local modeling workflow comparison

| Workflow | Warm time p50 / p95 | Median input / output tokens | Estimated provider cost p50 |
| --- | ---: | ---: | ---: |
| ZK baseline | 17.04 / 161.01 s | 120,869 / 574 | $0.01293 |
| Mini writes KCL | 6.07 / 8.57 s | 506 / 36 | $0 |
| Mini selects ZDS command, expanded catalog | 1.82 / 3.54 s | 573 / 37 | $0 |

The ZK baseline measures a full turn. Both mini rows measure model inference
only, so the times are not directly comparable as end-to-end latency. The
command row is from the expanded synthetic development set and includes two
inference calls per supported request. The mini paths still incur a model
download on a fresh browser; provider cost excludes device compute and
bandwidth.
