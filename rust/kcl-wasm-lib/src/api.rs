use std::sync::Arc;

use gloo_utils::format::JsValueSerdeExt;
use kcl_api::ObjectId;
use kcl_lib::KclErrorWithOutputs;
use kcl_lib::Program;
use kcl_lib::SegmentDragAnchor;
use kcl_lib::front::ConstraintLabelPositionEdit;
use kcl_lib::front::EditConstraintOptions;
use kcl_lib::front::EditDistanceConstraintLabelPositionOptions;
use kcl_lib::front::EditSegmentsOptions;
use kcl_lib::front::Error;
use kcl_lib::front::ExistingSegmentCtor;
use kcl_lib::front::File;
use kcl_lib::front::FileId;
use kcl_lib::front::LifecycleApi;
use kcl_lib::front::ProjectId;
use kcl_lib::front::SceneGraphDelta;
use kcl_lib::front::SketchApi;
use kcl_lib::front::SourceDelta;
use kcl_lib::front::Version;
use wasm_bindgen::prelude::*;

use crate::Context;
use crate::TRUE_BUG;
use crate::context::ExecutionMode;

#[derive(serde::Serialize)]
struct TrimOutcome {
    source_delta: SourceDelta,
    scene_graph_delta: SceneGraphDelta,
    operations_performed: bool,
    checkpoint_id: Option<kcl_lib::front::SketchCheckpointId>,
}

#[wasm_bindgen]
pub fn sketch_checkpoint_limit() -> usize {
    kcl_lib::front::MAX_SKETCH_CHECKPOINTS
}

fn js_value_from_serde<T: serde::Serialize>(value: &T) -> JsValue {
    match JsValue::from_serde(value) {
        Ok(value) => value,
        Err(err) => JsValue::from_str(&format!(
            "Could not serialize wasm error payload. {TRUE_BUG} Details: {err}"
        )),
    }
}

#[wasm_bindgen]
impl Context {
    #[wasm_bindgen]
    pub async fn open_project(&self, project: usize, files: &str, open_file: usize) -> Result<(), JsValue> {
        console_error_panic_hook::set_once();

        let files: Vec<File> =
            serde_json::from_str(files).map_err(|e| JsValue::from_serde(&Error::deserialize("files", e)).unwrap())?;

        let _owner = self.frontend.write().await;

        self.project_manager
            .open_project(ProjectId(project), files, FileId(open_file))
            .await
            .map_err(|e: Error| JsValue::from_serde(&e).unwrap())
    }

