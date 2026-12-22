# Local text similarity

The worker uses [MinishLab's potion-base-2M](https://huggingface.co/minishlab/potion-base-2M/tree/389b9f64be5aa4ae7a6bc6fe95ef20ce485ae5da) under the [MIT license](./model/LICENSE). It runs entirely on device. Vite packages the vocabulary and base64 weights inside the worker so desktop builds need no runtime asset fetch.

Download `model.safetensors` and `tokenizer.json` from the linked revision into one directory. From the application root run `node scripts/pack-potion.mjs /path/to/directory`. The packer checks both source hashes and writes one little-endian float scale followed by 64 signed bytes per vocabulary entry. Keep the vocabulary and weights together when updating the model.

The encoder implements an English subset of uncased WordPiece tokenization. It sums token vectors and normalizes the result. For each document the worker returns the best nonnegative cosine similarity across its descriptions. These scores are relative similarities, not probabilities. Only document vectors are cached. The worker never stores query history.
