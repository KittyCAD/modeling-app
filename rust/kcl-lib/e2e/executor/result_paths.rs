use std::process::Command;
use std::sync::Arc;

use indexmap::IndexMap;
use kcl_lib::ExecState;
use kcl_lib::ExecutorContext;
use kcl_lib::ExecutorSettings;
use kcl_lib::InMemoryFiles;
use kcl_lib::ModuleId;
use kcl_lib::Program;
use kcl_lib::TypedPath;
use kcl_lib::engine_connection::EngineManager;
use kcl_lib::exec::Operation;
use kittycad_modeling_cmds::exec_kcl::ExecKclProjectErr;
use kittycad_modeling_cmds::exec_kcl::ExecKclProjectOk;
use kittycad_modeling_cmds::websocket::OkWebSocketResponseData;
use kittycad_modeling_cmds::websocket::WebSocketResponse;
use serde_json::Value;
use serde_json::json;

const SOURCE: &str = r#"@settings(kclVersion = 3.0)
fn passthrough(plane) { return plane }
ordinary = passthrough(plane = offsetPlane(XY, offset = 1mm))
profile = sketch(on = passthrough(plane = offsetPlane(XY, offset = 2mm))) {
  originCoord = 0mm
  p = point(at = [originCoord, 0mm])
}
import "part.kcl" as part
"#;

const PART: &str = r#"@settings(kclVersion = 3.0)
sketch(on = XY) {
  point(at = [0mm, 0mm])
}
"#;

fn wire_operations(operations: IndexMap<ModuleId, imbl::Vector<Operation>>) -> IndexMap<ModuleId, Vec<Operation>> {
    operations
        .into_iter()
        .map(|(id, rows)| (id, rows.into_iter().collect()))
        .collect()
}

async fn response(program: &Program, legacy: bool) -> WebSocketResponse {
    let project = TypedPath::new("/result-paths");
    let files = [(project.join("part.kcl").to_string(), PART.as_bytes().to_vec())];
    let new_context = if legacy {
        ExecutorContext::new_with_engine_and_fs
    } else {
        ExecutorContext::new_with_indexed_result_paths
    };
    let ctx = new_context(
        Arc::new(EngineManager::new_mock()),
        kcl_lib::new_file_system_handle(InMemoryFiles::new(files.into_iter().collect())),
        ExecutorSettings {
            current_file: Some(project.join("main.kcl")),
            project_directory: Some(project),
            ..Default::default()
        },
    );
    let mut state = ExecState::new(&ctx);
    let run = ctx.run(program, &mut state).await;
    let result = match run {
        Ok((env, _)) => {
            let out = state.into_exec_outcome(env, &ctx).await.unwrap();
            assert!(out.issues.iter().all(|issue| !issue.is_err()), "{:?}", out.issues);
            Ok(ExecKclProjectOk::builder()
                .operations(wire_operations(out.operations.map))
                .artifact_graph(out.artifact_graph)
                .variables(out.variables)
                .issues(out.issues)
                .maybe_default_planes(out.default_planes.map(Box::new))
                .scene_objects(out.scene_objects)
                .filenames(out.filenames)
                .build())
        }
        Err(err) => {
            assert!(err.error.message().contains("missingVariable"), "{}", err.error);
            Err(ExecKclProjectErr::builder()
                .error(err.error)
                .operations(wire_operations(err.operations.map))
                .artifact_graph(err.artifact_graph)
                .variables(err.variables)
                .non_fatal(err.non_fatal)
                .maybe_default_planes(err.default_planes.map(Box::new))
                .scene_objects(err.scene_objects)
                .filenames(err.filenames)
                .build())
        }
    };
    // The WebSocket response reports success even when KCL execution fails.
    // Clients decode the error and any partial outputs from the
    // `ExecKclProject` payload.
    WebSocketResponse::success(
        None,
        OkWebSocketResponseData::ExecKclProject {
            result: Box::new(result),
        },
    )
}

