.PHONY: all
all: check test-unit

###############################################################################
# INSTALL

ifeq ($(OS),Windows_NT)
  export WINDOWS := true
  ifndef MSYSTEM
    export POWERSHELL := true
  endif
endif

ifdef WINDOWS
  PLATFORM := Windows
else
  PLATFORM := $(shell uname -s)
  ifeq ($(PLATFORM),Linux)
    export LINUX := true
  endif
  ifeq ($(PLATFORM),Darwin)
    export MACOS := true
  endif
endif

ifdef WINDOWS
WASM_PACK ?= $(USERPROFILE)/.cargo/bin/wasm-pack.exe
else
WASM_PACK ?= $(shell which wasm-pack || echo ~/.cargo/bin/wasm-pack)
endif

.PHONY: bootstrap
ifdef WINDOWS
bootstrap:
	npm run install:rust:windows
else
bootstrap:
	asdf plugin add just
	asdf plugin add nodejs
	asdf plugin add python
	@ echo
	asdf install
	npm run install:rust
endif

.PHONY: install
install: node_modules/.package-lock.json $(WASM_PACK) ## Install dependencies

node_modules/.package-lock.json: package.json package-lock.json
	npm prune
	npm install

$(WASM_PACK):
ifdef WINDOWS
	npm run install:wasm-pack:cargo
else
	npm run install:wasm-pack:sh
endif

###############################################################################
# BUILD

CARGO_SOURCES := rust/.cargo/config.toml $(wildcard rust/Cargo.*) $(wildcard rust/*/Cargo.*)
KCL_SOURCES := $(wildcard public/kcl-samples/*/*.kcl)
RUST_SOURCES := $(wildcard rust/*.rs rust/*/*.rs rust/*/*/*.rs rust/*/*/*/*.rs rust/*/*/*/*/*.rs)

