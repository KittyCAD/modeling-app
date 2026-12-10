# Rust plugin compiler

The compiler takes one Rust file and returns WebAssembly. Each request runs
Cargo in a fresh container with network access disabled, resource limits, and a
read-only base filesystem. The image supplies the guest manifest and a locked,
vendored SDK. The request supplies only the Rust file.

## Local browser development

From the repository root, with Docker running:

```sh
docker build -t zds-rust-compiler:1.100.0 -f scripts/rust-plugin-compiler/Dockerfile .
python3 scripts/rust-plugin-compiler/server.py
```

Vite proxies Builder's requests to this service on port 3011. The browser demo
uses `examples/community-plugins/count-lines.zds.rs` on its own.

## Hosted ZDS

Run the gateway on a dedicated Linux compiler host with an isolated container
runtime. Build the image from the matching ZDS revision. Keep the gateway behind
TLS, request limits, and rate limiting. Configure a shared secret in
`ZDS_RUST_COMPILER_TOKEN` on the gateway and the ZDS deployment. Set
`ZDS_RUST_COMPILER_URL` on the ZDS deployment to the full HTTPS URL ending in
`/api/community-plugins/compile-rust`. The ZDS route forwards source and the
compiler token and streams the result back. The gateway binds to loopback by
default. Override `ZDS_RUST_COMPILER_HOST` only when needed by the proxy.