fn assert_paths(wire: &Value, legacy: bool, expect_error: bool) {
    let result = &wire["resp"]["data"]["result"][if expect_error { "Err" } else { "Ok" }];
    let operations = result["operations"]["0"].as_array().unwrap();
    let paths_for = |name: &str| -> Vec<&Value> {
        operations
            .iter()
            .filter(|op| op["name"] == name && op["type"] == "StdLibCall")
            .map(|op| &op["nodePath"]["steps"])
            .collect()
    };
    let init = |index| {
        vec![
            json!({"type": "ProgramBodyItem", "index": index}),
            json!({"type": "VariableDeclarationDeclaration"}),
            json!({"type": "VariableDeclarationInit"}),
        ]
    };
    let mut ordinary = init(1);
    ordinary.push(json!({"type": "CallKwArg", "index": 0}));
    let mut sketch_arg = init(2);
    if legacy {
        sketch_arg.push(json!({"type": "SketchBlockArgs"}));
    } else {
        sketch_arg.extend(vec![json!({"type": "CallKwArg", "index": 0}); 2]);
    }
    let mut point = init(2);
    point.extend([
        json!({"type": if legacy { "SketchBlockBody" } else { "CallKwBlock" }}),
        json!({"type": if legacy { "SketchBlockBodyItem" } else { "BlockItem" }, "index": 1}),
        json!({"type": "VariableDeclarationDeclaration"}),
        json!({"type": "VariableDeclarationInit"}),
    ]);
    assert_eq!(paths_for("offsetPlane"), [&json!(ordinary), &json!(sketch_arg)]);
    assert_eq!(paths_for("point"), [&json!(point)]);
    let imported = result["operations"]
        .as_object()
        .unwrap()
        .iter()
        .filter(|(module, _)| module.as_str() != "0")
        .flat_map(|(_, ops)| ops.as_array().unwrap())
        .find(|op| op["type"] == "StdLibCall" && op["name"] == "point")
        .unwrap();
    assert_eq!(
        imported["nodePath"]["steps"],
        json!([
            {"type": "ProgramBodyItem", "index": 0},
            {"type": "ExpressionStatementExpr"},
            {"type": if legacy { "SketchBlockBody" } else { "CallKwBlock" }},
            {"type": if legacy { "SketchBlockBodyItem" } else { "BlockItem" }, "index": 0},
            {"type": "ExpressionStatementExpr"},
        ])
    );
    let mut plane_object = sketch_arg.clone();
    if legacy {
        // The scene object's path reaches `offsetPlane` through `passthrough`'s
        // first argument. Looking up the operation by source range stops at
        // `SketchBlockArgs`.
        plane_object.push(json!({"type": "CallKwArg", "index": 0}));
    }
    let objects = result["scene_objects"].as_array().unwrap();
    for expected in [point, ordinary, plane_object] {
        assert!(
            objects
                .iter()
                .any(|obj| obj["source"]["node_path"]["steps"] == json!(expected)),
            "{expected:?}"
        );
    }
    let artifacts = result["artifact_graph"]["map"].as_object().unwrap();
    assert!(
        artifacts
            .values()
            .any(|a| a["codeRef"]["nodePath"]["steps"] == json!(sketch_arg))
    );
}

fn programs() -> [Program; 2] {
    [
        Program::parse_no_errs(SOURCE).unwrap(),
        Program::parse_no_errs(&format!("{SOURCE}bad = missingVariable\n")).unwrap(),
    ]
}

#[tokio::test]
async fn executor_result_paths() {
    for (program, expect_error) in programs().iter().zip([false, true]) {
        for legacy in [true, false] {
            let frame = response(program, legacy).await;
            let wire = serde_json::to_value(&frame).unwrap();
            assert_paths(&wire, legacy, expect_error);
        }
    }
}

// Run this ignored test from `rust/`.
// cargo test --locked -p kcl-lib --test executor \
//   released_clients_decode_remote_result_paths -- --ignored
#[tokio::test]
#[ignore = "builds the published WebSocket decoders in a separate Cargo project"]
async fn released_clients_decode_remote_result_paths() {
    // Build outside the workspace so its `kcl-api` patch cannot replace the
    // published decoder with the local source.
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let sources = root.join("src");
    std::fs::create_dir(&sources).unwrap();
    std::fs::write(sources.join("main.rs"), include_str!("result_paths/decode.rs")).unwrap();
    let mut files = Vec::new();
    for (program, name) in programs().iter().zip(["success.json", "error.json"]) {
        let path = root.join(name);
        let frame = response(program, true).await;
        std::fs::write(&path, serde_json::to_vec(&frame).unwrap()).unwrap();
        files.push(path);
    }
    // 0.2.198 rejects `CallKwBlock` and `BlockItem`. 0.2.199 accepts both and
    // still rejects `CallKwArgs`. Use the `modeling-cmds` version from each
    // release's lockfile to decode the full WebSocket response.
    for (kcl, cmds) in [("0.2.198", "0.2.262"), ("0.2.199", "0.2.267")] {
        let manifest = format!(
            r#"
[package]
name = "released-kcl-client"
version = "0.0.0"
edition = "2024"

[dependencies]
kcl-api = "={kcl}"
kcl-engine-codec = "={kcl}"
kittycad-modeling-cmds = {{ version = "={cmds}", features = ["exec-kcl"] }}
serde_json = "1"
"#
        );
        std::fs::write(root.join("Cargo.toml"), manifest).unwrap();
        let output = Command::new(env!("CARGO"))
            .current_dir(root)
            .args(["run", "--quiet", "--"])
            .args(&files)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "kcl {kcl}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        let decoded: [Value; 2] = serde_json::from_slice(&output.stdout).unwrap();
        assert_paths(&decoded[0], true, false);
        assert_paths(&decoded[1], true, true);
    }
}