REACT_SOURCES := $(wildcard src/*.tsx src/*/*.tsx src/*/*/*.tsx src/*/*/*/*.tsx)
E2E_SOURCES := $(wildcard e2e/*.spec.ts e2e/*/*.spec.ts e2e/*/*/*.spec.ts e2e/*/*/*/*.spec.ts)
TYPESCRIPT_SOURCES := tsconfig.* $(wildcard src/*.ts src/*/*.ts src/*/*/*.ts src/*/*/*/*.ts)
VITE_SOURCES := .env* $(wildcard vite.*)
PREVIEW_READER_ASSETS := public/preview-rhino/reader.wasm public/preview-rhino/reader.mjs

.PHONY: build
build: install public/kcl_wasm_lib_bg.wasm rust/display-tessellation/pkg/display_tessellation_bg.wasm public/kcl-samples/manifest.json .vite/build/main.cjs

public/kcl_wasm_lib_bg.wasm: $(filter-out rust/display-tessellation/%,$(CARGO_SOURCES)) $(filter-out rust/display-tessellation/%,$(RUST_SOURCES))
ifdef WINDOWS
	npm run build:wasm:windows
else
	npm run build:wasm
endif

rust/display-tessellation/pkg/display_tessellation_bg.wasm: rust/display-tessellation/Cargo.toml rust/Cargo.toml rust/Cargo.lock $(wildcard rust/display-tessellation/src/*.rs)
	npm run build:display-tessellation

public/preview-rhino/reader.wasm: tools/preview-3dm/build.sh tools/preview-3dm/CMakeLists.txt tools/preview-3dm/reader.cpp
	npm run build:preview-reader

# The Wasm recipe emits both files. Rebuild if only the JS is missing.
public/preview-rhino/reader.mjs: | public/preview-rhino/reader.wasm
	$(if $(wildcard $@),,npm run build:preview-reader)

public/kcl-samples/manifest.json: $(KCL_SOURCES)
ifndef WINDOWS
	cd rust/kcl-lib && EXPECTORATE=overwrite cargo test generate_manifest
	@ touch $@
endif

.vite/build/main.cjs: $(REACT_SOURCES) $(TYPESCRIPT_SOURCES) $(VITE_SOURCES) $(E2E_SOURCES) $(PREVIEW_READER_ASSETS)
	npm run tronb:vite:dev

###############################################################################
# CHECK

.PHONY: check
check: format lint

.PHONY: verify
verify: format-check ## Check formatting, types, and lints without rewriting source files
	npm run tsc
	npm run lint

.PHONY: format-check
format-check: ## Check formatting without rewriting files
	npm run fmt:check
	cd rust && cargo +nightly fmt --check

.PHONY: format
format: install ## Format the code
	npm run fmt
	cd rust && cargo +nightly fmt

.PHONY: lint
lint: install public/kcl_wasm_lib_bg.wasm rust/display-tessellation/pkg/display_tessellation_bg.wasm ## Lint the code
	npm run tsc
	npm run lint

###############################################################################
# RUN

TARGET ?= desktop

.PHONY: run
run: run-$(TARGET)

.PHONY: run-web
run-web: install build ## Start the web app
	npm run start

.PHONY: run-desktop
run-desktop: install build ## Start the desktop app
	npm run tron:start

###############################################################################
# TEST

PW_ARGS ?=

E2E_GREP ?=
E2E_WORKERS ?=
E2E_FAILURES ?= 1

ifdef MACOS
E2E_MODE ?= changed
else
E2E_MODE ?= none
endif

.PHONY: test
test: test-unit test-properties test-integration test-e2e-web

.PHONY: test-unit
test-unit: install ## Run the unit tests
	npm run test:unit

.PHONY: test-properties
test-properties: install
	npm run test:properties

.PHONY: test-integration
test-integration: install public/kcl_wasm_lib_bg.wasm rust/display-tessellation/pkg/display_tessellation_bg.wasm $(PREVIEW_READER_ASSETS) ## Run the integration tests
	npm run test:integration

.PHONY: test-e2e
test-e2e: test-e2e-$(TARGET)
ifndef E2E_GREP
	npm run test:e2e:kcl
endif

.PHONY: test-e2e-web
test-e2e-web: install build ## Run the web e2e tests
ifdef E2E_GREP
	npm run test:e2e:web -- --headed --grep="$(E2E_GREP)" --max-failures=$(E2E_FAILURES) "$(PW_ARGS)"
else
	npm run test:e2e:web -- --workers='100%' "$(PW_ARGS)"
endif

.PHONY: test-e2e-desktop
test-e2e-desktop: install build ## Run the desktop e2e tests
ifdef E2E_GREP
	npm run test:e2e:desktop -- --grep="$(E2E_GREP)" --max-failures=$(E2E_FAILURES) "$(PW_ARGS)"
else
	npm run test:e2e:desktop -- --workers='100%' "$(PW_ARGS)"
endif

.PHONY: test-snapshots
test-snapshots: install build ## Run the snapshot tests
ifndef MACOS
	@ echo "NOTE: Snapshots cannot be updated on $(PLATFORM)"
endif
ifdef E2E_GREP
	npm run test:snapshots -- --headed --update-snapshots=$(E2E_MODE) --grep="$(E2E_GREP)"
else
	npm run test:snapshots -- --update-snapshots=$(E2E_MODE)
endif

###############################################################################
# CLEAN

.PHONY: clean
clean: ## Delete all artifacts
ifdef POWERSHELL
	git clean --force -d -x --exclude=.env* --exclude=**/*.env
else
	rm -rf .vite/ build/ out/
	rm -rf trace.zip playwright-report/ test-results/ e2e/playwright/temp*.png
	rm -rf public/kcl_wasm_lib_bg.wasm
	rm -rf rust/*/bindings/ rust/*/pkg/ rust/target/
	rm -rf node_modules/ packages/*/node_modules/ rust/*/node_modules/
endif

.PHONY: help
help: install
ifdef POWERSHELL
	@ powershell -Command "Get-Content $(MAKEFILE_LIST) | Select-String -Pattern '^[^\s]+:.*##\s.*$$' | ForEach-Object { $$line = $$_.Line -split ':.*?##\s+'; Write-Host -NoNewline $$line[0].PadRight(30) -ForegroundColor Cyan; Write-Host $$line[1] }"
else
	@ grep -E '^[^[:space:]]+:.*## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "\033[36m%-30s\033[0m %s\n", $$1, $$2}'
endif

.DEFAULT_GOAL := help

###############################################################################

# I'm sorry this is so specific to my setup you may as well ignore this.
# This is so you don't have to deal with electron windows popping up constantly.
# It should work for you other Linux users.
lee-electron-test:
	Xephyr -br -ac -noreset -screen 1200x500 :2 &
	DISPLAY=:2 NODE_ENV=development PW_TEST_CONNECT_WS_ENDPOINT=ws://127.0.0.1:4444/ npm run tron:test -g "when using the file tree"
	killall Xephyr
