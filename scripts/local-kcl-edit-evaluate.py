"""Measure exact edit accuracy on the generated held-out KCL requests."""

import argparse
import json
import time
from pathlib import Path

from mlx_lm import generate, load
from mlx_lm.sample_utils import make_sampler


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--adapter")
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--limit", type=int, default=40)
    args = parser.parse_args()

    model, tokenizer = load(args.model, adapter_path=args.adapter)
    total = correct = 0
    counts: dict[str, list[int]] = {}
    for line in args.data.read_text().splitlines()[: args.limit]:
        messages = json.loads(line)["messages"]
        prompt = tokenizer.apply_chat_template(
            messages[:-1], tokenize=False, add_generation_prompt=True
        )
        started = time.monotonic()
        generated = generate(
            model,
            tokenizer,
            prompt,
            max_tokens=160,
            sampler=make_sampler(temp=0),
        )
        elapsed = time.monotonic() - started
        expected = json.loads(messages[-1]["content"])["append"]
        try:
            actual = json.loads(generated)["append"]
        except (ValueError, KeyError, TypeError):
            actual = None
        kind = (
            "unsupported"
            if not expected
            else expected.split(" = ", 1)[1].split("(", 1)[0]
        )
        row = counts.setdefault(kind, [0, 0])
        row[1] += 1
        ok = actual == expected
        row[0] += int(ok)
        total += 1
        correct += int(ok)
        print(
            json.dumps(
                {
                    "case": total,
                    "kind": kind,
                    "ok": ok,
                    "seconds": round(elapsed, 2),
                    **({"expected": expected, "actual": actual} if not ok else {}),
                }
            ),
            flush=True,
        )
    print(json.dumps({"correct": correct, "total": total, "byKind": counts}))


if __name__ == "__main__":
    main()
