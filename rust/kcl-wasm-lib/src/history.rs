use gloo_utils::format::JsValueSerdeExt;
use kcl_lib::front::SceneGraphDelta;
use wasm_bindgen::prelude::*;

const CHUNK_BYTES: usize = 256 * 1024;

#[wasm_bindgen(inline_js = "
export function moduleRows(delta, key, length) {
    return delta.exec_outcome.operations.map[key] = new Array(length);
}
export function appendChunk(rows, offset, json) {
    const chunk = JSON.parse(json);
    for (let i = 0; i < chunk.length; ++i) rows[offset + i] = chunk[i];
}
export function appendSingle(rows, offset, json) {
    rows[offset] = JSON.parse(json);
}
")]
extern "C" {
    #[wasm_bindgen(js_name = moduleRows)]
    fn module_rows(delta: &JsValue, key: usize, length: usize) -> JsValue;
    #[wasm_bindgen(js_name = appendChunk)]
    fn append_chunk(rows: &JsValue, offset: usize, json: &str);
    #[wasm_bindgen(js_name = appendSingle)]
    fn append_single(rows: &JsValue, offset: usize, json: &str);
}

pub(crate) fn serialize_delta(mut delta: SceneGraphDelta) -> Result<JsValue, String> {
    // Let the existing serde impls define the entire envelope, including skipped fields.
    let modules = std::mem::take(&mut delta.exec_outcome.operations.map);
    let value = JsValue::from_serde(&delta).map_err(|e| e.to_string())?;
    let mut chunk = String::new();
    let mut row = Vec::new();
    for (module, ops) in &modules {
        let rows = module_rows(&value, module.as_usize(), ops.len());
        let mut start = 0;
        for (i, op) in ops.iter().enumerate() {
            row.clear();
            serde_json::to_writer(&mut row, op).map_err(|e| e.to_string())?;
            let json = std::str::from_utf8(&row).map_err(|e| e.to_string())?;
            // Account for the comma (or opening bracket) and closing bracket.
            if !chunk.is_empty() && chunk.len() + json.len() + 2 > CHUNK_BYTES {
                chunk.push(']');
                append_chunk(&rows, start, &chunk);
                chunk.clear();
                start = i;
            }
            if json.len() + 2 > CHUNK_BYTES {
                append_single(&rows, i, json);
                start = i + 1;
            } else {
                chunk.push(if chunk.is_empty() { '[' } else { ',' });
                chunk.push_str(json);
            }
        }
        if !chunk.is_empty() {
            chunk.push(']');
            append_chunk(&rows, start, &chunk);
            chunk.clear();
        }
    }
    Ok(value)
}
