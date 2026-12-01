//! Local WASM handoff experiment. The executor uses an in-process mock transport.
#![cfg(target_arch = "wasm32")]

use std::cell::RefCell;
use std::sync::Arc;

use gloo_utils::format::JsValueSerdeExt;
use kcl_lib::ExecutorContext;
use kcl_lib::ModuleId;
use kcl_lib::NodePath;
use kcl_lib::NodePathStep;
use kcl_lib::Program;
use kcl_lib::SourceRange;
use kcl_lib::exec::Operation;
use kcl_lib::front::FrontendState;
use kcl_lib::front::SceneGraphDelta;
use kcl_lib::wasm_engine::EngineConnection;
use kcl_lib::wasm_engine::FileManager;
use kcl_lib::wasm_engine::FileSystemManager;
use wasm_bindgen::prelude::*;

#[path = "../src/history.rs"]
mod history;

thread_local! {
    static DELTA: RefCell<Option<SceneGraphDelta>> = const { RefCell::new(None) };
    static RETAINED: RefCell<Option<SceneGraphDelta>> = const { RefCell::new(None) };
}

fn context(fs: FileSystemManager) -> ExecutorContext {
    console_error_panic_hook::set_once();
    let _ = rayon::ThreadPoolBuilder::new()
        .num_threads(1)
        .use_current_thread()
        .build_global();
    ExecutorContext::new_with_engine_and_fs(
        Arc::new(EngineConnection::new_mock()),
        kcl_lib::new_file_system_handle(FileManager::new(fs)),
        Default::default(),
    )
}

async fn execute(ctx: &ExecutorContext, state: &mut FrontendState) -> Result<SceneGraphDelta, JsValue> {
    let program = Program::parse_no_errs("@settings(kclVersion = 3.0)\na = 7mm\nb = a + 3mm")
        .unwrap()
        .fill_node_paths();
    state
        .engine_execute(ctx, program)
        .await
        .map_err(|e| e.error.to_string().into())
}

#[wasm_bindgen]
pub async fn cache_pair(fs: FileSystemManager) -> Result<js_sys::Array, JsValue> {
    let ctx = context(fs);
    let mut state = FrontendState::new();
    let result = js_sys::Array::new();
    for _ in 0..2 {
        let delta = execute(&ctx, &mut state).await?;
        result.push(&JsValue::from_serde(&delta).unwrap());
        result.push(&history::serialize_delta(delta)?);
    }
    Ok(result)
}

#[wasm_bindgen]
pub async fn prepare(fs: FileSystemManager, n: usize, oversized: bool) -> Result<(), JsValue> {
    let mut delta = execute(&context(fs), &mut FrontendState::new()).await?;
    let modules = &mut delta.exec_outcome.operations.map;
    modules.clear();
    for (key, count) in [(9, n / 8), (17, 0), (0, n - n / 8)] {
        let module = ModuleId::from_usize(key);
        let rows = (0..count)
            .map(|i| Operation::StdLibCall {
                name: if oversized && (i == 0 || i == count / 2 || i == count - 1) {
                    "\\\"\u{2603}".repeat(100_000)
                } else {
                    format!("synthetic{key}_{i}")
                },
                unlabeled_arg: None,
                labeled_args: Default::default(),
                node_path: NodePath {
                    steps: vec![NodePathStep::ProgramBodyItem { index: i }, NodePathStep::CallCallee],
                },
                source_range: SourceRange::new(2 * i, 2 * i + 1, module),
                stdlib_entry_source_range: None,
                is_error: i % 19 == 0,
            })
            .collect();
        modules.insert(module, rows);
    }
    RETAINED.with_borrow_mut(|slot| *slot = Some(delta.clone()));
    DELTA.with_borrow_mut(|slot| *slot = Some(delta));
    Ok(())
}

#[wasm_bindgen]
pub fn reference() -> JsValue {
    DELTA.with_borrow(|slot| JsValue::from_serde(slot.as_ref().unwrap()).unwrap())
}

#[wasm_bindgen]
pub fn handoff(chunked: bool) -> Result<JsValue, String> {
    let delta = DELTA.with_borrow_mut(|slot| slot.take().unwrap());
    if chunked {
        history::serialize_delta(delta)
    } else {
        JsValue::from_serde(&delta).map_err(|e| e.to_string())
    }
}
