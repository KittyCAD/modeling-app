FROM rust:1.100.0-slim-bookworm
RUN rustup target add wasm32-unknown-unknown
WORKDIR /sdk
COPY packages/zds-plugin/rust/Cargo.toml packages/zds-plugin/rust/Cargo.lock ./
COPY packages/zds-plugin/rust/src/ ./src/
RUN mkdir /compiler && cargo vendor --locked /compiler/vendor > /compiler/config.toml
COPY scripts/rust-plugin-compiler/guest.toml /compiler/Cargo.toml
RUN cp /sdk/Cargo.lock /compiler/Cargo.lock \
    && touch /compiler/plugin.rs \
    && cargo --config /compiler/config.toml metadata --offline \
        --manifest-path /compiler/Cargo.toml --format-version 1 > /dev/null \
    && rm /compiler/plugin.rs
COPY scripts/rust-plugin-compiler/compile.sh /compiler/compile.sh
USER 65534:65534
WORKDIR /
ENTRYPOINT ["/bin/sh", "/compiler/compile.sh"]