    #[wasm_bindgen]
    pub async fn get_project(&self, project_id: usize) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        let result = self
            .project_manager
            .get_project(ProjectId(project_id))
            .await
            .map_err(|e| format!("Failed to get project state: {:?}", e))?;

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize get project result. {TRUE_BUG} Details: {e}"))?)
    }

    #[wasm_bindgen]
    pub async fn get_file(&self, project_id: usize, file_id: usize) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        let result = self
            .project_manager
            .get_file(ProjectId(project_id), FileId(file_id))
            .await
            .map_err(|e| format!("Failed to get file: {:?}", e))?;

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize get file result. {TRUE_BUG} Details: {e}"))?)
    }

    #[wasm_bindgen]
    pub async fn add_file(&self, project: usize, file: &str) -> Result<(), JsValue> {
        console_error_panic_hook::set_once();

        let file: File =
            serde_json::from_str(file).map_err(|e| JsValue::from_serde(&Error::deserialize("file", e)).unwrap())?;

        let _owner = self.frontend.write().await;

        self.project_manager
            .add_file(ProjectId(project), file)
            .await
            .map_err(|e: Error| JsValue::from_serde(&e).unwrap())
    }

    #[wasm_bindgen]
    pub async fn remove_file(&self, project: usize, file: usize) -> Result<(), JsValue> {
        console_error_panic_hook::set_once();

        let _owner = self.frontend.write().await;

        self.project_manager
            .remove_file(ProjectId(project), FileId(file))
            .await
            .map_err(|e: Error| JsValue::from_serde(&e).unwrap())
    }

    #[wasm_bindgen]
    pub async fn update_file(&self, project: usize, file: usize, text: String) -> Result<(), JsValue> {
        console_error_panic_hook::set_once();

        let _owner = self.frontend.write().await;

        self.project_manager
            .update_file(ProjectId(project), FileId(file), text)
            .await
            .map_err(|e: Error| JsValue::from_serde(&e).unwrap())
    }

    #[wasm_bindgen]
    pub async fn switch_file(&self, project: usize, file: usize) -> Result<(), JsValue> {
        console_error_panic_hook::set_once();

        let _owner = self.frontend.write().await;

        self.project_manager
            .switch_file(ProjectId(project), FileId(file))
            .await
            .map_err(|e: Error| JsValue::from_serde(&e).unwrap())
    }

    #[wasm_bindgen]
    pub async fn refresh(&self, project: usize) -> Result<(), JsValue> {
        console_error_panic_hook::set_once();

        let _owner = self.frontend.write().await;

        self.project_manager
            .refresh(ProjectId(project))
            .await
            .map_err(|e: Error| JsValue::from_serde(&e).unwrap())
    }

    /// Evaluate an input expression in the current model's context without contacting the engine.
    #[wasm_bindgen(js_name = evaluateExpression)]
    pub async fn evaluate_expression(&self, program_ast_json: &str, settings: &str) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        let program: Program =
            serde_json::from_str(program_ast_json).map_err(|e| format!("Could not deserialize KCL AST: {e}"))?;
        let (guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        // Serialize with execution, sketch edits and checkpoint restores while using their memory.

        let result = guard
            .evaluate_expression(&ctx, program.fill_node_paths())
            .await
            .map_err(|e| js_value_from_serde(&e))?;

        JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize expression result. {TRUE_BUG} Details: {e}").into())
    }

    /// Set the current program AST and execute it. Temporary hack for
    /// development purposes only.
    #[wasm_bindgen]
    pub async fn hack_set_program(&self, program_ast_json: &str, settings: &str) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        let program: Program =
            serde_json::from_str(program_ast_json).map_err(|e| format!("Could not deserialize KCL AST: {e}"))?;
        let program = program.fill_node_paths();

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Engine)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        let result = guard
            .hack_set_program(&ctx, program)
            .await
            .map_err(|e: KclErrorWithOutputs| JsValue::from_serde(&e).unwrap())?;

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize hack set program result. {TRUE_BUG} Details: {e}"))?)
    }

    /// Execute the sketch in mock mode, without changing anything. This is
    /// useful after editing segments, and the user releases the mouse button.
    #[wasm_bindgen]
    pub async fn sketch_execute_mock(
        &self,
        version_json: &str,
        sketch_json: &str,
        settings: &str,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        let version: Version =
            serde_json::from_str(version_json).map_err(|e| format!("Could not deserialize Version: {e}"))?;
        let sketch: ObjectId =
            serde_json::from_str(sketch_json).map_err(|e| format!("Could not deserialize ObjectId: {e}"))?;

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        let (source_delta, scene_graph_delta) = guard
            .execute_mock(&ctx, version, sketch)
            .await
            .map_err(|e: KclErrorWithOutputs| JsValue::from_serde(&e).unwrap())?;
        let checkpoint_id = guard
            .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
            .await
            .map_err(|e: Error| js_value_from_serde(&e))?;
        let result = kcl_lib::front::SketchMutationOutcome {
            source_delta,
            scene_graph_delta,
            checkpoint_id: Some(checkpoint_id),
        };

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize execute mock result. {TRUE_BUG} Details: {e}"))?)
    }

    /// Create new sketch and enter sketch mode.
    #[wasm_bindgen]
    pub async fn new_sketch(
        &self,
        project_json: &str,
        file_json: &str,
        version_json: &str,
        args_json: &str,
        settings: &str,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        let project: kcl_lib::front::ProjectId =
            serde_json::from_str(project_json).map_err(|e| format!("Could not deserialize ProjectId: {e}"))?;
        let file: kcl_lib::front::FileId =
            serde_json::from_str(file_json).map_err(|e| format!("Could not deserialize FileId: {e}"))?;
        let version: kcl_lib::front::Version =
            serde_json::from_str(version_json).map_err(|e| format!("Could not deserialize Version: {e}"))?;
        let args: kcl_api::SketchCtor =
            serde_json::from_str(args_json).map_err(|e| format!("Could not deserialize SketchCtor: {e}"))?;

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Engine)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        let (source_delta, scene_graph_delta, sketch_id) = guard
            .new_sketch(&ctx, project, file, version, args)
            .await
            .map_err(|e: KclErrorWithOutputs| js_value_from_serde(&e))?;
        let checkpoint_id = guard
            .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
            .await
            .map_err(|e: Error| js_value_from_serde(&e))?;
        let result = kcl_lib::front::NewSketchOutcome {
            source_delta,
            scene_graph_delta,
            sketch_id,
            checkpoint_id: Some(checkpoint_id),
        };

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize new sketch result. {TRUE_BUG} Details: {e}"))?)
    }

    /// Enter sketch mode for an existing sketch.
    #[wasm_bindgen]
    pub async fn edit_sketch(
        &self,
        project_json: &str,
        file_json: &str,
        version_json: &str,
        sketch_json: &str,
        settings: &str,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        let project: kcl_lib::front::ProjectId =
            serde_json::from_str(project_json).map_err(|e| format!("Could not deserialize ProjectId: {e}"))?;
        let file: kcl_lib::front::FileId =
            serde_json::from_str(file_json).map_err(|e| format!("Could not deserialize FileId: {e}"))?;
        let version: kcl_lib::front::Version =
            serde_json::from_str(version_json).map_err(|e| format!("Could not deserialize Version: {e}"))?;
        let sketch: kcl_api::ObjectId =
            serde_json::from_str(sketch_json).map_err(|e| format!("Could not deserialize sketch ObjectId: {e}"))?;

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        let scene_graph_delta = guard
            .edit_sketch(&ctx, project, file, version, sketch)
            .await
            .map_err(|e: KclErrorWithOutputs| js_value_from_serde(&e))?;
        let checkpoint_id = guard
            .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
            .await
            .map_err(|e: Error| js_value_from_serde(&e))?;
        let result = kcl_lib::front::EditSketchOutcome {
            scene_graph_delta,
            checkpoint_id: Some(checkpoint_id),
        };

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize edit sketch result. {TRUE_BUG} Details: {e}"))?)
    }

    /// Exit sketch mode.
    #[wasm_bindgen]
    pub async fn exit_sketch(&self, version_json: &str, sketch_json: &str, settings: &str) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        let version: kcl_lib::front::Version =
            serde_json::from_str(version_json).map_err(|e| format!("Could not deserialize Version: {e}"))?;
        let sketch: kcl_api::ObjectId =
            serde_json::from_str(sketch_json).map_err(|e| format!("Could not deserialize ObjectId: {e}"))?;

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Engine)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        let result = guard
            .exit_sketch(&ctx, version, sketch)
            .await
            .map_err(|e: KclErrorWithOutputs| JsValue::from_serde(&e).unwrap())?;

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize exit sketch result. {TRUE_BUG} Details: {e}"))?)
    }

    /// Delete sketch.
    #[wasm_bindgen]
    pub async fn delete_sketch(
        &self,
        version_json: &str,
        sketch_json: &str,
        settings: &str,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        let version: Version =
            serde_json::from_str(version_json).map_err(|e| format!("Could not deserialize Version: {e}"))?;
        let sketch: ObjectId =
            serde_json::from_str(sketch_json).map_err(|e| format!("Could not deserialize sketch ObjectId: {e}"))?;

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Engine)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        let result = guard
            .delete_sketch(&ctx, version, sketch)
            .await
            .map_err(|e: KclErrorWithOutputs| JsValue::from_serde(&e).unwrap())?;

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize delete sketch result. {TRUE_BUG} Details: {e}"))?)
    }

    /// Add segment to sketch.
    #[wasm_bindgen]
    pub async fn add_segment(
        &self,
        version_json: &str,
        sketch_json: &str,
        segment_json: &str,
        label: Option<String>,
        settings: &str,
        create_checkpoint: bool,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        let version: kcl_lib::front::Version =
            serde_json::from_str(version_json).map_err(|e| format!("Could not deserialize Version: {e}"))?;
        let sketch: kcl_api::ObjectId =
            serde_json::from_str(sketch_json).map_err(|e| format!("Could not deserialize ObjectId: {e}"))?;
        let segment: kcl_api::SegmentCtor =
            serde_json::from_str(segment_json).map_err(|e| format!("Could not deserialize SegmentCtor: {e}"))?;

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        let (source_delta, scene_graph_delta) = guard
            .add_segment(&ctx, version, sketch, segment, label)
            .await
            .map_err(|e: KclErrorWithOutputs| js_value_from_serde(&e))?;
        let checkpoint_id = if create_checkpoint {
            Some(
                guard
                    .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
                    .await
                    .map_err(|e: Error| js_value_from_serde(&e))?,
            )
        } else {
            None
        };
        let result = kcl_lib::front::SketchMutationOutcome {
            source_delta,
            scene_graph_delta,
            checkpoint_id,
        };

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize add segment result. {TRUE_BUG} Details: {e}"))?)
    }

    /// Edit segment in sketch.
    #[wasm_bindgen]
    #[expect(clippy::too_many_arguments)]
    pub async fn edit_segments(
        &self,
        version_json: &str,
        sketch_json: &str,
        segments_json: &str,
        settings: &str,
        create_checkpoint: bool,
        anchor_segment_ids_json: &str,
        drag_anchors_json: &str,
        commit_solver_results: bool,
        constraint_label_edits_json: &str,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        if !commit_solver_results && create_checkpoint {
            return Err("Preview segment edits cannot create sketch checkpoints".into());
        }

        let version: kcl_lib::front::Version =
            serde_json::from_str(version_json).map_err(|e| format!("Could not deserialize Version: {e}"))?;
        let sketch: kcl_api::ObjectId =
            serde_json::from_str(sketch_json).map_err(|e| format!("Could not deserialize sketch ObjectId: {e}"))?;
        let segments: Vec<ExistingSegmentCtor> =
            serde_json::from_str(segments_json).map_err(|e| format!("Could not deserialize Segments: {e}"))?;
        let anchor_segment_ids: Option<Vec<kcl_api::ObjectId>> = serde_json::from_str(anchor_segment_ids_json)
            .map_err(|e| format!("Could not deserialize anchor segment ObjectIds: {e}"))?;
        let drag_anchors: Vec<SegmentDragAnchor> = serde_json::from_str(drag_anchors_json)
            .map_err(|e| format!("Could not deserialize segment drag anchors: {e}"))?;
        let constraint_label_edits: Vec<ConstraintLabelPositionEdit> =
            serde_json::from_str(constraint_label_edits_json)
                .map_err(|e| format!("Could not deserialize constraint label edits: {e}"))?;

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        let (source_delta, scene_graph_delta) = guard
            .edit_segments_with_options(
                &ctx,
                version,
                sketch,
                segments,
                EditSegmentsOptions {
                    anchor_segment_ids,
                    drag_anchors,
                    constraint_label_edits,
                    commit_solved_initial_guesses: commit_solver_results,
                },
            )
            .await
            .map_err(|e: KclErrorWithOutputs| js_value_from_serde(&e))?;
        let checkpoint_id = if create_checkpoint {
            Some(
                guard
                    .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
                    .await
                    .map_err(|e: Error| js_value_from_serde(&e))?,
            )
        } else {
            None
        };
        let result = kcl_lib::front::SketchMutationOutcome {
            source_delta,
            scene_graph_delta,
            checkpoint_id,
        };

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize edit segments result. {TRUE_BUG} Details: {e}"))?)
    }

    /// Delete segments and constraints in sketch.
    #[wasm_bindgen]
    pub async fn delete_objects(
        &self,
        version_json: &str,
        sketch_json: &str,
        constraint_ids_json: &str,
        segment_ids_json: &str,
        settings: &str,
        create_checkpoint: bool,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        let version: kcl_lib::front::Version =
            serde_json::from_str(version_json).map_err(|e| format!("Could not deserialize Version: {e}"))?;
        let sketch: kcl_api::ObjectId =
            serde_json::from_str(sketch_json).map_err(|e| format!("Could not deserialize sketch ObjectId: {e}"))?;
        let constraint_ids: Vec<ObjectId> =
            serde_json::from_str(constraint_ids_json).map_err(|e| format!("Could not deserialize Segment IDs: {e}"))?;
        let segment_ids: Vec<ObjectId> =
            serde_json::from_str(segment_ids_json).map_err(|e| format!("Could not deserialize Segment IDs: {e}"))?;

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        let (source_delta, scene_graph_delta) = guard
            .delete_objects(&ctx, version, sketch, constraint_ids, segment_ids)
            .await
            .map_err(|e: KclErrorWithOutputs| js_value_from_serde(&e))?;
        let checkpoint_id = if create_checkpoint {
            Some(
                guard
                    .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
                    .await
                    .map_err(|e: Error| js_value_from_serde(&e))?,
            )
        } else {
            None
        };
        let result = kcl_lib::front::SketchMutationOutcome {
            source_delta,
            scene_graph_delta,
            checkpoint_id,
        };

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize delete objects result. {TRUE_BUG} Details: {e}"))?)
    }

    /// Mirror selected sketch elements about an axis line.
    #[wasm_bindgen]
    #[expect(clippy::too_many_arguments)]
    pub async fn mirror_segments(
        &self,
        version_json: &str,
        sketch_json: &str,
        segments_json: &str,
        axis_json: &str,
        settings: &str,
        create_checkpoint: bool,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();
        let version: Version =
            serde_json::from_str(version_json).map_err(|error| format!("Could not deserialize Version: {error}"))?;
        let sketch: ObjectId =
            serde_json::from_str(sketch_json).map_err(|error| format!("Could not deserialize sketch: {error}"))?;
        let segments: Vec<ObjectId> = serde_json::from_str(segments_json)
            .map_err(|error| format!("Could not deserialize mirror elements: {error}"))?;
        let axis: ObjectId =
            serde_json::from_str(axis_json).map_err(|error| format!("Could not deserialize mirror axis: {error}"))?;
        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;
        let (source_delta, scene_graph_delta) = guard
            .mirror_segments(&ctx, version, sketch, segments, axis)
            .await
            .map_err(|error| js_value_from_serde(&error))?;
        let checkpoint_id = if create_checkpoint {
            Some(
                guard
                    .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
                    .await
                    .map_err(|error| js_value_from_serde(&error))?,
            )
        } else {
            None
        };
        let result = kcl_lib::front::SketchMutationOutcome {
            source_delta,
            scene_graph_delta,
            checkpoint_id,
        };
        JsValue::from_serde(&result)
            .map_err(|error| format!("Could not serialize mirror result. {TRUE_BUG} Details: {error}").into())
    }

    /// Pattern selected sketch elements along a guide.
    #[wasm_bindgen]
    #[expect(clippy::too_many_arguments)]
    pub async fn pattern_segments(
        &self,
        version_json: &str,
        sketch_json: &str,
        segments_json: &str,
        guide_json: &str,
        count: u32,
        settings: &str,
        create_checkpoint: bool,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();
        let version: Version =
            serde_json::from_str(version_json).map_err(|error| format!("Could not deserialize Version: {error}"))?;
        let sketch: ObjectId =
            serde_json::from_str(sketch_json).map_err(|error| format!("Could not deserialize sketch: {error}"))?;
        let segments: Vec<ObjectId> = serde_json::from_str(segments_json)
            .map_err(|error| format!("Could not deserialize pattern elements: {error}"))?;
        let guide: ObjectId = serde_json::from_str(guide_json)
            .map_err(|error| format!("Could not deserialize pattern guide: {error}"))?;
        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;
        let (source_delta, scene_graph_delta) = guard
            .pattern_segments(&ctx, version, sketch, segments, guide, count)
            .await
            .map_err(|error| js_value_from_serde(&error))?;
        let checkpoint_id = if create_checkpoint {
            Some(
                guard
                    .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
                    .await
                    .map_err(|error| js_value_from_serde(&error))?,
            )
        } else {
            None
        };
        let result = kcl_lib::front::SketchMutationOutcome {
            source_delta,
            scene_graph_delta,
            checkpoint_id,
        };
        JsValue::from_serde(&result)
            .map_err(|error| format!("Could not serialize pattern result. {TRUE_BUG} Details: {error}").into())
    }

    /// Change the number of instances in a sketch pattern.
    pub async fn set_pattern_count(
        &self,
        version: &str,
        sketch: &str,
        pattern: &str,
        count: u32,
        settings: &str,
        create_checkpoint: bool,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();
        let version: Version = serde_json::from_str(version).map_err(|error| error.to_string())?;
        let sketch: ObjectId = serde_json::from_str(sketch).map_err(|error| error.to_string())?;
        let pattern: ObjectId = serde_json::from_str(pattern).map_err(|error| error.to_string())?;
        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;
        let (source_delta, scene_graph_delta) = guard
            .set_pattern_count(&ctx, version, sketch, pattern, count)
            .await
            .map_err(|error| js_value_from_serde(&error))?;
        let checkpoint_id = if create_checkpoint {
            Some(
                guard
                    .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
                    .await
                    .map_err(|error| js_value_from_serde(&error))?,
            )
        } else {
            None
        };
        JsValue::from_serde(&kcl_lib::front::SketchMutationOutcome {
            source_delta,
            scene_graph_delta,
            checkpoint_id,
        })
        .map_err(|error| format!("Could not serialize pattern count result. {TRUE_BUG} Details: {error}").into())
    }

    /// Add a constraint to sketch.
    #[wasm_bindgen]
    pub async fn add_constraint(
        &self,
        version_json: &str,
        sketch_json: &str,
        constraint_json: &str,
        settings: &str,
        create_checkpoint: bool,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        let version: kcl_lib::front::Version =
            serde_json::from_str(version_json).map_err(|e| format!("Could not deserialize Version: {e}"))?;
        let sketch: kcl_api::ObjectId =
            serde_json::from_str(sketch_json).map_err(|e| format!("Could not deserialize ObjectId: {e}"))?;
        let constraint: kcl_api::Constraint =
            serde_json::from_str(constraint_json).map_err(|e| format!("Could not deserialize ConstraintCtor: {e}"))?;

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        let (source_delta, scene_graph_delta) = guard
            .add_constraint(&ctx, version, sketch, constraint)
            .await
            .map_err(|e: KclErrorWithOutputs| js_value_from_serde(&e))?;
        let checkpoint_id = if create_checkpoint {
            Some(
                guard
                    .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
                    .await
                    .map_err(|e: Error| js_value_from_serde(&e))?,
            )
        } else {
            None
        };
        let result = kcl_lib::front::SketchMutationOutcome {
            source_delta,
            scene_graph_delta,
            checkpoint_id,
        };

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize add constraint result. {TRUE_BUG} Details: {e}"))?)
    }

    /// Edit a constraint value in a sketch.
    #[wasm_bindgen]
    pub async fn edit_constraint_value(
        &self,
        version_json: &str,
        sketch_json: &str,
        constraint_id_json: &str,
        value_expression: &str,
        settings: &str,
        create_checkpoint: bool,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        let version: kcl_lib::front::Version =
            serde_json::from_str(version_json).map_err(|e| format!("Could not deserialize Version: {e}"))?;
        let sketch: kcl_api::ObjectId =
            serde_json::from_str(sketch_json).map_err(|e| format!("Could not deserialize ObjectId: {e}"))?;
        let constraint_id: kcl_api::ObjectId =
            serde_json::from_str(constraint_id_json).map_err(|e| format!("Could not deserialize ObjectId: {e}"))?;

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        let (source_delta, scene_graph_delta) = guard
            .edit_constraint_value(&ctx, version, sketch, constraint_id, value_expression.to_string())
            .await
            .map_err(|e: KclErrorWithOutputs| js_value_from_serde(&e))?;
        let checkpoint_id = if create_checkpoint {
            Some(
                guard
                    .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
                    .await
                    .map_err(|e: Error| js_value_from_serde(&e))?,
            )
        } else {
            None
        };
        let result = kcl_lib::front::SketchMutationOutcome {
            source_delta,
            scene_graph_delta,
            checkpoint_id,
        };

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize edit constraint value result. {TRUE_BUG} Details: {e}"))?)
    }

    /// Edit an angle constraint in a sketch.
    #[wasm_bindgen]
    #[expect(clippy::too_many_arguments)]
    pub async fn edit_angle_constraint(
        &self,
        version_json: &str,
        sketch_json: &str,
        constraint_id_json: &str,
        constraint_json: &str,
        settings: &str,
        create_checkpoint: bool,
        commit_solver_results: bool,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        if !commit_solver_results && create_checkpoint {
            return Err("Preview angle edits cannot create sketch checkpoints".into());
        }

        let version: kcl_lib::front::Version =
            serde_json::from_str(version_json).map_err(|e| format!("Could not deserialize Version: {e}"))?;
        let sketch: kcl_api::ObjectId =
            serde_json::from_str(sketch_json).map_err(|e| format!("Could not deserialize ObjectId: {e}"))?;
        let constraint_id: kcl_api::ObjectId =
            serde_json::from_str(constraint_id_json).map_err(|e| format!("Could not deserialize ObjectId: {e}"))?;
        let constraint: kcl_api::Constraint =
            serde_json::from_str(constraint_json).map_err(|e| format!("Could not deserialize Constraint: {e}"))?;
        let kcl_api::Constraint::Angle(angle) = constraint else {
            return Err("edit_angle_constraint requires an Angle constraint".into());
        };

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        let (source_delta, scene_graph_delta) = guard
            .edit_angle_constraint_with_options(
                &ctx,
                version,
                sketch,
                constraint_id,
                angle,
                EditConstraintOptions {
                    commit_solved_initial_guesses: commit_solver_results,
                },
            )
            .await
            .map_err(|e: KclErrorWithOutputs| js_value_from_serde(&e))?;
        let checkpoint_id = if create_checkpoint {
            Some(
                guard
                    .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
                    .await
                    .map_err(|e: Error| js_value_from_serde(&e))?,
            )
        } else {
            None
        };
        let result = kcl_lib::front::SketchMutationOutcome {
            source_delta,
            scene_graph_delta,
            checkpoint_id,
        };

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize edit angle constraint result. {TRUE_BUG} Details: {e}"))?)
    }

    /// Edit a distance constraint in a sketch.
    #[wasm_bindgen]
    #[expect(clippy::too_many_arguments)]
    pub async fn edit_distance_constraint(
        &self,
        version_json: &str,
        sketch_json: &str,
        constraint_id_json: &str,
        constraint_json: &str,
        settings: &str,
        create_checkpoint: bool,
        commit_solver_results: bool,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        if !commit_solver_results && create_checkpoint {
            return Err("Preview distance edits cannot create sketch checkpoints".into());
        }

        let version: kcl_lib::front::Version =
            serde_json::from_str(version_json).map_err(|e| format!("Could not deserialize Version: {e}"))?;
        let sketch: kcl_api::ObjectId =
            serde_json::from_str(sketch_json).map_err(|e| format!("Could not deserialize ObjectId: {e}"))?;
        let constraint_id: kcl_api::ObjectId =
            serde_json::from_str(constraint_id_json).map_err(|e| format!("Could not deserialize ObjectId: {e}"))?;
        let constraint: kcl_api::Constraint =
            serde_json::from_str(constraint_json).map_err(|e| format!("Could not deserialize Constraint: {e}"))?;
        if !matches!(
            &constraint,
            kcl_api::Constraint::Distance(_)
                | kcl_api::Constraint::HorizontalDistance(_)
                | kcl_api::Constraint::VerticalDistance(_)
        ) {
            return Err("edit_distance_constraint requires a distance constraint".into());
        }

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        let (source_delta, scene_graph_delta) = guard
            .edit_distance_constraint_with_options(
                &ctx,
                version,
                sketch,
                constraint_id,
                constraint,
                EditConstraintOptions {
                    commit_solved_initial_guesses: commit_solver_results,
                },
            )
            .await
            .map_err(|e: KclErrorWithOutputs| js_value_from_serde(&e))?;
        let checkpoint_id = if create_checkpoint {
            Some(
                guard
                    .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
                    .await
                    .map_err(|e: Error| js_value_from_serde(&e))?,
            )
        } else {
            None
        };
        let result = kcl_lib::front::SketchMutationOutcome {
            source_delta,
            scene_graph_delta,
            checkpoint_id,
        };

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize edit distance constraint result. {TRUE_BUG} Details: {e}"))?)
    }

    /// Edit a constraint label position in a sketch.
    #[wasm_bindgen]
    #[expect(clippy::too_many_arguments)]
    pub async fn edit_distance_constraint_label_position(
        &self,
        version_json: &str,
        sketch_json: &str,
        constraint_id_json: &str,
        label_position_json: &str,
        settings: &str,
        create_checkpoint: bool,
        anchor_segment_ids_json: &str,
        commit_solver_results: bool,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        if !commit_solver_results && create_checkpoint {
            return Err("Preview label edits cannot create sketch checkpoints".into());
        }

        let version: kcl_lib::front::Version =
            serde_json::from_str(version_json).map_err(|e| format!("Could not deserialize Version: {e}"))?;
        let sketch: kcl_api::ObjectId =
            serde_json::from_str(sketch_json).map_err(|e| format!("Could not deserialize ObjectId: {e}"))?;
        let constraint_id: kcl_api::ObjectId =
            serde_json::from_str(constraint_id_json).map_err(|e| format!("Could not deserialize ObjectId: {e}"))?;
        let label_position: kcl_api::Point2d<kcl_api::Number> = serde_json::from_str(label_position_json)
            .map_err(|e| format!("Could not deserialize label position: {e}"))?;
        let anchor_segment_ids: Vec<kcl_api::ObjectId> = serde_json::from_str(anchor_segment_ids_json)
            .map_err(|e| format!("Could not deserialize anchor segment ids: {e}"))?;

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        let (source_delta, scene_graph_delta) = guard
            .edit_distance_constraint_label_position_with_options(
                &ctx,
                version,
                sketch,
                constraint_id,
                label_position,
                EditDistanceConstraintLabelPositionOptions {
                    anchor_segment_ids,
                    commit_solved_initial_guesses: commit_solver_results,
                },
            )
            .await
            .map_err(|e: KclErrorWithOutputs| js_value_from_serde(&e))?;
        let checkpoint_id = if create_checkpoint {
            Some(
                guard
                    .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
                    .await
                    .map_err(|e: Error| js_value_from_serde(&e))?,
            )
        } else {
            None
        };
        let result = kcl_lib::front::SketchMutationOutcome {
            source_delta,
            scene_graph_delta,
            checkpoint_id,
        };

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize edit constraint label result. {TRUE_BUG} Details: {e}"))?)
    }

    /// Execute trim operations on a sketch.
    /// This runs the full trim loop internally, executing all trim operations.
    #[wasm_bindgen]
    pub async fn execute_trim(
        &self,
        version_json: &str,
        sketch_json: &str,
        points: Vec<f64>,
        settings: &str,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();
        let version: kcl_lib::front::Version =
            serde_json::from_str(version_json).map_err(|e| format!("Could not deserialize Version: {e}"))?;
        let sketch: kcl_api::ObjectId =
            serde_json::from_str(sketch_json).map_err(|e| format!("Could not deserialize ObjectId: {e}"))?;

        // Convert flattened Vec<f64> to Vec<[f64; 2]> (expects pairs)
        let (points, leftovers) = points.as_chunks::<2>();
        if !leftovers.is_empty() {
            return Err(JsValue::from_str(
                "Points array must have even length (pairs of x, y coordinates)",
            ));
        }

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        // Import trim function from kcl-lib
        use kcl_lib::front::Coords2d as Coords2dCore;
        use kcl_lib::front::execute_trim_loop_with_context;

        // Find the actual sketch object ID from the scene graph
        // First try sketch_mode, then try to find a sketch object, then fall back to provided sketch
        let actual_sketch_id = if let Some(sketch_mode) = guard.scene_graph().sketch_mode {
            sketch_mode
        } else {
            // Try to find a sketch object in the scene graph
            guard
                .scene_graph()
                .objects
                .iter()
                .find(|obj| matches!(obj.kind, kcl_api::ObjectKind::Sketch { .. }))
                .map(|obj| obj.id)
                .unwrap_or(sketch) // Fall back to provided sketch
        };

        // Get current scene graph by executing mock first
        let (_, initial_scene_graph_delta) = guard
            .execute_mock(&ctx, version, actual_sketch_id)
            .await
            .map_err(|e: KclErrorWithOutputs| JsValue::from_serde(&e).unwrap())?;

        // Convert [f64; 2] arrays to core Coords2d struct for kcl-lib functions
        let points_core: Vec<Coords2dCore> = points
            .iter()
            .map(|[x, y]| kcl_lib::front::Coords2d { x: *x, y: *y })
            .collect();

        // Execute the trim loop using the shared function from kcl-lib
        // This replaces ~140 lines of duplicated loop logic
        let (source_delta, scene_graph_delta) = match execute_trim_loop_with_context(
            &points_core,
            initial_scene_graph_delta,
            &mut guard,
            &ctx,
            version,
            actual_sketch_id,
        )
        .await
        {
            Ok(result) => result,
            Err(e) => {
                // If the trim loop returns an error (e.g., no operations executed),
                // execute mock to get the current state and return that
                eprintln!("Trim loop returned error: {}", e);
                guard
                    .execute_mock(&ctx, version, actual_sketch_id)
                    .await
                    .map_err(|e: KclErrorWithOutputs| JsValue::from_serde(&e).unwrap())?
            }
        };

        // Track if any operations were performed (for return value)
        // If source_delta is empty, it means no operations were executed
        let operations_performed = !source_delta.text.is_empty();

        // If source_delta is empty, it means no operations were executed
        // In this case, we should return the original source code unchanged, not an empty string
        let (source_delta, scene_graph_delta) = if source_delta.text.is_empty() {
            // Get the current source code by executing mock, which returns the unchanged source
            guard
                .execute_mock(&ctx, version, actual_sketch_id)
                .await
                .map_err(|e: KclErrorWithOutputs| JsValue::from_serde(&e).unwrap())?
        } else {
            (source_delta, scene_graph_delta)
        };

        let checkpoint_id = if operations_performed {
            Some(
                guard
                    .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
                    .await
                    .map_err(|e| format!("Failed to create sketch checkpoint: {:?}", e))?,
            )
        } else {
            None
        };

        // Return both source_delta and sceneGraphDelta
        let result = TrimOutcome {
            source_delta,
            scene_graph_delta,
            operations_performed,
            checkpoint_id,
        };

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize trim result. {TRUE_BUG} Details: {e}"))?)
    }

    /// Chain a segment to a previous segment by adding it and creating a coincident constraint.
    #[wasm_bindgen]
    #[expect(clippy::too_many_arguments)]
    pub async fn chain_segment(
        &self,
        version_json: &str,
        sketch_json: &str,
        previous_segment_end_point_id_json: &str,
        segment_json: &str,
        label: Option<String>,
        settings: &str,
        create_checkpoint: bool,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        let version: kcl_lib::front::Version =
            serde_json::from_str(version_json).map_err(|e| format!("Could not deserialize Version: {e}"))?;
        let sketch: kcl_api::ObjectId =
            serde_json::from_str(sketch_json).map_err(|e| format!("Could not deserialize ObjectId: {e}"))?;
        let previous_segment_end_point_id: kcl_api::ObjectId = serde_json::from_str(previous_segment_end_point_id_json)
            .map_err(|e| format!("Could not deserialize previous_segment_end_point_id: {e}"))?;
        let segment: kcl_api::SegmentCtor =
            serde_json::from_str(segment_json).map_err(|e| format!("Could not deserialize SegmentCtor: {e}"))?;

        let (mut guard, ctx) = self
            .executor_for_operation(settings, None, ExecutionMode::Mock)
            .await
            .map_err(|error| js_value_from_serde(&error))?;

        let (source_delta, scene_graph_delta) = guard
            .chain_segment(&ctx, version, sketch, previous_segment_end_point_id, segment, label)
            .await
            .map_err(|e: KclErrorWithOutputs| js_value_from_serde(&e))?;
        let checkpoint_id = if create_checkpoint {
            Some(
                guard
                    .create_sketch_checkpoint(&self.cache, scene_graph_delta.exec_outcome.clone())
                    .await
                    .map_err(|e: Error| js_value_from_serde(&e))?,
            )
        } else {
            None
        };
        let result = kcl_lib::front::SketchMutationOutcome {
            source_delta,
            scene_graph_delta,
            checkpoint_id,
        };

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize chain segment result. {TRUE_BUG} Details: {e}"))?)
    }

    #[wasm_bindgen]
    pub async fn restore_sketch_checkpoint(&self, checkpoint_id_json: &str) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        let checkpoint_id: kcl_lib::front::SketchCheckpointId = serde_json::from_str(checkpoint_id_json)
            .map_err(|e| format!("Could not deserialize checkpoint id: {e}"))?;

        let frontend = Arc::clone(&self.frontend);
        let mut guard = frontend.write().await;
        let result = guard
            .restore_sketch_checkpoint(&self.cache, checkpoint_id)
            .await
            .map_err(|e: Error| js_value_from_serde(&e))?;

        Ok(JsValue::from_serde(&result)
            .map_err(|e| format!("Could not serialize sketch checkpoint restore result. {TRUE_BUG} Details: {e}"))?)
    }

    #[wasm_bindgen]
    pub async fn clear_sketch_checkpoints(&self) -> Result<(), JsValue> {
        console_error_panic_hook::set_once();

        let frontend = Arc::clone(&self.frontend);
        let mut guard = frontend.write().await;
        guard.clear_sketch_checkpoints();
        Ok(())
    }
}
