use gloo_utils::format::JsValueSerdeExt;
use js_sys::Array;
use js_sys::Object;
use js_sys::Reflect;
use kcl_lib::KclError;
use kcl_lib::KclErrorWithOutputs;
use kcl_lib::SourceRange;
use kcl_lib::feature_tree::FeatureTreeNodeId;
use kcl_lib::feature_tree::FeatureTreeReader;
use kcl_lib::feature_tree::OperationsByModule;
use wasm_bindgen::prelude::*;

use crate::TRUE_BUG;

#[wasm_bindgen]
pub struct WasmFeatureTreeReader(FeatureTreeReader);

// An integer wasm argument would silently truncate fractions and wrap large IDs.
fn node_id(value: JsValue) -> Option<FeatureTreeNodeId> {
    let n = value.as_f64()?;
    (n >= 0.0 && n <= usize::MAX as f64 && n.fract() == 0.0).then_some(FeatureTreeNodeId(n as usize))
}

#[wasm_bindgen]
impl WasmFeatureTreeReader {
    #[cfg(feature = "integration-test-history")]
    #[wasm_bindgen(js_name = getRawHistoryForTests)]
    pub fn get_raw_history_for_tests(&self) -> Result<JsValue, JsValue> {
        serialize(self.0.raw_history_for_tests())
    }

    #[wasm_bindgen(js_name = getOperationCount)]
    pub fn get_operation_count(&self) -> usize {
        self.0.operation_count()
    }

    #[wasm_bindgen(js_name = getNumericVariables)]
    pub fn get_numeric_variables(&self) -> Result<JsValue, JsValue> {
        serialize(&self.0.numeric_variables())
    }

    #[wasm_bindgen(js_name = getRoots)]
    pub fn get_roots(&self) -> Result<JsValue, JsValue> {
        serialize(&self.0.roots())
    }

    #[wasm_bindgen(js_name = getChildren)]
    pub fn get_children(&self, id: JsValue, offset: Option<usize>, count: Option<usize>) -> Result<JsValue, JsValue> {
        serialize(
            &node_id(id)
                .map(|id| self.0.child_rows(id, offset.unwrap_or_default(), count))
                .unwrap_or_default(),
        )
    }

    #[wasm_bindgen(js_name = getParameterRuns)]
    pub fn get_parameter_runs(&self, id: JsValue, definitions: &[u32]) -> Result<JsValue, JsValue> {
        serialize(
            &node_id(id)
                .map(|id| self.0.parameter_runs(id, definitions))
                .unwrap_or_default(),
        )
    }

    #[wasm_bindgen(js_name = getOperation)]
    pub fn get_operation(&self, id: JsValue) -> Result<JsValue, JsValue> {
        serialize(&node_id(id).and_then(|id| self.0.operation(id)))
    }

    #[wasm_bindgen(js_name = getOperationForSourceRange)]
    pub fn get_operation_for_source_range(&self, range: JsValue) -> Result<JsValue, JsValue> {
        let range: SourceRange = range.into_serde().map_err(|e| JsValue::from_str(&e.to_string()))?;
        serialize(&self.0.operation_for_source_range(range))
    }

    #[wasm_bindgen(js_name = isHidden)]
    pub fn is_hidden(&self, id: &str) -> bool {
        uuid::Uuid::parse_str(id).is_ok_and(|id| self.0.is_hidden(id.into()))
    }

    /// One byte per candidate, in input order. Invalid IDs are misses.
    #[wasm_bindgen(js_name = getHiddenMask)]
    pub fn get_hidden_mask(&self, ids: Array) -> Vec<u8> {
        ids.iter()
            .map(|id| u8::from(id.as_string().is_some_and(|id| self.is_hidden(&id))))
            .collect()
    }

    #[wasm_bindgen(js_name = getHideOperation)]
    pub fn get_hide_operation(&self, id: &str) -> Result<JsValue, JsValue> {
        serialize(
            &uuid::Uuid::parse_str(id)
                .ok()
                .and_then(|id| self.0.hide_operation(id.into())),
        )
    }
}

// Keep JSON serialization: serde_wasm_bindgen changes the shape of maps.
fn serialize(value: &impl serde::Serialize) -> Result<JsValue, JsValue> {
    JsValue::from_serde(value).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Move history out before serialization. The operations object is only a
/// snapshot identity for the non-enumerable, JS-owned reader handle.
pub(crate) fn execution_value<T: serde::Serialize>(
    mut result: T,
    history: impl FnOnce(&mut T) -> (&'static [&'static str], &mut OperationsByModule),
) -> Result<JsValue, JsValue> {
    let (path, history) = history(&mut result);
    let operations = std::mem::take(history);
    let value = serialize(&result).map_err(|e| {
        let error = KclErrorWithOutputs::no_outputs(KclError::internal(format!(
            "Could not serialize KCL result. {TRUE_BUG} Details: {e:?}"
        )));
        serialize(&error)
            .and_then(|value| {
                attach_reader(&value, Default::default())?;
                Ok(value)
            })
            .unwrap_or(e)
    })?;
    let mut outcome = value.clone();
    for &key in path {
        outcome = Reflect::get(&outcome, &key.into())?;
    }
    attach_reader(&outcome, operations)?;
    Ok(value)
}

fn attach_reader(outcome: &JsValue, operations: OperationsByModule) -> Result<(), JsValue> {
    let target = Object::new();
    let descriptor = Object::new();
    let reader = WasmFeatureTreeReader(FeatureTreeReader::new(operations));
    Reflect::set(&descriptor, &"value".into(), &reader.into())?;
    Object::define_property(&target, &"featureTree".into(), &descriptor);
    Reflect::set(outcome, &"operations".into(), &target)?;
    Ok(())
}

pub(crate) fn execution_error(error: KclErrorWithOutputs) -> JsValue {
    execution_value(error, |e| (&[], &mut e.operations)).unwrap_or_else(|e| e)
}
