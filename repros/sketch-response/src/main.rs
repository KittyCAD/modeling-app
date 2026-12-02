use std::error::Error;

use kcl_api::ast::node_path::NodePath;
use kcl_engine_codec::deserialize_response_json;
use serde_json::{Value, json};

fn point_response(path: &Value) -> Value {
    json!({
        "success": true,
        "resp": {
            "type": "exec_kcl_project",
            "data": { "result": { "Ok": {
                "operations": { "0": [{
                    "type": "StdLibCall", "name": "point", "labeledArgs": {},
                    "sourceRange": [57, 79, 0], "nodePath": path
                }] },
                "artifact_graph": { "map": {}, "itemCount": 0 },
                "variables": {}, "issues": [], "scene_objects": [], "filenames": {}
            } } }
        }
    })
}

fn main() -> Result<(), Box<dyn Error>> {
    let body = json!({ "type": "SketchBlockBody" });
    let item = json!({ "type": "SketchBlockBodyItem", "index": 0 });
    let new_body = json!({ "type": "CallKwBlock" });
    let new_item = json!({ "type": "BlockItem", "index": 0 });
    let extra_field = json!({ "type": "SketchBlockBodyItem", "index": 0, "extra": true });

    for (case, body, item, expect_ok) in [
        ("Historical tags", &body, &item, true),
        ("Extra field", &body, &extra_field, true),
        ("Rename body only", &new_body, &item, false),
        ("Rename item only", &body, &new_item, false),
        ("Both branch tags", &new_body, &new_item, false),
    ] {
        let path = json!({ "steps": [
            { "type": "ProgramBodyItem", "index": 0 },
            { "type": "VariableDeclarationDeclaration" },
            { "type": "VariableDeclarationInit" },
            body, item,
            { "type": "VariableDeclarationDeclaration" },
            { "type": "VariableDeclarationInit" }
        ] });
        let response = deserialize_response_json(&point_response(&path).to_string());
        match &response {
            Ok(_) => println!("{case}: accepted"),
            Err(error) => println!("{case}: {error}"),
        }
        if response.is_ok() != expect_ok {
            return Err(format!("unexpected result for {case}").into());
        }
        if let Err(error) = serde_json::from_value::<NodePath>(path) {
            println!("  NodePath: {error}");
        }
    }
    Ok(())
}
