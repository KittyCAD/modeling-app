"""Convert an MLX LoRA adapter to PEFT tensors for llama.cpp GGUF export.

MLX stores linear adapters as (input, rank) and (rank, output). PEFT uses
(rank, input) and (output, rank). The LoRA scale is carried as alpha / rank.
"""

import argparse
import json
from pathlib import Path

from safetensors import safe_open
from safetensors.numpy import save_file


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--adapter", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    config = json.loads((args.adapter / "adapter_config.json").read_text())
    rank = config["lora_parameters"]["rank"]
    scale = config["lora_parameters"]["scale"]
    tensors = {}
    target_modules = set()
    with safe_open(args.adapter / "adapters.safetensors", framework="numpy") as source:
        for name in source.keys():
            if name.endswith(".lora_a"):
                target = name.removesuffix(".lora_a") + ".lora_A.weight"
            elif name.endswith(".lora_b"):
                target = name.removesuffix(".lora_b") + ".lora_B.weight"
            else:
                raise ValueError(f"Unsupported adapter tensor: {name}")
            target_modules.add(name.split(".")[-2])
            tensors[f"base_model.model.{target}"] = source.get_tensor(name).T.copy()

    args.out.mkdir(parents=True, exist_ok=True)
    save_file(tensors, args.out / "adapter_model.safetensors")
    (args.out / "adapter_config.json").write_text(
        json.dumps(
            {
                "base_model_name_or_path": "Qwen/Qwen2.5-Coder-1.5B-Instruct",
                "peft_type": "LORA",
                "task_type": "CAUSAL_LM",
                "r": rank,
                "lora_alpha": scale * rank,
                "lora_dropout": 0,
                "bias": "none",
                "target_modules": sorted(target_modules),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
