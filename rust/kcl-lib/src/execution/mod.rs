//! The executor for the AST.

use std::collections::BTreeMap;
use std::future::Future;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::sync::atomic::Ordering;

use anyhow::Result;
pub use artifact::ArtifactCommand;
pub(crate) use artifact::EntityCloneInfo;
pub(crate) use artifact::artifact_plane_info;
#[cfg(test)]
pub(crate) use artifact::gdt_definition_for_tests;
pub(crate) use artifact::named_view_artifact;
pub(crate) use artifact::sketch_block_constraint_type;
pub use cache::Cache;
use cache::GlobalState;
use futures::future::BoxFuture;
pub use geometry::*;
pub use id_generator::IdGenerator;
pub(crate) use import::PreImportedGeometry;
use indexmap::IndexMap;
pub use kcl_api::DefaultPlanes;
use kcl_api::Number;
use kcl_api::Object;
use kcl_api::ObjectId;
pub use kcl_api::Operation;
pub use kcl_api::artifact::Artifact;
pub use kcl_api::artifact::ArtifactGraph;
pub use kcl_api::artifact::CapSubType;
pub use kcl_api::artifact::CodeRef;
pub use kcl_api::artifact::GdtAnnotationArtifact;
pub use kcl_api::artifact::SketchBlock;
pub use kcl_api::artifact::SketchBlockConstraint;
#[allow(unused_imports)]
pub use kcl_api::artifact::SketchBlockConstraintType;
pub use kcl_api::artifact::StartSketchOnFace;
pub use kcl_api::artifact::StartSketchOnPlane;
use kcl_api::ast::node_path::NodePath;
pub use kcl_value::KclObjectFields;
pub use kcl_value::KclObjectKind;
pub use kcl_value::KclValue;
pub use kcl_value_view::EdgeCutViewExt;
pub use kcl_value_view::ExtrudeSurfaceViewExt;
pub use kcl_value_view::KclValueView;
pub use kcl_value_view::PathViewExt;
pub use kcl_value_view::SolidViewExt;
use kcmc::ImageFormat;
use kcmc::ModelingCmd;
use kcmc::each_cmd as mcmd;
use kcmc::ok_response::OkModelingCmdResponse;
use kcmc::ok_response::output::TakeSnapshot;
use kcmc::websocket::ModelingSessionData;
use kcmc::websocket::OkWebSocketResponseData;
use kittycad_modeling_cmds::id::ModelingCmdId;
use kittycad_modeling_cmds::{self as kcmc};
pub use memory::EnvironmentRef;
#[cfg(test)]
pub(crate) use memory::MemoryBackendKind;
pub(crate) use modeling::ModelingCmdMeta;
pub use named_views::*;
use serde::Deserialize;
use serde::Serialize;
pub(crate) use sketch_solve::normalize_to_solver_distance_unit;
pub(crate) use sketch_solve::solver_numeric_type;
pub(crate) use solver_arc::SolverArc;
pub(crate) use state::ConstraintKey;
pub(crate) use state::ConstraintState;
pub(crate) use state::ConsumedRegionInfo;
pub(crate) use state::ConsumedRegionOperation;
pub(crate) use state::ConsumedSolidInfo;
pub(crate) use state::ConsumedSolidKey;
pub(crate) use state::ConsumedSolidOperation;
pub use state::DirectTagFilletMeta;
pub use state::DirectTagFilletTagEntry;
pub use state::EdgeRefactorMeta;
pub use state::EdgeRefactorStdlibFn;
pub use state::ExecState;
pub use state::KclVersion;
pub use state::LegacyAngleRefactorMeta;
pub use state::MetaSettings;
pub(crate) use state::ModuleArtifactState;
pub use state::NotYetAdded;
pub(crate) use state::PendingEdgeRefactorMeta;
pub(crate) use state::PendingLegacyAngleRefactorMeta;
pub use state::RefactorMetadata;
pub(crate) use state::TangencyMode;
pub(crate) use state::computed_kcl_version;
pub(crate) use state::declared_kcl_version;

use crate::CompilationIssue;
use crate::ExecError;
use crate::KclErrorWithOutputs;
use crate::NodePathExt;
use crate::SourceRange;
use crate::collections::AhashIndexSet;
use crate::engine::EngineBatchContext;
use crate::engine::GridScaleBehavior;
use crate::engine::engine_manager::EngineManager;
use crate::errors::KclError;
use crate::errors::KclErrorDetails;
use crate::execution::cache::CacheInformation;
use crate::execution::cache::CacheResult;
use crate::execution::cad_op::OperationExt;
use crate::execution::import_graph::Universe;
use crate::execution::import_graph::UniverseMap;
use crate::execution::typed_path::TypedPath;
use crate::front::PointExt;
use crate::front::SegmentExt;
use crate::fs::FileManager;
use crate::fs::FileSystemHandle;
use crate::modules::ModuleExecutionOutcome;
use crate::modules::ModuleId;
use crate::modules::ModulePath;
use crate::modules::ModulePathExt as _;
use crate::modules::ModuleRepr;
use crate::modules::ModuleSource;
use crate::named_views::values as named_views;
use crate::parsing::ast::types::Expr;
use crate::parsing::ast::types::ImportPath;
use crate::parsing::ast::types::NodePathFormat;
use crate::parsing::ast::types::NodeRef;

#[derive(Debug, Clone, Serialize, ts_rs::TS, PartialEq, Default)]
#[ts(export)]
pub struct OperationsByModule {
    pub map: IndexMap<ModuleId, Vec<Operation>>,
}

#[derive(Clone, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct OperationCallbackArgs {
    pub module_id: ModuleId,
    pub operation: Operation,
    pub index: usize,
}

pub trait ExecutionCallbacks: std::fmt::Debug + Send + Sync + 'static {
    fn on_operation(&self, _args: OperationCallbackArgs) {}
}

impl OperationsByModule {
    pub fn count(&self) -> usize {
        self.map.values().map(Vec::len).sum()
    }

    pub fn is_empty(&self) -> bool {
        self.map.values().all(Vec::is_empty)
    }

    pub fn get(&self, module_id: &ModuleId) -> Option<&Vec<Operation>> {
        self.map.get(module_id)
    }

    pub fn values(&self) -> indexmap::map::Values<'_, ModuleId, Vec<Operation>> {
        self.map.values()
    }

    pub fn insert(&mut self, module_id: ModuleId, operations: Vec<Operation>) {
        self.map.insert(module_id, operations);
    }
}

pub(crate) mod annotations;
mod artifact;
#[cfg(test)]
pub(crate) use artifact::mermaid_tests::ArtifactGraphMermaidExt;
mod block;
pub(crate) mod cache;
mod cad_op;
pub(crate) mod exec_ast;
pub mod fn_call;
#[cfg(test)]
mod freedom_analysis_tests;
pub(crate) mod gdt_transforms;
mod geometry;
#[cfg(test)]
mod hide_id_contract_kcl_test_pins;
mod id_generator;
mod import;
mod import_graph;
pub(crate) mod kcl_value;
pub(crate) mod kcl_value_view;
pub(crate) mod machine;
mod memory;
mod modeling;
#[cfg(all(test, not(target_arch = "wasm32")))]
mod named_view_tests;
mod remote;
pub(crate) mod sketch_solve;
mod solver_arc;
mod state;
pub use kcl_api::typed_path;
pub(crate) mod types;

pub(crate) const SKETCH_BLOCK_PARAM_ON: &str = "on";
pub(crate) const SKETCH_OBJECT_META: &str = "meta";
pub(crate) const SKETCH_OBJECT_META_SKETCH: &str = "sketch";

/// Convenience macro for handling [`KclValueControlFlow`] in execution by
/// returning early if it is some kind of early return or stripping off the
/// control flow otherwise. If it's an early return, it's returned as a
/// `Result::Ok`.
macro_rules! control_normal {
    ($control_flow:expr) => {{
        let cf = $control_flow;
        if cf.is_some_return() {
            return Ok(cf);
        } else {
            cf.into_value()
        }
    }};
}
// Expose the macro to other modules.
pub(crate) use control_normal;

/// Convenience macro for handling [`KclValueControlFlow`] in execution by
/// returning early if it is some kind of early return or stripping off the
/// control flow otherwise. If it's an early return, [`EarlyReturn`] is
/// used to return it as a `Result::Err`.
macro_rules! early_return {
    ($control_flow:expr) => {{
        let cf = $control_flow;
        if cf.is_some_return() {
            return Err(EarlyReturn::from(cf));
        } else {
            cf.into_value()
        }
    }};
}
// Expose the macro to other modules.
pub(crate) use early_return;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum ControlFlowKind {
    /// Normal control flow. Continue to the next step.
    #[default]
    Normal,
    /// A `return` statement executed under KCL 3.0: unwind to the nearest
    /// function-call boundary, which absorbs it as the function's result. Never
    /// constructed under older entry points, whose `return` uses
    /// write-and-continue semantics instead; see `bind_return_value`.
    Return,
    /// `exit()` was called: unwind all the way to the program root, bypassing
    /// function-call boundaries.
    Exit,
}

impl ControlFlowKind {
    /// Returns true if this is any kind of early return.
    pub fn is_some_return(&self) -> bool {
        match self {
            ControlFlowKind::Normal => false,
            ControlFlowKind::Return => true,
            ControlFlowKind::Exit => true,
        }
    }
}

#[must_use = "You should always handle the control flow value when it is returned"]
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct KclValueControlFlow {
    /// Use [control_normal] or [Self::into_value] to get the value.
    value: Box<KclValue>,
    pub control: ControlFlowKind,
}

impl KclValue {
    pub(crate) fn normal(self) -> KclValueControlFlow {
        KclValueControlFlow {
            value: Box::new(self),
            control: ControlFlowKind::Normal,
        }
    }

    pub(crate) fn return_(self) -> KclValueControlFlow {
        KclValueControlFlow {
            value: Box::new(self),
            control: ControlFlowKind::Return,
        }
    }

    pub(crate) fn exit(self) -> KclValueControlFlow {
        KclValueControlFlow {
            value: Box::new(self),
            control: ControlFlowKind::Exit,
        }
    }
}

impl KclValueControlFlow {
    /// Returns true if this is any kind of early return.
    pub fn is_some_return(&self) -> bool {
        self.control.is_some_return()
    }

    pub(crate) fn is_return(&self) -> bool {
        matches!(self.control, ControlFlowKind::Return)
    }

    pub(crate) fn is_exit(&self) -> bool {
        matches!(self.control, ControlFlowKind::Exit)
    }

    /// The source ranges of the wrapped value, for error reporting.
    pub(crate) fn source_ranges(&self) -> Vec<SourceRange> {
        let deduplicated = self
            .value
            .metadata()
            .into_iter()
            .map(|m| m.source_range)
            .collect::<AhashIndexSet<_>>();
        deduplicated.into_iter().collect()
    }

    pub(crate) fn into_value(self) -> KclValue {
        *self.value
    }
}

/// A [`KclValueControlFlow`] or an error that needs to be returned early. This
/// is useful for when functions might encounter either control flow or errors
/// that need to bubble up early, but these aren't the primary return values of
/// the function. We can use `EarlyReturn` as the error type in a `Result`.
///
/// Normally, you don't construct this directly. Use the `early_return!` macro.
#[must_use = "You should always handle the control flow value when it is returned"]
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone)]
pub(crate) enum EarlyReturn {
    /// A normal value with control flow.
    Value(KclValueControlFlow),
    /// An error that occurred during execution.
    Error(KclError),
}

impl From<KclValueControlFlow> for EarlyReturn {
    fn from(cf: KclValueControlFlow) -> Self {
        EarlyReturn::Value(cf)
    }
}

impl From<KclError> for EarlyReturn {
    fn from(err: KclError) -> Self {
        EarlyReturn::Error(err)
    }
}

pub(crate) enum StatementKind<'a> {
    Declaration { name: &'a str },
    Expression,
}

#[derive(Debug, Clone, Copy)]
pub enum PreserveMem {
    Normal,
    Always,
}

impl PreserveMem {
    fn normal(self) -> bool {
        match self {
            PreserveMem::Normal => true,
            PreserveMem::Always => false,
        }
    }
}

/// Outcome of executing a program.  This is used in TS.
#[derive(Debug, Clone, Serialize, ts_rs::TS, PartialEq)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ExecOutcome {
    /// Variables in the top-level of the root module. Note that functions will have an invalid env ref.
    pub variables: IndexMap<String, KclValueView>,
    /// Runtime memory retained only for tests that need to verify internal behavior.
    #[cfg(test)]
    #[serde(skip)]
    #[ts(skip)]
    pub(crate) test_program_memory: IndexMap<String, KclValue>,
    /// Operations that have been performed in execution order, grouped by
    /// owning module id, for display in the Feature Tree.
    pub operations: OperationsByModule,
    /// Output artifact graph.
    pub artifact_graph: ArtifactGraph,
    /// Resolved views (default and any named views)
    pub named_views: Option<crate::named_views::ResolvedViewBatch>,
    /// Objects in the scene, created from execution.
    #[serde(skip)]
    pub scene_objects: Vec<Object>,
    /// Map from source range to object ID for lookup of objects by their source
    /// range.
    #[serde(skip)]
    pub source_range_to_object: BTreeMap<SourceRange, ObjectId>,
    #[serde(skip)]
    pub var_solutions: Vec<(SourceRange, Option<NodePath>, Number)>,
    /// Execution-backed metadata used by Z0006 and future auto-refactors.
    pub refactor_metadata: Vec<RefactorMetadata>,
    /// Non-fatal errors and warnings.
    pub issues: Vec<CompilationIssue>,
    /// File Names in module Id array index order
    pub filenames: IndexMap<ModuleId, ModulePath>,
    /// The engine scene generation when this outcome was produced: the number of
    /// runs so far that changed the engine scene. Runs answered from the cache
    /// and mock runs leave it unchanged.
    pub engine_scene_generation: usize,
    /// Source code of each module, for rendering issues against the module
    /// their source range points into. Not serialized to keep the WASM
    /// payload small; native callers (e.g. the Python bindings) read it
    /// directly.
    #[serde(skip)]
    pub source_files: IndexMap<ModuleId, ModuleSource>,
    /// The default planes.
    pub default_planes: Option<DefaultPlanes>,
}

/// Parsing an execution source also owns file-switch and engine-session semantics.
/// The Rust scene generation distinguishes recreated planes with deterministic
/// reused IDs from an unchanged scene observed by another parse.
/// The AST and its version are present together, or absent on parse errors.
#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct ParsedExecutionSource {
    pub program: Option<crate::parsing::ParsedProgram>,
    pub issues: Vec<CompilationIssue>,
    pub default_planes: Option<DefaultPlanes>,
    pub engine_scene_generation: usize,
}

/// Per-segment freedom used by the constraint report. Mirrors
/// [`kcl_api::Freedom`] but adds an `Error` variant for when
/// a point lookup fails.
#[derive(Debug, Clone, Copy, PartialEq)]
enum SegmentFreedom {
    Free,
    Fixed,
    Conflict,
    /// A required point could not be found in the scene graph.
    Error,
}

impl From<kcl_api::Freedom> for SegmentFreedom {
    fn from(f: kcl_api::Freedom) -> Self {
        match f {
            kcl_api::Freedom::Free => Self::Free,
            kcl_api::Freedom::Fixed => Self::Fixed,
            kcl_api::Freedom::Conflict => Self::Conflict,
        }
    }
}

/// Overall constraint status of a sketch.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub enum ConstraintKind {
    FullyConstrained,
    UnderConstrained,
    OverConstrained,
    /// Analysis could not determine constraint status (e.g., a point lookup
    /// failed due to an inconsistent scene graph). Callers decide how to treat
    /// this — as under-constrained, over-constrained, or something else.
    Error,
}

/// Per-sketch summary of constraint freedom analysis.
///
/// A sketch with no countable segments (`total_count == 0`) is reported as
/// [`ConstraintKind::FullyConstrained`]. This is vacuously true — there are
/// no free or conflicting segments. Callers can check `total_count == 0` to
/// distinguish this from a genuinely constrained sketch.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SketchConstraintStatus {
    /// Name of the variable the sketch was assigned to, for example
    /// "sketch001". This is the nearest enclosing declaration at the point the
    /// sketch was created, which is not always the sketch's own name:
    /// - Empty for a sketch written as an expression statement, because there
    ///   is no enclosing declaration.
    /// - The outer variable's name for a sketch passed straight into another
    ///   call, as in `part = extrude(sketch(on = XY) { ... }, length = 10)`.
    /// - The same name for two sketches, when a function body declares the
    ///   sketch and is called more than once.
    ///
    /// This name is accepted by [`ExecOutcome::render_sketch_png_instance`].
    pub name: String,
    /// Zero-based creation order among sketches with this name, independent of
    /// constraint-status grouping. Not stable across edits.
    pub instance_index: usize,
    /// Overall constraint status derived from per-segment freedom.
    pub status: ConstraintKind,
    /// Number of segments that are under-constrained (free to move).
    pub free_count: usize,
    /// Number of segments that are over-constrained (conflicting constraints).
    pub conflict_count: usize,
    /// Total number of segments analyzed.
    pub total_count: usize,
}

/// Grouped report of all sketches by constraint status.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SketchConstraintReport {
    pub fully_constrained: Vec<SketchConstraintStatus>,
    pub under_constrained: Vec<SketchConstraintStatus>,
    pub over_constrained: Vec<SketchConstraintStatus>,
    /// Sketches where analysis encountered an error (e.g., a point lookup
    /// failed). Callers decide how to treat these.
    pub errors: Vec<SketchConstraintStatus>,
}

/// Compute the constraint status for a single sketch object.
///
/// Returns `None` if `sketch_obj` is not a sketch.
///
/// Note: a sketch with no countable segments (`total_count == 0`) is reported
/// as [`ConstraintKind::FullyConstrained`]. This is vacuously true — there are
/// no free or conflicting segments. Callers can check `total_count == 0` to
/// distinguish this from a genuinely constrained sketch.
pub(crate) fn sketch_constraint_status_for_sketch(
    scene_objects: &[Object],
    sketch_obj: &Object,
) -> Option<SketchConstraintStatus> {
    use kcl_api::ObjectKind;
    use kcl_api::Segment;

    let ObjectKind::Sketch(sketch) = &sketch_obj.kind else {
        return None;
    };

    // Closure to look up a point's freedom by ObjectId.
    let lookup = |id: ObjectId| -> Option<kcl_api::Freedom> {
        let obj = scene_objects.get(id.0)?;
        if let ObjectKind::Segment {
            segment: Segment::Point(p),
        } = &obj.kind
        {
            Some(p.freedom())
        } else {
            None
        }
    };

    let mut free_count: usize = 0;
    let mut conflict_count: usize = 0;
    let mut error_count: usize = 0;
    let mut total_count: usize = 0;

    for &seg_id in &sketch.segments {
        let Some(seg_obj) = scene_objects.get(seg_id.0) else {
            continue;
        };
        let ObjectKind::Segment { segment } = &seg_obj.kind else {
            continue;
        };
        // Skip owned points — their freedom is already captured by
        // the parent geometry (Line/Arc/Circle) that looks them up.
        if let Segment::Point(p) = segment
            && p.owner.is_some()
        {
            continue;
        }
        let freedom = segment
            .freedom(lookup)
            .map(SegmentFreedom::from)
            .unwrap_or(SegmentFreedom::Error);
        total_count += 1;
        match freedom {
            SegmentFreedom::Free => free_count += 1,
            SegmentFreedom::Conflict => conflict_count += 1,
            SegmentFreedom::Error => error_count += 1,
            SegmentFreedom::Fixed => {}
        }
    }

    let status = if error_count > 0 {
        ConstraintKind::Error
    } else if conflict_count > 0 {
        ConstraintKind::OverConstrained
    } else if free_count > 0 {
        ConstraintKind::UnderConstrained
    } else {
        ConstraintKind::FullyConstrained
    };

    Some(SketchConstraintStatus {
        name: sketch_obj.label.clone(),
        instance_index: 0,
        status,
        free_count,
        conflict_count,
        total_count,
    })
}

pub(crate) fn sketch_constraint_report_from_scene_objects(scene_objects: &[Object]) -> SketchConstraintReport {
    let mut fully_constrained = Vec::new();
    let mut under_constrained = Vec::new();
    let mut over_constrained = Vec::new();
    let mut errors = Vec::new();
    let mut instance_counts = std::collections::HashMap::new();
    for obj in scene_objects {
        let Some(mut entry) = sketch_constraint_status_for_sketch(scene_objects, obj) else {
            continue;
        };
        let count = instance_counts.entry(entry.name.clone()).or_insert(0);
        entry.instance_index = *count;
        *count += 1;
        match entry.status {
            ConstraintKind::FullyConstrained => fully_constrained.push(entry),
            ConstraintKind::UnderConstrained => under_constrained.push(entry),
            ConstraintKind::OverConstrained => over_constrained.push(entry),
            ConstraintKind::Error => errors.push(entry),
        }
    }

    SketchConstraintReport {
        fully_constrained,
        under_constrained,
        over_constrained,
        errors,
    }
}

impl ExecOutcome {
    pub fn scene_object_by_id(&self, id: ObjectId) -> Option<&Object> {
        debug_assert!(
            id.0 < self.scene_objects.len(),
            "Requested object ID {} but only have {} objects",
            id.0,
            self.scene_objects.len()
        );
        self.scene_objects.get(id.0)
    }

    /// Returns non-fatal errors. Warnings are not included.
    pub fn errors(&self) -> impl Iterator<Item = &CompilationIssue> {
        self.issues.iter().filter(|error| error.is_err())
    }

    /// Analyze all sketches in the execution result and group them by
    /// constraint status (fully, under, or over constrained).
    ///
    /// Each segment in a sketch computes its own freedom by looking up the
    /// freedom of its constituent points. Owned points (belonging to a
    /// Line/Arc/Circle) are skipped to avoid double-counting.
    pub fn sketch_constraint_report(&self) -> SketchConstraintReport {
        sketch_constraint_report_from_scene_objects(&self.scene_objects)
    }

    /// Render one sketch from this execution result as a PNG, colored by
    /// solver freedom.
    pub fn render_sketch_png(
        &self,
        sketch_name: &str,
    ) -> std::result::Result<Vec<u8>, crate::tooling::sketch_visualizer::SketchVisualizationError> {
        self.render_sketch_png_instance(sketch_name, None)
    }

    /// Render a named sketch using an optional instance index from its report.
    /// Without an index, the name must be unique.
    pub fn render_sketch_png_instance(
        &self,
        sketch_name: &str,
        instance_index: Option<usize>,
    ) -> std::result::Result<Vec<u8>, crate::tooling::sketch_visualizer::SketchVisualizationError> {
        render_sketch_png_from_scene_objects(&self.scene_objects, sketch_name, instance_index)
    }
}

pub(crate) fn render_sketch_png_from_scene_objects(
    scene_objects: &[kcl_api::Object],
    sketch_name: &str,
    instance_index: Option<usize>,
) -> std::result::Result<Vec<u8>, crate::tooling::sketch_visualizer::SketchVisualizationError> {
    use kcl_api::ObjectKind;

    use crate::tooling::sketch_visualizer::SketchVisualizationError;

    let sketches_matching_name = scene_objects
        .iter()
        .filter_map(|object| match &object.kind {
            ObjectKind::Sketch(sketch) if object.label == sketch_name => Some(sketch),
            _ => None,
        })
        .collect::<Vec<_>>();

    // Select the correct sketch, from all sketches matching the name.
    let sketch = match (sketches_matching_name.as_slice(), instance_index) {
        // No sketches matched the name.
        ([], _) => {
            return Err(SketchVisualizationError::SketchNotFound {
                name: sketch_name.to_owned(),
            });
        }
        // At least one sketch matched the name, and the user gave an index.
        (_nonempty, Some(index)) => {
            *sketches_matching_name
                .get(index)
                .ok_or_else(|| SketchVisualizationError::InstanceNotFound {
                    name: sketch_name.to_owned(),
                    index,
                    count: sketches_matching_name.len(),
                })?
        }
        // Exactly one sketch matched the name, the user didn't need any
        // index because there is no ambiguity about which sketch.
        ([sketch], None) => *sketch,

        // More than one sketch matched the name, but there's no index
        // to disambiguate.
        (_nonempty, None) => {
            return Err(SketchVisualizationError::AmbiguousSketchName {
                name: sketch_name.to_owned(),
                count: sketches_matching_name.len(),
            });
        }
    };

    // Now that we've selected the right sketch, visualize it.
    crate::tooling::sketch_visualizer::render_sketch_png(scene_objects, sketch)
}

/// Configuration for mock execution.
#[derive(Debug, Clone, PartialEq)]
pub struct MockConfig {
    pub use_prev_memory: bool,
    /// The `ObjectId` of the sketch block to execute for sketch mode. Only the
    /// specified sketch block will be executed. All other code is ignored.
    pub sketch_block_id: Option<ObjectId>,
    /// True to do more costly analysis of whether the sketch block segments are
    /// under-constrained.
    pub freedom_analysis: bool,
    /// The segments that were edited that triggered this execution.
    pub segment_ids_edited: AhashIndexSet<ObjectId>,
    /// Segment-body drag anchors that temporarily pull a point on a segment toward the cursor.
    pub drag_anchors: Vec<SegmentDragAnchor>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize, ts_rs::TS)]
#[ts(export, export_to = "FrontendApi.ts")]
#[serde(rename_all = "camelCase")]
pub struct SegmentDragAnchor {
    pub segment_id: ObjectId,
    pub target: kcl_api::Point2d<Number>,
}

impl Default for MockConfig {
    fn default() -> Self {
        Self {
            // By default, use previous memory. This is usually what you want.
            use_prev_memory: true,
            sketch_block_id: None,
            freedom_analysis: true,
            segment_ids_edited: AhashIndexSet::default(),
            drag_anchors: Vec::new(),
        }
    }
}

impl MockConfig {
    /// Create a new mock config for sketch mode.
    pub fn new_sketch_mode(sketch_block_id: ObjectId) -> Self {
        Self {
            sketch_block_id: Some(sketch_block_id),
            ..Default::default()
        }
    }

    #[must_use]
    pub(crate) fn no_freedom_analysis(mut self) -> Self {
        self.freedom_analysis = false;
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type", rename_all = "camelCase")]
pub struct TagIdentifier {
    pub value: String,
    // Multi-version representation of info about the tag. Kept ordered. The usize is the epoch at which the info
    // was written.
    #[serde(skip)]
    pub info: Vec<(usize, TagEngineInfo)>,
    #[serde(skip)]
    pub meta: Vec<Metadata>,
}

impl TagIdentifier {
    /// Get the tag info for this tag at a specified epoch.
    pub fn get_info(&self, at_epoch: usize) -> Option<&TagEngineInfo> {
        for (e, info) in self.info.iter().rev() {
            if *e <= at_epoch {
                return Some(info);
            }
        }

        None
    }

    /// Get the most recent tag info for this tag.
    pub fn get_cur_info(&self) -> Option<&TagEngineInfo> {
        self.info.last().map(|i| &i.1)
    }

    /// Get all tag info entries at the most recent epoch.
    /// For region-mapped tags, this returns multiple entries (one per region segment).
    pub fn get_all_cur_info(&self) -> Vec<&TagEngineInfo> {
        let Some(cur_epoch) = self.info.last().map(|(e, _)| *e) else {
            return vec![];
        };
        self.info
            .iter()
            .rev()
            .take_while(|(e, _)| *e == cur_epoch)
            .map(|(_, info)| info)
            .collect()
    }

    /// Add info from a different instance of this tag.
    pub fn merge_info(&mut self, other: &TagIdentifier) {
        assert_eq!(&self.value, &other.value);
        for (oe, ot) in &other.info {
            if let Some((e, t)) = self.info.last_mut() {
                // If there is newer info, then skip this iteration.
                if *e > *oe {
                    continue;
                }
                // If we're in the same epoch, then overwrite.
                if e == oe {
                    *t = ot.clone();
                    continue;
                }
            }
            self.info.push((*oe, ot.clone()));
        }
    }

    pub fn geometry(&self) -> Option<Geometry> {
        self.get_cur_info().map(|info| info.geometry.clone())
    }

    pub(crate) fn is_body_created_tag(&self) -> bool {
        self.get_cur_info().is_some_and(|info| {
            matches!(&info.geometry, Geometry::Solid(_)) && info.path.is_none() && info.surface.is_some()
        })
    }
}

impl Eq for TagIdentifier {}

impl std::fmt::Display for TagIdentifier {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.value)
    }
}

impl std::str::FromStr for TagIdentifier {
    type Err = KclError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Ok(Self {
            value: s.to_string(),
            info: Vec::new(),
            meta: Default::default(),
        })
    }
}

impl Ord for TagIdentifier {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.value.cmp(&other.value)
    }
}

impl PartialOrd for TagIdentifier {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

impl std::hash::Hash for TagIdentifier {
    fn hash<H: std::hash::Hasher>(&self, state: &mut H) {
        self.value.hash(state);
    }
}

/// Engine information for a tag.
#[derive(Debug, Clone, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type", rename_all = "camelCase")]
pub struct TagEngineInfo {
    /// The id of the tagged object.
    pub id: uuid::Uuid,
    /// The geometry the tag is on.
    pub geometry: Geometry,
    /// The path the tag is on.
    pub path: Option<Path>,
    /// The surface information for the tag.
    pub surface: Option<ExtrudeSurface>,
}

#[derive(Debug, Copy, Clone, Deserialize, Serialize, PartialEq)]
pub enum BodyType {
    Root,
    Block,
}

/// Metadata.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS, Eq, Copy)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Metadata {
    /// The source range.
    pub source_range: SourceRange,
}

impl From<Metadata> for Vec<SourceRange> {
    fn from(meta: Metadata) -> Self {
        vec![meta.source_range]
    }
}

impl From<&Metadata> for SourceRange {
    fn from(meta: &Metadata) -> Self {
        meta.source_range
    }
}

impl From<SourceRange> for Metadata {
    fn from(source_range: SourceRange) -> Self {
        Self { source_range }
    }
}

impl<T> From<NodeRef<'_, T>> for Metadata {
    fn from(node: NodeRef<'_, T>) -> Self {
        Self {
            source_range: SourceRange::new(node.start, node.end, node.module_id),
        }
    }
}

impl From<&Expr> for Metadata {
    fn from(expr: &Expr) -> Self {
        Self {
            source_range: SourceRange::from(expr),
        }
    }
}

impl Metadata {
    pub fn to_source_ref(meta: &[Metadata], node_path: Option<NodePath>) -> kcl_api::SourceRef {
        if meta.len() == 1 {
            let meta = &meta[0];
            return kcl_api::SourceRef::Simple {
                range: meta.source_range,
                node_path,
            };
        }
        kcl_api::SourceRef::BackTrace {
            ranges: meta.iter().map(|m| (m.source_range, node_path.clone())).collect(),
        }
    }
}

/// The type of ExecutorContext being used
#[derive(PartialEq, Debug, Default, Clone)]
pub enum ContextType {
    /// Live engine connection
    #[default]
    Live,

    /// Completely mocked connection
    /// Mock mode is only for the Design Studio when they just want to mock engine calls and not
    /// actually make them.
    Mock,

    /// Handled by some other interpreter/conversion system
    MockCustomForwarded,
}

/// The executor context.
/// Cloning will return another handle to the same engine connection/session,
/// as this uses `Arc` under the hood.
#[derive(Clone)]
pub struct ExecutorContext {
    pub engine: Arc<EngineManager>,
    /// Shared session cache, also used by associated mock execution.
    pub cache: Cache,
    pub engine_batch: EngineBatchContext,
    pub fs: FileSystemHandle,
    pub settings: ExecutorSettings,
    pub context_type: ContextType,
    pub execution_callbacks: Option<Arc<dyn ExecutionCallbacks>>,
    node_path_format: NodePathFormat,
    /// Call-depth limit for the machine executor's runaway-recursion guard.
    /// Crate-internal policy, not user configuration.
    pub(crate) machine_call_depth_limit: usize,
    /// If true, send BeginExecution and EndExecution before/after executing
    /// KCL. This might need to be false if the engine server is disabling
    /// rendering because it's in a headless context.
    pub configure_engine_render: bool,
    /// If the last execution needed order-independent transparency (OIT).
    /// In a CPU-only engine, this to see if you should enable OIT in the engine.
    /// In a GPU-enabled engine, this is done for you by the KCL runtime during the `appearance` function.
    pub(crate) needs_oit: Arc<AtomicBool>,
}

impl std::fmt::Debug for ExecutorContext {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ExecutorContext")
            .field("engine", &self.engine)
            .field("engine_batch", &self.engine_batch)
            .field("settings", &self.settings)
            .field("context_type", &self.context_type)
            .field("needs_oit", &self.needs_oit)
            .field("execution_callbacks", &self.execution_callbacks)
            .field("machine_call_depth_limit", &self.machine_call_depth_limit)
            .finish()
    }
}

/// The executor settings.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
pub struct ExecutorSettings {
    /// Highlight edges of 3D objects?
    pub highlight_edges: bool,
    /// Whether or not Screen Space Ambient Occlusion (SSAO) is enabled.
    pub enable_ssao: bool,
    /// Show grid?
    pub show_grid: bool,
    /// Should engine store this for replay?
    /// If so, under what name?
    pub replay: Option<String>,
    /// The directory of the current project.  This is used for resolving import
    /// paths.  If None is given, the current working directory is used.
    pub project_directory: Option<TypedPath>,
    /// This is the path to the current file being executed.
    /// We use this for preventing cyclic imports.
    pub current_file: Option<TypedPath>,
    /// Whether or not to automatically scale the grid when user zooms.
    pub fixed_size_grid: bool,
    /// Skip sending the engine messages that are only needed to build the
    /// artifact graph. When this is true, the artifact graph will be
    /// incomplete. So you should only use this option if you know you don't
    /// need the artifact graph or anything that depends on it. In that case,
    /// skipping these commands can make execution slightly faster.
    #[serde(default, skip_serializing_if = "is_false")]
    pub skip_artifact_graph: bool,
    /// If Some(N), sends a heartbeat to keep the WebSocket active, every N seconds.
    /// If None, no heartbeats will be sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub heartbeats: Option<u64>,
    /// If given, sets the default backface colour.
    /// If not, defaults to whatever the engine's default is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_backface_color: Option<String>,
    /// If given, sets a custom engine pool.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pool: Option<String>,
    /// If given, sets the Engine video width in pixels.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub video_res_width: Option<u32>,
    /// If given, sets the Engine video height in pixels.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub video_res_height: Option<u32>,
    /// asks the engine for geometry only mode - no video stream
    pub geometry_only: bool,
}

fn is_false(b: &bool) -> bool {
    !*b
}

impl Default for ExecutorSettings {
    fn default() -> Self {
        Self {
            highlight_edges: true,
            enable_ssao: false,
            show_grid: false,
            replay: None,
            project_directory: None,
            current_file: None,
            fixed_size_grid: true,
            skip_artifact_graph: false,
            heartbeats: None,
            default_backface_color: None,
            pool: None,
            video_res_width: None,
            video_res_height: None,
            geometry_only: false,
        }
    }
}

impl From<crate::settings::types::Configuration> for ExecutorSettings {
    fn from(config: crate::settings::types::Configuration) -> Self {
        Self::from(config.settings)
    }
}

impl From<crate::settings::types::Settings> for ExecutorSettings {
    fn from(settings: crate::settings::types::Settings) -> Self {
        let modeling_settings = settings.modeling.unwrap_or_default();
        Self {
            highlight_edges: modeling_settings.highlight_edges.unwrap_or_default().into(),
            enable_ssao: modeling_settings.enable_ssao.unwrap_or_default().into(),
            show_grid: modeling_settings.show_scale_grid.unwrap_or_default(),
            replay: None,
            project_directory: None,
            current_file: None,
            fixed_size_grid: modeling_settings.fixed_size_grid.unwrap_or_default().0,
            skip_artifact_graph: false,
            heartbeats: None,
            default_backface_color: modeling_settings.backface_color.map(|color| color.0),
            pool: None,
            video_res_width: None,
            video_res_height: None,
            geometry_only: false,
        }
    }
}

impl From<crate::settings::types::project::ProjectConfiguration> for ExecutorSettings {
    fn from(config: crate::settings::types::project::ProjectConfiguration) -> Self {
        Self::from(config.settings.modeling)
    }
}

impl From<crate::settings::types::ModelingSettings> for ExecutorSettings {
    fn from(modeling: crate::settings::types::ModelingSettings) -> Self {
        Self {
            highlight_edges: modeling.highlight_edges.unwrap_or_default().into(),
            enable_ssao: modeling.enable_ssao.unwrap_or_default().into(),
            show_grid: modeling.show_scale_grid.unwrap_or_default(),
            replay: None,
            project_directory: None,
            current_file: None,
            fixed_size_grid: true,
            skip_artifact_graph: false,
            heartbeats: None,
            default_backface_color: modeling.backface_color.map(|color| color.0),
            pool: None,
            video_res_width: None,
            video_res_height: None,
            geometry_only: false,
        }
    }
}

impl From<crate::settings::types::project::ProjectModelingSettings> for ExecutorSettings {
    fn from(modeling: crate::settings::types::project::ProjectModelingSettings) -> Self {
        Self {
            highlight_edges: modeling.highlight_edges.into(),
            enable_ssao: modeling.enable_ssao.into(),
            show_grid: Default::default(),
            replay: None,
            project_directory: None,
            current_file: None,
            fixed_size_grid: true,
            skip_artifact_graph: false,
            heartbeats: None,
            default_backface_color: None,
            pool: None,
            video_res_width: None,
            video_res_height: None,
            geometry_only: false,
        }
    }
}

impl ExecutorSettings {
    /// Add the current file path to the executor settings.
    pub fn with_current_file(&mut self, current_file: TypedPath) {
        // We want the parent directory of the file.
        if current_file.extension() == Some("kcl") {
            self.current_file = Some(current_file.clone());
            // Get the parent directory.
            if let Some(parent) = current_file.parent() {
                self.project_directory = Some(parent);
            } else {
                self.project_directory = Some(TypedPath::from(""));
            }
        } else {
            self.project_directory = Some(current_file);
        }
    }
}

/// Either reuse a complete outcome or pass owned state into execution.
/// Keep the execution state boxed when transferring it between phases.
enum PreparedCachedExecution {
    Cached(Box<ExecOutcome>),
    Execute(Box<CachedExecution>),
}

enum CachedExecutionPlan {
    Reuse {
        state: Box<GlobalState>,
        reapply_settings: bool,
    },
    Execute(Box<PlannedCachedExecution>),
}

struct PlannedCachedExecution {
    program: crate::Program,
    cached_state: Option<GlobalState>,
    clear_scene: bool,
    reapply_settings: bool,
    import_check_info: Option<(Universe, UniverseMap, ExecState)>,
}

struct CachedExecution {
    program: crate::Program,
    exec_state: Box<ExecState>,
    universe_info: Option<(Universe, UniverseMap)>,
    preserve_mem: PreserveMem,
    scene_settings_application: SceneSettingsApplication,
}

#[derive(Clone, Copy)]
enum SceneSettingsApplication {
    Required,
    AlreadyApplied,
}

type ImportedModuleResult = (ModuleId, Result<ModuleRepr, KclError>);

#[cfg_attr(not(target_arch = "wasm32"), bon::bon)]
impl ExecutorContext {
    /// Use an existing cache for another handle to the same session, or for
    /// associated mock execution. Independent sessions must use independent caches.
    pub fn with_cache(mut self, cache: Cache) -> Self {
        self.cache = cache;
        self
    }

    /// Create a live executor with the legacy sketch paths used by
    /// `ExecKclProject`. The engine calls this constructor directly. Released
    /// CLI and Python clients deserialize the entire response, including paths
    /// in partial results on error.
    pub fn new_with_engine_and_fs(
        engine: Arc<EngineManager>,
        fs: FileSystemHandle,
        settings: ExecutorSettings,
    ) -> Self {
        let mut ctxt = Self::new_with_indexed_result_paths(engine, fs, settings);

        // Use the sketch paths that older `ExecKclProject` clients can decode.
        //
        // Released Python and CLI clients decode the entire response. An
        // unknown path step can make the response unreadable even when
        // execution succeeds. The server opts in per request because local
        // executors also use the `engine` Cargo feature.
        //
        // Retire this mode once all supported remote clients can decode and
        // traverse indexed sketch paths.
        ctxt.node_path_format = NodePathFormat::LegacySketch;

        ctxt
    }

    /// Create a live executor whose result paths index the caller's parsed AST.
    ///
    /// IMPORTANT: This should not be used for server-side responses since old
    /// clients will fail to deserialize new enum variants.
    pub fn new_with_indexed_result_paths(
        engine: Arc<EngineManager>,
        fs: FileSystemHandle,
        settings: ExecutorSettings,
    ) -> Self {
        ExecutorContext {
            engine,
            cache: Cache::default(),
            engine_batch: EngineBatchContext::default(),
            fs,
            settings,
            context_type: ContextType::Live,
            execution_callbacks: Default::default(),
            node_path_format: NodePathFormat::Current,
            machine_call_depth_limit: machine::DEFAULT_MACHINE_CALL_DEPTH_LIMIT,
            configure_engine_render: true,
            needs_oit: Default::default(),
        }
    }

    fn clone_with_fresh_execution_batch(&self) -> Self {
        Self {
            engine: self.engine.clone(),
            cache: self.cache.clone(),
            engine_batch: self.engine_batch.fresh(),
            fs: self.fs.clone(),
            settings: self.settings.clone(),
            context_type: self.context_type.clone(),
            execution_callbacks: self.execution_callbacks.clone(),
            node_path_format: self.node_path_format,
            machine_call_depth_limit: self.machine_call_depth_limit,
            configure_engine_render: true,
            needs_oit: self.needs_oit.clone(),
        }
    }

    /// Create a new live executor context from an engine using the local file manager.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn new_with_engine(engine: Arc<EngineManager>, settings: ExecutorSettings) -> Self {
        Self::new_with_indexed_result_paths(engine, crate::fs::new_file_system_handle(FileManager::new()), settings)
    }

    /// Toggle on engine graphics.
    /// Make sure to disable them again when you're done.
    pub async fn enable_engine_graphics(&self, exec_state: &mut ExecState) -> Result<()> {
        let source_range = Default::default();
        self.engine
            .send_modeling_cmd(
                &self.engine_batch,
                exec_state.next_uuid(),
                source_range,
                &ModelingCmd::ToggleGraphics(kcmc::ToggleGraphics::enabled(true)),
            )
            .await
            .map(|_| ())?;

        if self.needs_oit.load(Ordering::Relaxed) {
            self.engine
                .send_modeling_cmd(
                    &self.engine_batch,
                    exec_state.next_uuid(),
                    source_range,
                    &ModelingCmd::from(mcmd::SetOrderIndependentTransparency::builder().enabled(true).build()),
                )
                .await?;
        }

        Ok(())
    }

    pub async fn enable_engine_graphics_settings(&self, exec_state: &mut ExecState) -> Result<()> {
        let source_range = Default::default();
        let grid_scale_unit = if self.settings.fixed_size_grid {
            GridScaleBehavior::Fixed(Some(exec_state.length_unit()))
        } else {
            GridScaleBehavior::ScaleWithZoom
        };
        self.engine
            .apply_graphics_settings(
                &self.engine_batch,
                &self.settings,
                source_range,
                exec_state.id_generator(),
                grid_scale_unit,
            )
            .await?;
        Ok(())
    }

    pub async fn disable_engine_graphics(&self, exec_state: &mut ExecState) -> Result<()> {
        let source_range = Default::default();
        self.engine
            .send_modeling_cmd(
                &self.engine_batch,
                exec_state.next_uuid(),
                source_range,
                &ModelingCmd::ToggleGraphics(kcmc::ToggleGraphics::enabled(false)),
            )
            .await
            .map(|_| ())?;
        Ok(())
    }

    /// Open an engine session for the entrypoint's resolved `Program::language_version()`.
    /// The version is fixed for the lifetime of this connection.
    #[cfg(not(target_arch = "wasm32"))]
    pub async fn new(client: &kittycad::Client, settings: ExecutorSettings, kcl_version: KclVersion) -> Result<Self> {
        let pr = std::env::var("ZOO_ENGINE_PR").ok().and_then(|s| s.parse().ok());
        let (ws, headers) = client
            .modeling()
            .commands_ws(kittycad::modeling::CommandsWsParams {
                api_call_id: None,
                fps: None,
                order_independent_transparency: None,
                post_effect: if settings.enable_ssao {
                    Some(kittycad::types::PostEffectType::Ssao)
                } else {
                    None
                },
                replay: settings.replay.clone(),
                show_grid: if settings.show_grid { Some(true) } else { None },
                pool: settings.pool.clone(),
                geometry_only: Some(settings.geometry_only),
                pr,
                unlocked_framerate: None,
                webrtc: Some(false),
                video_res_width: settings.video_res_width,
                video_res_height: settings.video_res_height,
                kcl_version: Some(match kcl_version {
                    KclVersion::V1 => kittycad::types::KclVersion::One0,
                    KclVersion::V2 => kittycad::types::KclVersion::Two0,
                    KclVersion::V3Preview => kittycad::types::KclVersion::Three0Preview,
                    KclVersion::V3 => kittycad::types::KclVersion::Three0,
                    KclVersion::V4Preview => kittycad::types::KclVersion::Four0Preview,
                }),
            })
            .await?;

        let request_id = headers
            .get("x-request-id")
            .and_then(|id| id.to_str().ok())
            .map(str::to_owned);
        let engine_conn =
            EngineManager::new_websocket_transport_with_request_id(ws, settings.heartbeats, request_id).await;
        let engine = Arc::new(engine_conn);

        Ok(Self::new_with_engine(engine, settings))
    }

    #[cfg(target_arch = "wasm32")]
    pub fn new(engine: Arc<EngineManager>, fs: FileSystemHandle, settings: ExecutorSettings) -> Self {
        Self::new_with_indexed_result_paths(engine, fs, settings)
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub async fn new_mock(settings: Option<ExecutorSettings>) -> Self {
        ExecutorContext {
            engine: Arc::new(EngineManager::new_mock()),
            cache: Cache::default(),
            engine_batch: EngineBatchContext::default(),
            fs: crate::fs::new_file_system_handle(FileManager::new()),
            settings: settings.unwrap_or_default(),
            context_type: ContextType::Mock,
            execution_callbacks: Default::default(),
            node_path_format: Default::default(),
            machine_call_depth_limit: machine::DEFAULT_MACHINE_CALL_DEPTH_LIMIT,
            configure_engine_render: true,
            needs_oit: Default::default(),
        }
    }

    #[cfg(target_arch = "wasm32")]
    pub fn new_mock(engine: Arc<EngineManager>, fs: FileSystemHandle, settings: ExecutorSettings) -> Self {
        ExecutorContext {
            engine,
            cache: Cache::default(),
            engine_batch: EngineBatchContext::default(),
            fs,
            settings,
            context_type: ContextType::Mock,
            execution_callbacks: Default::default(),
            node_path_format: Default::default(),
            machine_call_depth_limit: machine::DEFAULT_MACHINE_CALL_DEPTH_LIMIT,
            configure_engine_render: true,
            needs_oit: Default::default(),
        }
    }

    /// Create a new mock executor context for WASM LSP servers.
    /// This is a convenience function that creates a mock engine and FileManager from a FileSystemManager.
    #[cfg(target_arch = "wasm32")]
    pub fn new_mock_for_lsp(
        fs_manager: crate::fs::wasm::FileSystemManager,
        settings: ExecutorSettings,
    ) -> Result<Self, String> {
        let fs = crate::fs::new_file_system_handle(FileManager::new(fs_manager));

        Ok(ExecutorContext {
            engine: Arc::new(EngineManager::new_mock()),
            cache: Cache::default(),
            engine_batch: EngineBatchContext::default(),
            fs,
            settings,
            context_type: ContextType::Mock,
            execution_callbacks: Default::default(),
            node_path_format: Default::default(),
            machine_call_depth_limit: machine::DEFAULT_MACHINE_CALL_DEPTH_LIMIT,
            configure_engine_render: true,
            needs_oit: Default::default(),
        })
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub fn new_forwarded_mock(engine: Arc<EngineManager>) -> Self {
        ExecutorContext {
            engine,
            cache: Cache::default(),
            engine_batch: EngineBatchContext::default(),
            fs: crate::fs::new_file_system_handle(FileManager::new()),
            settings: Default::default(),
            context_type: ContextType::MockCustomForwarded,
            execution_callbacks: Default::default(),
            node_path_format: Default::default(),
            machine_call_depth_limit: machine::DEFAULT_MACHINE_CALL_DEPTH_LIMIT,
            configure_engine_render: true,
            needs_oit: Default::default(),
        }
    }

    /// Create a new default executor context.
    /// With a kittycad client.
    /// This allows for passing in `ZOO_API_TOKEN` and `ZOO_HOST` as environment
    /// variables.
    /// But also allows for passing in a token and engine address directly.
    #[cfg(not(target_arch = "wasm32"))]
    pub async fn new_with_client(
        settings: ExecutorSettings,
        token: Option<String>,
        engine_addr: Option<String>,
        kcl_version: KclVersion,
    ) -> Result<Self> {
        Self::builder()
            .settings(settings)
            .maybe_token(token)
            .maybe_engine_addr(engine_addr)
            .kcl_version(kcl_version)
            .build()
            .await
    }

    /// Build a native executor with optional client credentials and HTTP/WebSocket headers.
    /// Resolve `kcl_version` from the entrypoint with `Program::language_version()`.
    #[cfg(not(target_arch = "wasm32"))]
    #[builder(finish_fn = build, builder_type = ExecutorContextBuilder)]
    pub async fn builder(
        settings: ExecutorSettings,
        token: Option<String>,
        engine_addr: Option<String>,
        kcl_version: KclVersion,
        headers: Option<BTreeMap<String, String>>,
    ) -> Result<Self> {
        // Create the client.
        let client = crate::engine::zoo_client()
            .maybe_token(token)
            .maybe_engine_addr(engine_addr)
            .maybe_headers(headers)
            .build()?;

        let ctx = Self::new(&client, settings, kcl_version).await?;
        Ok(ctx)
    }

    /// Create a new default executor context.
    /// With a kittycad client.
    /// This allows for passing in `ZOO_API_TOKEN` and `ZOO_HOST` as environment
    /// variables.
    /// But also allows for passing in a token and engine address directly.
    #[cfg(not(target_arch = "wasm32"))]
    pub async fn new_with_version(kcl_version: KclVersion) -> Result<Self> {
        Self::new_with_client(Default::default(), None, None, kcl_version).await
    }

    /// Create a new default executor context.
    /// With the default kittycad client and the default (unannotated) KCL version.
    /// For a versioned entrypoint, use `new_with_client` or `new_with_version`
    /// with `Program::language_version()`.
    /// This allows for passing in `ZOO_API_TOKEN` and `ZOO_HOST` as environment
    /// variables.
    #[cfg_attr(not(test), deprecated(note = "use fn new_with_version() instead"))]
    #[cfg(not(target_arch = "wasm32"))]
    pub async fn new_with_default_client() -> Result<Self> {
        Self::new_with_client(Default::default(), None, None, KclVersion::default()).await
    }

    /// Create a geometry-only executor context with the default client.
    #[cfg(not(target_arch = "wasm32"))]
    pub async fn new_geometry_only_with_default_client() -> Result<Self> {
        Self::new_geometry_only_with_version(KclVersion::default()).await
    }

    /// Create a geometry-only executor context for the entrypoint's KCL version.
    #[cfg(not(target_arch = "wasm32"))]
    pub async fn new_geometry_only_with_version(kcl_version: KclVersion) -> Result<Self> {
        Self::new_with_client(
            ExecutorSettings {
                geometry_only: true,
                ..Default::default()
            },
            None,
            None,
            kcl_version,
        )
        .await
    }

    /// For executing unit tests.
    #[cfg(not(target_arch = "wasm32"))]
    pub async fn new_for_unit_test(engine_addr: Option<String>, kcl_version: KclVersion) -> Result<Self> {
        let ctx = ExecutorContext::new_with_client(
            ExecutorSettings {
                highlight_edges: true,
                enable_ssao: false,
                show_grid: false,
                replay: None,
                project_directory: None,
                current_file: None,
                fixed_size_grid: false,
                skip_artifact_graph: false,
                heartbeats: None,
                default_backface_color: None,
                pool: None,
                video_res_width: None,
                video_res_height: None,
                geometry_only: false,
            },
            None,
            engine_addr,
            kcl_version,
        )
        .await?;
        Ok(ctx)
    }

    pub fn is_mock(&self) -> bool {
        self.context_type == ContextType::Mock || self.context_type == ContextType::MockCustomForwarded
    }

    /// Returns true if we should not send engine commands for any reason.
    pub async fn no_engine_commands(&self) -> bool {
        self.is_mock()
    }

    pub async fn send_clear_scene(
        &self,
        kcl_version: Option<KclVersion>,
        exec_state: &mut ExecState,
        source_range: crate::execution::SourceRange,
    ) -> Result<(), KclError> {
        // Ensure artifacts are cleared so that we don't accumulate them across
        // runs.
        exec_state.mod_local.artifacts.clear();
        exec_state.global.root_module_artifacts.clear();
        exec_state.global.artifacts.clear();

        self.engine
            .clear_scene(
                &self.engine_batch,
                &mut exec_state.mod_local.id_generator,
                source_range,
                kcl_version,
                self.settings.geometry_only,
            )
            .await?;
        self.needs_oit.store(false, Ordering::Relaxed);
        // OIT requires a graphical context with SSAO enabled.
        if !self.settings.geometry_only && self.settings.enable_ssao {
            let cmd_id = exec_state.next_uuid();
            exec_state
                .batch_modeling_cmd(
                    ModelingCmdMeta::with_id(exec_state, self, source_range, cmd_id),
                    ModelingCmd::from(mcmd::SetOrderIndependentTransparency::builder().enabled(false).build()),
                )
                .await?;
        }
        Ok(())
    }

    /// WARNING: NO ONE CAN CALL THIS FUNCTION WITHOUT FIRST ASKING @jessfraz.
    ///
    /// Clear the KCL-lib internal cache and clear the entire engine scene.
    /// Only executors sharing this session cache are affected.
    /// Do not expose this escape hatch to JavaScript. Fix cache validity in Rust.
    pub async fn bust_cache_and_reset_scene(&self) -> Result<ExecOutcome, KclErrorWithOutputs> {
        self.cache.bust_cache().await;

        // Execute an empty program to clear and reset the scene.
        // We specifically want to be returned the objects after the scene is reset.
        // Like the default planes so it is easier to just execute an empty program
        // after the cache is busted.
        let outcome = self.run_with_caching(crate::Program::empty()).await?;

        Ok(outcome)
    }

    /// Clear the KCL-lib internal cache.
    /// Only executors sharing this session cache are affected.
    pub async fn bust_cache(&self) {
        self.cache.bust_cache().await;
    }

    async fn prepare_mem(&self, exec_state: &mut ExecState) -> Result<(), KclErrorWithOutputs> {
        self.eval_prelude(exec_state, SourceRange::synthetic())
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;
        exec_state
            .mut_stack()
            .push_new_root_env(true)
            .map_err(KclErrorWithOutputs::no_outputs)?;
        Ok(())
    }

    fn restore_mock_memory(
        exec_state: &mut ExecState,
        mem: cache::SketchModeState,
        scene_prefix_len: usize,
    ) -> Result<(), KclErrorWithOutputs> {
        *exec_state.mut_stack() = mem.stack;
        exec_state.global.module_infos = mem.module_infos;
        exec_state.global.path_to_source_id = mem.path_to_source_id;
        exec_state.global.id_to_source = mem.id_to_source;
        exec_state.global.never_type_ranges = mem.never_type_ranges;
        exec_state.global.std_not_yet_added = mem.std_not_yet_added;
        exec_state.mod_local.constraint_state = mem.constraint_state;
        if let Some(scene_objects) = mem.scene_objects.get(..scene_prefix_len) {
            exec_state
                .global
                .root_module_artifacts
                .restore_scene_objects(scene_objects);
        } else {
            let message = format!(
                "Cached scene objects length {} is less than expected length from cached object ID generator {}",
                mem.scene_objects.len(),
                scene_prefix_len
            );
            debug_assert!(false, "{message}");
            return Err(KclErrorWithOutputs::no_outputs(KclError::new_internal(
                KclErrorDetails::new(message, vec![SourceRange::synthetic()]),
            )));
        }

        Ok(())
    }

    pub async fn run_mock(
        &self,
        program: &crate::Program,
        mock_config: &MockConfig,
    ) -> Result<ExecOutcome, KclErrorWithOutputs> {
        let (exec_state, main_ref) = self.run_mock_returning_state(program, mock_config).await?;

        let (outcome, state) = self.finish_mock(exec_state, main_ref).await?;
        self.cache.write_old_memory(state).await;
        Ok(outcome)
    }

    async fn finish_mock(
        &self,
        mut exec_state: ExecState,
        main_ref: EnvironmentRef,
    ) -> Result<(ExecOutcome, cache::SketchModeState), KclErrorWithOutputs> {
        // Restore any temporary variables, then save any newly created variables back to
        // memory in case another run wants to use them. Note this is just saved to the preserved
        // memory, not to the exec_state which is not cached for mock execution.

        let mut stack = exec_state.stack().clone();
        let module_infos = exec_state.global.module_infos.clone();
        let path_to_source_id = exec_state.global.path_to_source_id.clone();
        let id_to_source = exec_state.global.id_to_source.clone();
        let never_type_ranges = exec_state.global.never_type_ranges.clone();
        let constraint_state = exec_state.mod_local.constraint_state.clone();
        let scene_objects = exec_state.global.root_module_artifacts.scene_objects.clone();
        let std_not_yet_added = exec_state.global.std_not_yet_added.clone();
        let kcl_version = exec_state.entry_point_kcl_version();
        let prepared = exec_state
            .global
            .preview_sketch
            .zip(exec_state.global.prepared_sketch_input.take());
        let outcome = exec_state
            .into_exec_outcome(main_ref, self)
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;

        stack.squash_env(main_ref).map_err(KclErrorWithOutputs::no_outputs)?;
        let prepared_drag = prepared.and_then(|(sketch, input)| {
            (!outcome.issues.iter().any(|issue| issue.is_err()))
                .then(|| Arc::new(crate::frontend::PreparedPointDrag::new(sketch, input, outcome.clone())))
        });
        let state = cache::SketchModeState {
            prepared_drag,
            stack,
            module_infos,
            path_to_source_id,
            id_to_source,
            never_type_ranges,
            constraint_state,
            scene_objects,
            std_not_yet_added,
            kcl_version,
        };
        Ok((outcome, state))
    }

    /// Evaluate an expression using the cached model without replacing sketch state.
    pub(crate) async fn evaluate_mock(&self, program: &crate::Program) -> Result<ExecOutcome, KclErrorWithOutputs> {
        let version = program.language_version().map_err(KclErrorWithOutputs::no_outputs)?;
        let (state, main_ref) = if let Some(inputs) = self.cache.command_inputs(version).await {
            assert!(self.is_mock(), "Command inputs require a mock executor");
            let mut state = ExecState::new_mock(self, &MockConfig::default());
            state
                .set_entry_point_kcl_version(program)
                .map_err(KclErrorWithOutputs::no_outputs)?;
            self.prepare_mem(&mut state).await?;
            for (name, value) in inputs {
                state
                    .mut_stack()
                    .add(name, value, SourceRange::synthetic())
                    .map_err(KclErrorWithOutputs::no_outputs)?;
            }
            let main = self.run_mock_with_memory(program, &mut state).await?;
            (state, main)
        } else {
            self.run_mock_returning_state(program, &MockConfig::default()).await?
        };
        state
            .into_exec_outcome(main_ref, self)
            .await
            .map_err(KclErrorWithOutputs::no_outputs)
    }

    /// Rebuild the active sketch's preview after a full program execution.
    pub(crate) async fn refresh_prepared_drag(
        &self,
        program: &crate::Program,
        sketch: ObjectId,
    ) -> Result<(), KclErrorWithOutputs> {
        let mut mock = self.clone_with_fresh_execution_batch();
        mock.engine = Arc::new(EngineManager::new_mock());
        mock.context_type = ContextType::Mock;
        let (mut state, main_ref) = mock
            .run_mock_returning_state(program, &MockConfig::new_sketch_mode(sketch))
            .await?;
        let input = state.global.prepared_sketch_input.take();
        let outcome = state
            .into_exec_outcome(main_ref, &mock)
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let prepared = input
            .filter(|_| !outcome.issues.iter().any(|issue| issue.is_err()))
            .map(|input| Arc::new(crate::frontend::PreparedPointDrag::new(sketch, input, outcome)));
        self.cache.write_prepared_drag(prepared).await;
        Ok(())
    }

    /// The mock-execution pipeline through interpretation: set up mock state,
    /// restore or prepare memory, and execute. Split from [`Self::run_mock`],
    /// which converts the state to an [`ExecOutcome`], so that tests can
    /// inspect the [`ExecState`] after a mock run.
    async fn run_mock_returning_state(
        &self,
        program: &crate::Program,
        mock_config: &MockConfig,
    ) -> Result<(ExecState, EnvironmentRef), KclErrorWithOutputs> {
        self.run_mock_in_state(program, mock_config, ExecState::new_mock(self, mock_config))
            .await
    }

    async fn run_mock_in_state(
        &self,
        program: &crate::Program,
        mock_config: &MockConfig,
        mut exec_state: ExecState,
    ) -> Result<(ExecState, EnvironmentRef), KclErrorWithOutputs> {
        assert!(
            self.is_mock(),
            "To use mock execution, instantiate via ExecutorContext::new_mock, not ::new"
        );

        let use_prev_memory = mock_config.use_prev_memory;
        exec_state.global.preview_sketch = mock_config.sketch_block_id;
        // Before the prelude runs below, so that `added_in` gating in std sees
        // the program's version rather than the default.
        exec_state
            .set_entry_point_kcl_version(program)
            .map_err(KclErrorWithOutputs::no_outputs)?;
        if use_prev_memory {
            match self.cache.read_old_memory().await {
                Some(mem) if mem.reusable_for(exec_state.entry_point_kcl_version()) => {
                    let prefix = mock_config.sketch_block_id.map_or(0, |sketch| sketch.0);
                    Self::restore_mock_memory(&mut exec_state, mem, prefix)?
                }
                // No memory, or memory from another effective kclVersion, whose
                // bindings, module outcomes, and prelude this program must not
                // see.
                _ => self.prepare_mem(&mut exec_state).await?,
            }
        } else {
            self.prepare_mem(&mut exec_state).await?
        };

        let main = self.run_mock_with_memory(program, &mut exec_state).await?;
        Ok((exec_state, main))
    }

    async fn run_mock_with_memory(
        &self,
        program: &crate::Program,
        exec_state: &mut ExecState,
    ) -> Result<EnvironmentRef, KclErrorWithOutputs> {
        // Push a scope so that old variables can be overwritten (since we might be re-executing some
        // part of the scene).
        exec_state
            .mut_stack()
            .push_new_env_for_scope()
            .map_err(KclErrorWithOutputs::no_outputs)?;

        let (main, _) = self
            .inner_run(
                program,
                exec_state,
                PreserveMem::Always,
                SceneSettingsApplication::Required,
            )
            .await?;
        Ok(main)
    }

    /// Parse the next entry point without discarding a usable model for an
    /// incomplete edit in the same file. A different invalid file must never
    /// display the previous file's geometry or inherit its mock memory.
    pub async fn parse_for_execution(&self, source: &str) -> Result<ParsedExecutionSource, KclErrorWithOutputs> {
        let parsed = crate::Program::parse(source);
        let invalid = match &parsed {
            Ok((program, issues)) => program.is_none() || issues.iter().any(|issue| issue.severity.is_err()),
            Err(_) => true,
        };
        if invalid {
            let session = self
                .engine_batch
                .expected_session()
                .cloned()
                .unwrap_or_else(|| self.engine.session_identity());
            let batch = EngineBatchContext::for_session(session);
            let (cache, owner_changed) = self
                .cache
                .for_execution(&self.engine, &batch, &self.settings)
                .await
                .map_err(KclErrorWithOutputs::no_outputs)?;
            let mut ctx = self.clone().with_cache(cache);
            ctx.engine_batch = batch;
            if owner_changed {
                // Ordinary empty execution applies the normal Rust scene and
                // cache lifecycle. JavaScript never decides what to invalidate.
                ctx.run_with_caching(crate::Program::empty()).await?;
            }
        }
        let default_planes = self.engine.get_default_planes().read().await.clone();
        let engine_scene_generation = self.cache.engine_scene_generation().await;
        let (program, issues) = parsed.map_err(|error| KclErrorWithOutputs {
            default_planes: default_planes.clone(),
            engine_scene_generation: Some(engine_scene_generation),
            ..KclErrorWithOutputs::no_outputs(error)
        })?;
        Ok(ParsedExecutionSource {
            program: program.map(|program| crate::parsing::ParsedProgram {
                kcl_version: program.kcl_version,
                ast: program.ast,
            }),
            issues,
            default_planes,
            engine_scene_generation,
        })
    }

    fn for_project_execution(&self) -> BoxFuture<'_, Result<Self, KclErrorWithOutputs>> {
        Box::pin(async move {
            let session = self
                .engine_batch
                .expected_session()
                .cloned()
                .unwrap_or_else(|| self.engine.session_identity());
            let batch = EngineBatchContext::for_session(session);
            let (cache, _) = self
                .cache
                .for_execution(&self.engine, &batch, &self.settings)
                .await
                .map_err(KclErrorWithOutputs::no_outputs)?;
            let mut ctx = self.clone().with_cache(cache);
            ctx.engine_batch = batch;
            Ok(ctx)
        })
    }

    /// Plan, execute, and save in separate phases so cache-management stack
    /// frames are not held underneath deep KCL execution in debug builds.
    pub async fn run_with_caching(&self, program: crate::Program) -> Result<ExecOutcome, KclErrorWithOutputs> {
        assert!(!self.is_mock());
        let ctx = self.for_project_execution().await?;
        let result = ctx.run_with_caching_inner(program).await;
        match result {
            Ok(outcome) => Ok(outcome),
            Err(mut err) => {
                ctx.cache.bust_cache().await;
                err.engine_scene_generation = Some(ctx.cache.engine_scene_generation().await);
                Err(err)
            }
        }
    }

    async fn run_with_caching_inner(&self, program: crate::Program) -> Result<ExecOutcome, KclErrorWithOutputs> {
        if let Some(outcome) = self.reuse_remote(&program).await? {
            return Ok(outcome);
        }
        let plan = self.plan_cached_execution(&program).await?;
        // Import reads can yield to a reconnect. A cache hit must not publish
        // retired scene IDs just because it no longer sends engine commands.
        self.engine
            .validate_session(&self.engine_batch, SourceRange::default())
            .map_err(KclErrorWithOutputs::no_outputs)?;
        if let CachedExecutionPlan::Reuse {
            state,
            reapply_settings: false,
        } = plan
        {
            return self.reuse_cached_execution(*state).await;
        }

        let exec_fut = self.execute_cached_plan(program, plan);
        if self.configure_engine_render {
            self.with_engine_execution(Box::pin(exec_fut)).await
        } else {
            exec_fut.await
        }
    }

    async fn execute_cached_plan(
        &self,
        program: crate::Program,
        plan: CachedExecutionPlan,
    ) -> Result<ExecOutcome, KclErrorWithOutputs> {
        let original_program = program;
        let prepared = self.prepare_cached_execution(&original_program, plan).await;
        if !matches!(prepared, Ok(PreparedCachedExecution::Cached(_))) {
            // Anything but a cache hit may have changed the engine scene, even
            // if it went on to fail.
            self.cache.bump_engine_scene_generation().await;
        }
        let CachedExecution {
            program,
            mut exec_state,
            universe_info,
            preserve_mem,
            scene_settings_application,
        } = *match prepared? {
            PreparedCachedExecution::Cached(outcome) => return Ok(*outcome),
            PreparedCachedExecution::Execute(execution) => execution,
        };
        exec_state.global.named_views = None;
        let result = self
            .run_concurrent_inner(
                &program,
                &mut exec_state,
                universe_info,
                preserve_mem,
                scene_settings_application,
            )
            .await;
        self.finish_cached_execution(original_program, exec_state, result).await
    }

    // Construct each phase's future here, rather than in run_with_caching,
    // so the coordinator does not reserve stack for its large temporaries.
    #[inline(never)]
    fn plan_cached_execution<'a>(
        &'a self,
        program: &'a crate::Program,
    ) -> BoxFuture<'a, Result<CachedExecutionPlan, KclErrorWithOutputs>> {
        Box::pin(async move {
            let Some(cached_state) = self.cache.read_old_ast().await else {
                return Ok(CachedExecutionPlan::Execute(Box::new(PlannedCachedExecution {
                    program: program.clone(),
                    cached_state: None,
                    clear_scene: true,
                    reapply_settings: false,
                    import_check_info: None,
                })));
            };
            let old = CacheInformation {
                ast: &cached_state.main.ast,
                settings: &cached_state.settings,
                kcl_version: cached_state.kcl_version,
            };
            let new = CacheInformation {
                ast: &program.ast,
                settings: &self.settings,
                kcl_version: program.kcl_version,
            };
            let (clear_scene, reapply_settings, changed_program, import_check_info) =
                match cache::get_changed_program(old, new).await {
                    CacheResult::NoAction(reapply_settings) => {
                        return Ok(CachedExecutionPlan::Reuse {
                            state: Box::new(cached_state),
                            reapply_settings,
                        });
                    }
                    CacheResult::ReExecute {
                        clear_scene,
                        reapply_settings,
                        program,
                    } => (clear_scene, reapply_settings, program, None),
                    CacheResult::CheckImportsOnly { reapply_settings, ast } => {
                        // Opening the universe reads and parses imports; only
                        // executing it sends modeling commands.
                        let mut new_exec_state = ExecState::new(self);
                        let (new_universe, new_universe_map) = self.get_universe(program, &mut new_exec_state).await?;
                        let imports_changed = new_universe.values().any(|value| {
                            let id = value.1;
                            match (
                                cached_state.exec_state.get_source(id),
                                new_exec_state.global.get_source(id),
                            ) {
                                (Some(s0), Some(s1)) => s0.source != s1.source,
                                _ => false,
                            }
                        });
                        if !imports_changed {
                            return Ok(CachedExecutionPlan::Reuse {
                                state: Box::new(cached_state),
                                reapply_settings,
                            });
                        }
                        (
                            true,
                            reapply_settings,
                            ast,
                            Some((new_universe, new_universe_map, new_exec_state)),
                        )
                    }
                };
            Ok(CachedExecutionPlan::Execute(Box::new(PlannedCachedExecution {
                program: crate::Program {
                    kcl_version: program.kcl_version,
                    ast: changed_program,
                    original_file_contents: program.original_file_contents.clone(),
                },
                cached_state: Some(cached_state),
                clear_scene,
                reapply_settings,
                import_check_info,
            })))
        })
    }

    async fn reuse_cached_execution(&self, state: GlobalState) -> Result<ExecOutcome, KclErrorWithOutputs> {
        let memory = state.mock_memory_state().map_err(KclErrorWithOutputs::no_outputs)?;
        let outcome = state
            .into_exec_outcome(self)
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;
        self.engine
            .validate_session(&self.engine_batch, SourceRange::default())
            .map_err(KclErrorWithOutputs::no_outputs)?;
        self.cache.write_old_memory(memory).await;
        self.engine
            .validate_session(&self.engine_batch, SourceRange::default())
            .map_err(KclErrorWithOutputs::no_outputs)?;
        Ok(outcome)
    }

    #[inline(never)]
    fn prepare_cached_execution<'a>(
        &'a self,
        program: &'a crate::Program,
        plan: CachedExecutionPlan,
    ) -> BoxFuture<'a, Result<PreparedCachedExecution, KclErrorWithOutputs>> {
        Box::pin(async move {
            let grid_scale = if self.settings.fixed_size_grid {
                GridScaleBehavior::Fixed(program.meta_settings().ok().flatten().map(|s| s.default_length_units))
            } else {
                GridScaleBehavior::ScaleWithZoom
            };
            let planned = match plan {
                CachedExecutionPlan::Reuse {
                    mut state,
                    reapply_settings,
                } => {
                    if reapply_settings
                        && self
                            .engine
                            .reapply_settings(
                                &self.engine_batch,
                                &self.settings,
                                Default::default(),
                                &mut state.main.exec_state.id_generator,
                                grid_scale,
                            )
                            .await
                            .is_err()
                    {
                        PlannedCachedExecution {
                            program: program.clone(),
                            cached_state: Some(*state),
                            clear_scene: true,
                            reapply_settings: false,
                            import_check_info: None,
                        }
                    } else {
                        self.cache
                            .write_old_ast(GlobalState::with_settings((*state).clone(), self.settings.clone()))
                            .await;
                        return self
                            .reuse_cached_execution(*state)
                            .await
                            .map(|outcome| PreparedCachedExecution::Cached(Box::new(outcome)));
                    }
                }
                CachedExecutionPlan::Execute(mut planned) => {
                    if let Some(state) = &mut planned.cached_state
                        && !planned.clear_scene
                        && planned.reapply_settings
                        && self
                            .engine
                            .reapply_settings(
                                &self.engine_batch,
                                &self.settings,
                                Default::default(),
                                &mut state.main.exec_state.id_generator,
                                grid_scale,
                            )
                            .await
                            .is_err()
                    {
                        planned.program = program.clone();
                        planned.clear_scene = true;
                        planned.import_check_info = None;
                    }
                    *planned
                }
            };
            // A reset scene needs its preferences applied again after the
            // clear. A retained scene either matches the cached preferences or
            // successfully applied the changed preferences above.
            let scene_settings_application = if planned.clear_scene {
                SceneSettingsApplication::Required
            } else {
                SceneSettingsApplication::AlreadyApplied
            };
            let PlannedCachedExecution {
                program,
                cached_state,
                clear_scene,
                import_check_info,
                ..
            } = planned;
            let (exec_state, universe_info, preserve_mem) = match (cached_state, import_check_info) {
                (_, Some((universe, universe_map, mut exec_state))) => {
                    self.send_clear_scene(Some(program.kcl_version), &mut exec_state, Default::default())
                        .await
                        .map_err(KclErrorWithOutputs::no_outputs)?;
                    (exec_state, Some((universe, universe_map)), PreserveMem::Normal)
                }
                (Some(state), None) => {
                    let mut exec_state = state.reconstitute_exec_state(self);
                    if clear_scene {
                        exec_state.reset(self);
                        self.send_clear_scene(Some(program.kcl_version), &mut exec_state, Default::default())
                            .await
                            .map_err(KclErrorWithOutputs::no_outputs)?;
                        (exec_state, None, PreserveMem::Normal)
                    } else {
                        exec_state
                            .mut_stack()
                            .restore_env(state.main.result_env)
                            .map_err(KclErrorWithOutputs::no_outputs)?;
                        (exec_state, None, PreserveMem::Always)
                    }
                }
                (None, None) => {
                    let mut exec_state = ExecState::new(self);
                    self.send_clear_scene(Some(program.kcl_version), &mut exec_state, Default::default())
                        .await
                        .map_err(KclErrorWithOutputs::no_outputs)?;
                    (exec_state, None, PreserveMem::Normal)
                }
            };
            Ok(PreparedCachedExecution::Execute(Box::new(CachedExecution {
                program,
                exec_state: Box::new(exec_state),
                universe_info,
                preserve_mem,
                scene_settings_application,
            })))
        })
    }

    #[inline(never)]
    fn finish_cached_execution(
        &self,
        original_program: crate::Program,
        mut exec_state: Box<ExecState>,
        result: Result<(EnvironmentRef, Option<ModelingSessionData>), KclErrorWithOutputs>,
    ) -> BoxFuture<'_, Result<ExecOutcome, KclErrorWithOutputs>> {
        Box::pin(async move {
            // Throw the error.
            let result = result?;

            exec_state.resolve_named_views();

            // Save this as the last successful execution to the cache.
            // Gotcha: `CacheResult::ReExecute.program` may be diff-based, do not save that AST
            // the last-successful AST. Instead, save in the full AST passed in.
            self.cache
                .write_old_ast(GlobalState::new(
                    (*exec_state).clone(),
                    self.settings.clone(),
                    original_program.kcl_version,
                    original_program.ast,
                    result.0,
                ))
                .await;

            let outcome = exec_state
                .into_exec_outcome(result.0, self)
                .await
                .map_err(KclErrorWithOutputs::no_outputs)?;
            Ok(outcome)
        })
    }

    /// Perform the execution of a program.
    ///
    /// To access non-fatal errors and warnings, extract them from the `ExecState`.
    pub async fn run(
        &self,
        program: &crate::Program,
        exec_state: &mut ExecState,
    ) -> Result<(EnvironmentRef, Option<ModelingSessionData>), KclErrorWithOutputs> {
        self.run_concurrent(program, exec_state, None, PreserveMem::Normal)
            .await
    }

    /// Perform the execution of a program using a concurrent
    /// execution model.
    ///
    /// To access non-fatal errors and warnings, extract them from the `ExecState`.
    pub async fn run_concurrent(
        &self,
        program: &crate::Program,
        exec_state: &mut ExecState,
        universe_info: Option<(Universe, UniverseMap)>,
        preserve_mem: PreserveMem,
    ) -> Result<(EnvironmentRef, Option<ModelingSessionData>), KclErrorWithOutputs> {
        exec_state.global.named_views = None;
        let execution_fut = self.run_concurrent_inner(
            program,
            exec_state,
            universe_info,
            preserve_mem,
            SceneSettingsApplication::Required,
        );
        let result = if self.configure_engine_render {
            self.with_engine_execution(Box::pin(execution_fut)).await
        } else {
            execution_fut.await
        };
        if result.is_ok() && !self.is_mock() {
            exec_state.resolve_named_views();
        }
        result
    }

    /// Enclose the entire execution, including scene setup and cached settings updates.
    async fn with_engine_execution<T>(
        &self,
        execution: impl Future<Output = Result<T, KclErrorWithOutputs>>,
    ) -> Result<T, KclErrorWithOutputs> {
        self.send_execution_boundary(ModelingCmd::from(
            mcmd::BeginExecution::builder().enable_render(true).build(),
        ))
        .await
        .map_err(KclErrorWithOutputs::no_outputs)?;

        let exec_res = execution.await;
        let flush_res = self.engine.ensure_async_commands_completed(&self.engine_batch).await;
        if flush_res.is_err() {
            // Do not carry unexecuted commands from a failed flush into the next execution.
            self.engine.clear_queues(&self.engine_batch).await;
        }
        // Always end execution, even when evaluation or the final flush failed.
        let end_res = self
            .send_execution_boundary(ModelingCmd::from(mcmd::EndExecution::default()))
            .await;
        match (exec_res, flush_res.and(end_res)) {
            (Ok(res), Ok(())) => Ok(res),
            (Err(e), _) => Err(e),
            (Ok(_), Err(e)) => Err(KclErrorWithOutputs::no_outputs(e)),
        }
    }

    async fn send_execution_boundary(&self, cmd: ModelingCmd) -> Result<(), KclError> {
        // A separate, empty queue keeps these commands outside all modeling batches.
        // Their IDs must not consume or collide with the model's stable artifact IDs.
        self.engine
            .send_modeling_cmd(
                &self.engine_batch.fresh(),
                uuid::Uuid::new_v4(),
                SourceRange::synthetic(),
                &cmd,
            )
            .await
            .map(|_| ())
    }

    fn default_tolerance_command(exec_state: &ExecState) -> Option<ModelingCmd> {
        exec_state.entry_point_version_at_least(KclVersion::V3Preview).then(|| {
            let tolerance = kcmc::shared::Tolerance::builder()
                .point_point_2d_coincident(kcmc::length_unit::LengthUnit(
                    crate::std::solver::POINT_POINT_2D_COINCIDENT_EUCLIDEAN_TOLERANCE_MM,
                ))
                .build();
            ModelingCmd::from(mcmd::SetDefaultSystemProperties::builder().tolerance(tolerance).build())
        })
    }

    async fn run_concurrent_inner(
        &self,
        program: &crate::Program,
        exec_state: &mut ExecState,
        universe_info: Option<(Universe, UniverseMap)>,
        preserve_mem: PreserveMem,
        scene_settings_application: SceneSettingsApplication,
    ) -> Result<(EnvironmentRef, Option<ModelingSessionData>), KclErrorWithOutputs> {
        // Record the entry point's kclVersion before anything executes;
        // imported modules pre-execute on clones of this state below and must
        // inherit it.
        exec_state
            .set_entry_point_kcl_version(program)
            .map_err(KclErrorWithOutputs::no_outputs)?;

        // A retained scene already received the same version's tolerance.
        // Initialize it again after a reset, before any imported geometry.
        if let SceneSettingsApplication::Required = scene_settings_application
            && let Some(cmd) = Self::default_tolerance_command(exec_state)
        {
            self.send_execution_boundary(cmd)
                .await
                .map_err(KclErrorWithOutputs::no_outputs)?;
        }

        // Reuse our cached universe if we have one.

        let (universe, universe_map) = if let Some((universe, universe_map)) = universe_info {
            (universe, universe_map)
        } else {
            self.get_universe(program, exec_state).await?
        };

        if let SceneSettingsApplication::Required = scene_settings_application {
            self.apply_graphics_settings(program, exec_state).await?;
        }

        // Push ModuleInstance ops for the root module's direct imports before
        // child modules execute. This lets the live feature tree show module
        // names immediately rather than waiting for the root module body to run.
        // Sort by source position so they appear in source-code order (the
        // universe_map is a HashMap with non-deterministic iteration order).
        let mut sorted_imports: Vec<_> = universe_map.iter().collect();
        sorted_imports.sort_by_key(|(_, import_stmt)| SourceRange::from(*import_stmt));
        for (_path, import_stmt) in sorted_imports {
            // Look up by the raw import filename (e.g. "car-wheel.kcl") which
            // is the key format used by Universe, NOT the resolved absolute
            // TypedPath that UniverseMap uses as its key.
            let filename = match &import_stmt.path {
                ImportPath::Kcl { filename } => filename.to_string(),
                ImportPath::Foreign { path } => path.to_string(),
                ImportPath::Std { .. } => continue,
            };
            if let Some((_, module_id, module_path, _)) = universe.get(&filename)
                && let ModulePath::Local { value, .. } = module_path
            {
                let name = import_stmt
                    .module_name()
                    .unwrap_or_else(|| value.file_name().unwrap_or_default());
                let source_range = SourceRange::from(import_stmt);
                exec_state.push_op(crate::execution::cad_op::Operation::ModuleInstance {
                    name,
                    module_id: *module_id,
                    glob: matches!(
                        import_stmt.selector,
                        crate::parsing::ast::types::ImportSelector::Glob(_)
                    ),
                    node_path: crate::NodePath::placeholder(),
                    source_range,
                });
            }
        }

        let default_planes = self.engine.get_default_planes().read().await.clone();

        // Run the prelude to set up the engine.
        self.eval_prelude(exec_state, SourceRange::synthetic())
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;

        for modules in import_graph::import_graph(&universe, self)
            .map_err(|err| exec_state.error_with_outputs(err, None, default_planes.clone()))?
            .into_iter()
        {
            // Imports own mutable state while sharing parsed modules and completed results.
            #[cfg(not(target_arch = "wasm32"))]
            let mut set = tokio::task::JoinSet::new();

            let (results_tx, results_rx) = tokio::sync::mpsc::channel::<ImportedModuleResult>(1);

            for module in modules {
                let Some((import_stmt, module_id, module_path, repr)) = universe.get(&module) else {
                    return Err(KclErrorWithOutputs::no_outputs(KclError::new_internal(
                        KclErrorDetails::new(format!("Module {module} not found in universe"), Default::default()),
                    )));
                };
                let module_id = *module_id;
                let module_path = module_path.clone();
                let source_range = SourceRange::from(import_stmt);
                // Clone before mutating.
                let module_exec_state = exec_state.clone();

                let repr = repr.clone();
                let exec_ctxt = self.clone_with_fresh_execution_batch();
                let results_tx = results_tx.clone();

                let exec_module = async |exec_ctxt: &ExecutorContext,
                                         repr: &ModuleRepr,
                                         module_id: ModuleId,
                                         module_path: &ModulePath,
                                         exec_state: &mut ExecState,
                                         source_range: SourceRange|
                       -> Result<ModuleRepr, KclError> {
                    match repr {
                        ModuleRepr::Kcl(program, _) => {
                            let result = exec_ctxt
                                .exec_module_from_ast(
                                    program,
                                    module_id,
                                    module_path,
                                    exec_state,
                                    source_range,
                                    PreserveMem::Normal,
                                )
                                .await;

                            result.map(|val| ModuleRepr::Kcl(program.clone(), Some(Arc::new(val))))
                        }
                        ModuleRepr::Foreign(geom, _) => {
                            // The concurrent executor starts from a clone of the root module state.
                            // Use a fresh artifact state so the import command belongs only to the
                            // foreign module that issued it.
                            exec_state.mod_local.artifacts = Default::default();
                            let result = crate::execution::import::send_to_engine(geom.clone(), exec_state, exec_ctxt)
                                .await
                                .map(|geom| Some(KclValue::ImportedGeometry(geom)))
                                // Label the failure with the import so the
                                // backtrace names the foreign file (and so
                                // add_import_backtrace's assumption that the
                                // immediate frame is present holds).
                                .map_err(|err| err.add_import_location(&module_path.import_name(), source_range));
                            let module_artifacts = std::mem::take(&mut exec_state.mod_local.artifacts);

                            result.map(|val| ModuleRepr::Foreign(geom.clone(), Some((val, module_artifacts))))
                        }
                        ModuleRepr::Dummy | ModuleRepr::Root => Err(KclError::new_internal(KclErrorDetails::new(
                            format!("Module {module_path} not found in universe"),
                            vec![source_range],
                        ))),
                    }
                };

                #[cfg(target_arch = "wasm32")]
                {
                    wasm_bindgen_futures::spawn_local(async move {
                        let mut exec_state = module_exec_state;
                        let exec_ctxt = exec_ctxt;

                        let result = exec_module(
                            &exec_ctxt,
                            &repr,
                            module_id,
                            &module_path,
                            &mut exec_state,
                            source_range,
                        )
                        .await;

                        results_tx.send((module_id, result)).await.unwrap_or_default();
                    });
                }
                #[cfg(not(target_arch = "wasm32"))]
                {
                    set.spawn(async move {
                        let mut exec_state = module_exec_state;
                        let exec_ctxt = exec_ctxt;

                        let result = exec_module(
                            &exec_ctxt,
                            &repr,
                            module_id,
                            &module_path,
                            &mut exec_state,
                            source_range,
                        )
                        .await;

                        results_tx.send((module_id, result)).await.unwrap_or_default();
                    });
                }
            }

            drop(results_tx);

            Self::settle_import_stage(results_rx, exec_state, &universe, &default_planes).await?;
        }

        // The early-pushed ModuleInstance operations have already served their
        // purpose (firing onOperation callbacks for the live feature tree).
        // Clear them so they don't duplicate the operations the root module
        // body will produce when it actually executes its import statements.
        exec_state.mod_local.artifacts.operations.clear();

        // Move any remaining setup artifacts (non-operation data from the
        // prelude, etc.) into the root state.
        exec_state
            .global
            .root_module_artifacts
            .extend(std::mem::take(&mut exec_state.mod_local.artifacts));

        self.inner_run(
            program,
            exec_state,
            preserve_mem,
            SceneSettingsApplication::AlreadyApplied,
        )
        .await
        .map_err(|mut error| {
            // Engine rejections of async commands (e.g. foreign imports)
            // surface after module execution, so they miss the import
            // frames the eager loop attaches. Without a top-level range
            // the frontend cannot anchor the error in the root file;
            // rebuild the ancestry from the outermost range's module.
            let source_ranges = error.error.source_ranges();
            if !source_ranges.is_empty()
                && !source_ranges.iter().any(|range| range.module_id().is_top_level())
                && let Some(outermost) = source_ranges.last()
            {
                error.error =
                    import_graph::add_import_backtrace_from(error.error.clone(), outermost.module_id(), &universe);
            }
            error
        })
    }

    async fn settle_import_stage(
        mut results_rx: tokio::sync::mpsc::Receiver<ImportedModuleResult>,
        exec_state: &mut ExecState,
        universe: &Universe,
        default_planes: &Option<DefaultPlanes>,
    ) -> Result<(), KclErrorWithOutputs> {
        let mut first_error = None;
        while let Some((module_id, result)) = results_rx.recv().await {
            match result {
                Ok(new_repr) => {
                    let mut repr = exec_state.global.module_infos[&module_id].take_repr();

                    match &mut repr {
                        ModuleRepr::Kcl(_, cache) => {
                            let ModuleRepr::Kcl(_, session_data) = new_repr else {
                                unreachable!();
                            };
                            *cache = session_data;
                        }
                        ModuleRepr::Foreign(_, cache) => {
                            let ModuleRepr::Foreign(_, session_data) = new_repr else {
                                unreachable!();
                            };
                            *cache = session_data;
                        }
                        ModuleRepr::Dummy | ModuleRepr::Root => unreachable!(),
                    }

                    exec_state.global.module_infos[&module_id].restore_repr(repr);
                }
                Err(e) => {
                    if first_error.is_none() {
                        first_error = Some(import_graph::add_import_backtrace(e, module_id, universe));
                    }
                }
            }
        }
        // Wasm's spawned siblings are not cancelled by dropping a join handle.
        // Drain their results before ending execution or clearing its scene.
        if let Some(error) = first_error {
            return Err(exec_state.error_with_outputs(error, None, default_planes.clone()));
        }
        Ok(())
    }

    /// Get the universe & universe map of the program.
    /// And see if any of the imports changed.
    async fn get_universe(
        &self,
        program: &crate::Program,
        exec_state: &mut ExecState,
    ) -> Result<(Universe, UniverseMap), KclErrorWithOutputs> {
        // Import validation needs the entry point's version even when a fresh
        // state is created only to check imports in a cached execution.
        exec_state
            .set_entry_point_kcl_version(program)
            .map_err(KclErrorWithOutputs::no_outputs)?;
        exec_state.add_root_module_contents(program);

        let mut universe = std::collections::HashMap::new();

        let default_planes = self.engine.get_default_planes().read().await.clone();

        let root_imports = import_graph::import_universe(
            self,
            &ModulePath::Main,
            &ModuleRepr::Kcl(Arc::new(program.ast.clone()), None),
            &mut universe,
            exec_state,
        )
        .await
        .map_err(|err| exec_state.error_with_outputs(err, None, default_planes))?;

        Ok((universe, root_imports))
    }

    async fn apply_graphics_settings(
        &self,
        program: &crate::Program,
        exec_state: &mut ExecState,
    ) -> Result<(), KclErrorWithOutputs> {
        let grid_scale = if self.settings.fixed_size_grid {
            GridScaleBehavior::Fixed(program.meta_settings().ok().flatten().map(|s| s.default_length_units))
        } else {
            GridScaleBehavior::ScaleWithZoom
        };
        self.engine
            .reapply_settings(
                &self.engine_batch,
                &self.settings,
                Default::default(),
                exec_state.id_generator(),
                grid_scale,
            )
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;

        Ok(())
    }

    /// Perform the execution of a program.  Accept all possible parameters and
    /// output everything.
    async fn inner_run(
        &self,
        program: &crate::Program,
        exec_state: &mut ExecState,
        preserve_mem: PreserveMem,
        scene_settings_application: SceneSettingsApplication,
    ) -> Result<(EnvironmentRef, Option<ModelingSessionData>), KclErrorWithOutputs> {
        let _stats = crate::log::LogPerfStats::new("Interpretation");

        // Record the entry point's kclVersion. Mock execution reaches here
        // without going through run_concurrent; on the engine path this
        // re-assigns the same value, which is harmless.
        exec_state
            .set_entry_point_kcl_version(program)
            .map_err(KclErrorWithOutputs::no_outputs)?;

        if let SceneSettingsApplication::Required = scene_settings_application {
            self.apply_graphics_settings(program, exec_state).await?;
        }

        let default_planes = self.engine.get_default_planes().read().await.clone();
        let result = self
            .execute_and_build_graph(&program.ast, exec_state, preserve_mem)
            .await;

        crate::log::log(format!(
            "Post interpretation KCL memory stats: {:#?}",
            exec_state.stack().memory.stats()
        ));
        crate::log::log(format!("Engine stats: {:?}", self.engine.stats()));

        /// Write the memory of an execution to the cache for reuse in mock
        /// execution.
        async fn write_old_memory(
            ctx: &ExecutorContext,
            exec_state: &ExecState,
            env_ref: EnvironmentRef,
        ) -> Result<(), KclError> {
            if ctx.is_mock() {
                return Ok(());
            }
            let mut stack = exec_state.stack().deep_clone()?;
            stack.restore_env(env_ref)?;
            let state = cache::SketchModeState {
                prepared_drag: None,
                stack,
                module_infos: exec_state.global.module_infos.clone(),
                path_to_source_id: exec_state.global.path_to_source_id.clone(),
                id_to_source: exec_state.global.id_to_source.clone(),
                never_type_ranges: exec_state.global.never_type_ranges.clone(),
                constraint_state: exec_state.mod_local.constraint_state.clone(),
                scene_objects: exec_state.global.root_module_artifacts.scene_objects.clone(),
                std_not_yet_added: exec_state.global.std_not_yet_added.clone(),
                kcl_version: exec_state.entry_point_kcl_version(),
            };
            ctx.cache.write_old_memory(state).await;
            Ok(())
        }

        let env_ref = match result {
            Ok(env_ref) => env_ref,
            Err((err, env_ref)) => {
                // Preserve memory on execution failures so follow-up mock
                // execution can still reuse stable IDs before the error.
                if let Some(env_ref) = env_ref {
                    write_old_memory(self, exec_state, env_ref)
                        .await
                        .map_err(|err| exec_state.error_with_outputs(err, Some(env_ref), default_planes.clone()))?;
                }
                return Err(exec_state.error_with_outputs(err, env_ref, default_planes));
            }
        };

        write_old_memory(self, exec_state, env_ref)
            .await
            .map_err(|err| exec_state.error_with_outputs(err, Some(env_ref), default_planes.clone()))?;

        let session_data = self.engine.get_session_data().await;

        Ok((env_ref, session_data))
    }

    /// Execute an AST's program and build auxiliary outputs like the artifact
    /// graph.
    async fn execute_and_build_graph(
        &self,
        program: NodeRef<'_, crate::parsing::ast::types::Program>,
        exec_state: &mut ExecState,
        preserve_mem: PreserveMem,
    ) -> Result<EnvironmentRef, (KclError, Option<EnvironmentRef>)> {
        // Don't early return!  We need to build other outputs regardless of
        // whether execution failed.

        // Scene objects copy paths from the AST during execution. The caller
        // supplies a parsed entry point, so rebuild paths on a copy in legacy
        // mode to preserve the caller's indexed paths. `open_module` applies
        // the request's path format when it parses imports.
        let mut legacy_program;
        let program = if self.node_path_format == NodePathFormat::LegacySketch {
            legacy_program = program.clone();
            crate::parsing::ast::types::fill_node_paths_in_format(&mut legacy_program, self.node_path_format);
            &legacy_program
        } else {
            program
        };

        // Because of execution caching, we may start with operations from a
        // previous run.
        let start_op = exec_state.global.root_module_artifacts.operations.len();

        self.eval_prelude(exec_state, SourceRange::from(program).start_as_range())
            .await
            .map_err(|e| (e, None))?;

        let exec_result = self
            .exec_module_body(
                program,
                exec_state,
                preserve_mem,
                ModuleId::default(),
                &ModulePath::Main,
            )
            .await
            .map(
                |ModuleExecutionOutcome {
                     environment: env_ref,
                     artifacts: module_artifacts,
                     ..
                 }| {
                    // We need to extend because it may already have operations from
                    // imports.
                    exec_state.global.root_module_artifacts.extend(module_artifacts);
                    env_ref
                },
            )
            .map_err(|(err, env_ref, module_artifacts)| {
                if let Some(module_artifacts) = module_artifacts {
                    // We need to extend because it may already have operations
                    // from imports.
                    exec_state.global.root_module_artifacts.extend(module_artifacts);
                }
                (err, env_ref)
            });

        // Use the same source-range lookup for operation paths and artifact
        // code references so both follow the request's path format, even when a
        // KCL error leaves partial outputs.
        let programs = &exec_state.build_program_lookup(program.clone(), self.node_path_format);
        let cached_body_items = exec_state.global.artifacts.cached_body_items();
        for op in exec_state
            .global
            .root_module_artifacts
            .operations
            .iter_mut()
            .skip(start_op)
        {
            op.fill_node_paths(programs, cached_body_items);
        }
        for module in exec_state.global.module_infos.values_mut() {
            if let ModuleRepr::Kcl(_, Some(outcome)) = &mut module.repr {
                for op in &mut Arc::make_mut(outcome).artifacts.operations {
                    op.fill_node_paths(programs, cached_body_items);
                }
            }
        }

        // Ensure all the async commands completed.
        self.engine
            .ensure_async_commands_completed(&self.engine_batch)
            .await
            .map_err(|e| {
                match &exec_result {
                    Ok(env_ref) => (e, Some(*env_ref)),
                    // Prefer the execution error.
                    Err((exec_err, env_ref)) => (exec_err.clone(), *env_ref),
                }
            })?;

        // If we errored out and early-returned, there might be commands which haven't been executed
        // and should be dropped.
        self.engine.clear_queues(&self.engine_batch).await;

        match exec_state.build_artifact_graph(&self.engine, program, programs).await {
            Ok(_) => exec_result,
            Err(err) => exec_result.and_then(|env_ref| Err((err, Some(env_ref)))),
        }
    }

    /// 'Import' std::prelude as the outermost scope.
    ///
    /// SAFETY: the current thread must have sole access to the memory referenced in exec_state.
    async fn eval_prelude(&self, exec_state: &mut ExecState, source_range: SourceRange) -> Result<(), KclError> {
        if exec_state.stack().memory.requires_std() {
            let initial_ops = exec_state.mod_local.artifacts.operations.len();

            let path = vec!["std".to_owned(), "prelude".to_owned()];
            let resolved_path = ModulePath::from_std_import_path(&path)?;
            let id = self
                .open_module(&ImportPath::Std { path }, &[], &resolved_path, exec_state, source_range)
                .await?;
            let prelude = self.exec_module_for_items(id, exec_state, source_range).await?;

            exec_state.mut_stack().memory.set_std(prelude.environment)?;
            // Root environments reach the prelude without an import, so its records live here.
            exec_state.global.std_not_yet_added = prelude.not_yet_added;

            // Operations generated by the prelude are not useful, so clear them
            // out.
            //
            // TODO: Should we also clear them out of each module so that they
            // don't appear in test output?
            exec_state.mod_local.artifacts.operations.truncate(initial_ops);
        }

        Ok(())
    }

    /// Get a snapshot of the current scene.
    pub async fn prepare_snapshot(&self) -> std::result::Result<TakeSnapshot, ExecError> {
        // Zoom to fit.
        self.engine
            .send_modeling_cmd(
                &self.engine_batch,
                uuid::Uuid::new_v4(),
                crate::execution::SourceRange::default(),
                &ModelingCmd::from(
                    mcmd::ZoomToFit::builder()
                        .object_ids(Default::default())
                        .animated(false)
                        .padding(0.1)
                        .build(),
                ),
            )
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;

        // Send a snapshot request to the engine.
        let resp = self
            .engine
            .send_modeling_cmd(
                &self.engine_batch,
                uuid::Uuid::new_v4(),
                crate::execution::SourceRange::default(),
                &ModelingCmd::from(mcmd::TakeSnapshot::builder().format(ImageFormat::Png).build()),
            )
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;

        let OkWebSocketResponseData::Modeling {
            modeling_response: OkModelingCmdResponse::TakeSnapshot(contents),
        } = resp
        else {
            return Err(ExecError::BadPng(format!(
                "Instead of a TakeSnapshot response, the engine returned {resp:?}"
            )));
        };
        Ok(contents)
    }

    /// Export the current scene as a CAD file.
    pub async fn export(
        &self,
        format: kittycad_modeling_cmds::format::OutputFormat3d,
    ) -> Result<Vec<kittycad_modeling_cmds::websocket::RawFile>, KclError> {
        self.export_with_compression(format, None).await
    }

    /// Export with response compression understood by the calling client.
    pub async fn export_with_compression(
        &self,
        format: kittycad_modeling_cmds::format::OutputFormat3d,
        compression: Option<kittycad_modeling_cmds::shared::CompressionType>,
    ) -> Result<Vec<kittycad_modeling_cmds::websocket::RawFile>, KclError> {
        self.export_with_source(format.into(), None, compression).await
    }

    /// Export with an optional KCL project, required for native KCL export formats.
    pub async fn export_with_source(
        &self,
        format: kittycad_modeling_cmds::format::Export3dFormat,
        kcl_source: Option<kittycad_modeling_cmds::kcl_project::KclProject>,
        compression: Option<kittycad_modeling_cmds::shared::CompressionType>,
    ) -> Result<Vec<kittycad_modeling_cmds::websocket::RawFile>, KclError> {
        // The provider consumes its own source snapshot across a standalone command.
        let source_batch =
            matches!(format, kittycad_modeling_cmds::format::Export3dFormat::Kcl(_)).then(|| self.engine_batch.fresh());
        let resp = self
            .engine
            .send_modeling_cmd(
                source_batch.as_ref().unwrap_or(&self.engine_batch),
                uuid::Uuid::new_v4(),
                crate::SourceRange::default(),
                &kittycad_modeling_cmds::ModelingCmd::Export3d(
                    kittycad_modeling_cmds::Export3d::builder()
                        .entity_ids(vec![])
                        .maybe_compression(compression)
                        .maybe_kcl_source(kcl_source)
                        .format(format)
                        .build(),
                ),
            )
            .await?;

        let kittycad_modeling_cmds::websocket::OkWebSocketResponseData::Export { files } = resp else {
            return Err(KclError::new_internal(crate::errors::KclErrorDetails::new(
                format!("Expected Export response, got {resp:?}",),
                vec![SourceRange::default()],
            )));
        };

        Ok(files)
    }

    /// Export the current scene as a STEP file.
    pub async fn export_step(
        &self,
        deterministic_time: bool,
    ) -> Result<Vec<kittycad_modeling_cmds::websocket::RawFile>, KclError> {
        let files = self
            .export(kittycad_modeling_cmds::format::OutputFormat3d::Step(
                kittycad_modeling_cmds::format::step::export::Options::builder()
                    .coords(*kittycad_modeling_cmds::coord::KITTYCAD)
                    .maybe_created(if deterministic_time {
                        Some("2021-01-01T00:00:00Z".parse().map_err(|e| {
                            KclError::new_internal(crate::errors::KclErrorDetails::new(
                                format!("Failed to parse date: {e}"),
                                vec![SourceRange::default()],
                            ))
                        })?)
                    } else {
                        None
                    })
                    .build(),
            ))
            .await?;

        Ok(files)
    }

    pub async fn close(&self) {
        self.engine.close().await;
    }
}

pub use kcl_api::ArtifactId;

pub fn cmd_id_ref_to_artifact_id(id: &ModelingCmdId) -> ArtifactId {
    ArtifactId::new(*id.as_ref())
}

#[cfg(test)]
pub(crate) async fn parse_execute(code: &str) -> Result<ExecTestResults, KclError> {
    parse_execute_with_project_dir(code, None).await
}

#[cfg(test)]
pub(crate) async fn parse_execute_with_project_dir(
    code: &str,
    project_directory: Option<TypedPath>,
) -> Result<ExecTestResults, KclError> {
    parse_execute_inner(code, project_directory, false).await
}

/// A mock-engine executor context for tests that need to inspect the context
/// (e.g. the engine's batch queue) even when execution fails.
#[cfg(test)]
pub(crate) fn new_mock_executor_context(project_directory: Option<TypedPath>) -> ExecutorContext {
    ExecutorContext {
        engine: Arc::new(EngineManager::new_mock()),
        cache: Cache::default(),
        engine_batch: EngineBatchContext::default(),
        fs: crate::fs::new_file_system_handle(crate::fs::FileManager::new()),
        settings: ExecutorSettings {
            project_directory,
            ..Default::default()
        },
        context_type: ContextType::Mock,
        execution_callbacks: Default::default(),
        node_path_format: Default::default(),
        machine_call_depth_limit: crate::execution::machine::DEFAULT_MACHINE_CALL_DEPTH_LIMIT,
        configure_engine_render: true,
        needs_oit: Default::default(),
    }
}

/// Like [`parse_execute_with_project_dir`], but missing names are explained
/// for user declarations too, not only std's. Only for tests of the `added_in`
/// hint itself, which std gives no declaration to exercise yet.
#[cfg(test)]
pub(crate) async fn parse_execute_hinting_all(
    code: &str,
    project_directory: Option<TypedPath>,
) -> Result<ExecTestResults, KclError> {
    parse_execute_inner(code, project_directory, true).await
}

#[cfg(test)]
async fn parse_execute_inner(
    code: &str,
    project_directory: Option<TypedPath>,
    hint_all_not_yet_added: bool,
) -> Result<ExecTestResults, KclError> {
    let program = crate::Program::parse_no_errs(code)?;

    let exec_ctxt = new_mock_executor_context(project_directory);
    let mut exec_state = ExecState::new(&exec_ctxt);
    exec_state.global.hint_all_not_yet_added = hint_all_not_yet_added;
    let result = exec_ctxt.run(&program, &mut exec_state).await?;

    Ok(ExecTestResults {
        program,
        mem_env: result.0,
        exec_ctxt,
        exec_state,
    })
}

#[cfg(test)]
#[derive(Debug)]
pub(crate) struct ExecTestResults {
    program: crate::Program,
    mem_env: EnvironmentRef,
    exec_ctxt: ExecutorContext,
    exec_state: ExecState,
}

#[cfg(test)]
impl ExecTestResults {
    pub(crate) fn root_module_artifact_commands(&self) -> &[ArtifactCommand] {
        &self.exec_state.global.root_module_artifacts.commands
    }

    /// The diagnostics the run reported. Non-fatal issues, such as use of an
    /// experimental feature without the opt-in, are recorded here rather than
    /// returned as an error, so this is the only place a test can see them.
    pub(crate) fn issues(&self) -> &[CompilationIssue] {
        self.exec_state.issues()
    }

    /// The value bound to `name` after the run. Panics when the variable is
    /// absent, because a test that names a variable the program does not
    /// declare is broken rather than failing.
    #[track_caller]
    pub(crate) fn variable(&self, name: &str) -> KclValue {
        self.exec_state
            .stack()
            .memory
            .get_from_unchecked(name, self.mem_env)
            .unwrap()
    }
}

/// There are several places where we want to traverse a KCL program or find a symbol in it,
/// but because KCL modules can import each other, we need to traverse multiple programs.
/// This stores multiple programs, keyed by their module ID for quick access.
pub struct ProgramLookup {
    pub(crate) node_path_format: NodePathFormat,
    programs: IndexMap<ModuleId, Arc<crate::parsing::ast::types::Node<crate::parsing::ast::types::Program>>>,
}

impl ProgramLookup {
    pub fn new(
        current: crate::parsing::ast::types::Node<crate::parsing::ast::types::Program>,
        module_infos: state::ModuleInfoMap,
    ) -> Self {
        let mut programs = IndexMap::with_capacity(module_infos.len());
        for (id, info) in module_infos {
            if let ModuleRepr::Kcl(program, _) = info.repr {
                programs.insert(id, program);
            }
        }
        programs.insert(ModuleId::default(), Arc::new(current));
        Self {
            programs,
            node_path_format: NodePathFormat::Current,
        }
    }

    pub fn program_for_module(
        &self,
        module_id: ModuleId,
    ) -> Option<&crate::parsing::ast::types::Node<crate::parsing::ast::types::Program>> {
        self.programs.get(&module_id).map(Arc::as_ref)
    }
}

#[cfg(test)]
mod tests {
    use kcl_api::NumericType;
    use pretty_assertions::assert_eq;

    use super::*;
    use crate::ModuleId;
    use crate::errors::KclErrorDetails;
    use crate::errors::Severity;
    use crate::execution::kcl_value::TypeDef;
    use crate::execution::memory::Stack;
    use crate::execution::types::RuntimeType;

    macro_rules! kcl_input {
        ($file:literal) => {
            include_str!(concat!("../../e2e/executor/inputs/", $file, ".kcl"))
        };
    }

    #[cfg(not(target_arch = "wasm32"))]
    #[tokio::test]
    async fn native_websocket_sends_entrypoint_kcl_version() {
        use tokio::io::AsyncReadExt;
        use tokio::io::AsyncWriteExt;

        for (source, expected) in [
            ("", "1.0"),
            ("@settings(defaultLengthUnit = mm)", "1.0"),
            ("@settings(kclVersion = 2.0)", "2.0"),
            ("@settings(kclVersion = \"3.0-preview\")", "3.0-preview"),
            ("@settings(kclVersion = 3.0)", "3.0"),
            ("@settings(kclVersion = \"3.0\")", "3.0"),
        ] {
            let program = crate::Program::parse_no_errs(source).unwrap();
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let address = listener.local_addr().unwrap();
            let request = tokio::spawn(async move {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                let mut buffer = [0; 1024];
                while !request.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
                    let count = socket.read(&mut buffer).await.unwrap();
                    assert_ne!(count, 0, "connection closed before sending HTTP headers");
                    request.extend_from_slice(&buffer[..count]);
                }
                // Inspect the handshake without starting an engine session.
                socket
                    .write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                    .await
                    .unwrap();
                String::from_utf8(request).unwrap()
            });
            let mut client = kittycad::Client::new("test-token");
            client.set_base_url(format!("http://{address}"));
            let result = tokio::time::timeout(
                std::time::Duration::from_secs(5),
                ExecutorContext::new(&client, Default::default(), program.language_version().unwrap()),
            )
            .await
            .unwrap();
            assert!(result.is_err(), "the test server deliberately rejects the upgrade");
            let request = tokio::time::timeout(std::time::Duration::from_secs(5), request)
                .await
                .unwrap()
                .unwrap();
            let target = request.lines().next().unwrap().split_whitespace().nth(1).unwrap();
            let url = url::Url::parse(&format!("http://localhost{target}")).unwrap();
            let versions: Vec<_> = url
                .query_pairs()
                .filter(|(key, _)| key == "kcl_version")
                .map(|(_, value)| value.into_owned())
                .collect();
            assert_eq!(versions, vec![expected]);
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    mod recording_transport {
        use std::collections::HashMap;

        use kcmc::websocket::WebSocketRequest;
        use kcmc::websocket::WebSocketResponse;
        use tokio::sync::RwLock;
        use uuid::Uuid;

        use super::*;
        use crate::engine::engine_manager::EngineTransport;
        use crate::engine::engine_manager::TransportCloseError;

        pub(super) struct RecordingTransport {
            pub(super) inner: Arc<Box<dyn EngineTransport>>,
            pub(super) requests: Arc<RwLock<Vec<WebSocketRequest>>>,
        }

        #[async_trait::async_trait]
        impl EngineTransport for RecordingTransport {
            async fn inner_fire_modeling_cmd(
                &self,
                cmd_id: Uuid,
                source_range: SourceRange,
                cmd: WebSocketRequest,
                id_to_source_range: HashMap<Uuid, SourceRange>,
            ) -> Result<(), KclError> {
                self.requests.write().await.push(cmd.clone());
                self.inner
                    .inner_fire_modeling_cmd(cmd_id, source_range, cmd, id_to_source_range)
                    .await
            }

            async fn inner_send_modeling_cmd(
                &self,
                cmd_id: Uuid,
                source_range: SourceRange,
                cmd: WebSocketRequest,
                id_to_source_range: HashMap<Uuid, SourceRange>,
            ) -> Result<WebSocketResponse, KclError> {
                self.requests.write().await.push(cmd.clone());
                self.inner
                    .inner_send_modeling_cmd(cmd_id, source_range, cmd, id_to_source_range)
                    .await
            }

            async fn close(&self) -> Result<(), TransportCloseError> {
                self.inner.close().await
            }
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    #[tokio::test]
    async fn scene_reset_sends_entrypoint_kcl_version() {
        use kcmc::websocket::WebSocketRequest;
        use tokio::sync::RwLock;

        use self::recording_transport::RecordingTransport;

        for (source, expected) in [
            ("", "1.0"),
            ("@settings(kclVersion = 2.0)", "2.0"),
            ("@settings(kclVersion = \"3.0-preview\")", "3.0-preview"),
            ("@settings(kclVersion = 3.0)", "3.0"),
        ] {
            let requests = Arc::new(RwLock::new(Vec::new()));
            let mut engine = EngineManager::new_mock();
            engine.transport = Arc::new(Box::new(RecordingTransport {
                inner: engine.transport.clone(),
                requests: requests.clone(),
            }));
            let ctx = ExecutorContext::new_with_engine(
                Arc::new(engine),
                ExecutorSettings {
                    geometry_only: true,
                    ..Default::default()
                },
            );
            let program = crate::Program::parse_no_errs(source).unwrap();
            let mut exec_state = ExecState::new(&ctx);

            ctx.send_clear_scene(
                Some(program.language_version().unwrap()),
                &mut exec_state,
                Default::default(),
            )
            .await
            .unwrap();

            let version_commands: Vec<_> = {
                let requests = requests.read().await;
                requests
                    .iter()
                    .flat_map(|request| match request {
                        WebSocketRequest::ModelingCmdReq(request) => vec![&request.cmd],
                        WebSocketRequest::ModelingCmdBatchReq(batch) => {
                            batch.requests.iter().map(|request| &request.cmd).collect()
                        }
                        _ => vec![],
                    })
                    .filter_map(|cmd| match cmd {
                        kcmc::ModelingCmd::SetKclVersion(_) => Some(serde_json::to_value(cmd).unwrap()),
                        _ => None,
                    })
                    .collect()
            };
            assert_eq!(
                version_commands,
                vec![serde_json::json!({"type": "set_kcl_version", "kcl_version": expected})],
                "{source}"
            );
            ctx.close().await;
        }
    }

    #[test]
    fn clone_with_fresh_execution_batch_keeps_call_depth_limit() {
        let mut ctx = new_mock_executor_context(None);
        ctx.machine_call_depth_limit = 123;
        let cloned = ctx.clone_with_fresh_execution_batch();
        assert_eq!(cloned.machine_call_depth_limit, 123);
    }

    #[tokio::test]
    async fn appearance_oit_deferral() {
        for (geometry_only, enable_ssao, opacity) in [
            (true, true, 60),
            (false, true, 60),
            (true, false, 60),
            (true, true, 100),
        ] {
            let ctx = ExecutorContext::new_mock(Some(ExecutorSettings {
                geometry_only,
                enable_ssao,
                ..Default::default()
            }))
            .await;
            let code = format!(
                r##"@settings(kclVersion = 3.0)
profile = sketch(on = XY) {{
  c = circle(center = [var 0mm, var 0mm], start = [var 1mm, var 0mm])
}}
body = extrude(region(segments = [profile.c]), length = 2mm)
appearance(body, color = "#dba09a", opacity = {opacity})
"##
            );
            let program = crate::Program::parse_no_errs(&code).unwrap();
            let mut state = ExecState::new(&ctx);
            ctx.run(&program, &mut state).await.unwrap();

            let needs_oit = enable_ssao && opacity < 100;
            assert_eq!(ctx.needs_oit.load(Ordering::Relaxed), needs_oit);
            let sent_oit = state.global.root_module_artifacts.commands.iter().any(|command| {
                matches!(&command.command, ModelingCmd::SetOrderIndependentTransparency(command) if command.enabled == Some(true))
            });
            assert_eq!(sent_oit, needs_oit && !geometry_only);

            let cloned = ctx.clone_with_fresh_execution_batch();
            assert!(Arc::ptr_eq(&ctx.needs_oit, &cloned.needs_oit));
            for _ in 0..2 {
                cloned.enable_engine_graphics(&mut state).await.unwrap();
                assert_eq!(state.geometry_only(), geometry_only);
                cloned.disable_engine_graphics(&mut state).await.unwrap();
                assert_eq!(state.geometry_only(), geometry_only);
                assert_eq!(cloned.needs_oit.load(Ordering::Relaxed), needs_oit);
            }
            ctx.send_clear_scene(Some(program.kcl_version), &mut state, SourceRange::synthetic())
                .await
                .unwrap();
            assert!(!cloned.needs_oit.load(Ordering::Relaxed));
            ctx.close().await;
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn concurrent_foreign_import_preserves_artifact_command() {
        let tmpdir = tempfile::TempDir::with_prefix("zma_foreign_import_artifact").unwrap();
        tokio::fs::write(tmpdir.path().join("cube.obj"), "o cube\n")
            .await
            .unwrap();

        let program = crate::Program::parse_no_errs("import \"cube.obj\" as cube\n\nmodel = cube\n").unwrap();
        let ctx = new_mock_executor_context(Some(crate::TypedPath(tmpdir.path().into())));
        let mut exec_state = ExecState::new(&ctx);
        let (main_ref, _) = ctx.run(&program, &mut exec_state).await.unwrap();
        let outcome = exec_state
            .into_exec_outcome(main_ref, &ctx)
            .await
            .expect("foreign import execution should produce an outcome");
        ctx.close().await;

        let KclValueView::ImportedGeometry(imported) = &outcome.variables["model"] else {
            panic!("model should be imported geometry");
        };
        let artifact_id = ArtifactId::new(imported.id);
        let Some(Artifact::ImportedGeometry(artifact)) = outcome.artifact_graph.get(&artifact_id) else {
            panic!("foreign import should produce an imported geometry artifact");
        };
        assert_eq!(artifact.id, artifact_id);
        assert!(!artifact.code_ref.node_path.is_empty());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn nested_import_preserves_inner_error_and_backtrace() {
        // The imported modules live in an in-memory file system under a
        // synthetic project directory, so parallel tests share no on-disk
        // state and there is nothing to clean up even if the process is
        // killed.
        let project_dir = crate::TypedPath::new("/zma-kcl-import-error");
        let main_path = project_dir.join("main.kcl");
        let assembly_path = project_dir.join("assembly.kcl");
        let main_code = "import assemblyValue from \"assembly.kcl\"\n\nassemblyValue\n";
        // Key each module by the same join that import resolution performs, so
        // the lookup matches on every platform.
        let files = [
            (
                project_dir.join("broken.kcl").to_string(),
                b"export brokenValue = missingName + 1\n".to_vec(),
            ),
            (
                assembly_path.to_string(),
                b"import brokenValue from \"broken.kcl\"\n\nexport assemblyValue = brokenValue\n".to_vec(),
            ),
        ]
        .into_iter()
        .collect();
        let fs = crate::fs::new_file_system_handle(crate::InMemoryFiles::new(files));
        let settings = ExecutorSettings {
            project_directory: Some(project_dir),
            current_file: Some(main_path.clone()),
            ..Default::default()
        };
        let program = crate::Program::parse_no_errs(main_code).unwrap();

        let assert_error = |error: &KclErrorWithOutputs| {
            let KclError::UndefinedValue { details, name } = &error.error else {
                panic!("expected UndefinedValue, got {:#?}", error.error);
            };
            assert_eq!(name.as_deref(), Some("missingName"));
            assert_eq!(details.message, "`missingName` is not defined");
            assert_eq!(
                error
                    .error
                    .backtrace()
                    .iter()
                    .map(|frame| frame.fn_name.as_deref())
                    .collect::<Vec<_>>(),
                [Some("import broken.kcl"), Some("import assembly.kcl"), None]
            );
            assert_eq!(
                error
                    .error
                    .backtrace()
                    .iter()
                    .map(|frame| frame.kind)
                    .collect::<Vec<_>>(),
                [
                    kcl_error::BacktraceItemKind::Import,
                    kcl_error::BacktraceItemKind::Import,
                    kcl_error::BacktraceItemKind::Call
                ]
            );

            let report = error.clone().into_miette_report_with_outputs(main_code).unwrap();
            assert!(report.filename.ends_with("broken.kcl"));
            assert_eq!(
                report
                    .related
                    .iter()
                    .map(|related| related.filename.as_str())
                    .collect::<Vec<_>>(),
                [assembly_path.to_string(), main_path.to_string()]
            );

            let rendered = format!("{:?}", miette::Report::new(report));
            assert!(rendered.contains("broken.kcl"));
            assert!(rendered.contains("assembly.kcl"));
            assert!(rendered.contains("main.kcl"));
            assert!(rendered.contains("export brokenValue = missingName + 1"));
            assert!(!rendered.contains("Failed to read contents"));
        };

        let mut mock_ctx = ExecutorContext::new_mock(Some(settings.clone())).await;
        mock_ctx.fs = fs.clone();
        let mock_error = mock_ctx
            .run_mock(
                &program,
                &MockConfig {
                    use_prev_memory: false,
                    ..Default::default()
                },
            )
            .await
            .unwrap_err();
        mock_ctx.close().await;
        assert_error(&mock_error);

        let mut concurrent_ctx = ExecutorContext::new_mock(Some(settings)).await;
        concurrent_ctx.fs = fs;
        let mut exec_state = ExecState::new(&concurrent_ctx);
        let concurrent_error = concurrent_ctx.run(&program, &mut exec_state).await.unwrap_err();
        concurrent_ctx.close().await;
        assert_error(&concurrent_error);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn function_error_across_import_keeps_backtrace_innermost_first() {
        // A function defined in an imported module fails when the importing
        // module calls it: function frames and the import frame must stay in
        // one innermost-first chain.
        let project_dir = crate::TypedPath::new("/zma-kcl-import-fn-error");
        let main_path = project_dir.join("main.kcl");
        let main_code = "import assemblyValue from \"assembly.kcl\"\n\nassemblyValue\n";
        let files = [
            (
                project_dir.join("helper.kcl").to_string(),
                b"export fn inner() { return missingName }\nexport fn outer() { return inner() }\n".to_vec(),
            ),
            (
                project_dir.join("assembly.kcl").to_string(),
                b"import outer from \"helper.kcl\"\n\nexport assemblyValue = outer()\n".to_vec(),
            ),
        ]
        .into_iter()
        .collect();
        let fs = crate::fs::new_file_system_handle(crate::InMemoryFiles::new(files));
        let settings = ExecutorSettings {
            project_directory: Some(project_dir.clone()),
            current_file: Some(main_path),
            ..Default::default()
        };
        let program = crate::Program::parse_no_errs(main_code).unwrap();

        let assert_error = |error: &KclErrorWithOutputs| {
            assert!(
                matches!(&error.error, KclError::UndefinedValue { .. }),
                "expected UndefinedValue, got {:#?}",
                error.error
            );
            assert_eq!(
                error
                    .error
                    .backtrace()
                    .iter()
                    .map(|frame| frame.fn_name.as_deref())
                    .collect::<Vec<_>>(),
                [Some("inner"), Some("outer"), Some("import assembly.kcl"), None]
            );
            assert_eq!(
                error
                    .error
                    .backtrace()
                    .iter()
                    .map(|frame| frame.kind)
                    .collect::<Vec<_>>(),
                [
                    kcl_error::BacktraceItemKind::Call,
                    kcl_error::BacktraceItemKind::Call,
                    kcl_error::BacktraceItemKind::Import,
                    kcl_error::BacktraceItemKind::Call
                ]
            );

            let report = error.clone().into_miette_report_with_outputs(main_code).unwrap();
            assert!(report.filename.ends_with("helper.kcl"));
            assert_eq!(
                report
                    .related
                    .iter()
                    .map(|related| related.filename.as_str())
                    .collect::<Vec<_>>(),
                [
                    project_dir.join("assembly.kcl").to_string(),
                    project_dir.join("main.kcl").to_string()
                ]
            );
            let rendered = format!("{:?}", miette::Report::new(report));
            assert!(rendered.contains("return missingName"));
            assert!(!rendered.contains("Failed to read contents"));
        };

        let mut mock_ctx = ExecutorContext::new_mock(Some(settings.clone())).await;
        mock_ctx.fs = fs.clone();
        let mock_error = mock_ctx
            .run_mock(
                &program,
                &MockConfig {
                    use_prev_memory: false,
                    ..Default::default()
                },
            )
            .await
            .unwrap_err();
        mock_ctx.close().await;
        assert_error(&mock_error);

        let mut concurrent_ctx = ExecutorContext::new_mock(Some(settings)).await;
        concurrent_ctx.fs = fs;
        let mut exec_state = ExecState::new(&concurrent_ctx);
        let concurrent_error = concurrent_ctx.run(&program, &mut exec_state).await.unwrap_err();
        concurrent_ctx.close().await;
        assert_error(&concurrent_error);
    }

    /// Convenience function to get a JSON value from memory and unwrap.
    #[track_caller]
    fn mem_get_json(memory: &Stack, env: EnvironmentRef, name: &str) -> KclValue {
        memory.memory.get_from_unchecked(name, env).unwrap()
    }

    async fn execute_variables_with_backend(
        code: &str,
        backend: memory::MemoryBackendKind,
    ) -> IndexMap<String, KclValueView> {
        execute_outcome_with_backend(code, backend).await.variables
    }

    async fn execute_outcome_with_backend(code: &str, backend: memory::MemoryBackendKind) -> ExecOutcome {
        let program = crate::Program::parse_no_errs(code).unwrap();
        let ctx = ExecutorContext::new_mock(None).await;
        let mut exec_state = ExecState::new_with_memory_backend(&ctx, backend);
        let (env_ref, _) = ctx.run(&program, &mut exec_state).await.unwrap();
        let outcome = exec_state
            .into_exec_outcome(env_ref, &ctx)
            .await
            .expect("test execution outcome should collect variables");
        ctx.close().await;
        outcome
    }

    async fn execute_error_variables_with_backend(
        code: &str,
        backend: memory::MemoryBackendKind,
    ) -> IndexMap<String, KclValueView> {
        let program = crate::Program::parse_no_errs(code).unwrap();
        let ctx = ExecutorContext::new_mock(None).await;
        let mut exec_state = ExecState::new_with_memory_backend(&ctx, backend);
        let error = ctx.run(&program, &mut exec_state).await.unwrap_err();
        ctx.close().await;
        error.variables
    }

    async fn execute_project_variables_with_backend(
        main_code: &str,
        files: &[(&str, &str)],
        backend: memory::MemoryBackendKind,
    ) -> IndexMap<String, KclValueView> {
        let tmpdir = tempfile::TempDir::with_prefix("zma_kcl_memory_backend_project").unwrap();
        for (name, contents) in files {
            tokio::fs::write(tmpdir.path().join(name), contents).await.unwrap();
        }

        let program = crate::Program::parse_no_errs(main_code).unwrap();
        let ctx = ExecutorContext {
            engine: Arc::new(EngineManager::new_mock()),
            cache: Cache::default(),
            engine_batch: EngineBatchContext::default(),
            fs: crate::fs::new_file_system_handle(crate::fs::FileManager::new()),
            settings: ExecutorSettings {
                project_directory: Some(crate::TypedPath(tmpdir.path().into())),
                ..Default::default()
            },
            context_type: ContextType::Mock,
            execution_callbacks: Default::default(),
            node_path_format: Default::default(),
            machine_call_depth_limit: crate::execution::machine::DEFAULT_MACHINE_CALL_DEPTH_LIMIT,
            configure_engine_render: true,
            needs_oit: Default::default(),
        };
        let mut exec_state = ExecState::new_with_memory_backend(&ctx, backend);
        let (env_ref, _) = ctx.run(&program, &mut exec_state).await.unwrap();
        let outcome = exec_state
            .into_exec_outcome(env_ref, &ctx)
            .await
            .expect("test execution outcome should collect variables");
        ctx.close().await;
        outcome.variables
    }

    async fn run_with_caching_variables_with_backend(
        code: &str,
        backend: memory::MemoryBackendKind,
    ) -> IndexMap<String, KclValueView> {
        let _backend = memory::MemoryBackendKind::override_for_test(backend);

        let ctx = ExecutorContext::new_with_engine(Arc::new(EngineManager::new_mock()), Default::default());
        let program = crate::Program::parse_no_errs(code).unwrap();
        ctx.run_with_caching(program.clone()).await.unwrap();
        let cached = ctx.run_with_caching(program).await.unwrap();

        ctx.close().await;
        cached.variables
    }

    async fn run_mock_variables_with_backend(
        code: &str,
        backend: memory::MemoryBackendKind,
    ) -> IndexMap<String, KclValueView> {
        let _backend = memory::MemoryBackendKind::override_for_test(backend);

        let ctx = ExecutorContext::new_mock(None).await;
        let first = crate::Program::parse_no_errs("x = 2").unwrap();
        ctx.run_mock(
            &first,
            &MockConfig {
                use_prev_memory: false,
                ..Default::default()
            },
        )
        .await
        .unwrap();

        let program = crate::Program::parse_no_errs(code).unwrap();
        let outcome = ctx.run_mock(&program, &MockConfig::default()).await.unwrap();

        ctx.close().await;
        outcome.variables
    }

    fn sorted_variable_keys(variables: &IndexMap<String, KclValueView>) -> Vec<String> {
        let mut keys = variables.keys().cloned().collect::<Vec<_>>();
        keys.sort();
        keys
    }

    async fn collect_backend_results<T, Fut>(
        mut run: impl FnMut(memory::MemoryBackendKind) -> Fut,
    ) -> Vec<(memory::MemoryBackendKind, T)>
    where
        Fut: std::future::Future<Output = T>,
    {
        let all = memory::MemoryBackendKind::all();
        let mut results = Vec::with_capacity(all.len());
        for &kind in all {
            results.push((kind, run(kind).await));
        }
        results
    }

    fn assert_backend_results_match<T>(results: &[(memory::MemoryBackendKind, T)])
    where
        T: std::fmt::Debug + PartialEq,
    {
        let (first, rest) = results.split_first().expect("expected at least one memory backend");
        let (first_kind, first_result) = first;
        for (kind, result) in rest {
            assert_eq!(
                result, first_result,
                "memory kind {kind:?} doesn't match {first_kind:?}"
            );
        }
    }

    fn assert_backend_variable_results_match_expected_keys(
        results: &[(memory::MemoryBackendKind, IndexMap<String, KclValueView>)],
        expected_keys: &[&str],
    ) {
        let (first_kind, first_variables) = results.first().expect("expected at least one memory backend");
        let expected_keys = expected_keys.iter().map(|key| (*key).to_owned()).collect::<Vec<_>>();
        assert_eq!(
            sorted_variable_keys(first_variables),
            expected_keys,
            "memory kind {first_kind:?} doesn't match expected variables"
        );
        assert_backend_results_match(results);
    }

    fn assert_number_variable(variables: &IndexMap<String, KclValueView>, key: &str, expected: f64) {
        let value = variables.get(key).unwrap_or_else(|| panic!("missing variable `{key}`"));
        let KclValueView::Number { value, .. } = value else {
            panic!("expected `{key}` to be a number, got {value:?}");
        };
        assert_eq!(*value, expected, "{key}: {value:?}");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn exec_outcome_variables_match_between_memory_backends() {
        let code = "x = 2\ny = x + 1\narr = [x, y]";

        let results = collect_backend_results(|kind| execute_variables_with_backend(code, kind)).await;

        assert_backend_variable_results_match_expected_keys(&results, &["arr", "x", "y"]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn error_output_variables_match_between_memory_backends() {
        let code = "x = 2\ny = missing + 1";

        let results = collect_backend_results(|kind| execute_error_variables_with_backend(code, kind)).await;

        assert_backend_variable_results_match_expected_keys(&results, &["x"]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn cached_execution_variables_match_between_memory_backends() {
        let code = "x = 2\ny = x + 1";

        let results = collect_backend_results(|kind| run_with_caching_variables_with_backend(code, kind)).await;

        assert_backend_variable_results_match_expected_keys(&results, &["x", "y"]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn mock_execution_variables_match_between_memory_backends() {
        let code = "y = x + 1";

        let results = collect_backend_results(|kind| run_mock_variables_with_backend(code, kind)).await;

        assert_backend_variable_results_match_expected_keys(&results, &["y"]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn module_imports_and_exported_closures_match_between_memory_backends() {
        let module_code = r#"
export base = 40

export fn addBase(n) {
  return n + base
}
"#;
        let main_code = r#"
import base, addBase from 'math.kcl'
import 'math.kcl'

named = addBase(n = 2)
qualified = math::addBase(n = 1)
direct = math::base
"#;

        let files = [("math.kcl", module_code)];
        let results =
            collect_backend_results(|kind| execute_project_variables_with_backend(main_code, &files, kind)).await;

        let (_, first_variables) = results.first().expect("expected at least one memory backend");
        assert_number_variable(first_variables, "named", 42.0);
        assert_number_variable(first_variables, "qualified", 41.0);
        assert_number_variable(first_variables, "direct", 40.0);
        assert_backend_results_match(&results);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn sketch_block_variables_match_between_memory_backends() {
        let code = r#"
sketch001 = sketch(on = XY) {
  line1 = line(start = [0, 0], end = [1, 0])
  line2 = line(start = [1, 0], end = [0, 1])
}
lineCount = 2
"#;

        let results = collect_backend_results(|kind| execute_variables_with_backend(code, kind)).await;

        let (_, first_variables) = results.first().expect("expected at least one memory backend");
        assert!(first_variables.contains_key("sketch001"), "actual: {first_variables:?}");
        assert_number_variable(first_variables, "lineCount", 2.0);
        assert_backend_results_match(&results);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn tag_call_stack_lookup_matches_between_memory_backends() {
        let code = r#"
sketch001 = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> xLine(length = 10, tag = $seg01)

segLength = segLen(seg01)
"#;

        let results = collect_backend_results(|kind| execute_variables_with_backend(code, kind)).await;

        let (_, first_variables) = results.first().expect("expected at least one memory backend");
        assert_number_variable(first_variables, "segLength", 10.0);
        assert_backend_results_match(&results);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_execute_warn() {
        let text = "@blah";
        let result = parse_execute(text).await.unwrap();
        let errs = result.exec_state.issues();
        assert_eq!(errs.len(), 1);
        assert_eq!(errs[0].severity, crate::errors::Severity::Warning);
        assert!(
            errs[0].message.contains("Unknown annotation"),
            "unexpected warning message: {}",
            errs[0].message
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_execute_fn_definitions() {
        let ast = r#"fn def(@x) {
  return x
}
fn ghi(@x) {
  return x
}
fn jkl(@x) {
  return x
}
fn hmm(@x) {
  return x
}

yo = 5 + 6

abc = 3
identifierGuy = 5
part001 = startSketchOn(XY)
|> startProfile(at = [-1.2, 4.83])
|> line(end = [2.8, 0])
|> angledLine(angle = 100 + 100, length = 3.01)
|> angledLine(angle = abc, length = 3.02)
|> angledLine(angle = def(yo), length = 3.03)
|> angledLine(angle = ghi(2), length = 3.04)
|> angledLine(angle = jkl(yo) + 2, length = 3.05)
|> close()
yo2 = hmm([identifierGuy + 5])"#;

        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn multiple_sketch_blocks_do_not_reuse_on_cache_name() {
        let code = r#"
firstProfile = sketch(on = XY) {
  edge1 = line(start = [var 0mm, var 0mm], end = [var 4mm, var 0mm])
  edge2 = line(start = [var 4mm, var 0mm], end = [var 4mm, var 3mm])
  edge3 = line(start = [var 4mm, var 3mm], end = [var 0mm, var 3mm])
  edge4 = line(start = [var 0mm, var 3mm], end = [var 0mm, var 0mm])
  coincident([edge1.end, edge2.start])
  coincident([edge2.end, edge3.start])
  coincident([edge3.end, edge4.start])
  coincident([edge4.end, edge1.start])
}

secondProfile = sketch(on = offsetPlane(XY, offset = 6mm)) {
  edge5 = line(start = [var 1mm, var 1mm], end = [var 5mm, var 1mm])
  edge6 = line(start = [var 5mm, var 1mm], end = [var 5mm, var 4mm])
  edge7 = line(start = [var 5mm, var 4mm], end = [var 1mm, var 4mm])
  edge8 = line(start = [var 1mm, var 4mm], end = [var 1mm, var 1mm])
  coincident([edge5.end, edge6.start])
  coincident([edge6.end, edge7.start])
  coincident([edge7.end, edge8.start])
  coincident([edge8.end, edge5.start])
}

firstSolid = extrude(region(point = [2mm, 1mm], sketch = firstProfile), length = 2mm)
secondSolid = extrude(region(point = [2mm, 2mm], sketch = secondProfile), length = 2mm)
"#;

        let result = parse_execute(code).await.unwrap();
        assert!(result.exec_state.issues().is_empty());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn sketch_block_artifact_preserves_standard_plane_name() {
        let code = r#"
sketch001 = sketch(on = -YZ) {
  line1 = line(start = [var 0mm, var 0mm], end = [var 1mm, var 1mm])
}
"#;

        let result = parse_execute(code).await.unwrap();
        let sketch_blocks = result
            .exec_state
            .global
            .artifacts
            .graph
            .values()
            .filter_map(|artifact| match artifact {
                Artifact::SketchBlock(block) => Some(block),
                _ => None,
            })
            .collect::<Vec<_>>();

        assert_eq!(sketch_blocks.len(), 1);
        assert_eq!(sketch_blocks[0].standard_plane, Some(crate::engine::PlaneName::NegYz));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn issue_10639_blend_example_with_two_sketch_blocks_executes() {
        let code = r#"
sketch001 = sketch(on = YZ) {
  line1 = line(start = [var 4.1mm, var -0.1mm], end = [var 5.5mm, var 0mm])
  line2 = line(start = [var 5.5mm, var 0mm], end = [var 5.5mm, var 3mm])
  line3 = line(start = [var 5.5mm, var 3mm], end = [var 3.9mm, var 2.8mm])
  line4 = line(start = [var 4.1mm, var 3mm], end = [var 4.5mm, var -0.2mm])
  coincident([line1.end, line2.start])
  coincident([line2.end, line3.start])
  coincident([line3.end, line4.start])
  coincident([line4.end, line1.start])
}

sketch002 = sketch(on = -XZ) {
  line5 = line(start = [var -5.3mm, var -0.1mm], end = [var -3.5mm, var -0.1mm])
  line6 = line(start = [var -3.5mm, var -0.1mm], end = [var -3.5mm, var 3.1mm])
  line7 = line(start = [var -3.5mm, var 4.5mm], end = [var -5.4mm, var 4.5mm])
  line8 = line(start = [var -5.3mm, var 3.1mm], end = [var -5.3mm, var -0.1mm])
  coincident([line5.end, line6.start])
  coincident([line6.end, line7.start])
  coincident([line7.end, line8.start])
  coincident([line8.end, line5.start])
}

region001 = region(point = [-4.4mm, 2mm], sketch = sketch002)
extrude001 = extrude(region001, length = -2mm, bodyType = SURFACE)
region002 = region(point = [4.8mm, 1.5mm], sketch = sketch001)
extrude002 = extrude(region002, length = -2mm, bodyType = SURFACE)

myBlend = blend([extrude001.sketch.tags.line7, extrude002.sketch.tags.line3])
"#;

        let result = parse_execute(code).await.unwrap();
        assert!(result.exec_state.issues().is_empty());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn issue_10741_point_circle_coincident_executes() {
        let code = r#"
sketch001 = sketch(on = YZ) {
  circle1 = circle(start = [var -2.67mm, var 1.8mm], center = [var -1.53mm, var 0.78mm])
  line1 = line(start = [var -1.05mm, var 2.22mm], end = [var -3.58mm, var -0.78mm])
  coincident([line1.start, circle1])
}
"#;

        let result = parse_execute(code).await.unwrap();
        assert!(
            result
                .exec_state
                .issues()
                .iter()
                .all(|issue| issue.severity != Severity::Error),
            "unexpected execution issues: {:#?}",
            result.exec_state.issues()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_execute_with_pipe_substitutions_unary() {
        let ast = r#"myVar = 3
part001 = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [3, 4], tag = $seg01)
  |> line(end = [
  min([segLen(seg01), myVar]),
  -legLen(hypotenuse = segLen(seg01), leg = myVar)
])
"#;

        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_execute_with_pipe_substitutions() {
        let ast = r#"myVar = 3
part001 = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [3, 4], tag = $seg01)
  |> line(end = [
  min([segLen(seg01), myVar]),
  legLen(hypotenuse = segLen(seg01), leg = myVar)
])
"#;

        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_execute_with_inline_comment() {
        let ast = r#"baseThick = 1
armAngle = 60

baseThickHalf = baseThick / 2
halfArmAngle = armAngle / 2

arrExpShouldNotBeIncluded = [1, 2, 3]
objExpShouldNotBeIncluded = { a = 1, b = 2, c = 3 }

part001 = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> yLine(endAbsolute = 1)
  |> xLine(length = 3.84) // selection-range-7ish-before-this

variableBelowShouldNotBeIncluded = 3
"#;

        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_execute_with_function_literal_in_pipe() {
        let ast = r#"w = 20
l = 8
h = 10

fn thing() {
  return -8
}

firstExtrude = startSketchOn(XY)
  |> startProfile(at = [0,0])
  |> line(end = [0, l])
  |> line(end = [w, 0])
  |> line(end = [0, thing()])
  |> close()
  |> extrude(length = h)"#;

        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_execute_with_function_unary_in_pipe() {
        let ast = r#"w = 20
l = 8
h = 10

fn thing(@x) {
  return -x
}

firstExtrude = startSketchOn(XY)
  |> startProfile(at = [0,0])
  |> line(end = [0, l])
  |> line(end = [w, 0])
  |> line(end = [0, thing(8)])
  |> close()
  |> extrude(length = h)"#;

        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_execute_with_function_array_in_pipe() {
        let ast = r#"w = 20
l = 8
h = 10

fn thing(@x) {
  return [0, -x]
}

firstExtrude = startSketchOn(XY)
  |> startProfile(at = [0,0])
  |> line(end = [0, l])
  |> line(end = [w, 0])
  |> line(end = thing(8))
  |> close()
  |> extrude(length = h)"#;

        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_execute_with_function_call_in_pipe() {
        let ast = r#"w = 20
l = 8
h = 10

fn other_thing(@y) {
  return -y
}

fn thing(@x) {
  return other_thing(x)
}

firstExtrude = startSketchOn(XY)
  |> startProfile(at = [0,0])
  |> line(end = [0, l])
  |> line(end = [w, 0])
  |> line(end = [0, thing(8)])
  |> close()
  |> extrude(length = h)"#;

        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_execute_with_function_sketch() {
        let ast = r#"fn box(h, l, w) {
 myBox = startSketchOn(XY)
    |> startProfile(at = [0,0])
    |> line(end = [0, l])
    |> line(end = [w, 0])
    |> line(end = [0, -l])
    |> close()
    |> extrude(length = h)

  return myBox
}

fnBox = box(h = 3, l = 6, w = 10)"#;

        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_get_member_of_object_with_function_period() {
        let ast = r#"fn box(@obj) {
 myBox = startSketchOn(XY)
    |> startProfile(at = obj.start)
    |> line(end = [0, obj.l])
    |> line(end = [obj.w, 0])
    |> line(end = [0, -obj.l])
    |> close()
    |> extrude(length = obj.h)

  return myBox
}

thisBox = box({start = [0,0], l = 6, w = 10, h = 3})
"#;
        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore] // https://github.com/KittyCAD/modeling-app/issues/3338
    async fn test_object_member_starting_pipeline() {
        let ast = r#"
fn test2() {
  return {
    thing: startSketchOn(XY)
      |> startProfile(at = [0, 0])
      |> line(end = [0, 1])
      |> line(end = [1, 0])
      |> line(end = [0, -1])
      |> close()
  }
}

x2 = test2()

x2.thing
  |> extrude(length = 10)
"#;
        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore] // ignore til we get loops
    async fn test_execute_with_function_sketch_loop_objects() {
        let ast = r#"fn box(obj) {
let myBox = startSketchOn(XY)
    |> startProfile(at = obj.start)
    |> line(end = [0, obj.l])
    |> line(end = [obj.w, 0])
    |> line(end = [0, -obj.l])
    |> close()
    |> extrude(length = obj.h)

  return myBox
}

for var in [{start: [0,0], l: 6, w: 10, h: 3}, {start: [-10,-10], l: 3, w: 5, h: 1.5}] {
  thisBox = box(var)
}"#;

        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore] // ignore til we get loops
    async fn test_execute_with_function_sketch_loop_array() {
        let ast = r#"fn box(h, l, w, start) {
 myBox = startSketchOn(XY)
    |> startProfile(at = [0,0])
    |> line(end = [0, l])
    |> line(end = [w, 0])
    |> line(end = [0, -l])
    |> close()
    |> extrude(length = h)

  return myBox
}

for var in [[3, 6, 10, [0,0]], [1.5, 3, 5, [-10,-10]]] {
  const thisBox = box(var[0], var[1], var[2], var[3])
}"#;

        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_get_member_of_array_with_function() {
        let ast = r#"fn box(@arr) {
 myBox =startSketchOn(XY)
    |> startProfile(at = arr[0])
    |> line(end = [0, arr[1]])
    |> line(end = [arr[2], 0])
    |> line(end = [0, -arr[1]])
    |> close()
    |> extrude(length = arr[3])

  return myBox
}

thisBox = box([[0,0], 6, 10, 3])

"#;
        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_function_cannot_access_future_definitions() {
        let ast = r#"
fn returnX() {
  // x shouldn't be defined yet.
  return x
}

x = 5

answer = returnX()"#;

        let result = parse_execute(ast).await;
        let err = result.unwrap_err();
        assert_eq!(err.message(), "`x` is not defined");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_override_prelude() {
        let text = "PI = 3.0";
        let result = parse_execute(text).await.unwrap();
        let issues = result.exec_state.issues();
        assert!(issues.is_empty(), "issues={issues:#?}");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn type_aliases() {
        let text = r#"@settings(kclVersion = "3.0-preview")
type MyTy = [number; 2]
fn foo(@x: MyTy) {
    return x[0]
}

foo([0, 1])

type Other = MyTy | Helix
"#;
        let result = parse_execute(text).await.unwrap();
        let issues = result.exec_state.issues();
        assert!(issues.is_empty(), "issues={issues:#?}");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_cannot_shebang_in_fn() {
        let ast = r#"
fn foo() {
  #!hello
  return true
}

foo
"#;

        let result = parse_execute(ast).await;
        let err = result.unwrap_err();
        assert_eq!(
            err,
            KclError::new_syntax(KclErrorDetails::new(
                "Unexpected token: #".to_owned(),
                vec![SourceRange::new(14, 15, ModuleId::default())],
            )),
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_pattern_transform_function_cannot_access_future_definitions() {
        let ast = r#"
fn transform(@replicaId) {
  // x shouldn't be defined yet.
  scale = x
  return {
    translate = [0, 0, replicaId * 10],
    scale = [scale, 1, 0],
  }
}

fn layer() {
  return startSketchOn(XY)
    |> circle( center= [0, 0], radius= 1, tag = $tag1)
    |> extrude(length = 10)
}

x = 5

// The 10 layers are replicas of each other, with a transform applied to each.
shape = layer() |> patternTransform(instances = 10, transform = transform)
"#;

        let result = parse_execute(ast).await;
        let err = result.unwrap_err();
        assert_eq!(err.message(), "`x` is not defined",);
    }

    // ADAM: Move some of these into simulation tests.

    #[tokio::test(flavor = "multi_thread")]
    async fn test_math_execute_with_functions() {
        let ast = r#"myVar = 2 + min([100, -1 + legLen(hypotenuse = 5, leg = 3)])"#;
        let result = parse_execute(ast).await.unwrap();
        assert_eq!(
            5.0,
            mem_get_json(result.exec_state.stack(), result.mem_env, "myVar")
                .as_f64()
                .unwrap()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_math_execute() {
        let ast = r#"myVar = 1 + 2 * (3 - 4) / -5 + 6"#;
        let result = parse_execute(ast).await.unwrap();
        assert_eq!(
            7.4,
            mem_get_json(result.exec_state.stack(), result.mem_env, "myVar")
                .as_f64()
                .unwrap()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_string_uppercase() {
        let composed = "\u{e9}";
        let uppercase_composed = "\u{c9}";
        let decomposed = "e\u{301}";
        let uppercase_decomposed = "E\u{301}";
        let code = format!(
            r#"
ascii = string::uppercase("Kcl")
unicode_expansion = string::uppercase("Straße")
uncased = string::uppercase("東京")
empty = string::uppercase("")
composed = string::uppercase("{composed}")
decomposed = string::uppercase("{decomposed}")
piped = "ready" |> string::uppercase()
"#
        );

        let result = parse_execute(&code).await.unwrap();
        for (name, expected) in [
            ("ascii", "KCL"),
            ("unicode_expansion", "STRASSE"),
            ("uncased", "東京"),
            ("empty", ""),
            ("composed", uppercase_composed),
            ("decomposed", uppercase_decomposed),
            ("piped", "READY"),
        ] {
            assert_eq!(
                mem_get_json(result.exec_state.stack(), result.mem_env, name)
                    .as_str()
                    .unwrap(),
                expected,
                "{name}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_string_lowercase() {
        let composed = "\u{c9}";
        let lowercase_composed = "\u{e9}";
        let decomposed = "E\u{301}";
        let lowercase_decomposed = "e\u{301}";
        let expanded = "i\u{307}";
        let code = format!(
            r#"
ascii = string::lowercase("KCL")
final_sigma = string::lowercase("ΟΣ")
medial_sigma = string::lowercase("ΟΣΑ")
unicode_expansion = string::lowercase("İ")
uncased = string::lowercase("東京")
empty = string::lowercase("")
composed = string::lowercase("{composed}")
decomposed = string::lowercase("{decomposed}")
piped = "READY" |> string::lowercase()
"#
        );

        let result = parse_execute(&code).await.unwrap();
        for (name, expected) in [
            ("ascii", "kcl"),
            ("final_sigma", "ος"),
            ("medial_sigma", "οσα"),
            ("unicode_expansion", expanded),
            ("uncased", "東京"),
            ("empty", ""),
            ("composed", lowercase_composed),
            ("decomposed", lowercase_decomposed),
            ("piped", "ready"),
        ] {
            assert_eq!(
                mem_get_json(result.exec_state.stack(), result.mem_env, name)
                    .as_str()
                    .unwrap(),
                expected,
                "{name}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_string_is_equal() {
        let composed = "\u{e9}";
        let decomposed = "e\u{301}";
        let code = format!(
            r#"
exact_same = string::isEqual("KCL", to = "KCL")
exact_different_case = string::isEqual("KCL", to = "kcl")
explicit_case_sensitive = string::isEqual("KCL", to = "kcl", caseInsensitive = false)
case_insensitive_ascii = string::isEqual("KCL", to = "kcl", caseInsensitive = true)
case_fold_expansion = string::isEqual("Straße", to = "STRASSE", caseInsensitive = true)
case_fold_expansion_reversed = string::isEqual("STRASSE", to = "Straße", caseInsensitive = true)
case_fold_sigma = string::isEqual("ος", to = "οσ", caseInsensitive = true)
case_fold_non_turkic = string::isEqual("I", to = "i", caseInsensitive = true)
case_fold_not_turkic = string::isEqual("I", to = "ı", caseInsensitive = true)
empty_same = string::isEqual("", to = "")
empty_different = string::isEqual("", to = "KCL")
exact_without_normalization = string::isEqual("{composed}", to = "{decomposed}")
case_fold_without_normalization = string::isEqual("{composed}", to = "{decomposed}", caseInsensitive = true)
piped = "ready" |> string::isEqual(to = "READY", caseInsensitive = true)
"#
        );

        let result = parse_execute(&code).await.unwrap();
        for (name, expected) in [
            ("exact_same", true),
            ("exact_different_case", false),
            ("explicit_case_sensitive", false),
            ("case_insensitive_ascii", true),
            ("case_fold_expansion", true),
            ("case_fold_expansion_reversed", true),
            ("case_fold_sigma", true),
            ("case_fold_non_turkic", true),
            ("case_fold_not_turkic", false),
            ("empty_same", true),
            ("empty_different", false),
            ("exact_without_normalization", false),
            ("case_fold_without_normalization", false),
            ("piped", true),
        ] {
            assert_eq!(
                mem_get_json(result.exec_state.stack(), result.mem_env, name)
                    .as_bool()
                    .unwrap(),
                expected,
                "{name}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_string_is_equal_inside_sketch_block_is_predicate() {
        let code = r#"
@settings(experimentalFeatures = allow)

sketch(on = XY) {
  stringsAreEqual = string::isEqual("KCL", to = "kcl", caseInsensitive = true)
}
"#;

        parse_execute(code).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_string_trim() {
        let ascii_whitespace = " \t\n";
        let tab = "\t";
        let non_breaking_space = "\u{a0}";
        let em_space = "\u{2003}";
        let ideographic_space = "\u{3000}";
        let zero_width_space = "\u{200b}";
        let decomposed = "e\u{301}";
        let code = format!(
            r#"
ascii = string::trim("{ascii_whitespace}KCL{ascii_whitespace}")
internal = string::trim("  KCL{tab}strings  ")
unicode = string::trim("{non_breaking_space}{em_space}KCL{ideographic_space}")
all_whitespace = string::trim("{ascii_whitespace}{non_breaking_space}")
empty = string::trim("")
unchanged = string::trim("KCL")
without_normalization = string::trim(" {decomposed} ")
non_whitespace = string::trim("{zero_width_space}KCL{zero_width_space}")
piped = "  ready  " |> string::trim()
"#
        );

        let result = parse_execute(&code).await.unwrap();
        let non_whitespace = format!("{zero_width_space}KCL{zero_width_space}");
        for (name, expected) in [
            ("ascii", "KCL"),
            ("internal", "KCL\tstrings"),
            ("unicode", "KCL"),
            ("all_whitespace", ""),
            ("empty", ""),
            ("unchanged", "KCL"),
            ("without_normalization", decomposed),
            ("non_whitespace", non_whitespace.as_str()),
            ("piped", "ready"),
        ] {
            assert_eq!(
                mem_get_json(result.exec_state.stack(), result.mem_env, name)
                    .as_str()
                    .unwrap(),
                expected,
                "{name}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_string_trim_start() {
        let ascii_whitespace = " \t\n";
        let tab = "\t";
        let non_breaking_space = "\u{a0}";
        let em_space = "\u{2003}";
        let ideographic_space = "\u{3000}";
        let zero_width_space = "\u{200b}";
        let decomposed = "e\u{301}";
        let code = format!(
            r#"
ascii = string::trimStart("{ascii_whitespace}KCL{ascii_whitespace}")
internal = string::trimStart("  KCL{tab}strings")
unicode = string::trimStart("{non_breaking_space}{em_space}KCL{ideographic_space}")
all_whitespace = string::trimStart("{ascii_whitespace}{non_breaking_space}")
empty = string::trimStart("")
unchanged = string::trimStart("KCL")
without_normalization = string::trimStart(" {decomposed}")
non_whitespace_prefix = string::trimStart("{zero_width_space}{ascii_whitespace}KCL")
piped = "  ready  " |> string::trimStart()
"#
        );

        let result = parse_execute(&code).await.unwrap();
        let ascii = format!("KCL{ascii_whitespace}");
        let unicode = format!("KCL{ideographic_space}");
        let non_whitespace_prefix = format!("{zero_width_space}{ascii_whitespace}KCL");
        for (name, expected) in [
            ("ascii", ascii.as_str()),
            ("internal", "KCL\tstrings"),
            ("unicode", unicode.as_str()),
            ("all_whitespace", ""),
            ("empty", ""),
            ("unchanged", "KCL"),
            ("without_normalization", decomposed),
            ("non_whitespace_prefix", non_whitespace_prefix.as_str()),
            ("piped", "ready  "),
        ] {
            assert_eq!(
                mem_get_json(result.exec_state.stack(), result.mem_env, name)
                    .as_str()
                    .unwrap(),
                expected,
                "{name}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_string_trim_end() {
        let ascii_whitespace = " \t\n";
        let tab = "\t";
        let non_breaking_space = "\u{a0}";
        let em_space = "\u{2003}";
        let ideographic_space = "\u{3000}";
        let zero_width_space = "\u{200b}";
        let decomposed = "e\u{301}";
        let code = format!(
            r#"
ascii = string::trimEnd("{ascii_whitespace}KCL{ascii_whitespace}")
internal = string::trimEnd("KCL{tab}strings  ")
unicode = string::trimEnd("{non_breaking_space}KCL{em_space}{ideographic_space}")
all_whitespace = string::trimEnd("{ascii_whitespace}{non_breaking_space}")
empty = string::trimEnd("")
unchanged = string::trimEnd("KCL")
without_normalization = string::trimEnd("{decomposed} ")
non_whitespace_suffix = string::trimEnd("KCL{ascii_whitespace}{zero_width_space}")
piped = "  ready  " |> string::trimEnd()
"#
        );

        let result = parse_execute(&code).await.unwrap();
        let ascii = format!("{ascii_whitespace}KCL");
        let unicode = format!("{non_breaking_space}KCL");
        let non_whitespace_suffix = format!("KCL{ascii_whitespace}{zero_width_space}");
        for (name, expected) in [
            ("ascii", ascii.as_str()),
            ("internal", "KCL\tstrings"),
            ("unicode", unicode.as_str()),
            ("all_whitespace", ""),
            ("empty", ""),
            ("unchanged", "KCL"),
            ("without_normalization", decomposed),
            ("non_whitespace_suffix", non_whitespace_suffix.as_str()),
            ("piped", "  ready"),
        ] {
            assert_eq!(
                mem_get_json(result.exec_state.stack(), result.mem_env, name)
                    .as_str()
                    .unwrap(),
                expected,
                "{name}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_string_to_string() {
        // Each case runs on its own so a failure names the expression that
        // produced it rather than collapsing the whole table.
        for (name, expr, expected) in [
            // Every row of the table in the `toString` doc comment appears
            // here, so the documentation cannot drift from the behaviour.
            ("unitless integer", "12", "12"),
            ("unitless fractional", "1.5", "1.5"),
            ("no digits dropped", "0.1 + 0.2", "0.30000000000000004"),
            ("unitless negative", "-7", "-7"),
            ("unitless zero", "0", "0"),
            ("negative zero", "-0", "0"),
            ("count", "3_", "3_"),
            ("millimeters", "12mm", "12mm"),
            ("centimeters", "12cm", "12cm"),
            ("meters", "12m", "12m"),
            ("inches", "1.5in", "1.5in"),
            ("feet", "2ft", "2ft"),
            ("yards", "3yd", "3yd"),
            ("degrees", "90deg", "90deg"),
            ("radians", "1.5rad", "1.5rad"),
            // Arithmetic keeps the unit it started with.
            ("length arithmetic", "2mm + 10mm", "12mm"),
            // Multiplying two lengths exceeds what the type system tracks, so
            // only the numeric component survives.
            ("units the type system loses", "2mm * 10mm", "20"),
            ("unitless arithmetic", "1 + 2", "3"),
        ] {
            let code = format!("actual = string::toString({expr})");
            let result = parse_execute(&code).await.unwrap();

            assert_eq!(
                mem_get_json(result.exec_state.stack(), result.mem_env, "actual")
                    .as_str()
                    .unwrap(),
                expected,
                "case: {name}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_string_to_string_ignores_the_files_default_unit() {
        // A value with no suffix has the file's default unit attached, but that
        // unit was never written down, so neither is it in the output. Reading
        // the result back in a file with a different default gives a different
        // quantity; the guarantee is about the number, not the measurement.
        let code = "@settings(defaultLengthUnit = inch)\nactual = string::toString(12)";
        let result = parse_execute(code).await.unwrap();

        assert_eq!(
            mem_get_json(result.exec_state.stack(), result.mem_env, "actual")
                .as_str()
                .unwrap(),
            "12"
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_string_to_string_rejects_a_non_number() {
        let error = parse_execute(r#"actual = string::toString("already text")"#)
            .await
            .unwrap_err();

        // The declared signature rejects this before the implementation runs,
        // so the diagnostic names the function and both types.
        assert_eq!(
            error.message(),
            "The input argument of `string::toString` requires a value with type `number`, but found a value with type `string`."
        );
        assert!(
            matches!(error, KclError::Argument { .. }),
            "expected an Argument error, found {error:?}"
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_string_to_string_accepts_a_piped_argument() {
        let result = parse_execute("actual = 12mm |> string::toString()").await.unwrap();

        assert_eq!(
            mem_get_json(result.exec_state.stack(), result.mem_env, "actual")
                .as_str()
                .unwrap(),
            "12mm"
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_string_to_string_echoes_how_the_literal_was_written() {
        // Reading the output back is not a supported operation, but for a
        // literal that carries its own units the text still comes out looking
        // like what the author typed, which is what makes it readable.
        for literal in [
            "12",
            "1.5",
            "0.30000000000000004",
            "3_",
            // A fractional count and a negative both have to survive the trip,
            // since the formatter emits them.
            "2.5_",
            "-4_",
            "12mm",
            "-5mm",
            "1.5in",
            "90deg",
            "1.5rad",
        ] {
            let code = format!("actual = string::toString({literal})");
            let result = parse_execute(&code).await.unwrap();

            assert_eq!(
                mem_get_json(result.exec_state.stack(), result.mem_env, "actual")
                    .as_str()
                    .unwrap(),
                literal,
                "literal: {literal}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_string_to_string_spells_out_non_finite_numbers() {
        // Division is unguarded, so these are reachable from ordinary KCL. They
        // convert like any other number: the point of the function is to build
        // a message, and a message about a NaN is exactly when you need one.
        for (name, expr, expected) in [
            ("positive infinity", "1 / 0", "Infinity"),
            ("negative infinity", "-1 / 0", "-Infinity"),
            ("nan", "0 / 0", "NaN"),
            // The unit is dropped: no length is described by "Infinitymm".
            ("infinity from a length", "1mm / 0", "Infinity"),
            ("nan from a length", "0mm / 0", "NaN"),
            ("infinity from an angle", "1deg / 0", "Infinity"),
        ] {
            let code = format!("actual = string::toString({expr})");
            let result = parse_execute(&code).await.unwrap();

            assert_eq!(
                mem_get_json(result.exec_state.stack(), result.mem_env, "actual")
                    .as_str()
                    .unwrap(),
                expected,
                "case: {name}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_string_equality_operators() {
        let composed = "\u{e9}";
        let decomposed = "e\u{301}";
        let code = format!(
            r#"
equal_same_ascii = "KCL" == "KCL"
equal_different_case = "KCL" == "kcl"
not_equal_same_ascii = "KCL" != "KCL"
not_equal_different_case = "KCL" != "kcl"
equal_same_unicode = "{composed}" == "{composed}"
not_equal_same_unicode = "{composed}" != "{composed}"
equal_without_normalization = "{composed}" == "{decomposed}"
not_equal_without_normalization = "{composed}" != "{decomposed}"
"#
        );

        let result = parse_execute(&code).await.unwrap();
        for (name, expected) in [
            ("equal_same_ascii", true),
            ("equal_different_case", false),
            ("not_equal_same_ascii", false),
            ("not_equal_different_case", true),
            ("equal_same_unicode", true),
            ("not_equal_same_unicode", false),
            ("equal_without_normalization", false),
            ("not_equal_without_normalization", true),
        ] {
            assert_eq!(
                mem_get_json(result.exec_state.stack(), result.mem_env, name)
                    .as_bool()
                    .unwrap(),
                expected,
                "{name}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_string_equality_inside_sketch_block_fails_like_number_equality() {
        let string_code = r#"
@settings(experimentalFeatures = allow)

sketch(on = XY) {
  stringsAreEqual = "KCL" == "KCL"
}
"#;
        let number_code = r#"
@settings(experimentalFeatures = allow)

sketch(on = XY) {
  numbersAreEqual = 1 == 1
}
"#;

        assert_eq!(
            parse_execute(string_code).await.unwrap_err().message(),
            "Cannot create an equivalence constraint between values of these types: a string and a string"
        );
        assert_eq!(
            parse_execute(number_code).await.unwrap_err().message(),
            "Cannot create an equivalence constraint between values of these types: a number and a number"
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_math_execute_start_negative() {
        let ast = r#"myVar = -5 + 6"#;
        let result = parse_execute(ast).await.unwrap();
        assert_eq!(
            1.0,
            mem_get_json(result.exec_state.stack(), result.mem_env, "myVar")
                .as_f64()
                .unwrap()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_math_execute_with_pi() {
        let ast = r#"myVar = PI * 2"#;
        let result = parse_execute(ast).await.unwrap();
        assert_eq!(
            std::f64::consts::TAU,
            mem_get_json(result.exec_state.stack(), result.mem_env, "myVar")
                .as_f64()
                .unwrap()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_math_logarithms_same_bits_on_every_platform() {
        // Before libm, each of these differed in the last bit between macOS, Linux and Wasm.
        let cases = [
            ("ln(95.97)", 0x401241928f3b7d22_u64),
            ("ln(46.07)", 0x400ea42bf6afb55a),
            ("ln(1.09)", 0x3fb60fbdd2fffc36),
            ("log2(403.24)", 0x40214f9d0897b657),
            ("log2(6.33)", 0x40054c3265a1f2f0),
            ("log2(1.06)", 0x3fb5853c54075e4c),
            ("log10(21.92)", 0x3ff5741538698394),
            ("log10(1.02)", 0x3f819cf783a8cb1d),
            ("log10(1.43)", 0x3fc3e20d2066bded),
            ("log(127.17, base = 10)", 0x4000d5c7a16b14d4),
            ("log(65.35, base = 10)", 0x3ffd0b3ef637d639),
            ("log(1.38, base = 10)", 0x3fc1e78ed2be6bf0),
        ];
        for (expr, bits) in cases {
            let code = format!("@settings(kclVersion = \"4.0-preview\")\nmyVar = {expr}");
            let result = parse_execute(&code).await.unwrap();
            let actual = mem_get_json(result.exec_state.stack(), result.mem_env, "myVar")
                .as_f64()
                .unwrap();
            assert_eq!(actual.to_bits(), bits, "{expr} gave {actual}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    #[expect(clippy::disallowed_methods, reason = "checks the pre-4.0 results are unchanged")]
    async fn test_math_logarithms_unchanged_before_kcl_4() {
        let cases: [(&str, f64); 4] = [
            ("ln(46.07)", 46.07_f64.ln()),
            ("log2(6.33)", 6.33_f64.log2()),
            ("log10(21.92)", 21.92_f64.log10()),
            ("log(127.17, base = 10)", 127.17_f64.log(10.0)),
        ];
        for header in ["", "@settings(kclVersion = 3.0)\n"] {
            for (expr, expected) in cases {
                let result = parse_execute(&format!("{header}myVar = {expr}")).await.unwrap();
                let actual = mem_get_json(result.exec_state.stack(), result.mem_env, "myVar")
                    .as_f64()
                    .unwrap();
                assert_eq!(actual.to_bits(), expected.to_bits(), "{header}{expr} gave {actual}");
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_math_define_decimal_without_leading_zero() {
        let ast = r#"thing = .4 + 7"#;
        let result = parse_execute(ast).await.unwrap();
        assert_eq!(
            7.4,
            mem_get_json(result.exec_state.stack(), result.mem_env, "thing")
                .as_f64()
                .unwrap()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn pass_std_to_std() {
        let ast = r#"sketch001 = startSketchOn(XY)
profile001 = circle(sketch001, center = [0, 0], radius = 2)
extrude001 = extrude(profile001, length = 5)
extrudes = patternLinear3d(
  extrude001,
  instances = 3,
  distance = 5,
  axis = [1, 1, 0],
)
clone001 = map(extrudes, f = clone)
"#;
        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_array_reduce_nested_array() {
        let code = r#"
fn id(@el, accum)  { return accum }

answer = reduce([], initial=[[[0,0]]], f=id)
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(
            mem_get_json(result.exec_state.stack(), result.mem_env, "answer"),
            KclValue::HomArray {
                value: vec![KclValue::HomArray {
                    value: vec![KclValue::HomArray {
                        value: vec![
                            KclValue::Number {
                                value: 0.0,
                                ty: NumericType::default(),
                                meta: vec![SourceRange::new(69, 70, Default::default()).into()],
                            },
                            KclValue::Number {
                                value: 0.0,
                                ty: NumericType::default(),
                                meta: vec![SourceRange::new(71, 72, Default::default()).into()],
                            }
                        ],
                        ty: RuntimeType::any(),
                    }],
                    ty: RuntimeType::any(),
                }],
                ty: RuntimeType::any(),
            }
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_zero_param_fn() {
        let ast = r#"sigmaAllow = 35000 // psi
leg1 = 5 // inches
leg2 = 8 // inches
fn thickness() { return 0.56 }

bracket = startSketchOn(XY)
  |> startProfile(at = [0,0])
  |> line(end = [0, leg1])
  |> line(end = [leg2, 0])
  |> line(end = [0, -thickness()])
  |> line(end = [-leg2 + thickness(), 0])
"#;
        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_unary_operator_not_succeeds() {
        let ast = r#"
fn returnTrue() { return !false }
t = true
f = false
notTrue = !t
notFalse = !f
c = !!true
d = !returnTrue()

assertIs(!false, error = "expected to pass")

fn check(x) {
  assertIs(!x, error = "expected argument to be false")
  return true
}
check(x = false)
"#;
        let result = parse_execute(ast).await.unwrap();
        assert_eq!(
            false,
            mem_get_json(result.exec_state.stack(), result.mem_env, "notTrue")
                .as_bool()
                .unwrap()
        );
        assert_eq!(
            true,
            mem_get_json(result.exec_state.stack(), result.mem_env, "notFalse")
                .as_bool()
                .unwrap()
        );
        assert_eq!(
            true,
            mem_get_json(result.exec_state.stack(), result.mem_env, "c")
                .as_bool()
                .unwrap()
        );
        assert_eq!(
            false,
            mem_get_json(result.exec_state.stack(), result.mem_env, "d")
                .as_bool()
                .unwrap()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_unary_operator_not_on_non_bool_fails() {
        let code1 = r#"
// Yup, this is null.
myNull = 0 / 0
notNull = !myNull
"#;
        assert_eq!(
            parse_execute(code1).await.unwrap_err().message(),
            "Cannot apply unary operator ! to non-boolean value: a number",
        );

        let code2 = "notZero = !0";
        assert_eq!(
            parse_execute(code2).await.unwrap_err().message(),
            "Cannot apply unary operator ! to non-boolean value: a number",
        );

        let code3 = r#"
notEmptyString = !""
"#;
        assert_eq!(
            parse_execute(code3).await.unwrap_err().message(),
            "Cannot apply unary operator ! to non-boolean value: a string",
        );

        let code4 = r#"
obj = { a = 1 }
notMember = !obj.a
"#;
        assert_eq!(
            parse_execute(code4).await.unwrap_err().message(),
            "Cannot apply unary operator ! to non-boolean value: a number",
        );

        let code5 = "
a = []
notArray = !a";
        assert_eq!(
            parse_execute(code5).await.unwrap_err().message(),
            "Cannot apply unary operator ! to non-boolean value: an empty array",
        );

        let code6 = "
x = {}
notObject = !x";
        assert_eq!(
            parse_execute(code6).await.unwrap_err().message(),
            "Cannot apply unary operator ! to non-boolean value: an object",
        );

        let code7 = "
fn x() { return 1 }
notFunction = !x";
        let fn_err = parse_execute(code7).await.unwrap_err();
        // These are currently printed out as JSON objects, so we don't want to
        // check the full error.
        assert!(
            fn_err
                .message()
                .starts_with("Cannot apply unary operator ! to non-boolean value: "),
            "Actual error: {fn_err:?}"
        );

        let code8 = "
myTagDeclarator = $myTag
notTagDeclarator = !myTagDeclarator";
        let tag_declarator_err = parse_execute(code8).await.unwrap_err();
        // These are currently printed out as JSON objects, so we don't want to
        // check the full error.
        assert!(
            tag_declarator_err
                .message()
                .starts_with("Cannot apply unary operator ! to non-boolean value: a tag declarator"),
            "Actual error: {tag_declarator_err:?}"
        );

        let code9 = "
myTagDeclarator = $myTag
notTagIdentifier = !myTag";
        let tag_identifier_err = parse_execute(code9).await.unwrap_err();
        // These are currently printed out as JSON objects, so we don't want to
        // check the full error.
        assert!(
            tag_identifier_err
                .message()
                .starts_with("Cannot apply unary operator ! to non-boolean value: a tag identifier"),
            "Actual error: {tag_identifier_err:?}"
        );

        let code10 = "notPipe = !(1 |> 2)";
        assert_eq!(
            // TODO: We don't currently parse this, but we should.  It should be
            // a runtime error instead.
            parse_execute(code10).await.unwrap_err(),
            KclError::new_syntax(KclErrorDetails::new(
                "Unexpected token: !".to_owned(),
                vec![SourceRange::new(10, 11, ModuleId::default())],
            ))
        );

        let code11 = "
fn identity(x) { return x }
notPipeSub = 1 |> identity(!%))";
        assert_eq!(
            // TODO: We don't currently parse this, but we should.  It should be
            // a runtime error instead.
            parse_execute(code11).await.unwrap_err(),
            KclError::new_syntax(KclErrorDetails::new(
                "There was an unexpected `!`. Try removing it.".to_owned(),
                vec![SourceRange::new(56, 57, ModuleId::default())],
            ))
        );

        // TODO: Add these tests when we support these types.
        // let notNan = !NaN
        // let notInfinity = !Infinity
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_start_sketch_on_invalid_kwargs() {
        let current_dir = std::env::current_dir().unwrap();
        let mut path = current_dir.join("tests/inputs/startSketchOn_0.kcl");
        let mut code = std::fs::read_to_string(&path).unwrap();
        assert_eq!(
            parse_execute(&code).await.unwrap_err().message(),
            "You cannot give both `face` and `normalToFace` params, you have to choose one or the other.".to_owned(),
        );

        path = current_dir.join("tests/inputs/startSketchOn_1.kcl");
        code = std::fs::read_to_string(&path).unwrap();

        assert_eq!(
            parse_execute(&code).await.unwrap_err().message(),
            "`alignAxis` is required if `normalToFace` is specified.".to_owned(),
        );

        path = current_dir.join("tests/inputs/startSketchOn_2.kcl");
        code = std::fs::read_to_string(&path).unwrap();

        assert_eq!(
            parse_execute(&code).await.unwrap_err().message(),
            "`normalToFace` is required if `alignAxis` is specified.".to_owned(),
        );

        path = current_dir.join("tests/inputs/startSketchOn_3.kcl");
        code = std::fs::read_to_string(&path).unwrap();

        assert_eq!(
            parse_execute(&code).await.unwrap_err().message(),
            "`normalToFace` is required if `alignAxis` is specified.".to_owned(),
        );

        path = current_dir.join("tests/inputs/startSketchOn_4.kcl");
        code = std::fs::read_to_string(&path).unwrap();

        assert_eq!(
            parse_execute(&code).await.unwrap_err().message(),
            "`normalToFace` is required if `normalOffset` is specified.".to_owned(),
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_math_negative_variable_in_binary_expression() {
        let ast = r#"sigmaAllow = 35000 // psi
width = 1 // inch

p = 150 // lbs
distance = 6 // inches
FOS = 2

leg1 = 5 // inches
leg2 = 8 // inches

thickness_squared = distance * p * FOS * 6 / sigmaAllow
thickness = 0.56 // inches. App does not support square root function yet

bracket = startSketchOn(XY)
  |> startProfile(at = [0,0])
  |> line(end = [0, leg1])
  |> line(end = [leg2, 0])
  |> line(end = [0, -thickness])
  |> line(end = [-leg2 + thickness, 0])
"#;
        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_execute_function_no_return() {
        let ast = r#"fn test(@origin) {
  origin
}

test([0, 0])
"#;
        let result = parse_execute(ast).await;
        assert!(result.is_err());
        assert!(result.unwrap_err().to_string().contains("undefined"));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_max_stack_size_exceeded_error() {
        let ast = r#"
fn forever(@n) {
  return 1 + forever(n)
}

forever(1)
"#;
        let result = parse_execute(ast).await;
        let err = result.unwrap_err();
        let msg = err.to_string();
        assert!(msg.contains("Call depth limit"), "actual: {err:?}");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_math_doubly_nested_parens() {
        let ast = r#"sigmaAllow = 35000 // psi
width = 4 // inch
p = 150 // Force on shelf - lbs
distance = 6 // inches
FOS = 2
leg1 = 5 // inches
leg2 = 8 // inches
thickness_squared = (distance * p * FOS * 6 / (sigmaAllow - width))
thickness = 0.32 // inches. App does not support square root function yet
bracket = startSketchOn(XY)
  |> startProfile(at = [0,0])
    |> line(end = [0, leg1])
  |> line(end = [leg2, 0])
  |> line(end = [0, -thickness])
  |> line(end = [-1 * leg2 + thickness, 0])
  |> line(end = [0, -1 * leg1 + thickness])
  |> close()
  |> extrude(length = width)
"#;
        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_math_nested_parens_one_less() {
        let ast = r#" sigmaAllow = 35000 // psi
width = 4 // inch
p = 150 // Force on shelf - lbs
distance = 6 // inches
FOS = 2
leg1 = 5 // inches
leg2 = 8 // inches
thickness_squared = distance * p * FOS * 6 / (sigmaAllow - width)
thickness = 0.32 // inches. App does not support square root function yet
bracket = startSketchOn(XY)
  |> startProfile(at = [0,0])
    |> line(end = [0, leg1])
  |> line(end = [leg2, 0])
  |> line(end = [0, -thickness])
  |> line(end = [-1 * leg2 + thickness, 0])
  |> line(end = [0, -1 * leg1 + thickness])
  |> close()
  |> extrude(length = width)
"#;
        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_fn_as_operand() {
        let ast = r#"fn f() { return 1 }
x = f()
y = x + 1
z = f() + 1
w = f() + f()
"#;
        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn kcl_test_ids_stable_between_executions() {
        let code = r#"sketch001 = startSketchOn(XZ)
|> startProfile(at = [61.74, 206.13])
|> xLine(length = 305.11, tag = $seg01)
|> yLine(length = -291.85)
|> xLine(length = -segLen(seg01))
|> line(endAbsolute = [profileStartX(%), profileStartY(%)])
|> close()
|> extrude(length = 40.14)
|> shell(
    thickness = 3.14,
    faces = [seg01]
)
"#;

        let old_program = crate::Program::parse_no_errs(code).unwrap();
        let ctx = crate::test_server::new_context(true, None, true, old_program.language_version().unwrap())
            .await
            .unwrap();

        // Execute the program.
        if let Err(err) = ctx.run_with_caching(old_program).await {
            let report = err.into_miette_report_with_outputs(code).unwrap();
            let report = miette::Report::new(report);
            panic!("Error executing program: {report:?}");
        }

        // Get the id_generator from the first execution.
        let id_generator = ctx.cache.read_old_ast().await.unwrap().main.exec_state.id_generator;

        let code = r#"sketch001 = startSketchOn(XZ)
|> startProfile(at = [62.74, 206.13])
|> xLine(length = 305.11, tag = $seg01)
|> yLine(length = -291.85)
|> xLine(length = -segLen(seg01))
|> line(endAbsolute = [profileStartX(%), profileStartY(%)])
|> close()
|> extrude(length = 40.14)
|> shell(
    faces = [seg01],
    thickness = 3.14,
)
"#;

        // Execute a slightly different program again.
        let program = crate::Program::parse_no_errs(code).unwrap();
        // Execute the program.
        ctx.run_with_caching(program).await.unwrap();

        let new_id_generator = ctx.cache.read_old_ast().await.unwrap().main.exec_state.id_generator;

        assert_eq!(id_generator, new_id_generator);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn kcl_test_changing_a_setting_updates_the_cached_state() {
        let code = r#"sketch001 = startSketchOn(XZ)
|> startProfile(at = [61.74, 206.13])
|> xLine(length = 305.11, tag = $seg01)
|> yLine(length = -291.85)
|> xLine(length = -segLen(seg01))
|> line(endAbsolute = [profileStartX(%), profileStartY(%)])
|> close()
|> extrude(length = 40.14)
|> shell(
    thickness = 3.14,
    faces = [seg01]
)
"#;

        let old_program = crate::Program::parse_no_errs(code).unwrap();
        let mut ctx = crate::test_server::new_context(true, None, true, old_program.language_version().unwrap())
            .await
            .unwrap();

        // Execute the program.
        ctx.run_with_caching(old_program.clone()).await.unwrap();

        let settings_state = ctx.cache.read_old_ast().await.unwrap().settings;

        // Ensure the settings are as expected.
        assert_eq!(settings_state, ctx.settings);

        // Change a setting.
        ctx.settings.highlight_edges = !ctx.settings.highlight_edges;

        // Execute the program.
        ctx.run_with_caching(old_program.clone()).await.unwrap();

        let settings_state = ctx.cache.read_old_ast().await.unwrap().settings;

        // Ensure the settings are as expected.
        assert_eq!(settings_state, ctx.settings);

        // Change a setting.
        ctx.settings.highlight_edges = !ctx.settings.highlight_edges;

        // Execute the program.
        ctx.run_with_caching(old_program).await.unwrap();

        let settings_state = ctx.cache.read_old_ast().await.unwrap().settings;

        // Ensure the settings are as expected.
        assert_eq!(settings_state, ctx.settings);

        ctx.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn mock_after_not_mock() {
        let ctx = ExecutorContext::new_geometry_only_with_default_client().await.unwrap();
        let program = crate::Program::parse_no_errs("x = 2").unwrap();
        let result = ctx.run_with_caching(program).await.unwrap();
        assert_number_variable(&result.variables, "x", 2.0);

        // Mock execution must explicitly reuse the live session's memory.
        let ctx2 = ExecutorContext::new_mock(None).await.with_cache(ctx.cache.clone());
        let program2 = crate::Program::parse_no_errs("z = x + 1").unwrap();
        let result = ctx2.run_mock(&program2, &MockConfig::default()).await.unwrap();
        assert_number_variable(&result.variables, "z", 3.0);

        ctx.close().await;
        ctx2.close().await;
    }

    /// Regression test for https://github.com/KittyCAD/modeling-app/issues/12498
    #[tokio::test(flavor = "multi_thread")]
    async fn mock_execution_succeeds_after_split() {
        let code = kcl_input!("repro_mock_extrude");
        let ctx = ExecutorContext::new_mock(None).await;
        let program = crate::Program::parse_no_errs(code).unwrap();
        let _result = match ctx.run_mock(&program, &MockConfig::default()).await {
            Ok(res) => res,
            Err(e) => panic!("{}", e.error),
        };
    }

    /// Regression test for https://github.com/KittyCAD/modeling-app/issues/13319
    #[tokio::test(flavor = "multi_thread")]
    async fn mock_execution_rejects_oob_on_frontend_array() {
        let code = r#"
values = [10, 20]
third = values[2]
"#;
        let ctx = ExecutorContext::new_mock(None).await;
        let program = crate::Program::parse_no_errs(code).unwrap();
        let err = ctx.run_mock(&program, &MockConfig::default()).await.unwrap_err();
        ctx.close().await;

        assert!(
            err.error.message().contains("array doesn't have any item at index 2"),
            "{err:?}"
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn human_friendly_type_counts_patterned_solids() {
        let code = format!(
            "{}\nmixed = push(copies, item = true)",
            kcl_input!("repro_mock_pattern_circular")
        );
        let result = parse_execute(&code).await.unwrap();
        let copies = result.variable("copies");
        assert_eq!(copies.human_friendly_type(), "an array of 10 solids");
        assert_eq!(copies.principal_type_string(), "`[Solid; 10]`");
        assert_eq!(
            result.variable("mixed").human_friendly_type(),
            "an array of `Solid`, `Solid`, `Solid`, ... with 11 values"
        );
    }

    /// Regression test for https://github.com/KittyCAD/modeling-app/issues/13103
    /// i.e.
    /// If you do a pattern circular 3d in mock execution mode,
    /// and you ask for 10 instances, you should get 10 instances.
    #[tokio::test(flavor = "multi_thread")]
    async fn mock_execution_pattern_circular_number() {
        let code = kcl_input!("repro_mock_pattern_circular");
        let ctx = ExecutorContext::new_mock(None).await;
        let program = crate::Program::parse_no_errs(code).unwrap();
        let result = ctx.run_mock(&program, &MockConfig::default()).await.unwrap();
        let copies = result
            .variables
            .get("copies")
            .expect("no variable called 'copies' found");
        let value = match copies {
            KclValueView::Solid { .. } => {
                panic!("One solid?");
            }
            KclValueView::HomArray { value } => value,
            other => panic!("{other:#?}"),
        };
        let actual_instances = value.len();
        let expected_instances = 10; // from the KCL `instances = `
        assert_eq!(actual_instances, expected_instances);
    }

    /// Regression test for https://github.com/KittyCAD/modeling-app/issues/13103
    /// i.e.
    /// If you do a pattern circular 3d in mock execution mode,
    /// and you ask for 10 instances, you should get 10 instances.
    #[tokio::test(flavor = "multi_thread")]
    async fn mock_execution_subtract() {
        // Run this KCL file, in mock execution.
        let code = kcl_input!("repro_mock_subtract");
        let ctx = ExecutorContext::new_mock(None).await;
        let program = crate::Program::parse_no_errs(code).unwrap();
        let result = ctx.run_mock(&program, &MockConfig::default()).await;
        ctx.close().await;
        let result = match result {
            Ok(x) => x,
            Err(e) => {
                let error = e.error;
                panic!("{error}");
            }
        };

        // Get the variable we're interested in, from KCL program memory.
        let subtracted_parts = result
            .variables
            .get("subtractedParts")
            .expect("no variable called 'subtracted_parts' found");
        let subtracted_parts = match subtracted_parts {
            KclValueView::Solid { .. } => {
                panic!("One solid?");
            }
            KclValueView::HomArray { value } => value,
            other => panic!("{other:#?}"),
        };

        // Validate the variable.
        // from the KCL, there's 2 parts being subtracted from.
        let expected_number_of_parts = 2;
        let actual_number_of_parts = subtracted_parts.len();
        assert_eq!(actual_number_of_parts, expected_number_of_parts);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn mock_then_add_extrude_then_mock_again() {
        let code = "s = sketch(on = XY) {
    line1 = line(start = [0.05, 0.05], end = [3.88, 0.81])
    line2 = line(start = [3.88, 0.81], end = [0.92, 4.67])
    coincident([line1.end, line2.start])
    line3 = line(start = [0.92, 4.67], end = [0.05, 0.05])
    coincident([line2.end, line3.start])
    coincident([line1.start, line3.end])
}
    ";
        let ctx = ExecutorContext::new_mock(None).await;
        let program = crate::Program::parse_no_errs(code).unwrap();
        let result = ctx.run_mock(&program, &MockConfig::default()).await.unwrap();
        assert!(result.variables.contains_key("s"), "actual: {:?}", result.variables);

        let code2 = code.to_owned()
            + "
region001 = region(point = [1mm, 1mm], sketch = s)
extrude001 = extrude(region001, length = 1)
    ";
        let program2 = crate::Program::parse_no_errs(&code2).unwrap();
        let result = ctx.run_mock(&program2, &MockConfig::default()).await.unwrap();
        assert!(
            result.variables.contains_key("region001"),
            "actual: {:?}",
            result.variables
        );

        ctx.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn face_parent_solid_stays_compact_for_repeated_sketch_on_face() {
        let code = format!(
            r#"{}

face7 = faceOf(solid6, face = r6.tags.line1)
r7 = squareRegion(onSurface = face7)
solid7 = extrude(r7, length = width)
"#,
            include_str!("../../tests/endless_impeller/input.kcl")
        );

        let result = parse_execute(&code).await.unwrap();
        let solid7 = mem_get_json(result.exec_state.stack(), result.mem_env, "solid7");
        assert!(matches!(solid7, KclValue::Solid { .. }), "actual: {solid7:?}");

        let face7 = match mem_get_json(result.exec_state.stack(), result.mem_env, "face7") {
            KclValue::Face { value } => value,
            value => panic!("expected face7 to be a Face, got {value:?}"),
        };
        assert!(face7.parent_solid.creator_sketch_id.is_some());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn mock_has_stable_ids() {
        let ctx = ExecutorContext::new_mock(None).await;
        let mock_config = MockConfig {
            use_prev_memory: false,
            ..Default::default()
        };
        let code = "sk = startSketchOn(XY)
        |> startProfile(at = [0, 0])";
        let program = crate::Program::parse_no_errs(code).unwrap();
        let result = ctx.run_mock(&program, &mock_config).await.unwrap();
        let ids = result.artifact_graph.iter().map(|(k, _)| *k).collect::<Vec<_>>();
        assert!(!ids.is_empty(), "IDs should not be empty");

        let ctx2 = ExecutorContext::new_mock(None).await;
        let program2 = crate::Program::parse_no_errs(code).unwrap();
        let result = ctx2.run_mock(&program2, &mock_config).await.unwrap();
        let ids2 = result.artifact_graph.iter().map(|(k, _)| *k).collect::<Vec<_>>();

        assert_eq!(ids, ids2, "Generated IDs should match");
        ctx.close().await;
        ctx2.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn mock_memory_restore_preserves_module_maps() {
        let ctx = ExecutorContext::new_mock(None).await;
        let cold_start = MockConfig {
            use_prev_memory: false,
            ..Default::default()
        };
        ctx.run_mock(&crate::Program::empty(), &cold_start).await.unwrap();

        let mut mem = ctx.cache.read_old_memory().await.unwrap();
        assert!(
            mem.path_to_source_id.len() > 3,
            "expected prelude imports to populate multiple modules, got {:?}",
            mem.path_to_source_id
        );
        mem.constraint_state.insert(
            kcl_api::ObjectId(1),
            indexmap::indexmap! {
                crate::execution::ConstraintKey::LineCircle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) =>
                    crate::execution::ConstraintState::Tangency(crate::execution::TangencyMode::LineCircle(ezpz::LineSide::Left))
            },
        );
        let imported_id = ModuleId::from_usize(42);
        mem.never_type_ranges
            .insert(imported_id, vec![SourceRange::new(0, 5, imported_id)]);

        let mut exec_state = ExecState::new_mock(&ctx, &MockConfig::default());
        ExecutorContext::restore_mock_memory(&mut exec_state, mem.clone(), 0).unwrap();

        assert_eq!(exec_state.global.path_to_source_id, mem.path_to_source_id);
        assert_eq!(exec_state.global.id_to_source, mem.id_to_source);
        assert_eq!(exec_state.global.never_type_ranges, mem.never_type_ranges);
        assert_eq!(exec_state.global.module_infos, mem.module_infos);
        assert_eq!(exec_state.mod_local.constraint_state, mem.constraint_state);

        ctx.close().await;
    }

    // These use a live execution context with a mock engine so they exercise
    // the cache orchestration without a server or API token.
    #[tokio::test(flavor = "multi_thread")]
    async fn session_cache_isolates_concurrent_contexts() {
        let a = ExecutorContext::new_with_engine(Arc::new(EngineManager::new_mock()), Default::default());
        let b = ExecutorContext::new_with_engine(Arc::new(EngineManager::new_mock()), Default::default());
        let program_a = crate::Program::parse_no_errs("@settings(kclVersion = 3.0)\nx = 2").unwrap();
        let program_b = crate::Program::parse_no_errs("@settings(kclVersion = 3.0)\nx = 7").unwrap();
        let (outcome_a, outcome_b) = tokio::join!(
            a.run_with_caching(program_a.clone()),
            b.run_with_caching(program_b.clone()),
        );
        assert_number_variable(&outcome_a.unwrap().variables, "x", 2.0);
        assert_number_variable(&outcome_b.unwrap().variables, "x", 7.0);

        // Both sessions must retain their own last execution, including when
        // the next request is a cache hit.
        assert_eq!(a.cache.read_old_ast().await.unwrap().main.ast, program_a.ast);
        assert_eq!(b.cache.read_old_ast().await.unwrap().main.ast, program_b.ast);
        assert_number_variable(&a.run_with_caching(program_a).await.unwrap().variables, "x", 2.0);
        assert_number_variable(&b.run_with_caching(program_b).await.unwrap().variables, "x", 7.0);
        a.bust_cache().await;
        assert!(a.cache.read_old_ast().await.is_none());
        assert!(b.cache.read_old_ast().await.is_some());
        a.close().await;
        b.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn cached_execution_contract_retired_future_cannot_overwrite_or_clear_replacement() {
        let first = ExecutorContext::new_with_engine(Arc::new(EngineManager::new_mock()), Default::default());
        let original = crate::Program::parse_no_errs("@settings(kclVersion = 3.0)\nx = 2").unwrap();
        first.run_with_caching(original).await.unwrap();
        let (stale, _) = first
            .cache
            .for_execution(
                &first.engine,
                &EngineBatchContext::for_session(first.engine.session_identity()),
                &first.settings,
            )
            .await
            .unwrap();
        let old_ast = stale.read_old_ast().await.unwrap();
        let old_memory = stale.read_old_memory().await.unwrap();
        let replacement = ExecutorContext::new_with_engine(Arc::new(EngineManager::new_mock()), Default::default())
            .with_cache(first.cache.clone());
        let updated = crate::Program::parse_no_errs("@settings(kclVersion = 3.0)\nx = 7").unwrap();
        let replacement_outcome = replacement.run_with_caching(updated.clone()).await.unwrap();
        // Complete every kind of old continuation after the replacement wins.
        stale.write_old_ast(old_ast).await;
        stale.write_old_memory(old_memory).await;
        stale.bust_cache().await;
        stale.clear_mem_cache().await;
        stale.bump_engine_scene_generation().await;
        assert_eq!(
            replacement.cache.engine_scene_generation().await,
            replacement_outcome.engine_scene_generation,
            "a retired execution cannot advance the replacement scene's generation"
        );
        assert!(stale.read_old_ast().await.is_none());
        assert!(stale.read_old_memory().await.is_none());
        let error = stale
            .for_execution(
                &first.engine,
                &EngineBatchContext::for_session(first.engine.session_identity()),
                &first.settings,
            )
            .await
            .unwrap_err();
        assert!(
            matches!(error, KclError::Engine { details } if details.message == "Execution cache owner was superseded.")
        );
        let cached = replacement.run_with_caching(updated).await.unwrap();
        assert_eq!(
            cached.engine_scene_generation,
            replacement_outcome.engine_scene_generation
        );
        assert_number_variable(&cached.variables, "x", 7.0);
        let mock = ExecutorContext::new_mock(None)
            .await
            .with_cache(replacement.cache.clone());
        let expression = crate::Program::parse_no_errs("@settings(kclVersion = 3.0)\ny = x + 1").unwrap();
        assert_number_variable(
            &mock
                .run_mock(&expression, &MockConfig::default())
                .await
                .unwrap()
                .variables,
            "y",
            8.0,
        );
        first.close().await;
        replacement.close().await;
        mock.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn parsing_another_valid_entry_preserves_the_cached_owner_and_mock_memory() {
        use std::sync::atomic::Ordering::Relaxed;

        let project = tempfile::tempdir().unwrap();
        let mut settings = ExecutorSettings::default();
        settings.with_current_file(crate::TypedPath(project.path().join("main.kcl")));
        let ctx = ExecutorContext::new_with_engine(Arc::new(EngineManager::new_mock()), settings);
        let program = crate::Program::parse_no_errs("@settings(kclVersion = 3.0)\nx = 2").unwrap();
        let original = ctx.run_with_caching(program.clone()).await.unwrap();
        let mut probe = ctx.clone_with_fresh_execution_batch();
        probe
            .settings
            .with_current_file(crate::TypedPath(project.path().join("other.kcl")));
        let commands = ctx.engine.stats().commands_batched.load(Relaxed);
        probe
            .parse_for_execution("@settings(kclVersion = 3.0)\nx = 7")
            .await
            .unwrap();
        assert_eq!(ctx.engine.stats().commands_batched.load(Relaxed), commands);
        assert!(ctx.cache.read_old_memory_var("x").await.is_some());
        let cached = ctx.run_with_caching(program).await.unwrap();
        assert_eq!(cached.engine_scene_generation, original.engine_scene_generation);
        assert_number_variable(&cached.variables, "x", 2.0);
        ctx.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn session_cache_shares_clones_and_associated_mock_memory() {
        let ctx = ExecutorContext::new_with_engine(Arc::new(EngineManager::new_mock()), Default::default());
        let program = crate::Program::parse_no_errs("@settings(kclVersion = 3.0)\nx = 2").unwrap();
        ctx.run_with_caching(program).await.unwrap();
        let clone = ctx.clone();
        let import_ctx = ctx.clone_with_fresh_execution_batch();
        assert!(clone.cache.read_old_ast().await.is_some());
        import_ctx.bust_cache().await;
        assert!(clone.cache.read_old_ast().await.is_none());

        let mock = ExecutorContext::new_mock(None).await.with_cache(ctx.cache.clone());
        let expression = crate::Program::parse_no_errs("@settings(kclVersion = 3.0)\ny = x + 1").unwrap();
        let outcome = mock.run_mock(&expression, &MockConfig::default()).await.unwrap();
        assert_number_variable(&outcome.variables, "y", 3.0);
        assert!(ctx.cache.read_old_memory_var("y").await.is_some());

        // An unrelated mock context cannot see the session's variables.
        let independent = ExecutorContext::new_mock(None).await;
        independent
            .run_mock(&expression, &MockConfig::default())
            .await
            .unwrap_err();
        mock.cache.clear_mem_cache().await;
        assert!(ctx.cache.read_old_memory().await.is_none());
        ctx.close().await;
        mock.close().await;
        independent.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn session_cache_failure_preserves_partial_mock_memory() {
        let ctx = ExecutorContext::new_with_engine(Arc::new(EngineManager::new_mock()), Default::default());
        let program = crate::Program::parse_no_errs("@settings(kclVersion = 3.0)\nx = 2\nbad = missing").unwrap();
        ctx.run_with_caching(program).await.unwrap_err();
        assert!(ctx.cache.read_old_ast().await.is_none());
        let mock = ExecutorContext::new_mock(None).await.with_cache(ctx.cache.clone());
        let expression = crate::Program::parse_no_errs("@settings(kclVersion = 3.0)\ny = x + 1").unwrap();
        let outcome = mock.run_mock(&expression, &MockConfig::default()).await.unwrap();
        assert_number_variable(&outcome.variables, "y", 3.0);
        ctx.close().await;
        mock.close().await;
    }

    #[cfg(not(target_arch = "wasm32"))]
    #[tokio::test(flavor = "multi_thread")]
    async fn cached_execution_applies_graphics_once_only_when_required() {
        use kcmc::units::UnitLength;
        use kcmc::websocket::WebSocketRequest;
        use tokio::sync::RwLock;

        use self::recording_transport::RecordingTransport;

        let requests = Arc::new(RwLock::new(Vec::new()));
        let recording_engine = || {
            let mut engine = EngineManager::new_mock();
            engine.transport = Arc::new(Box::new(RecordingTransport {
                inner: engine.transport.clone(),
                requests: requests.clone(),
            }));
            Arc::new(engine)
        };
        let mut ctx = ExecutorContext::new_with_engine(
            recording_engine(),
            ExecutorSettings {
                highlight_edges: true,
                fixed_size_grid: true,
                ..Default::default()
            },
        );
        let original = "@settings(kclVersion = 3.0)\nplaneA = offsetPlane(XY, offset = 10mm)";
        let appended = format!("{original}\nplaneB = offsetPlane(XY, offset = 20mm)");
        let changed_preferences = format!("{appended}\nplaneC = offsetPlane(XY, offset = 30mm)");
        let changed_geometry = changed_preferences.replace("offset = 10mm", "offset = 15mm");
        let changed_units = changed_geometry.replace(
            "@settings(kclVersion = 3.0)",
            "@settings(kclVersion = 3.0, defaultLengthUnit = cm)",
        );
        let mut generation = 0;
        for (source, highlight_edges, expected_applications, expected_tolerances, units, replace_engine) in [
            (original, true, 1, 1, UnitLength::Millimeters, false),
            (appended.as_str(), true, 0, 0, UnitLength::Millimeters, false),
            (
                changed_preferences.as_str(),
                false,
                1,
                0,
                UnitLength::Millimeters,
                false,
            ),
            (changed_geometry.as_str(), false, 1, 1, UnitLength::Millimeters, false),
            (changed_units.as_str(), false, 1, 1, UnitLength::Centimeters, false),
            (changed_units.as_str(), false, 1, 1, UnitLength::Centimeters, true),
        ] {
            if replace_engine {
                let cache = ctx.cache.clone();
                let settings = ctx.settings.clone();
                ctx.close().await;
                ctx = ExecutorContext::new_with_engine(recording_engine(), settings).with_cache(cache);
            }
            requests.write().await.clear();
            ctx.settings.highlight_edges = highlight_edges;
            let outcome = ctx
                .run_with_caching(crate::Program::parse_no_errs(source).unwrap())
                .await
                .unwrap();
            assert_eq!(
                outcome.engine_scene_generation,
                generation + 1,
                "each variant creates or changes geometry"
            );
            generation = outcome.engine_scene_generation;
            assert!(outcome.variables.contains_key("planeA"));
            assert!(ctx.engine_batch.is_empty().await);
            let commands: Vec<_> = requests
                .read()
                .await
                .iter()
                .flat_map(|request| match request {
                    WebSocketRequest::ModelingCmdReq(request) => vec![request.cmd.clone()],
                    WebSocketRequest::ModelingCmdBatchReq(batch) => {
                        batch.requests.iter().map(|request| request.cmd.clone()).collect()
                    }
                    _ => vec![],
                })
                .collect();
            let preferences: Vec<_> = commands
                .iter()
                .enumerate()
                .filter_map(|(index, command)| match command {
                    ModelingCmd::EdgeLinesVisible(preference) => Some((index, preference)),
                    _ => None,
                })
                .collect();
            assert_eq!(preferences.len(), expected_applications, "{source}");
            assert!(
                preferences
                    .iter()
                    .all(|(_, preference)| preference.hidden == !highlight_edges)
            );
            let grid_scales: Vec<_> = commands
                .iter()
                .filter_map(|command| match command {
                    ModelingCmd::SetGridScale(scale) => Some(scale),
                    _ => None,
                })
                .collect();
            assert_eq!(grid_scales.len(), expected_applications);
            assert!(grid_scales.iter().all(|scale| scale.units == units));
            let geometry_index = commands
                .iter()
                .position(|command| matches!(command, ModelingCmd::MakePlane(plane) if plane.origin.z.0 > 0.0))
                .expect("the real execution must create the requested offset plane");
            let tolerances: Vec<_> = commands
                .iter()
                .enumerate()
                .filter_map(|(index, command)| match command {
                    ModelingCmd::SetDefaultSystemProperties(properties) => {
                        properties.tolerance.as_ref().map(|tolerance| (index, tolerance))
                    }
                    _ => None,
                })
                .collect();
            assert_eq!(tolerances.len(), expected_tolerances, "{source}");
            for (tolerance_index, tolerance) in tolerances {
                assert_eq!(
                    tolerance.point_point_2d_coincident.0,
                    crate::std::solver::POINT_POINT_2D_COINCIDENT_EUCLIDEAN_TOLERANCE_MM
                );
                assert!(tolerance_index < geometry_index, "apply tolerance before geometry");
            }
            if let Some((preference_index, _)) = preferences.first() {
                assert!(
                    preference_index < &geometry_index,
                    "apply settings before user geometry"
                );
            }
        }
        ctx.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn failed_import_stage_waits_for_its_pending_sibling() {
        let ctx = ExecutorContext::new_with_engine(Arc::new(EngineManager::new_mock()), Default::default());
        let mut exec_state = ExecState::new(&ctx);
        let root_range = SourceRange::new(0, 10, ModuleId::default());
        let imported_range = SourceRange::new(20, 30, ModuleId::from_usize(1));
        let first_error = KclError::new_engine(KclErrorDetails::new(
            "first import failed".to_owned(),
            vec![imported_range],
        ))
        .add_import_location("bad.kcl", root_range);
        let (sender, receiver) = tokio::sync::mpsc::channel(1);
        sender
            .send((ModuleId::from_usize(1), Err(first_error.clone())))
            .await
            .unwrap();
        let universe = Universe::default();
        let default_planes = None;
        let settling = ExecutorContext::settle_import_stage(receiver, &mut exec_state, &universe, &default_planes);
        tokio::pin!(settling);
        assert!(
            futures::poll!(settling.as_mut()).is_pending(),
            "the execution cannot end while a sibling still owns its sender"
        );

        sender
            .send((
                ModuleId::from_usize(2),
                Err(KclError::new_semantic(KclErrorDetails::new(
                    "later sibling failed".to_owned(),
                    vec![SourceRange::new(40, 50, ModuleId::from_usize(2))],
                ))),
            ))
            .await
            .unwrap();
        drop(sender);
        let result = settling.await.unwrap_err();
        assert_eq!(
            result.error, first_error,
            "preserve the first kind, ranges, and import backtrace"
        );
        ctx.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn engine_scene_generation_skips_cache_hits_and_counts_failures() {
        let ctx = ExecutorContext::new_with_engine(Arc::new(EngineManager::new_mock()), Default::default());
        let program = crate::Program::parse_no_errs("@settings(kclVersion = 3.0)\nx = 2").unwrap();
        let first = ctx.run_with_caching(program.clone()).await.unwrap();
        assert_eq!(first.engine_scene_generation, 1);
        let cached = ctx.run_with_caching(program).await.unwrap();
        assert_eq!(cached.engine_scene_generation, 1, "a cache hit leaves the scene alone");

        let invalid = crate::Program::parse_no_errs("@settings(kclVersion = 3.0)\nx = missing").unwrap();
        let err = ctx.run_with_caching(invalid).await.unwrap_err();
        assert_eq!(
            err.engine_scene_generation,
            Some(2),
            "a failed run may still change the scene"
        );
        ctx.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn cached_execution_phases_preserve_edits_settings_and_error_recovery() {
        let mut ctx = ExecutorContext::new_with_engine(Arc::new(EngineManager::new_mock()), Default::default());
        let original = crate::Program::parse_no_errs("@settings(kclVersion = 2.0)\nx = 2").unwrap();
        for _ in 0..2 {
            let outcome = ctx.run_with_caching(original.clone()).await.unwrap();
            assert_number_variable(&outcome.variables, "x", 2.0);
        }

        // Appending a statement reuses the old environment. Finalization must
        // cache the full program, including the unchanged statement.
        let extended = crate::Program::parse_no_errs("@settings(kclVersion = 2.0)\nx = 2\ny = x + 1").unwrap();
        for _ in 0..2 {
            let outcome = ctx.run_with_caching(extended.clone()).await.unwrap();
            assert_number_variable(&outcome.variables, "x", 2.0);
            assert_number_variable(&outcome.variables, "y", 3.0);
            assert_eq!(ctx.cache.read_old_ast().await.unwrap().main.ast.body.len(), 2);
        }

        // Changing an existing statement requires a fresh execution state.
        let changed = crate::Program::parse_no_errs("@settings(kclVersion = 2.0)\nx = 4\ny = x + 1").unwrap();
        let outcome = ctx.run_with_caching(changed.clone()).await.unwrap();
        assert_number_variable(&outcome.variables, "y", 5.0);
        ctx.settings.highlight_edges = !ctx.settings.highlight_edges;
        let outcome = ctx.run_with_caching(changed).await.unwrap();
        assert_number_variable(&outcome.variables, "y", 5.0);
        assert_eq!(ctx.cache.read_old_ast().await.unwrap().settings, ctx.settings);

        let invalid = crate::Program::parse_no_errs("@settings(kclVersion = 2.0)\nx = missing").unwrap();
        ctx.run_with_caching(invalid).await.unwrap_err();
        assert!(
            ctx.cache.read_old_ast().await.is_none(),
            "execution errors must invalidate the cache"
        );
        let outcome = ctx.run_with_caching(original).await.unwrap();
        assert_number_variable(&outcome.variables, "x", 2.0);

        ctx.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn cached_execution_phases_recheck_changed_imports() {
        let project = tempfile::TempDir::with_prefix("kcl_cache_phases").unwrap();
        let imported = project.path().join("values.kcl");
        tokio::fs::write(&imported, "export x = 2").await.unwrap();
        let mut ctx = ExecutorContext::new_with_engine(
            Arc::new(EngineManager::new_mock()),
            ExecutorSettings {
                project_directory: Some(crate::TypedPath(project.path().into())),
                ..Default::default()
            },
        );
        let program =
            crate::Program::parse_no_errs("@settings(kclVersion = 2.0)\nimport x from 'values.kcl'\ny = x + 1")
                .unwrap();
        for _ in 0..2 {
            let outcome = ctx.run_with_caching(program.clone()).await.unwrap();
            assert_number_variable(&outcome.variables, "y", 3.0);
        }
        // Exercise the unchanged-import early return with settings reapplied.
        ctx.settings.highlight_edges = !ctx.settings.highlight_edges;
        let outcome = ctx.run_with_caching(program.clone()).await.unwrap();
        assert_number_variable(&outcome.variables, "y", 3.0);
        assert_eq!(ctx.cache.read_old_ast().await.unwrap().settings, ctx.settings);

        tokio::fs::write(&imported, "export x = 7").await.unwrap();
        for _ in 0..2 {
            let outcome = ctx.run_with_caching(program.clone()).await.unwrap();
            assert_number_variable(&outcome.variables, "y", 8.0);
        }

        ctx.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn run_with_caching_no_action_refreshes_mock_memory() {
        let ctx = ExecutorContext::new_with_engine(Arc::new(EngineManager::new_mock()), Default::default());
        let program = crate::Program::parse_no_errs(
            r#"sketch001 = sketch(on = XY) {
  line1 = line(start = [var 0mm, var 0mm], end = [var 1mm, var 0mm])
}
"#,
        )
        .unwrap();

        ctx.run_with_caching(program.clone()).await.unwrap();
        let baseline_memory = ctx.cache.read_old_memory().await.unwrap();
        assert!(
            !baseline_memory.scene_objects.is_empty(),
            "expected engine execution to persist full-scene mock memory"
        );

        ctx.cache
            .write_old_memory(cache::SketchModeState::new_for_tests())
            .await;
        assert_eq!(ctx.cache.read_old_memory().await.unwrap().scene_objects.len(), 0);

        ctx.run_with_caching(program).await.unwrap();
        let refreshed_memory = ctx.cache.read_old_memory().await.unwrap();
        assert_eq!(refreshed_memory.scene_objects, baseline_memory.scene_objects);
        assert_eq!(refreshed_memory.path_to_source_id, baseline_memory.path_to_source_id);
        assert_eq!(refreshed_memory.id_to_source, baseline_memory.id_to_source);

        ctx.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn sim_sketch_mode_real_mock_real() {
        let ctx = ExecutorContext::new_geometry_only_with_default_client().await.unwrap();
        let code = r#"sketch001 = startSketchOn(XY)
profile001 = startProfile(sketch001, at = [0, 0])
  |> line(end = [10, 0])
  |> line(end = [0, 10])
  |> line(end = [-10, 0])
  |> line(end = [0, -10])
  |> close()
"#;
        let program = crate::Program::parse_no_errs(code).unwrap();
        let result = ctx.run_with_caching(program).await.unwrap();
        assert_eq!(result.operations.get(&ModuleId::default()).unwrap().len(), 1);

        let mock_ctx = ExecutorContext::new_mock(None).await.with_cache(ctx.cache.clone());
        let mock_program = crate::Program::parse_no_errs(code).unwrap();
        let mock_result = mock_ctx.run_mock(&mock_program, &MockConfig::default()).await.unwrap();
        assert_eq!(mock_result.operations.get(&ModuleId::default()).unwrap().len(), 1);

        let code2 = code.to_owned()
            + r#"
extrude001 = extrude(profile001, length = 10)
"#;
        let program2 = crate::Program::parse_no_errs(&code2).unwrap();
        let result = ctx.run_with_caching(program2).await.unwrap();
        assert_eq!(result.operations.get(&ModuleId::default()).unwrap().len(), 2);

        ctx.close().await;
        mock_ctx.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn read_tag_version() {
        let ast = r#"fn bar(@t) {
  return startSketchOn(XY)
    |> startProfile(at = [0,0])
    |> angledLine(
        angle = -60,
        length = segLen(t),
    )
    |> line(end = [0, 0])
    |> close()
}

sketch = startSketchOn(XY)
  |> startProfile(at = [0,0])
  |> line(end = [0, 10])
  |> line(end = [10, 0], tag = $tag0)
  |> line(endAbsolute = [0, 0])

fn foo() {
  // tag0 tags an edge
  return bar(tag0)
}

solid = sketch |> extrude(length = 10)
// tag0 tags a face
sketch2 = startSketchOn(solid, face = tag0)
  |> startProfile(at = [0,0])
  |> line(end = [0, 1])
  |> line(end = [1, 0])
  |> line(end = [0, 0])

foo() |> extrude(length = 1)
"#;
        parse_execute(ast).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn experimental() {
        let code = r#"
startSketchOn(XY)
  |> startProfile(at = [0, 0], tag = $start)
  |> elliptic(center = [0, 0], angleStart = segAng(start), angleEnd = 160deg, majorRadius = 2, minorRadius = 3)
"#;
        let result = parse_execute(code).await.unwrap();
        let issues = result.exec_state.issues();
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].severity, Severity::Error);
        let msg = &issues[0].message;
        assert!(msg.contains("experimental"), "found {msg}");

        let code = r#"@settings(experimentalFeatures = allow)
startSketchOn(XY)
  |> startProfile(at = [0, 0], tag = $start)
  |> elliptic(center = [0, 0], angleStart = segAng(start), angleEnd = 160deg, majorRadius = 2, minorRadius = 3)
"#;
        let result = parse_execute(code).await.unwrap();
        let issues = result.exec_state.issues();
        assert!(issues.is_empty(), "issues={issues:#?}");

        let code = r#"@settings(experimentalFeatures = warn)
startSketchOn(XY)
  |> startProfile(at = [0, 0], tag = $start)
  |> elliptic(center = [0, 0], angleStart = segAng(start), angleEnd = 160deg, majorRadius = 2, minorRadius = 3)
"#;
        let result = parse_execute(code).await.unwrap();
        let issues = result.exec_state.issues();
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].severity, Severity::Warning);
        let msg = &issues[0].message;
        assert!(msg.contains("experimental"), "found {msg}");

        let code = r#"@settings(experimentalFeatures = deny)
startSketchOn(XY)
  |> startProfile(at = [0, 0], tag = $start)
  |> elliptic(center = [0, 0], angleStart = segAng(start), angleEnd = 160deg, majorRadius = 2, minorRadius = 3)
"#;
        let result = parse_execute(code).await.unwrap();
        let issues = result.exec_state.issues();
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].severity, Severity::Error);
        let msg = &issues[0].message;
        assert!(msg.contains("experimental"), "found {msg}");

        let code = r#"@settings(experimentalFeatures = foo)
startSketchOn(XY)
  |> startProfile(at = [0, 0], tag = $start)
  |> elliptic(center = [0, 0], angleStart = segAng(start), angleEnd = 160deg, majorRadius = 2, minorRadius = 3)
"#;
        parse_execute(code).await.unwrap_err();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn default_angle_unit_warns_in_legacy_kcl() {
        for version in ["", "kclVersion = 1.0, ", "kclVersion = 2.0, "] {
            for unit in ["deg", "rad"] {
                let code = format!("@settings({version}defaultAngleUnit = {unit})\nx = 1\n");
                let result = parse_execute(&code).await.unwrap();
                let issues = result.issues();
                assert_eq!(issues.len(), 1, "code={code}");
                assert_eq!(issues[0].severity, Severity::Warning, "code={code}");
                assert_eq!(
                    issues[0].message,
                    "The `defaultAngleUnit` setting is deprecated; use explicit units for angles"
                );
                assert_eq!(variable_f64(&result, "x"), 1.0);
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn default_angle_unit_errors_in_kcl_v3() {
        for settings in [
            "@settings(kclVersion = \"3.0-preview\", defaultAngleUnit = deg)",
            "@settings(defaultAngleUnit = rad, kclVersion = \"3.0-preview\")",
            "@settings(defaultAngleUnit = deg)\n@settings(kclVersion = \"3.0-preview\")",
            "@settings(kclVersion = \"3.0-preview\")\n@settings(defaultAngleUnit = rad)",
        ] {
            let code = format!("{settings}\nx = 1\n");
            let Err(error) = parse_execute(&code).await else {
                panic!("defaultAngleUnit must fail in KCL 3.0: {code}");
            };
            assert_eq!(
                error.message(),
                "The `defaultAngleUnit` setting was removed in KCL 3.0; use explicit units for angles",
                "code={code}"
            );
            let ranges = error.source_ranges();
            assert_eq!(ranges.len(), 1);
            assert!(code[ranges[0].start()..ranges[0].end()].contains("defaultAngleUnit"));
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn default_angle_unit_error_cannot_be_suppressed() {
        for version in ["1.0", "2.0", "\"3.0-preview\""] {
            let code = format!(
                "@warnings(allow = angleUnits)\n@settings(kclVersion = {version}, defaultAngleUnit = deg)\nx = 1\n"
            );
            let result = parse_execute(&code).await;
            if version == "\"3.0-preview\"" {
                assert_eq!(
                    result.unwrap_err().message(),
                    "The `defaultAngleUnit` setting was removed in KCL 3.0; use explicit units for angles"
                );
            } else {
                assert!(result.unwrap().issues().is_empty(), "code={code}");
            }
        }
    }

    /// The `defaultAngleUnit` gate in an imported module follows the effective
    /// kclVersion: the entry point's when it declares KCL 3.0, otherwise the
    /// module's own (undeclared here, so 1.0). The module declares no
    /// kclVersion because a KCL 3.0 entry point rejects an import declaring a
    /// different one before this gate is reached.
    #[tokio::test(flavor = "multi_thread")]
    async fn default_angle_unit_in_import_uses_effective_kcl_version() {
        let dep = "@settings(defaultAngleUnit = deg)\nexport x = 1\n";
        for version in ["1.0", "2.0", "\"3.0-preview\""] {
            let main = format!("@settings(kclVersion = {version})\nimport x from \"dep.kcl\"\n");
            let result = execute_with_modules(&main, &[("dep.kcl", dep)]).await;
            if version == "\"3.0-preview\"" {
                assert_eq!(
                    result.unwrap_err().message(),
                    "The `defaultAngleUnit` setting was removed in KCL 3.0; use explicit units for angles"
                );
            } else {
                assert_eq!(variable_f64(&result.unwrap(), "x"), 1.0);
            }
        }
    }

    /// The attribute name recognized in an imported file follows the effective
    /// kclVersion: the entry point's when it declares KCL 3.0, otherwise the
    /// imported file's own (undeclared here, so 1.0). The imported file
    /// declares no kclVersion because a KCL 3.0 entry point rejects an import
    /// declaring a different one.
    ///
    /// Warnings raised while an imported file runs aren't observable here (it
    /// runs on a clone of the execution state), so this checks the gate with
    /// an unknown diagnostic name: a fatal error when the attribute is
    /// recognized, and an unknown annotation otherwise.
    #[tokio::test(flavor = "multi_thread")]
    async fn diagnostics_attribute_in_import_uses_effective_kcl_version() {
        let dep = "@diagnostics(allow = bogus)\nexport x = 1\n";
        for version in ["1.0", "2.0", "\"3.0-preview\""] {
            let main = format!("@settings(kclVersion = {version})\nimport x from \"dep.kcl\"\n");
            let result = execute_with_modules(&main, &[("dep.kcl", dep)]).await;
            if version == "\"3.0-preview\"" {
                let error = result.unwrap_err();
                let message = error.message();
                assert!(
                    message.starts_with("Unexpected diagnostic value: `bogus`; accepted values: "),
                    "main={main}, message={message}"
                );
            } else {
                assert_eq!(variable_f64(&result.unwrap(), "x"), 1.0, "main={main}");
            }
        }

        // The old `@warnings` name follows the same version: recognized, and
        // so validated, before KCL 3.0, and an ignored attribute with a
        // non-fatal error under KCL 3.0.
        let dep = "@warnings(allow = bogus)\nexport x = 1\n";
        for version in ["1.0", "2.0", "\"3.0-preview\""] {
            let main = format!("@settings(kclVersion = {version})\nimport x from \"dep.kcl\"\n");
            let result = execute_with_modules(&main, &[("dep.kcl", dep)]).await;
            if version == "\"3.0-preview\"" {
                assert_eq!(variable_f64(&result.unwrap(), "x"), 1.0, "main={main}");
            } else {
                let error = result.unwrap_err();
                let message = error.message();
                assert!(
                    message.starts_with("Unexpected warning value: `bogus`; accepted values: "),
                    "main={main}, message={message}"
                );
            }
        }
    }

    /// The entry point's declared kclVersion is recorded whatever it is, so
    /// that errors can name it. Only KCL 3.0 or later pins the version for the
    /// whole execution; see [`ExecState::kcl_version`].
    #[tokio::test(flavor = "multi_thread")]
    async fn entry_point_kcl_version_records_declared_version() {
        for (code, expected) in [
            ("x = 1\n", None),
            ("@settings(defaultLengthUnit = in)\nx = 1\n", None),
            ("@settings(kclVersion = 1.0)\nx = 1\n", Some(KclVersion::V1)),
            ("@settings(kclVersion = 2.0)\nx = 1\n", Some(KclVersion::V2)),
            (
                "@settings(kclVersion = \"3.0-preview\")\nx = 1\n",
                Some(KclVersion::V3Preview),
            ),
        ] {
            let result = parse_execute(code).await.unwrap();
            assert_eq!(
                result.exec_state.global.entry_point_kcl_version, expected,
                "code={code}"
            );
            assert_eq!(
                result.exec_state.entry_point_version_at_least(KclVersion::V1),
                expected.is_some(),
                "code={code}"
            );
            assert_eq!(
                result.exec_state.entry_point_version_at_least(KclVersion::V3Preview),
                expected == Some(KclVersion::V3Preview),
                "code={code}"
            );
        }
    }

    #[tokio::test]
    async fn default_tolerance_command_is_sent_only_for_kcl_3() {
        let ctx = ExecutorContext::new_mock(None).await;
        let mut exec_state = ExecState::new(&ctx);

        for version in [None, Some(KclVersion::V1), Some(KclVersion::V2)] {
            exec_state.global.entry_point_kcl_version = version;
            assert!(ExecutorContext::default_tolerance_command(&exec_state).is_none());
        }

        exec_state.global.entry_point_kcl_version = Some(KclVersion::V3Preview);
        for unit in [kcl_api::UnitLength::Millimeters, kcl_api::UnitLength::Inches] {
            exec_state.mod_local.settings.default_length_units = unit;
            let Some(ModelingCmd::SetDefaultSystemProperties(properties)) =
                ExecutorContext::default_tolerance_command(&exec_state)
            else {
                panic!("expected KCL 3 default system properties command");
            };
            let tolerance = properties.tolerance.expect("expected KCL 3 tolerance");
            approx::assert_relative_eq!(
                tolerance.point_point_2d_coincident.0,
                1e-8 * std::f64::consts::SQRT_2,
                epsilon = 0.0,
                max_relative = 1e-12
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn kcl_version_lookup_prefers_entry_point_over_module_local() {
        let mut exec_state = parse_execute("x = 1\n").await.unwrap().exec_state;

        // Legacy fallback: the module-local settings.
        exec_state.global.entry_point_kcl_version = None;
        exec_state.mod_local.settings.kcl_version = KclVersion::V2;
        assert_eq!(exec_state.kcl_version(), KclVersion::V2);
        assert_eq!(exec_state.legacy_caller_kcl_version(), KclVersion::V2);

        // A pre-3.0 entry-point declaration does not pin the version: the
        // module-local settings still apply.
        exec_state.global.entry_point_kcl_version = Some(KclVersion::V1);
        assert_eq!(exec_state.kcl_version(), KclVersion::V2);

        // An entry-point KCL 3.0 declaration overrides the module-local
        // settings for the unified lookup, but not for the legacy one.
        exec_state.global.entry_point_kcl_version = Some(KclVersion::V3Preview);
        assert_eq!(exec_state.kcl_version(), KclVersion::V3Preview);
        assert_eq!(exec_state.legacy_caller_kcl_version(), KclVersion::V2);
    }

    /// Mock execution skips `run_concurrent`, so it relies on `inner_run` to
    /// record the entry point's kclVersion -- including re-recording it on
    /// every run when restoring memory preserved from a previous mock run,
    /// since the preserved memory must not pin the previous program's version.
    #[tokio::test(flavor = "multi_thread")]
    async fn mock_execution_records_entry_point_kcl_version() {
        use futures::FutureExt;

        let ctx = ExecutorContext::new_mock(None).await;
        let fresh_memory = MockConfig {
            use_prev_memory: false,
            ..Default::default()
        };
        let prev_memory = MockConfig::default();

        let v3_program = crate::Program::parse_no_errs("@settings(kclVersion = \"3.0-preview\")\nx = 1\n").unwrap();
        let v2_program = crate::Program::parse_no_errs("@settings(kclVersion = 2.0)\nx = 1\n").unwrap();

        // Close the context even if an assertion panics,
        // then let the panic continue.
        let test_result = std::panic::AssertUnwindSafe(async {
            let (exec_state, _) = ctx.run_mock_returning_state(&v3_program, &fresh_memory).await.unwrap();
            assert_eq!(
                exec_state.global.entry_point_kcl_version,
                Some(KclVersion::V3Preview),
                "mock execution should record a 3.0-preview entry point"
            );
            assert!(exec_state.entry_point_version_at_least(KclVersion::V3Preview));

            // Populate the preserved mock memory with a 3.0-preview run, then
            // check that a 2.0 run restoring that memory isn't pinned to
            // 3.0-preview...
            ctx.run_mock(&v3_program, &fresh_memory).await.unwrap();
            let (exec_state, _) = ctx.run_mock_returning_state(&v2_program, &prev_memory).await.unwrap();
            assert_eq!(exec_state.global.entry_point_kcl_version, Some(KclVersion::V2));
            assert!(!exec_state.entry_point_version_at_least(KclVersion::V3Preview));

            // ...and that a 3.0-preview run restoring a 2.0 run's memory
            // records 3.0-preview.
            ctx.run_mock(&v2_program, &fresh_memory).await.unwrap();
            let (exec_state, _) = ctx.run_mock_returning_state(&v3_program, &prev_memory).await.unwrap();
            assert_eq!(exec_state.global.entry_point_kcl_version, Some(KclVersion::V3Preview));
        })
        .catch_unwind()
        .await;

        ctx.close().await;
        if let Err(panic) = test_result {
            std::panic::resume_unwind(panic);
        }
    }

    /// Mock execution applies the KCL 3.0 semantics -- early return and
    /// if-arm scoping -- since it records the entry point's kclVersion via
    /// `inner_run` rather than `run_concurrent`.
    #[tokio::test(flavor = "multi_thread")]
    async fn mock_execution_applies_v3_semantics() {
        use futures::FutureExt;

        let ctx = ExecutorContext::new_mock(None).await;
        let fresh_memory = MockConfig {
            use_prev_memory: false,
            ..Default::default()
        };
        let program = crate::Program::parse_no_errs(
            r#"@settings(kclVersion = "3.0-preview")
fn f() {
  return 1
  assert(1, isEqualTo = 2, error = "code after return ran")
}
x = f()
outer = 1
y = if true {
  outer = 2
  outer + 10
} else {
  0
}
"#,
        )
        .unwrap();

        // Close the context even if an assertion panics,
        // then let the panic continue.
        let test_result = std::panic::AssertUnwindSafe(async {
            let (exec_state, env) = ctx.run_mock_returning_state(&program, &fresh_memory).await.unwrap();
            let var = |name: &str| mem_get_json(exec_state.stack(), env, name).as_f64().unwrap();
            assert_eq!(var("x"), 1.0, "early return produces the function's value");
            assert_eq!(var("y"), 12.0, "the branch sees its own shadowing binding");
            assert_eq!(var("outer"), 1.0, "the outer binding is unchanged after the if");
        })
        .catch_unwind()
        .await;

        ctx.close().await;
        if let Err(panic) = test_result {
            std::panic::resume_unwind(panic);
        }
    }

    /// The modeling commands sent to the engine during the run, across the
    /// root module and every imported module.
    fn commands_everywhere(result: &ExecTestResults) -> impl Iterator<Item = &kittycad_modeling_cmds::ModelingCmd> {
        let module_commands = result
            .exec_state
            .global
            .module_infos
            .values()
            .filter_map(|info| match &info.repr {
                ModuleRepr::Kcl(_, Some(outcome)) => Some(outcome.artifacts.commands.iter()),
                _ => None,
            })
            .flatten();
        result
            .root_module_artifact_commands()
            .iter()
            .chain(module_commands)
            .map(|artifact_command| &artifact_command.command)
    }

    /// All fillet algorithm versions sent to the engine during the run. The
    /// version emitted is the observable for which kclVersion governed the
    /// filleting code; see `default_edge_cut_version`.
    fn emitted_fillet_versions_everywhere(
        result: &ExecTestResults,
    ) -> Vec<kittycad_modeling_cmds::shared::EdgeCutVersion> {
        commands_everywhere(result)
            .filter_map(|command| match command {
                kittycad_modeling_cmds::ModelingCmd::Solid3dCutEdges(command) => Some(command.version),
                _ => None,
            })
            .collect()
    }

    /// All region algorithm versions sent to the engine during the run. The
    /// version emitted is the observable for whether KCL 1.0 or 2.0 governed
    /// the region code, their only runtime difference; see `region_version`
    /// in `std::sketch`.
    fn emitted_region_versions_everywhere(
        result: &ExecTestResults,
    ) -> Vec<kittycad_modeling_cmds::shared::RegionVersion> {
        commands_everywhere(result)
            .filter_map(|command| match command {
                kittycad_modeling_cmds::ModelingCmd::CreateRegion(command) => Some(command.version.clone()),
                _ => None,
            })
            .collect()
    }

    const FILLET_AT_MODULE_TOP_LEVEL: &str = r#"
profile = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [10, 0], tag = $edge)
  |> line(end = [0, 10])
  |> line(end = [-10, 0])
  |> close()
solid = extrude(profile, length = 10)
fillet(solid, tags = [edge], radius = 1)
"#;

    // In KCL 2, completing a module flushes deferred fillets. Load the solver
    // in both cases so only the first use of std::string changes the result.
    #[tokio::test(flavor = "multi_thread")]
    async fn kcl_test_v2_lazy_stdlib_initialization_flushes_deferred_fillet() {
        let program = |first_body: &str| {
            format!(
                r#"@settings(kclVersion = 2.0)
first = sketch(on = XY) {{ {first_body} }}
{FILLET_AT_MODULE_TOP_LEVEL}
second = sketch(on = XY) {{
  label = string::uppercase("b")
}}
opposite = getOppositeEdge(edge)
"#
            )
        };
        let cached = program(r#"label = string::uppercase("a")"#);
        crate::test_server::execute(&cached, None).await.unwrap();

        let uncached = program("");
        let err = crate::test_server::execute(&uncached, None).await.unwrap_err();
        let Some(KclError::Engine { details }) = err.as_kcl_error() else {
            panic!("expected an engine error, got {err}");
        };
        let range = details.source_ranges[0];
        assert_eq!(&uncached[range.start()..range.end()], "getOppositeEdge(edge)");
    }

    const FILLET_IN_EXPORTED_FN: &str = r#"
export fn filletedBox() {
  profile = startSketchOn(XY)
    |> startProfile(at = [0, 0])
    |> line(end = [10, 0], tag = $edge)
    |> line(end = [0, 10])
    |> line(end = [-10, 0])
    |> close()
  solid = extrude(profile, length = 10)
  return fillet(solid, tags = [edge], radius = 1)
}
"#;

    /// A KCL 3.0 entry point pins the kclVersion for the whole execution: an
    /// imported module that declares no kclVersion (1.0 under the legacy
    /// lookup) observes KCL 3.0 both in its module-level code and in its
    /// functions, wherever they are called from. An import declaring a
    /// different version is rejected instead; see
    /// [`imported_module_kcl_version_must_match_v3_entry_point`].
    #[tokio::test(flavor = "multi_thread")]
    async fn entry_point_v3_pins_kcl_version_for_imported_modules() {
        use kittycad_modeling_cmds::shared::EdgeCutVersion;

        let dep = FILLET_AT_MODULE_TOP_LEVEL;
        let main = r#"@settings(kclVersion = "3.0-preview")
import "dep.kcl" as dep
"#;
        let result = execute_with_modules(main, &[("dep.kcl", dep)]).await.unwrap();
        assert_eq!(emitted_fillet_versions_everywhere(&result), vec![EdgeCutVersion::V2]);

        let dep = FILLET_IN_EXPORTED_FN;
        let main = r#"@settings(kclVersion = "3.0-preview")
import filletedBox from "dep.kcl"
box = filletedBox()
"#;
        let result = execute_with_modules(main, &[("dep.kcl", dep)]).await.unwrap();
        assert_eq!(emitted_fillet_versions_everywhere(&result), vec![EdgeCutVersion::V2]);
    }

    const REGION_AT_MODULE_TOP_LEVEL: &str = r#"
profile = sketch(on = XY) {
  outline = circle(start = [var 5mm, var 0mm], center = [var 0mm, var 0mm])
}
disc = region(segments = [profile.outline])
"#;

    const REGION_IN_EXPORTED_FN: &str = r#"
export fn disc() {
  profile = sketch(on = XY) {
    outline = circle(start = [var 5mm, var 0mm], center = [var 0mm, var 0mm])
  }
  return region(segments = [profile.outline])
}
"#;

    /// Without a KCL 3.0 entry point, the legacy lookup applies unchanged,
    /// including its quirk: an imported module's module-level code observes the
    /// module's own declared version, but its functions observe the CALLING
    /// module's version. Pinned with KCL 1.0 and 2.0, so that the pin does not
    /// depend on importing a KCL 3.0 file.
    #[tokio::test(flavor = "multi_thread")]
    async fn legacy_kcl_version_quirk_applies_without_v3_entry_point() {
        use kittycad_modeling_cmds::shared::RegionVersion;

        let dep = format!("@settings(kclVersion = 1.0)\n{REGION_AT_MODULE_TOP_LEVEL}");
        let main = r#"@settings(kclVersion = 2.0)
import "dep.kcl" as dep
"#;
        let result = execute_with_modules(main, &[("dep.kcl", &dep)]).await.unwrap();
        assert_eq!(emitted_region_versions_everywhere(&result), vec![RegionVersion::V0]);

        let dep = format!("@settings(kclVersion = 1.0)\n{REGION_IN_EXPORTED_FN}");
        let main = r#"@settings(kclVersion = 2.0)
import disc from "dep.kcl"
face = disc()
"#;
        let result = execute_with_modules(main, &[("dep.kcl", &dep)]).await.unwrap();
        assert_eq!(emitted_region_versions_everywhere(&result), vec![RegionVersion::V1]);
    }

    /// Builds a mock-engine context whose project directory holds `modules`
    /// in an in-memory file system, with `main.kcl` as the current file so
    /// that errors can name the entry point's path. Nothing touches disk, so
    /// parallel tests share no state.
    fn versioned_modules_context(modules: &[(&str, &str)]) -> ExecutorContext {
        let project_dir = crate::TypedPath::new("/zma-kcl-version-mismatch");
        // Key each module by the same join that import resolution performs,
        // so the lookup matches on every platform.
        let files = modules
            .iter()
            .map(|(name, source)| (project_dir.join(name).to_string(), source.as_bytes().to_vec()))
            .collect();
        ExecutorContext {
            engine: Arc::new(EngineManager::new_mock()),
            cache: Cache::default(),
            engine_batch: EngineBatchContext::default(),
            fs: crate::fs::new_file_system_handle(crate::InMemoryFiles::new(files)),
            settings: ExecutorSettings {
                current_file: Some(project_dir.join("main.kcl")),
                project_directory: Some(project_dir),
                ..Default::default()
            },
            context_type: ContextType::Mock,
            execution_callbacks: Default::default(),
            node_path_format: Default::default(),
            machine_call_depth_limit: crate::execution::machine::DEFAULT_MACHINE_CALL_DEPTH_LIMIT,
            configure_engine_render: true,
            needs_oit: Default::default(),
        }
    }

    /// Runs `main` with `modules` (see [`versioned_modules_context`]) the way
    /// engine execution does, which runs every imported module eagerly.
    async fn run_versioned_modules(main: &str, modules: &[(&str, &str)]) -> Result<(), KclError> {
        let ctx = versioned_modules_context(modules);
        let program = crate::Program::parse_no_errs(main).unwrap();
        let mut exec_state = ExecState::new(&ctx);
        let result = ctx.run(&program, &mut exec_state).await;
        ctx.close().await;
        result.map(|_| ()).map_err(|err| err.error)
    }

    /// Runs `main` with `modules` (see [`versioned_modules_context`]) through
    /// mock execution, which runs imported modules lazily.
    async fn run_versioned_modules_mock(main: &str, modules: &[(&str, &str)]) -> Result<(), KclError> {
        let ctx = versioned_modules_context(modules);
        let program = crate::Program::parse_no_errs(main).unwrap();
        let mock_config = MockConfig {
            use_prev_memory: false,
            ..Default::default()
        };
        let result = ctx.run_mock_returning_state(&program, &mock_config).await;
        ctx.close().await;
        result.map(|_| ()).map_err(|err| err.error)
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn mock_sketch_can_load_a_user_module_that_creates_a_plane() {
        let main = r#"@settings(kclVersion = 3.0)
import "part.kcl" as part
sketch(on = XY) {
  plane = part
}
"#;
        let ctx = versioned_modules_context(&[
            ("part.kcl", "import base from \"base.kcl\"\nbase\n"),
            ("base.kcl", "export base = offsetPlane(XY, offset = 1mm)\n"),
        ]);
        let program = crate::Program::parse_no_errs(main).unwrap();
        ctx.run_mock(&program, &MockConfig::default())
            .await
            .map_err(|err| err.error)
            .unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn mock_lazy_import_preserves_annotation_error_in_sketch_and_function() {
        let annotation = "@settings(defaultAngleUnit = deg)";
        let part = format!("{annotation}\nexport x = 1\n");
        let config = MockConfig {
            use_prev_memory: false,
            ..Default::default()
        };
        for body in [
            "sketch(on = XY) {\n  value = part::x\n}",
            "fn usePart() {\n  return part::x\n}\nvalue = usePart()",
        ] {
            let main = format!("@settings(kclVersion = 3.0)\nimport \"part.kcl\" as part\n{body}\n");
            let ctx = versioned_modules_context(&[("part.kcl", &part)]);
            let program = crate::Program::parse_no_errs(&main).unwrap();
            let err = ctx.run_mock(&program, &config).await.unwrap_err();
            ctx.close().await;

            assert_eq!(
                err.error.message(),
                "The `defaultAngleUnit` setting was removed in KCL 3.0; use explicit units for angles",
                "{body}"
            );
            let range = err.error.source_ranges()[0];
            let file = &err.source_files[&range.module_id()];
            assert_eq!(file.path.import_name(), "part.kcl");
            assert_eq!(&file.source[range.start()..range.end()], annotation);
        }
    }

    const V3_MAIN_IMPORTING_DEP: &str =
        "@settings(kclVersion = \"3.0-preview\")\nimport width from \"dep.kcl\"\nx = width\n";
    const V3_STABLE_MAIN_IMPORTING_DEP: &str =
        "@settings(kclVersion = 3.0)\nimport width from \"dep.kcl\"\nx = width\n";

    fn dep_declaring(version: &str) -> String {
        format!("@settings(kclVersion = {version})\nexport width = 10\n")
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn imported_module_syntax_error_precedes_version_mismatch() {
        let dep = "@settings(kclVersion = \"4.0-preview\")\nexport width = if sketch(on = XY) { valid = true }.valid { 1 } else { 0 }\n";
        let error = run_versioned_modules(V3_STABLE_MAIN_IMPORTING_DEP, &[("dep.kcl", dep)])
            .await
            .unwrap_err();
        assert!(matches!(error, KclError::Syntax { .. }), "{error:#?}");
        assert_eq!(error.message(), "Unexpected token: valid");
    }

    /// The error a mismatch between `main.kcl` and `dep.kcl` must produce,
    /// with `expected_dep_version` as the imported file's version.
    #[track_caller]
    fn assert_kcl_version_mismatch(error: &KclError, expected_dep_version: &str) {
        assert!(matches!(error, KclError::Semantic { .. }), "{error:#?}");
        assert_eq!(
            error.message(),
            format!(
                "Mixing KCL versions in a single program is not allowed. The entry point `/zma-kcl-version-mismatch/main.kcl` declares kclVersion 3.0-preview, but the imported file `/zma-kcl-version-mismatch/dep.kcl` declares kclVersion {expected_dep_version}. Update the kclVersion setting in one of these files to match the other."
            )
        );
    }

    /// A KCL 3.0 entry point rejects an imported file that declares a
    /// different kclVersion. The error names both files and both versions,
    /// points at the declaration in the imported file, and carries the import
    /// site in the entry point as its outer frame.
    #[tokio::test(flavor = "multi_thread")]
    async fn imported_module_kcl_version_must_match_v3_entry_point() {
        for dep_version in ["2.0", "1.0", "3.0"] {
            let dep = dep_declaring(dep_version);
            let error = run_versioned_modules(V3_MAIN_IMPORTING_DEP, &[("dep.kcl", &dep)])
                .await
                .expect_err("mismatched kclVersion should be rejected");
            assert_kcl_version_mismatch(&error, dep_version);

            let ranges = error.source_ranges();
            assert_eq!(ranges.len(), 2, "{ranges:#?}");
            // The `kclVersion = ...` setting in dep.kcl.
            assert!(!ranges[0].module_id().is_top_level());
            let declaration = format!("kclVersion = {dep_version}");
            let start = dep.find(&declaration).unwrap();
            assert_eq!((ranges[0].start(), ranges[0].end()), (start, start + declaration.len()));
            // The import statement in main.kcl.
            assert!(ranges[1].module_id().is_top_level());
            let import_stmt = "import width from \"dep.kcl\"";
            let start = V3_MAIN_IMPORTING_DEP.find(import_stmt).unwrap();
            assert_eq!((ranges[1].start(), ranges[1].end()), (start, start + import_stmt.len()));
            assert_eq!(
                error
                    .backtrace()
                    .iter()
                    .map(|frame| frame.fn_name.as_deref())
                    .collect::<Vec<_>>(),
                [Some("import dep.kcl"), None]
            );
        }
    }

    /// Imported files that declare no kclVersion are unaffected: they run
    /// under the entry point's version, as before.
    #[tokio::test(flavor = "multi_thread")]
    async fn imported_module_without_kcl_version_is_allowed_under_v3_entry_point() {
        for main in [V3_MAIN_IMPORTING_DEP, V3_STABLE_MAIN_IMPORTING_DEP] {
            for dep in [
                "export width = 10\n",
                "@settings(defaultLengthUnit = in)\nexport width = 10\n",
            ] {
                run_versioned_modules(main, &[("dep.kcl", dep)])
                    .await
                    .unwrap_or_else(|err| panic!("main={main:?}, dep={dep:?}: {err:#?}"));
            }
        }
    }

    /// Declaring the entry point's own version, in any accepted spelling, is
    /// a match.
    #[tokio::test(flavor = "multi_thread")]
    async fn imported_module_matching_v3_kcl_version_is_allowed() {
        for (main, dep_versions) in [
            (
                V3_MAIN_IMPORTING_DEP,
                ["\"3.0-preview\"", "\"3-preview\"", "\"3.0.0-preview\""],
            ),
            (V3_STABLE_MAIN_IMPORTING_DEP, ["3.0", "3", "\"3.0.0\""]),
        ] {
            for dep_version in dep_versions {
                let dep = dep_declaring(dep_version);
                run_versioned_modules(main, &[("dep.kcl", &dep)])
                    .await
                    .unwrap_or_else(|err| panic!("main={main:?}, dep={dep_version}: {err:#?}"));
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn stable_v3_entry_point_rejects_other_import_versions() {
        for dep_version in ["1.0", "2.0", "\"3.0-preview\""] {
            let dep = dep_declaring(dep_version);
            let error = run_versioned_modules(V3_STABLE_MAIN_IMPORTING_DEP, &[("dep.kcl", &dep)])
                .await
                .expect_err("mismatched kclVersion should be rejected");
            assert!(matches!(error, KclError::Semantic { .. }), "{error:#?}");
            let expected_dep_version = dep_version.trim_matches('"');
            assert_eq!(
                error.message(),
                format!(
                    "Mixing KCL versions in a single program is not allowed. The entry point `/zma-kcl-version-mismatch/main.kcl` declares kclVersion 3.0, but the imported file `/zma-kcl-version-mismatch/dep.kcl` declares kclVersion {expected_dep_version}. Update the kclVersion setting in one of these files to match the other."
                )
            );
        }
    }

    /// Without a KCL 3.0 entry point, KCL 1.0 and 2.0 may still be mixed, as
    /// before.
    #[tokio::test(flavor = "multi_thread")]
    async fn pre_v3_kcl_versions_may_be_mixed_without_v3_entry_point() {
        for main_header in ["", "@settings(kclVersion = 1.0)\n", "@settings(kclVersion = 2.0)\n"] {
            for dep_version in ["1.0", "2.0"] {
                let main = format!("{main_header}import width from \"dep.kcl\"\nx = width\n");
                let dep = dep_declaring(dep_version);
                run_versioned_modules(&main, &[("dep.kcl", &dep)])
                    .await
                    .unwrap_or_else(|err| panic!("main={main_header:?} dep={dep_version}: {err:#?}"));
            }
        }
    }

    /// The error an entry point `main.kcl` that declares no kclVersion must
    /// produce when it imports a 3.0-preview `dep.kcl`.
    const V3_DEP_UNDER_UNDECLARED_ENTRY_POINT: &str = "Mixing KCL versions in a single program is not allowed. The entry point `/zma-kcl-version-mismatch/main.kcl` does not declare a kclVersion, but the imported file `/zma-kcl-version-mismatch/dep.kcl` declares kclVersion 3.0-preview. Declare the same kclVersion in the entry point, or update the setting in the imported file.";

    /// Without a KCL 3.0 entry point, an imported file may not declare KCL
    /// 3.0: the legacy per-module lookup would otherwise apply KCL 3.0
    /// semantics to that file alone. The error names both files, says what
    /// the entry point declares (if anything), points at the declaration in
    /// the imported file, and carries the import site in the entry point as
    /// its outer frame.
    #[tokio::test(flavor = "multi_thread")]
    async fn v3_import_requires_v3_entry_point() {
        for (main_header, entry_point_declares, fix) in [
            (
                "",
                "does not declare a kclVersion",
                "Declare the same kclVersion in the entry point, or update the setting in the imported file.",
            ),
            (
                "@settings(kclVersion = 1.0)\n",
                "declares kclVersion 1.0",
                "Update the kclVersion setting in one of these files to match the other.",
            ),
            (
                "@settings(kclVersion = 2.0)\n",
                "declares kclVersion 2.0",
                "Update the kclVersion setting in one of these files to match the other.",
            ),
        ] {
            let main = format!("{main_header}import width from \"dep.kcl\"\nx = width\n");
            let dep = dep_declaring("\"3.0-preview\"");
            let error = run_versioned_modules(&main, &[("dep.kcl", &dep)])
                .await
                .expect_err("a KCL 3.0 import without a KCL 3.0 entry point should be rejected");
            assert!(matches!(error, KclError::Semantic { .. }), "{error:#?}");
            assert_eq!(
                error.message(),
                format!(
                    "Mixing KCL versions in a single program is not allowed. The entry point `/zma-kcl-version-mismatch/main.kcl` {entry_point_declares}, but the imported file `/zma-kcl-version-mismatch/dep.kcl` declares kclVersion 3.0-preview. {fix}"
                ),
                "main={main_header:?}"
            );

            let ranges = error.source_ranges();
            assert_eq!(ranges.len(), 2, "{ranges:#?}");
            // The `kclVersion = ...` setting in dep.kcl.
            assert!(!ranges[0].module_id().is_top_level());
            let declaration = "kclVersion = \"3.0-preview\"";
            let start = dep.find(declaration).unwrap();
            assert_eq!((ranges[0].start(), ranges[0].end()), (start, start + declaration.len()));
            // The import statement in main.kcl.
            assert!(ranges[1].module_id().is_top_level());
            let import_stmt = "import width from \"dep.kcl\"";
            let start = main.find(import_stmt).unwrap();
            assert_eq!((ranges[1].start(), ranges[1].end()), (start, start + import_stmt.len()));
            assert_eq!(
                error
                    .backtrace()
                    .iter()
                    .map(|frame| frame.fn_name.as_deref())
                    .collect::<Vec<_>>(),
                [Some("import dep.kcl"), None]
            );
        }
    }

    /// Every accepted spelling of 3.0-preview is rejected, and the message
    /// uses the canonical spelling.
    #[tokio::test(flavor = "multi_thread")]
    async fn v3_import_spellings_are_all_rejected_without_v3_entry_point() {
        let main = "import width from \"dep.kcl\"\nx = width\n";
        for dep_version in ["\"3-preview\"", "\"3.0.0-preview\""] {
            let dep = dep_declaring(dep_version);
            let error = run_versioned_modules(main, &[("dep.kcl", &dep)])
                .await
                .expect_err("a KCL 3.0 import without a KCL 3.0 entry point should be rejected");
            assert_eq!(
                error.message(),
                V3_DEP_UNDER_UNDECLARED_ENTRY_POINT,
                "dep={dep_version}"
            );
        }
    }

    /// Mock execution runs a whole-module import's body only when the module
    /// is referenced, so the check also runs at the import site.
    #[tokio::test(flavor = "multi_thread")]
    async fn unreferenced_v3_whole_module_import_is_checked_in_mock_execution() {
        let main = "import \"dep.kcl\" as dep\nx = 1\n";
        let dep = dep_declaring("\"3.0-preview\"");
        let error = run_versioned_modules_mock(main, &[("dep.kcl", &dep)])
            .await
            .expect_err("a KCL 3.0 import without a KCL 3.0 entry point should be rejected in mock execution");
        assert_eq!(error.message(), V3_DEP_UNDER_UNDECLARED_ENTRY_POINT);
        let ranges = error.source_ranges();
        assert_eq!(ranges.len(), 2, "{ranges:#?}");
        assert!(!ranges[0].module_id().is_top_level());
        assert!(ranges[1].module_id().is_top_level());
        let import_stmt = "import \"dep.kcl\" as dep";
        let start = main.find(import_stmt).unwrap();
        assert_eq!((ranges[1].start(), ranges[1].end()), (start, start + import_stmt.len()));

        // Engine execution runs the module eagerly and rejects it too.
        let error = run_versioned_modules(main, &[("dep.kcl", &dep)])
            .await
            .expect_err("a KCL 3.0 import without a KCL 3.0 entry point should be rejected in engine execution");
        assert_eq!(error.message(), V3_DEP_UNDER_UNDECLARED_ENTRY_POINT);
    }

    /// The check covers transitive imports. The message names the entry point
    /// and the mismatched file; the file in between appears in the import
    /// backtrace.
    #[tokio::test(flavor = "multi_thread")]
    async fn transitive_v3_import_requires_v3_entry_point() {
        let main = "import doubled from \"a.kcl\"\nx = doubled\n";
        let a = "import width from \"b.kcl\"\nexport doubled = width * 2\n";
        let b = dep_declaring("\"3.0-preview\"");
        let error = run_versioned_modules(main, &[("a.kcl", a), ("b.kcl", &b)])
            .await
            .expect_err("a transitive KCL 3.0 import without a KCL 3.0 entry point should be rejected");
        assert_eq!(
            error.message(),
            "Mixing KCL versions in a single program is not allowed. The entry point `/zma-kcl-version-mismatch/main.kcl` does not declare a kclVersion, but the imported file `/zma-kcl-version-mismatch/b.kcl` declares kclVersion 3.0-preview. Declare the same kclVersion in the entry point, or update the setting in the imported file."
        );
        assert_eq!(
            error
                .backtrace()
                .iter()
                .map(|frame| frame.fn_name.as_deref())
                .collect::<Vec<_>>(),
            [Some("import b.kcl"), Some("import a.kcl"), None]
        );
    }

    /// When execution was started without a file path, the message still
    /// describes the entry point, just without a path.
    #[tokio::test(flavor = "multi_thread")]
    async fn v3_import_without_v3_entry_point_or_entry_point_path() {
        let main = "import width from \"dep.kcl\"\nx = width\n";
        let dep = dep_declaring("\"3.0-preview\"");
        let error = execute_with_modules(main, &[("dep.kcl", &dep)])
            .await
            .expect_err("a KCL 3.0 import without a KCL 3.0 entry point should be rejected");
        let message = error.message();
        assert!(
            message.starts_with(
                "Mixing KCL versions in a single program is not allowed. The entry point does not declare a kclVersion, but the imported file `"
            ),
            "{message}"
        );
        assert!(
            message.ends_with(
                "dep.kcl` declares kclVersion 3.0-preview. Declare the same kclVersion in the entry point, or update the setting in the imported file."
            ),
            "{message}"
        );
    }

    /// The check covers transitive imports. The message names the entry point
    /// and the mismatched file; the file in between appears in the import
    /// backtrace.
    #[tokio::test(flavor = "multi_thread")]
    async fn transitive_import_kcl_version_mismatch_names_entry_point_and_mismatched_file() {
        let main = "@settings(kclVersion = \"3.0-preview\")\nimport doubled from \"a.kcl\"\nx = doubled\n";
        let a = "import width from \"b.kcl\"\nexport doubled = width * 2\n";
        let b = dep_declaring("2.0");
        let error = run_versioned_modules(main, &[("a.kcl", a), ("b.kcl", &b)])
            .await
            .expect_err("mismatched kclVersion in a transitive import should be rejected");
        assert_eq!(
            error.message(),
            "Mixing KCL versions in a single program is not allowed. The entry point `/zma-kcl-version-mismatch/main.kcl` declares kclVersion 3.0-preview, but the imported file `/zma-kcl-version-mismatch/b.kcl` declares kclVersion 2.0. Update the kclVersion setting in one of these files to match the other."
        );
        assert_eq!(
            error
                .backtrace()
                .iter()
                .map(|frame| frame.fn_name.as_deref())
                .collect::<Vec<_>>(),
            [Some("import b.kcl"), Some("import a.kcl"), None]
        );
        let ranges = error.source_ranges();
        assert_eq!(ranges.len(), 3, "{ranges:#?}");
        assert!(!ranges[0].module_id().is_top_level());
        assert!(!ranges[1].module_id().is_top_level());
        assert!(ranges[2].module_id().is_top_level());
    }

    /// Mock execution runs a whole-module import's body only when the module
    /// is referenced, so the check also runs at the import site.
    #[tokio::test(flavor = "multi_thread")]
    async fn unreferenced_whole_module_import_kcl_version_is_checked_in_mock_execution() {
        let main = "@settings(kclVersion = \"3.0-preview\")\nimport \"dep.kcl\" as dep\nx = 1\n";
        let dep = dep_declaring("2.0");
        let error = run_versioned_modules_mock(main, &[("dep.kcl", &dep)])
            .await
            .expect_err("mismatched kclVersion should be rejected in mock execution");
        assert_kcl_version_mismatch(&error, "2.0");
        let ranges = error.source_ranges();
        assert_eq!(ranges.len(), 2, "{ranges:#?}");
        assert!(!ranges[0].module_id().is_top_level());
        assert!(ranges[1].module_id().is_top_level());
        let import_stmt = "import \"dep.kcl\" as dep";
        let start = main.find(import_stmt).unwrap();
        assert_eq!((ranges[1].start(), ranges[1].end()), (start, start + import_stmt.len()));

        // Engine execution runs the module eagerly and rejects it too.
        let error = run_versioned_modules(main, &[("dep.kcl", &dep)])
            .await
            .expect_err("mismatched kclVersion should be rejected in engine execution");
        assert_kcl_version_mismatch(&error, "2.0");

        // An undeclared version is fine in mock execution as well.
        run_versioned_modules_mock(main, &[("dep.kcl", "export width = 10\n")])
            .await
            .unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn imported_use_keyword_follows_entry_point_version() {
        let dep = "use = 10\nexport width = use\n";
        for main_header in ["", "@settings(kclVersion = 1.0)\n", "@settings(kclVersion = 2.0)\n"] {
            let main = format!("{main_header}import width from \"dep.kcl\"\nx = width\n");
            run_versioned_modules(&main, &[("dep.kcl", dep)])
                .await
                .unwrap_or_else(|error| panic!("main={main_header:?}: {error:#?}"));
        }

        let main_v1 = "@settings(kclVersion = 1.0)\nimport width from \"dep.kcl\"\nx = width\n";
        let dep_v2 = format!("@settings(kclVersion = 2.0)\n{dep}");
        run_versioned_modules(main_v1, &[("dep.kcl", &dep_v2)]).await.unwrap();

        for (main, version) in [
            (V3_MAIN_IMPORTING_DEP, "\"3.0-preview\""),
            (V3_STABLE_MAIN_IMPORTING_DEP, "3.0"),
        ] {
            for dep in [dep.to_owned(), format!("@settings(kclVersion = {version})\n{dep}")] {
                let error = run_versioned_modules(main, &[("dep.kcl", &dep)])
                    .await
                    .expect_err("V3 imports must reject a use identifier");
                assert!(matches!(error, KclError::Syntax { .. }), "{error:#?}");
                assert_eq!(error.message(), crate::parsing::RESERVED_USE_MESSAGE);
                let ranges = error.source_ranges();
                assert_eq!(ranges.len(), 2, "{ranges:#?}");
                let start = dep.find("use =").unwrap();
                assert_eq!((ranges[0].start(), ranges[0].end()), (start, start + 3));
                assert!(!ranges[0].module_id().is_top_level());
                assert!(ranges[1].module_id().is_top_level());
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn imported_never_type_follows_entry_point_version() {
        let dep = "export fn stop(): never {}\n";
        for version in ["1.0", "2.0"] {
            let main = format!("@settings(kclVersion = {version})\nimport stop from \"dep.kcl\"\nx = 1\n");
            for run_mock in [false, true] {
                let error = if run_mock {
                    run_versioned_modules_mock(&main, &[("dep.kcl", dep)]).await
                } else {
                    run_versioned_modules(&main, &[("dep.kcl", dep)]).await
                }
                .expect_err("older KCL versions must reject imported `never` types");
                assert!(matches!(error, KclError::Syntax { .. }), "{error:#?}");
                assert_eq!(
                    error.message(),
                    format!("The `never` type requires KCL 3.0-preview, but this program uses KCL {version}.")
                );
                let ranges = error.source_ranges();
                assert_eq!(ranges.len(), 2, "{ranges:#?}");
                let start = dep.find("never").unwrap();
                assert_eq!((ranges[0].start(), ranges[0].end()), (start, start + "never".len()));
                assert!(!ranges[0].module_id().is_top_level());
                assert!(ranges[1].module_id().is_top_level());
            }
        }

        let main_v3 = "@settings(kclVersion = \"3.0-preview\")\nimport stop from \"dep.kcl\"\nx = 1\n";
        run_versioned_modules(main_v3, &[("dep.kcl", dep)]).await.unwrap();

        let dep_v2 = format!("@settings(kclVersion = 2.0)\n{dep}");
        let error = run_versioned_modules(main_v3, &[("dep.kcl", &dep_v2)])
            .await
            .expect_err("version mismatch must precede `never` validation");
        assert_kcl_version_mismatch(&error, "2.0");
        assert_eq!(
            error
                .backtrace()
                .iter()
                .map(|frame| frame.fn_name.as_deref())
                .collect::<Vec<_>>(),
            [Some("import dep.kcl"), None]
        );

        let main_v2 = "@settings(kclVersion = 2.0)\nimport stop from \"dep.kcl\"\nx = 1\n";
        let dep_v3 = format!("@settings(kclVersion = \"3.0-preview\")\n{dep}");
        let error = run_versioned_modules(main_v2, &[("dep.kcl", &dep_v3)])
            .await
            .expect_err("version mismatch must precede `never` validation");
        assert!(
            error
                .message()
                .starts_with("Mixing KCL versions in a single program is not allowed.")
        );

        // Mock execution must validate a whole-module import even when it is unused.
        let unused_import = "@settings(kclVersion = 2.0)\nimport \"dep.kcl\" as dep\nx = 1\n";
        let error = run_versioned_modules_mock(unused_import, &[("dep.kcl", dep)])
            .await
            .expect_err("an unused imported module must not bypass `never` validation");
        assert_eq!(
            error.message(),
            "The `never` type requires KCL 3.0-preview, but this program uses KCL 2.0."
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn never_type_resolution_rejects_an_unvalidated_v2_ast() {
        let source = "@settings(kclVersion = 2.0)\nfn stop(): never {}\n";
        let (kcl_version, ast, _) =
            crate::parsing::parse_str_syntax(source, ModuleId::default(), Default::default()).unwrap();
        let program = crate::Program {
            kcl_version,
            ast,
            original_file_contents: source.to_owned(),
        };
        let ctx = versioned_modules_context(&[]);
        let mut exec_state = ExecState::new(&ctx);
        let error = ctx.run(&program, &mut exec_state).await.unwrap_err().error;
        ctx.close().await;

        assert!(matches!(error, KclError::Syntax { .. }), "{error:#?}");
        assert_eq!(
            error.message(),
            "The `never` type requires KCL 3.0-preview, but this program uses KCL 2.0."
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn import_universe_uses_entry_point_version_in_a_fresh_state() {
        let main = "@settings(kclVersion = \"3.0-preview\")\nimport stop from \"dep.kcl\"\nx = 1\n";
        let ctx = versioned_modules_context(&[("dep.kcl", "export fn stop(): never {}\n")]);
        let program = crate::Program::parse_no_errs(main).unwrap();
        let mut exec_state = ExecState::new(&ctx);

        ctx.get_universe(&program, &mut exec_state).await.unwrap();
        assert_eq!(exec_state.global.entry_point_kcl_version, Some(KclVersion::V3Preview));
        ctx.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn imported_enum_identifier_follows_entry_point_version() {
        let dep = "enum = 10\nexport width = enum\n";
        for main_header in ["", "@settings(kclVersion = 1.0)\n", "@settings(kclVersion = 2.0)\n"] {
            let main = format!("{main_header}import width from \"dep.kcl\"\nx = width\n");
            run_versioned_modules(&main, &[("dep.kcl", dep)])
                .await
                .unwrap_or_else(|error| panic!("main={main_header:?}: {error:#?}"));
        }

        for run_mock in [false, true] {
            let error = if run_mock {
                run_versioned_modules_mock(V3_MAIN_IMPORTING_DEP, &[("dep.kcl", dep)]).await
            } else {
                run_versioned_modules(V3_MAIN_IMPORTING_DEP, &[("dep.kcl", dep)]).await
            }
            .expect_err("V3 imports must reject an enum identifier");
            assert!(matches!(error, KclError::Syntax { .. }), "{error:#?}");
            assert_eq!(error.message(), crate::parsing::RESERVED_ENUM_MESSAGE);
            let ranges = error.source_ranges();
            assert_eq!(ranges.len(), 2, "{ranges:#?}");
            assert_eq!((ranges[0].start(), ranges[0].end()), (0, "enum".len()));
            assert!(!ranges[0].module_id().is_top_level());
            assert!(ranges[1].module_id().is_top_level());
        }

        let dep_v2 = format!("@settings(kclVersion = 2.0)\n{dep}");
        let error = run_versioned_modules(V3_MAIN_IMPORTING_DEP, &[("dep.kcl", &dep_v2)])
            .await
            .expect_err("version mismatch must precede enum validation");
        assert_kcl_version_mismatch(&error, "2.0");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn imported_import_modifiers_follow_entry_point_version() {
        for word in ["template", "lazy", "component"] {
            let dep = format!("import {word} from \"nested.kcl\"\nexport width = 10\n");
            let nested = format!("export {word} = 1\n");
            for main_header in ["", "@settings(kclVersion = 1.0)\n", "@settings(kclVersion = 2.0)\n"] {
                let main = format!("{main_header}import width from \"dep.kcl\"\nx = width\n");
                run_versioned_modules(&main, &[("dep.kcl", &dep), ("nested.kcl", &nested)])
                    .await
                    .unwrap_or_else(|error| panic!("main={main_header:?}, word={word}: {error:#?}"));
            }

            for run_mock in [false, true] {
                let error = if run_mock {
                    run_versioned_modules_mock(V3_MAIN_IMPORTING_DEP, &[("dep.kcl", &dep), ("nested.kcl", &nested)])
                        .await
                } else {
                    run_versioned_modules(V3_MAIN_IMPORTING_DEP, &[("dep.kcl", &dep), ("nested.kcl", &nested)]).await
                }
                .expect_err("V3 imports must reject a reserved import modifier");
                assert!(matches!(error, KclError::Syntax { .. }), "{error:#?}");
                assert_eq!(
                    error.message(),
                    format!(
                        "`{word}` is reserved as an import modifier in KCL 3.0 and cannot be the first imported item"
                    )
                );
                let ranges = error.source_ranges();
                assert_eq!(ranges.len(), 2, "{ranges:#?}");
                let start = dep.find(word).unwrap();
                assert_eq!((ranges[0].start(), ranges[0].end()), (start, start + word.len()));
                assert!(!ranges[0].module_id().is_top_level());
                assert!(ranges[1].module_id().is_top_level());
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn import_version_mismatch_precedes_import_modifier_error() {
        let dep = "@settings(kclVersion = 2.0)\nimport lazy from \"nested.kcl\"\nexport width = 10\n";
        let nested = "export lazy = 1\n";
        for run_mock in [false, true] {
            let error = if run_mock {
                run_versioned_modules_mock(V3_MAIN_IMPORTING_DEP, &[("dep.kcl", dep), ("nested.kcl", nested)]).await
            } else {
                run_versioned_modules(V3_MAIN_IMPORTING_DEP, &[("dep.kcl", dep), ("nested.kcl", nested)]).await
            }
            .expect_err("version mismatch must precede import modifier validation");
            assert_kcl_version_mismatch(&error, "2.0");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn imported_use_function_name_is_allowed_under_v3() {
        let dep = "fn use() { return 10 }\nexport width = use()\n";
        run_versioned_modules(V3_MAIN_IMPORTING_DEP, &[("dep.kcl", dep)])
            .await
            .unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn import_version_mismatch_precedes_use_keyword_error() {
        let dep_v2 = "@settings(kclVersion = 2.0)\nuse = 10\nexport width = use\n";
        let error = run_versioned_modules(V3_MAIN_IMPORTING_DEP, &[("dep.kcl", dep_v2)])
            .await
            .expect_err("version mismatch must precede the use keyword error");
        assert_kcl_version_mismatch(&error, "2.0");

        let main_v2 = "@settings(kclVersion = 2.0)\nimport width from \"dep.kcl\"\nx = width\n";
        let dep_v3 = "@settings(kclVersion = \"3.0-preview\")\nuse = 10\nexport width = use\n";
        let error = run_versioned_modules(main_v2, &[("dep.kcl", dep_v3)])
            .await
            .expect_err("version mismatch must precede the use keyword error");
        assert!(
            error
                .message()
                .starts_with("Mixing KCL versions in a single program is not allowed.")
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn unreferenced_whole_module_import_checks_use_keyword_in_mock_execution() {
        let main = "@settings(kclVersion = \"3.0-preview\")\nimport \"dep.kcl\" as dep\nx = 1\n";
        let dep = "use = 10\n";
        let error = run_versioned_modules_mock(main, &[("dep.kcl", dep)])
            .await
            .expect_err("mock import must reject a use identifier");
        assert_eq!(error.message(), crate::parsing::RESERVED_USE_MESSAGE);
        let ranges = error.source_ranges();
        assert_eq!(ranges.len(), 2, "{ranges:#?}");
        assert!(!ranges[0].module_id().is_top_level());
        assert!(ranges[1].module_id().is_top_level());

        let dep_v2 = "@settings(kclVersion = 2.0)\nuse = 10\n";
        let error = run_versioned_modules_mock(main, &[("dep.kcl", dep_v2)])
            .await
            .expect_err("version mismatch must precede the use keyword error in mock execution");
        assert_kcl_version_mismatch(&error, "2.0");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn transitive_import_checks_use_keyword_under_v3_entry_point() {
        let main = "@settings(kclVersion = \"3.0-preview\")\nimport doubled from \"a.kcl\"\nx = doubled\n";
        let a = "import width from \"b.kcl\"\nexport doubled = width * 2\n";
        let b = "use = 10\nexport width = use\n";
        let error = run_versioned_modules(main, &[("a.kcl", a), ("b.kcl", b)])
            .await
            .expect_err("transitive import must reject a use identifier");
        assert!(matches!(error, KclError::Syntax { .. }), "{error:#?}");
        assert_eq!(error.message(), crate::parsing::RESERVED_USE_MESSAGE);
        let ranges = error.source_ranges();
        assert_eq!(ranges.len(), 3, "{ranges:#?}");
        assert!(!ranges[0].module_id().is_top_level());
        assert!(!ranges[1].module_id().is_top_level());
        assert!(ranges[2].module_id().is_top_level());
        assert_eq!(
            error
                .backtrace()
                .iter()
                .map(|frame| frame.fn_name.as_deref())
                .collect::<Vec<_>>(),
            [Some("import b.kcl"), Some("import a.kcl"), None]
        );
    }

    async fn initialize_stdlib_module(
        ctx: &ExecutorContext,
        state: &mut ExecState,
        name: &str,
        source: &str,
    ) -> Result<ModuleExecutionOutcome, KclError> {
        // Mock only the transport. Mock execution skips some engine commands.
        assert!(!ctx.is_mock());
        let path = ModulePath::Std { value: name.to_owned() };
        let id = state.id_for_module(&path).unwrap_or_else(|| state.next_module_id());
        let (_, ast, _) = crate::parsing::parse_module_syntax(
            source,
            id,
            ctx.node_path_format,
            crate::parsing::VersionedSyntaxPolicy::BundledStdlib(state.entry_point_kcl_version()),
        )?;
        ctx.exec_module_from_ast(&ast, id, &path, state, SourceRange::synthetic(), PreserveMem::Normal)
            .await
    }

    #[tokio::test]
    async fn stdlib_initialization_rejects_modeling_commands_outside_a_sketch() {
        let ctx = ExecutorContext::new_with_engine(Arc::new(EngineManager::new_mock()), Default::default());
        let mut state = ExecState::new(&ctx);
        ctx.eval_prelude(&mut state, SourceRange::synthetic()).await.unwrap();
        // helix skips its engine command during mock execution.
        let call = "helix(revolutions = 1, angleStart = 0deg, radius = 1mm, axis = Z, length = 5mm)";
        let source = format!("export path = {call}");
        let err = initialize_stdlib_module(&ctx, &mut state, "invalid", &source)
            .await
            .unwrap_err();
        assert!(matches!(err, KclError::Internal { .. }), "{err:?}");
        assert!(err.message().contains("std::invalid"), "{err:?}");
        let range = err.source_ranges()[0];
        assert_eq!(&source[range.start()..range.end()], call);
        assert_eq!(ctx.engine.stats().commands_batched.load(Ordering::Relaxed), 0);
    }

    #[tokio::test]
    async fn bundled_stdlib_modules_initialize_without_engine_commands() {
        let ctx = ExecutorContext::new_with_engine(Arc::new(EngineManager::new_mock()), Default::default());
        let mut state = ExecState::new(&ctx);
        state.global.entry_point_kcl_version = Some(KclVersion::V4Preview);
        ctx.eval_prelude(&mut state, SourceRange::synthetic()).await.unwrap();

        // Include modules that can only be opened by a block, such as std::solver.
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("std");
        for entry in walkdir::WalkDir::new(&root) {
            let entry = entry.unwrap();
            if entry.path().extension().is_none_or(|ext| ext != "kcl") {
                continue;
            }
            let relative = entry.path().strip_prefix(&root).unwrap().with_extension("");
            let name = relative.to_str().unwrap().replace(std::path::MAIN_SEPARATOR, "::");
            let source = crate::modules::read_std(&name).unwrap_or_else(|| panic!("missing std::{name}"));
            initialize_stdlib_module(&ctx, &mut state, &name, source)
                .await
                .unwrap_or_else(|err| panic!("initializing std::{name}: {err}"));
            assert_eq!(
                ctx.engine.stats().commands_batched.load(Ordering::Relaxed),
                0,
                "std::{name}"
            );
            assert!(ctx.engine.take_responses().await.is_empty(), "std::{name}");
        }
    }

    /// Standard library modules declare kclVersion 1.0 but are exempt: they
    /// always run under the entry point's version, and the user cannot edit
    /// them. The prelude is imported implicitly; `std::turns` is imported
    /// explicitly here.
    #[tokio::test(flavor = "multi_thread")]
    async fn std_modules_are_exempt_from_kcl_version_matching() {
        let main = "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nimport QUARTER_TURN from \"std::turns\"\nx = QUARTER_TURN\n";
        run_versioned_modules(main, &[]).await.unwrap();
        run_versioned_modules_mock(main, &[]).await.unwrap();
    }

    #[tokio::test]
    async fn assembly_module_path_requires_an_explicit_import() {
        let kcl_three = "@settings(kclVersion = 3.0)";
        let kcl_four = "@settings(kclVersion = \"4.0-preview\")";
        let lookup = "value = assembly::assembly";

        run_versioned_modules(&format!("{kcl_three}\nvalue = 2mm"), &[])
            .await
            .unwrap();
        let error = run_versioned_modules(&format!("{kcl_three}\n{lookup}"), &[])
            .await
            .unwrap_err();
        assert_eq!(
            error.message(),
            "`assembly` is not defined; it was added in KCL 4.0, but this program uses KCL 3.0"
        );

        let error = run_versioned_modules(&format!("{kcl_four}\n{lookup}"), &[])
            .await
            .unwrap_err();
        assert_eq!(error.message(), "`assembly` is not defined");
    }

    #[tokio::test]
    async fn explicit_assembly_import_requires_kcl_four() {
        let source = |version: &str| {
            format!(
                "@no_std\n@settings(kclVersion = {version}, experimentalFeatures = allow)\nimport \"std::assembly\""
            )
        };

        let error = run_versioned_modules(&source("3.0"), &[]).await.unwrap_err();
        assert_eq!(
            error.message(),
            "The `std::assembly` module requires KCL 4.0-preview, but this program uses KCL 3.0."
        );
        run_versioned_modules(&source("\"4.0-preview\""), &[]).await.unwrap();
    }

    #[tokio::test]
    async fn assembly_lang_requires_kcl_four_and_an_assembly_block() {
        let source = |version: &str, import: &str| {
            format!("@no_std\n@settings(kclVersion = {version}, experimentalFeatures = allow)\n{import}")
        };
        let direct = r#"import "std::assembly::lang""#;
        let error = run_versioned_modules(&source("3.0", direct), &[]).await.unwrap_err();
        assert_eq!(
            error.message(),
            "The `std::assembly::lang` module requires KCL 4.0-preview, but this program uses KCL 3.0."
        );

        for import in [
            direct,
            r#"import "std::assembly::lang" as other"#,
            r#"import * from "std::assembly::lang""#,
            r#"import item from "std::assembly::lang""#,
        ] {
            let code = source("\"4.0-preview\"", import);
            let error = run_versioned_modules(&code, &[]).await.unwrap_err();
            assert_eq!(
                error.message(),
                "The `std::assembly::lang` module is only available inside assembly blocks."
            );
            let mock_error = run_versioned_modules_mock(&code, &[]).await.unwrap_err();
            assert_eq!(mock_error.message(), error.message());
        }
    }

    #[tokio::test]
    async fn open_module_rejects_block_languages_even_when_cached() {
        let ctx = new_mock_executor_context(None);
        let range = SourceRange::synthetic();
        for (version, module, block) in [
            (KclVersion::V3, "std::solver", "sketch"),
            (KclVersion::V4Preview, "std::assembly::lang", "assembly"),
        ] {
            let mut state = ExecState::new(&ctx);
            state.global.entry_point_kcl_version = Some(version);
            let path = module.split("::").map(str::to_owned).collect::<Vec<_>>();
            let resolved = ModulePath::from_std_import_path(&path).unwrap();
            let import = ImportPath::Std { path };

            for cached in [false, true] {
                if cached {
                    ctx.open_std_module(&resolved, &mut state, range).await.unwrap();
                }
                let error = ctx
                    .open_module(&import, &[], &resolved, &mut state, range)
                    .await
                    .unwrap_err();
                assert_eq!(
                    error.message(),
                    format!("The `{module}` module is only available inside {block} blocks.")
                );
            }
        }
    }

    #[tokio::test]
    async fn block_languages_reserve_double_underscore_prefix() {
        for (call, expected) in [
            (
                "sketch(on = XY)",
                "`__reserved` is a reserved name and cannot be defined in a sketch.",
            ),
            (
                "assembly()",
                "`__reserved` is a reserved name and cannot be defined in an assembly.",
            ),
        ] {
            let code = format!(
                r#"@settings(kclVersion = "4.0-preview")
{call} {{
  _local = 1
  __reserved = 2
}}"#
            );
            let error = run_versioned_modules(&code, &[]).await.unwrap_err();
            assert_eq!(error.message(), expected);
            assert_eq!(error.source_ranges()[0].start(), code.find("__reserved").unwrap());
        }
    }

    #[tokio::test]
    async fn forwarded_assembly_looks_up_locals_then_captures_then_exports_then_prelude() {
        let ctx = new_mock_executor_context(None);
        let mut state = ExecState::new(&ctx);
        // Give just this execution an assembly language with colliding names.
        let path = block::BlockLanguage::Assembly.module_path();
        let id = state.next_module_id();
        let (_, lang, _) = crate::parsing::parse_module_syntax(
            "@no_std\nexport fixtureOnly = 1\nexport abs = 2\nexport width = 3\nexport height = 4",
            id,
            ctx.node_path_format,
            crate::parsing::VersionedSyntaxPolicy::BundledStdlib(KclVersion::V4Preview),
        )
        .unwrap();
        state.add_path_to_source_id(path.clone(), id);
        state.add_module(id, path, ModuleRepr::Kcl(Arc::new(lang), None));

        let code = r#"@settings(kclVersion = "4.0-preview")
fn forward(body: Block) {
  fixtureOnly = 99
  width = 99
  return assembly(block = body)
}
width = 5
height = 6
forward() {
  height = 7
  assert(height, isEqualTo = 7)
  assert(width, isEqualTo = 5)
  assert(abs, isEqualTo = 2)
  assert(fixtureOnly, isEqualTo = 1)
}
assert(height, isEqualTo = 6)
assert(abs(-8), isEqualTo = 8)
outside = fixtureOnly"#;
        let program = crate::Program::parse_no_errs(code).unwrap();
        let error = ctx.run(&program, &mut state).await.unwrap_err().error;
        assert_eq!(error.message(), "`fixtureOnly` is not defined");
        assert_eq!(error.source_ranges()[0].start(), code.rfind("fixtureOnly").unwrap());
    }

    #[tokio::test]
    async fn assembly_lang_is_not_a_prelude_or_assembly_export() {
        for lookup in ["value = lang", "import \"std::assembly\"\nvalue = assembly::lang"] {
            let code = format!("@settings(kclVersion = \"4.0-preview\", experimentalFeatures = allow)\n{lookup}");
            let error = run_versioned_modules(&code, &[]).await.unwrap_err();
            assert_eq!(error.message(), "`lang` is not defined");
        }
    }

    #[tokio::test]
    async fn nested_std_import_preserves_the_entire_path() {
        let code = r#"@no_std
@settings(kclVersion = "4.0-preview", experimentalFeatures = allow)
import "std::assembly::lang::missing::module""#;
        let error = run_versioned_modules(code, &[]).await.unwrap_err();
        assert_eq!(
            error.message(),
            "Cannot find standard library module to import: std::assembly::lang::missing::module."
        );
    }

    /// When execution was started without a file path, the message still
    /// describes the entry point, just without a path.
    #[tokio::test(flavor = "multi_thread")]
    async fn kcl_version_mismatch_without_entry_point_path() {
        let dep = dep_declaring("2.0");
        let error = execute_with_modules(V3_MAIN_IMPORTING_DEP, &[("dep.kcl", &dep)])
            .await
            .expect_err("mismatched kclVersion should be rejected");
        let message = error.message();
        assert!(
            message.starts_with(
                "Mixing KCL versions in a single program is not allowed. The entry point declares kclVersion 3.0-preview, but the imported file `"
            ),
            "{message}"
        );
        assert!(
            message.ends_with(
                "dep.kcl` declares kclVersion 2.0. Update the kclVersion setting in one of these files to match the other."
            ),
            "{message}"
        );
    }

    #[track_caller]
    fn variable_f64(result: &ExecTestResults, name: &str) -> f64 {
        mem_get_json(result.exec_state.stack(), result.mem_env, name)
            .as_f64()
            .unwrap()
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn return_terminates_function_early_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
fn f() {
  return 1
  assert(1, isEqualTo = 2, error = "code after return ran")
}
x = f()
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "x"), 1.0);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn second_return_is_unreachable_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
fn f() {
  return 1
  return 2
}
x = f()
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "x"), 1.0);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn return_inside_if_arm_returns_from_function_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
fn f(@b) {
  dummy = if b {
    return 1
    0
  } else {
    0
  }
  return 2
}
x = f(true)
y = f(false)
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "x"), 1.0);
        assert_eq!(variable_f64(&result, "y"), 2.0);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn return_inside_nested_if_returns_from_function_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
fn f(@a, b) {
  dummy = if a {
    inner = if b {
      return 10
      0
    } else {
      1
    }
    inner + 1
  } else {
    2
  }
  return dummy * 100
}
x = f(true, b = true)
y = f(true, b = false)
z = f(false, b = false)
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "x"), 10.0);
        assert_eq!(variable_f64(&result, "y"), 200.0);
        assert_eq!(variable_f64(&result, "z"), 200.0);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn return_inside_closure_returns_only_from_closure_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
fn outer() {
  inner = fn() {
    return 5
    assert(1, isEqualTo = 2, error = "code after inner return ran")
  }
  v = inner()
  return v + 1
}
x = outer()
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "x"), 6.0);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn return_type_coercion_applies_to_early_return_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
fn f(): number(mm) {
  return 1
  assert(1, isEqualTo = 2, error = "code after return ran")
}
x = f()
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "x"), 1.0);

        // A coercion failure surfaces as an error (on the machine, this
        // exercises unwind_return's error path).
        let code = r#"@settings(kclVersion = "3.0-preview")
fn f(): number(mm) {
  return "nope"
}
x = f()
"#;
        let err = parse_execute(code).await.expect_err("coercion failure should error");
        assert!(err.message().contains("type"), "unexpected message: {}", err.message());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn return_at_top_level_errors() {
        // A return statement at the top level is rejected in all versions.
        for header in ["", "@settings(kclVersion = \"3.0-preview\")\n"] {
            let code = format!("{header}return 1\n");
            assert_eq!(
                parse_execute(&code).await.expect_err("should error").message(),
                "Cannot return from outside a function."
            );
        }

        // Under KCL 3.0, a return escaping a top-level if-arm is also rejected
        // (without the setting it is silently ignored; see
        // top_level_if_arm_return_ignored_without_v3).
        let code = r#"@settings(kclVersion = "3.0-preview")
x = if true {
  return 1
  0
} else {
  0
}
"#;
        assert_eq!(
            parse_execute(code).await.expect_err("should error").message(),
            "Cannot return from outside a function."
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn exit_inside_function_still_exits_program_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
fn f() {
  exit()
  return 1
}
x = f()
assert(1, isEqualTo = 2, error = "code after exit ran")
"#;
        parse_execute(code).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn code_after_return_still_runs_without_v3() {
        let code = r#"fn f() {
  return 1
  assert(1, isEqualTo = 2, error = "ran past return")
}
x = f()
"#;
        let err = parse_execute(code).await.expect_err("should error");
        assert!(
            err.message().contains("ran past return"),
            "unexpected message: {}",
            err.message()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn multiple_returns_error_without_v3() {
        let code = r#"fn f() {
  return 1
  return 2
}
x = f()
"#;
        assert_eq!(
            parse_execute(code).await.expect_err("should error").message(),
            "Multiple returns from a single function."
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn if_arm_return_plus_function_return_errors_without_v3() {
        // Pins the pre-KCL-3.0 behavior: the if-arm's `return` writes
        // `__return` into the function's environment, so the function-level
        // `return` is a second return.
        let code = r#"fn f() {
  dummy = if true {
    return 1
    0
  } else {
    0
  }
  return 2
}
x = f()
"#;
        assert_eq!(
            parse_execute(code).await.expect_err("should error").message(),
            "Multiple returns from a single function."
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn top_level_if_arm_return_ignored_without_v3() {
        // Pins the pre-KCL-3.0 behavior: the return silently binds
        // `__return` in the root environment and the arm yields its trailing
        // expression.
        let code = r#"x = if true {
  return 1
  0
} else {
  0
}
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "x"), 0.0);
        assert_eq!(variable_f64(&result, memory::RETURN_NAME), 1.0);
    }

    /// Early return is gated on the entry point's kclVersion, not the
    /// defining module's. A module cannot opt into KCL 3.0 on its own.
    #[tokio::test(flavor = "multi_thread")]
    async fn return_semantics_gated_on_entry_point_not_module() {
        // A 2.0 entry point importing a module that declares KCL 3.0 is
        // rejected as a version mismatch before the module runs, so its
        // function never gets to observe either return semantics.
        let dep = r#"@settings(kclVersion = "3.0-preview")
export fn f() {
  return 1
  assert(1, isEqualTo = 2, error = "ran past return")
}
"#;
        let main = r#"@settings(kclVersion = 2.0)
import f from "dep.kcl"
x = f()
"#;
        let err = execute_with_modules(main, &[("dep.kcl", dep)]).await.unwrap_err();
        assert!(
            err.message()
                .starts_with("Mixing KCL versions in a single program is not allowed."),
            "unexpected message: {}",
            err.message()
        );

        // A KCL 3.0 entry point applies early return everywhere, including
        // inside an imported module that declares no kclVersion (1.0 under the
        // legacy lookup). Declaring 2.0 there is rejected as a version mismatch
        // instead.
        let dep = r#"export fn f() {
  return 1
  assert(1, isEqualTo = 2, error = "ran past return")
}
"#;
        let main = r#"@settings(kclVersion = "3.0-preview")
import f from "dep.kcl"
x = f()
"#;
        let result = execute_with_modules(main, &[("dep.kcl", dep)]).await.unwrap();
        assert_eq!(variable_f64(&result, "x"), 1.0);
    }

    /// Early return inside a callback driven by a builtin terminates only
    /// that callback invocation; the builtin keeps iterating. On the machine
    /// executor, map/reduce callbacks run behind a Callback-completion call
    /// boundary, so this exercises unwind_return's resume-the-builtin path,
    /// unlike a directly called function.
    #[tokio::test(flavor = "multi_thread")]
    async fn return_inside_map_and_reduce_callbacks_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
doubled = map([1, 2, 3], f = fn(@i) {
  return i * 2
  assert(1, isEqualTo = 2, error = "code after return ran in the map callback")
})
assert(doubled[0], isEqualTo = 2, error = "map result 0")
assert(doubled[1], isEqualTo = 4, error = "map result 1")
assert(doubled[2], isEqualTo = 6, error = "map result 2")

total = reduce([1, 2, 3], initial = 0, f = fn(@i, accum) {
  return accum + i
  assert(1, isEqualTo = 2, error = "code after return ran in the reduce callback")
})
assert(total, isEqualTo = 6, error = "reduce total")
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "total"), 6.0);
    }

    /// unwind_return must decrement the machine call depth like a normal
    /// call completion; otherwise sequential early-return calls would
    /// accumulate depth until the runaway guard trips.
    #[tokio::test(flavor = "multi_thread")]
    async fn early_returns_do_not_leak_machine_call_depth() {
        let code = r#"@settings(kclVersion = "3.0-preview")
fn one() {
  return 1
  assert(1, isEqualTo = 2, error = "code after return ran")
}
total = reduce([1..100], initial = 0, f = fn(@i, accum) {
  return accum + one()
})
assert(total, isEqualTo = 100, error = "each call returns 1")
"#;
        let result = parse_execute(code).await.unwrap();
        // Real nesting here is a few levels (reduce callback then one()).
        // If early returns leaked a level per call, the 100 sequential
        // calls would push the high water toward 100.
        let high_water = result.exec_state.global.machine_depth_high_water;
        assert!(high_water < 10, "high water: {high_water}");
    }

    /// A return escaping to the top level of an imported module is rejected
    /// under a KCL 3.0 entry point. The entry module's version governs, so
    /// the imported module, which declares no kclVersion (1.0 under the
    /// legacy lookup), doesn't opt back out. Declaring 2.0 there would be
    /// rejected as a version mismatch instead. (Without a KCL 3.0 entry point
    /// the return is silently ignored; see
    /// top_level_if_arm_return_ignored_without_v3.)
    #[tokio::test(flavor = "multi_thread")]
    async fn top_level_if_arm_return_in_imported_module_errors_in_v3() {
        let dep = r#"x = if true {
  return 1
  0
} else {
  0
}
export y = x
"#;
        let main = r#"@settings(kclVersion = "3.0-preview")
import y from "dep.kcl"
z = y
"#;
        let err = execute_with_modules(main, &[("dep.kcl", dep)]).await.unwrap_err();
        assert!(
            err.message().contains("Cannot return from outside a function."),
            "unexpected message: {}",
            err.message()
        );
    }

    /// exit() in a return's argument still exits the whole program: the
    /// Exit control flow from evaluating the argument takes precedence over
    /// turning the statement into an early return. If it were mistakenly
    /// treated as the function's return value, execution would continue
    /// after the call and hit the failing assert.
    #[tokio::test(flavor = "multi_thread")]
    async fn return_of_exit_still_exits_program_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
fn f() {
  return exit()
}
x = f()
assert(1, isEqualTo = 2, error = "code after exit ran")
"#;
        parse_execute(code).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn if_arm_bindings_do_not_leak_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
x = if true {
  y = 1
  y
} else {
  0
}
z = y
"#;
        let err = parse_execute(code).await.expect_err("should error");
        assert!(
            err.message().contains("`y` is not defined"),
            "unexpected message: {}",
            err.message()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn if_arm_bindings_leak_without_v3() {
        // Pins the pre-KCL-3.0 behavior: arm bodies share the enclosing
        // environment, so arm bindings are visible after the if.
        for header in ["", "@settings(kclVersion = 2.0)\n"] {
            let code = format!(
                r#"{header}x = if true {{
  y = 1
  y
}} else {{
  0
}}
z = y
"#
            );
            let result = parse_execute(&code).await.unwrap();
            assert_eq!(variable_f64(&result, "z"), 1.0);
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn if_arm_shadowing_allowed_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
y = 1
x = if true {
  y = 2
  y + 10
} else {
  0
}
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "x"), 12.0);
        assert_eq!(variable_f64(&result, "y"), 1.0);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn if_arm_shadowing_still_errors_without_v3() {
        // Pins the pre-KCL-3.0 behavior: the arm shares the enclosing
        // environment, so redeclaring an outer name is an error.
        for header in ["", "@settings(kclVersion = 2.0)\n"] {
            let code = format!(
                r#"{header}y = 1
x = if true {{
  y = 2
  y
}} else {{
  0
}}
"#
            );
            let err = parse_execute(&code).await.expect_err("should error");
            assert!(
                err.message().contains("Cannot redefine `y`"),
                "unexpected message: {}",
                err.message()
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn if_arm_closure_escape_in_v3() {
        // A closure declared in an arm captures arm-locals and stays valid
        // after the arm's scope is popped.
        let code = r#"@settings(kclVersion = "3.0-preview")
n = 1
f = if true {
  m = 41
  g = fn() {
    return m + n
  }
  g
} else {
  g = fn() {
    return 0
  }
  g
}
x = f()
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "x"), 42.0);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn recursive_if_arm_closure_keeps_enclosing_function_frame_alive_in_v3() {
        // A named recursive closure takes a different snapshot path from an
        // anonymous closure. Escaping through an arm must retain both the arm
        // and its enclosing call frame.
        let code = r#"@settings(kclVersion = "3.0-preview")
fn makeCounter() {
  outer = 40
  selected = if true {
    inner = 2
    fn count(@n) {
      return if n == 0 {
        outer + inner
      } else {
        count(n - 1) + 1
      }
    }
    count
  } else {
    fn fallback(@n) {
      return n
    }
    fallback
  }
  return selected
}
counter = makeCounter()
x = counter(3)
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "x"), 45.0);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn return_inside_scoped_if_arm_in_v3() {
        // Early return from inside a scoped arm pops the arm environment on
        // the way out.
        let code = r#"@settings(kclVersion = "3.0-preview")
fn f(@b) {
  local = if b {
    w = 1
    return w + 9
    0
  } else {
    0
  }
  return local
}
x = f(true)
y = f(false)
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "x"), 10.0);
        assert_eq!(variable_f64(&result, "y"), 0.0);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn else_if_and_nested_if_scoping_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
x = if false {
  0
} else if true {
  a = 1
  b = if true {
    c = 2
    a + c
  } else {
    0
  }
  a + b
} else {
  0
}
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "x"), 4.0);

        // A nested arm's binding is not visible in the enclosing arm.
        let code = r#"@settings(kclVersion = "3.0-preview")
x = if true {
  b = if true {
    c = 2
    c
  } else {
    0
  }
  b + c
} else {
  0
}
"#;
        let err = parse_execute(code).await.expect_err("should error");
        assert!(
            err.message().contains("`c` is not defined"),
            "unexpected message: {}",
            err.message()
        );
    }

    /// Else-if and final-else arms are isolated exactly like then-arms:
    /// their bindings are invisible after the if, and they may shadow outer
    /// bindings without changing them. Pinned per arm kind so a refactor of
    /// the shared arm dispatch can't silently drop one.
    #[tokio::test(flavor = "multi_thread")]
    async fn else_if_and_final_else_arms_are_isolated_in_v3() {
        // A taken else-if arm's binding doesn't leak.
        let code = r#"@settings(kclVersion = "3.0-preview")
x = if false {
  0
} else if true {
  y = 1
  y
} else {
  0
}
z = y
"#;
        let err = parse_execute(code).await.expect_err("should error");
        assert!(
            err.message().contains("`y` is not defined"),
            "unexpected message: {}",
            err.message()
        );

        // A taken final-else arm's binding doesn't leak.
        let code = r#"@settings(kclVersion = "3.0-preview")
x = if false {
  0
} else if false {
  0
} else {
  y = 1
  y
}
z = y
"#;
        let err = parse_execute(code).await.expect_err("should error");
        assert!(
            err.message().contains("`y` is not defined"),
            "unexpected message: {}",
            err.message()
        );

        // A taken else-if arm can shadow an outer binding without changing it.
        let code = r#"@settings(kclVersion = "3.0-preview")
outer = 1
x = if false {
  0
} else if true {
  outer = 2
  outer + 10
} else {
  0
}
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "x"), 12.0);
        assert_eq!(variable_f64(&result, "outer"), 1.0);

        // Same from the final-else arm.
        let code = r#"@settings(kclVersion = "3.0-preview")
outer = 1
x = if false {
  0
} else if false {
  0
} else {
  outer = 2
  outer + 10
}
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "x"), 12.0);
        assert_eq!(variable_f64(&result, "outer"), 1.0);
    }

    /// Pins the pre-KCL-3.0 behavior for else-if and final-else arms: their
    /// bindings leak into the enclosing environment, and shadowing an outer
    /// name is a redefinition error, matching then-arms.
    #[tokio::test(flavor = "multi_thread")]
    async fn else_if_and_final_else_arm_bindings_leak_without_v3() {
        for header in ["", "@settings(kclVersion = 2.0)\n"] {
            let code = format!(
                r#"{header}x = if false {{
  0
}} else if true {{
  y = 1
  y
}} else {{
  0
}}
z = y
"#
            );
            let result = parse_execute(&code).await.unwrap();
            assert_eq!(variable_f64(&result, "z"), 1.0, "code={code}");

            let code = format!(
                r#"{header}x = if false {{
  0
}} else if false {{
  0
}} else {{
  y = 1
  y
}}
z = y
"#
            );
            let result = parse_execute(&code).await.unwrap();
            assert_eq!(variable_f64(&result, "z"), 1.0, "code={code}");

            let code = format!(
                r#"{header}outer = 1
x = if false {{
  0
}} else if true {{
  outer = 2
  outer
}} else {{
  0
}}
"#
            );
            let err = parse_execute(&code).await.expect_err("should error");
            assert!(
                err.message().contains("Cannot redefine `outer`"),
                "unexpected message: {}",
                err.message()
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn error_inside_if_arm_unwinds_balanced_in_v3() {
        // The user's error surfaces (not an internal environment-imbalance
        // error).
        let code = r#"@settings(kclVersion = "3.0-preview")
fn f() {
  dummy = if true {
    assert(1, isEqualTo = 2, error = "boom")
    0
  } else {
    0
  }
  return dummy
}
x = f()
"#;
        let err = parse_execute(code).await.expect_err("should error");
        assert!(err.message().contains("boom"), "unexpected message: {}", err.message());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn exit_inside_scoped_if_arm_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
fn f() {
  dummy = if true {
    exit()
    0
  } else {
    0
  }
  return dummy
}
x = f()
assert(1, isEqualTo = 2, error = "code after exit ran")
"#;
        parse_execute(code).await.unwrap();
    }

    /// If-arm scoping is gated on the entry point's kclVersion, not the
    /// defining module's. A module cannot opt into KCL 3.0 on its own.
    #[tokio::test(flavor = "multi_thread")]
    async fn if_arm_scoping_gated_on_entry_point_not_module() {
        // A 2.0 entry point importing a module that declares KCL 3.0 is
        // rejected as a version mismatch before the module runs, so its arms
        // never get to leak or not leak.
        let dep = r#"@settings(kclVersion = "3.0-preview")
ignored = if true {
  leaked = 1
  leaked
} else {
  0
}
export leakCheck = leaked
"#;
        let main = r#"@settings(kclVersion = 2.0)
import leakCheck from "dep.kcl"
x = leakCheck
"#;
        let err = execute_with_modules(main, &[("dep.kcl", dep)]).await.unwrap_err();
        assert!(
            err.message()
                .starts_with("Mixing KCL versions in a single program is not allowed."),
            "unexpected message: {}",
            err.message()
        );

        // A KCL 3.0 entry point applies arm scoping everywhere, including
        // inside an imported module that declares no kclVersion (1.0 under the
        // legacy lookup). Declaring 2.0 there is rejected as a version mismatch
        // instead.
        let dep = r#"ignored = if true {
  arm = 1
  arm
} else {
  0
}
export fn leakCheck() {
  return arm
}
"#;
        let main = r#"@settings(kclVersion = "3.0-preview")
import leakCheck from "dep.kcl"
x = leakCheck()
"#;
        let err = execute_with_modules(main, &[("dep.kcl", dep)]).await.unwrap_err();
        assert!(
            err.message().contains("`arm` is not defined"),
            "unexpected message: {}",
            err.message()
        );
    }

    /// A tag declared inside an if-arm is bound like any arm-local: usable
    /// within its arm, and under KCL 3.0 not visible after the if. Without
    /// KCL 3.0 it leaks like other arm bindings.
    #[tokio::test(flavor = "multi_thread")]
    async fn tag_declared_inside_if_arm_is_arm_local_in_v3() {
        let arm_body = r#"p = if true {
  profile = startSketchOn(XY)
    |> startProfile(at = [0, 0])
    |> line(end = [10, 0], tag = $edge)
    |> line(end = [0, 10])
    |> line(end = [-10, 0])
    |> close()
  inArmLen = segLen(edge)
  assert(inArmLen, isEqualTo = 10, error = "tag is usable within its arm")
  profile
} else {
  startSketchOn(XY)
    |> startProfile(at = [0, 0])
    |> line(end = [5, 0])
    |> line(end = [0, 5])
    |> line(end = [-5, 0])
    |> close()
}
len = segLen(edge)
"#;

        let code = format!("@settings(kclVersion = \"3.0-preview\")\n{arm_body}");
        let err = parse_execute(&code).await.unwrap_err();
        assert!(
            err.message().contains("`edge` is not defined"),
            "unexpected message: {}",
            err.message()
        );

        // Pins the pre-KCL-3.0 behavior: the tag leaks out of the arm.
        let result = parse_execute(arm_body).await.unwrap();
        assert_eq!(variable_f64(&result, "len"), 10.0);
    }

    /// Repeated calls to a function whose body evaluates an if-expression must
    /// not accumulate retained call frames when nothing escapes the arms: the
    /// arm's scope environment defers pinning its parent until it is itself
    /// referenced. Before deferred pinning, each of the 100 calls below
    /// permanently retained its frame.
    #[tokio::test(flavor = "multi_thread")]
    async fn if_arm_scopes_do_not_retain_function_frames_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
fn pick(@i) {
  r = if i > 50 {
    a = i * 2
    a
  } else {
    b = i + 1
    b
  }
  return r
}
results = map([1..100], f = fn(@i) { return pick(i) })
assert(results[0], isEqualTo = 2, error = "pick(1) = 2")
assert(results[99], isEqualTo = 200, error = "pick(100) = 200")
"#;
        let result = parse_execute(code).await.unwrap();
        // Long-lived environments (std prelude modules, the root env, ...) are
        // a small constant independent of the call count.
        let retained = result.exec_state.stack().memory.envs_with_bindings();
        assert!(retained < 20, "retained environments: {retained}");
    }

    /// An if-expression used as a pipe element gets arm scoping without
    /// disturbing the ambient pipe value: the arm's result feeds the next
    /// element's `%` (the parser doesn't accept `%` anywhere inside the if
    /// element itself), and arm-locals don't leak.
    #[tokio::test(flavor = "multi_thread")]
    async fn if_arm_scoping_inside_pipe_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
cond = true
result = 5
  |> if cond {
    a = 20
    a
  } else {
    0
  }
  |> max([%, 1])
"#;
        let result = parse_execute(code).await.unwrap();
        // The then-arm's 20 must flow through the pipe into max's `%`. If
        // the arm's scope push/pop corrupted the ambient pipe value, this
        // would not be 20.
        assert_eq!(variable_f64(&result, "result"), 20.0);

        // Arm-locals of a pipe element are invisible after the pipe.
        let code = r#"@settings(kclVersion = "3.0-preview")
cond = true
result = 5
  |> if cond {
    a = 20
    a
  } else {
    0
  }
leaked = a
"#;
        let err = parse_execute(code).await.unwrap_err();
        assert!(
            err.message().contains("`a` is not defined"),
            "unexpected message: {}",
            err.message()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn member_expression_evaluates_object_before_property_in_v3() {
        // Both operands are undefined, so the error names whichever one is
        // evaluated first. KCL 3.0 evaluates in source order: `a` before `b`.
        let code = r#"@settings(kclVersion = "3.0-preview")
x = a[b]
"#;
        let err = parse_execute(code).await.expect_err("should error");
        assert_eq!(err.message(), "`a` is not defined");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn member_expression_evaluates_property_before_object_without_v3() {
        // Pre-KCL-3.0 order, preserved for compatibility: the computed
        // property is evaluated before the object.
        let code = r#"@settings(kclVersion = 2.0)
x = a[b]
"#;
        let err = parse_execute(code).await.expect_err("should error");
        assert_eq!(err.message(), "`b` is not defined");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn member_expression_undefined_object_with_static_property_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
x = a.b
"#;
        let err = parse_execute(code).await.expect_err("should error");
        assert_eq!(err.message(), "`a` is not defined");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn member_expression_values_in_v3() {
        // The source-order path handles computed, non-computed, chained, and
        // call-result access.
        let code = r#"@settings(kclVersion = "3.0-preview")
fn xs() {
  return [10, 20, 30]
}
fn one() {
  return 1
}
obj = { inner = { xs = xs() } }
objs = [obj, obj]
a = obj.inner.xs[one()]
b = xs()[one() + 1]
c = objs[0].inner.xs[0]
"#;
        let result = parse_execute(code).await.unwrap();
        assert_eq!(variable_f64(&result, "a"), 20.0);
        assert_eq!(variable_f64(&result, "b"), 30.0);
        assert_eq!(variable_f64(&result, "c"), 10.0);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn exit_inside_member_expression_in_v3() {
        // exit() propagates out of either half of a member expression and
        // terminates the program before the assert runs.
        for code in [
            r#"@settings(kclVersion = "3.0-preview")
x = exit()[0]
assert(1, isEqualTo = 2, error = "code after exit ran")
"#,
            r#"@settings(kclVersion = "3.0-preview")
arr = [1]
x = arr[exit()]
assert(1, isEqualTo = 2, error = "code after exit ran")
"#,
        ] {
            parse_execute(code).await.unwrap();
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn experimental_parameter() {
        let code = r#"
fn inc(@x, @(experimental = true) amount? = 1) {
  return x + amount
}

answer = inc(5, amount = 2)
"#;
        let result = parse_execute(code).await.unwrap();
        let issues = result.exec_state.issues();
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].severity, Severity::Error);
        let msg = &issues[0].message;
        assert!(msg.contains("experimental"), "found {msg}");

        // If the parameter isn't used, there's no warning.
        let code = r#"
fn inc(@x, @(experimental = true) amount? = 1) {
  return x + amount
}

answer = inc(5)
"#;
        let result = parse_execute(code).await.unwrap();
        let issues = result.exec_state.issues();
        assert!(issues.is_empty(), "issues={issues:#?}");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn experimental_scalar_fixed_constraint() {
        let code_left = r#"@settings(experimentalFeatures = warn)
sketch(on = XY) {
  point1 = point(at = [var 0mm, var 0mm])
  point1.at[0] == 1mm
}
"#;
        // It's symmetric. Flipping the binary operator has the same behavior.
        let code_right = r#"@settings(experimentalFeatures = warn)
sketch(on = XY) {
  point1 = point(at = [var 0mm, var 0mm])
  1mm == point1.at[0]
}
"#;

        for code in [code_left, code_right] {
            let result = parse_execute(code).await.unwrap();
            let issues = result.exec_state.issues();
            let Some(error) = issues
                .iter()
                .find(|issue| issue.message.contains("scalar fixed constraint is experimental"))
            else {
                panic!("found {issues:#?}");
            };
            assert_eq!(error.severity, Severity::Warning);
        }
    }

    // START Mock Execution tests
    // Ideally, we would do this as part of all sim tests and delete these one-off tests.

    #[tokio::test(flavor = "multi_thread")]
    async fn test_tangent_line_arc_executes_with_mock_engine() {
        let code = std::fs::read_to_string("tests/tangent_line_arc/input.kcl").unwrap();
        parse_execute(&code).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_tangent_arc_arc_math_only_executes_with_mock_engine() {
        let code = std::fs::read_to_string("tests/tangent_arc_arc_math_only/input.kcl").unwrap();
        parse_execute(&code).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_tangent_line_circle_executes_with_mock_engine() {
        let code = std::fs::read_to_string("tests/tangent_line_circle/input.kcl").unwrap();
        parse_execute(&code).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_tangent_circle_circle_native_executes_with_mock_engine() {
        let code = std::fs::read_to_string("tests/tangent_circle_circle_native/input.kcl").unwrap();
        parse_execute(&code).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_shadowed_get_opposite_edge_binding_does_not_panic() {
        let code = r#"startX = 2

baseSketch = sketch(on = XY) {
  yoyo = line(start = [startX, 0], end = [7, 6])
  line2 = line(start = [7, 6], end = [7, 12])
  hi = line(start = [7, 12], end = [startX, 0])
}

baseRegion = region(point = [5.5, 6], sketch = baseSketch)
myExtrude = extrude(
  baseRegion,
  length = 5,
  tagEnd = $endCap,
  tagStart = $startCap,
)
yodawg = getCommonEdge(faces = [
  baseRegion.tags.hi,
  baseRegion.tags.yoyo
])

cutSketch = sketch(on = YZ) {
  myDisambigutator = line(start = [-3.29, 4.75], end = [2.03, 2.44])
  myDisambigutator2 = line(start = [2.03, 2.44], end = [-3.49, 0.31])
  line3 = line(start = [-3.49, 0.31], end = [-3.29, 4.75])
}

cutRegion = region(point = [-1.5833333333, 2.5], sketch = cutSketch)
extrude001 = extrude(cutRegion, length = 5)
solid001 = subtract(myExtrude, tools = extrude001)

yoyo = getOppositeEdge(baseRegion.tags.hi)
fillet(solid001, radius = 0.1, tags = yoyo)
"#;

        parse_execute(code).await.unwrap();
    }

    // END Mock Execution tests

    // Sketch constraint report tests

    async fn run_constraint_report(kcl: &str) -> SketchConstraintReport {
        let program = crate::Program::parse_no_errs(kcl).unwrap();
        let ctx = ExecutorContext::new_geometry_only_with_version(program.language_version().unwrap())
            .await
            .unwrap();
        let mut exec_state = ExecState::new(&ctx);
        let (env_ref, _) = ctx.run(&program, &mut exec_state).await.unwrap();
        let outcome = exec_state
            .into_exec_outcome(env_ref, &ctx)
            .await
            .expect("constraint report test outcome should collect variables");
        let report = outcome.sketch_constraint_report();
        ctx.close().await;
        report
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn warn_when_sketch_is_over_constrained() {
        let code = r#"
sketch001 = sketch(on = XY) {
  line1 = line(start = [var -10.64mm, var 26.44mm], end = [var 13.05mm, var 5.52mm])
  fixed([line1.start, ORIGIN])
  fixed([line1.start, [20, 20]])
}
"#;
        let result = parse_execute(code).await.unwrap();
        let issues = result.exec_state.issues();
        let Some(warning) = issues.iter().find(|issue| issue.message.contains("over-constrained")) else {
            panic!("expected over-constrained warning; found {issues:#?}");
        };
        assert_eq!(warning.severity, Severity::Warning);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn over_constrained_warning_identifies_signed_vertical_distance_direction() {
        let code = r#"
sketch001 = sketch(on = XY) {
  line1 = line(start = [var 0mm, var 10mm], end = [var 0mm, var 0mm])
  fixed([line1.start, [0mm, 10mm]])
  fixed([line1.end, ORIGIN])
  verticalDistance([line1.start, line1.end]) == 10mm
}
"#;
        let result = parse_execute(code).await.unwrap();
        let issues = result.exec_state.issues();
        let Some(warning) = issues.iter().find(|issue| issue.message.contains("over-constrained")) else {
            panic!("expected over-constrained warning; found {issues:#?}");
        };
        assert!(
            warning.message.contains(
                "Unsatisfied signed verticalDistance constraint: a positive right-hand side requires the second point to be above the first"
            ),
            "expected signed-direction diagnostic; found {warning:#?}"
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn no_warning_when_sketch_is_not_over_constrained() {
        // Under-constrained sketch should not emit the over-constrained warning.
        let code = r#"
sketch001 = sketch(on = XY) {
  line1 = line(start = [var 1mm, var 2mm], end = [var 3mm, var 4mm])
}
"#;
        let result = parse_execute(code).await.unwrap();
        let issues = result.exec_state.issues();
        assert!(
            !issues.iter().any(|issue| issue.message.contains("over-constrained")),
            "did not expect over-constrained warning; found {issues:#?}"
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_constraint_report_fully_constrained() {
        // All points are fully constrained via equality constraints.
        let kcl = r#"
@settings(experimentalFeatures = allow)

sketch(on = YZ) {
  line1 = line(start = [var 2mm, var 8mm], end = [var 5mm, var 7mm])
  line1.start.at[0] == 2
  line1.start.at[1] == 8
  line1.end.at[0] == 5
  line1.end.at[1] == 7
}
"#;
        let report = run_constraint_report(kcl).await;
        assert_eq!(report.fully_constrained.len(), 1);
        assert_eq!(report.under_constrained.len(), 0);
        assert_eq!(report.over_constrained.len(), 0);
        assert_eq!(report.errors.len(), 0);
        assert_eq!(report.fully_constrained[0].status, ConstraintKind::FullyConstrained);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_constraint_report_under_constrained() {
        // No constraints at all — all points are free.
        let kcl = r#"
sketch(on = YZ) {
  line1 = line(start = [var 1.32mm, var -1.93mm], end = [var 6.08mm, var 2.51mm])
}
"#;
        let report = run_constraint_report(kcl).await;
        assert_eq!(report.fully_constrained.len(), 0);
        assert_eq!(report.under_constrained.len(), 1);
        assert_eq!(report.over_constrained.len(), 0);
        assert_eq!(report.errors.len(), 0);
        assert_eq!(report.under_constrained[0].status, ConstraintKind::UnderConstrained);
        assert!(report.under_constrained[0].free_count > 0);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_constraint_report_over_constrained() {
        // Conflicting distance constraints on the same pair of points.
        let kcl = r#"
@settings(experimentalFeatures = allow)

sketch(on = YZ) {
  line1 = line(start = [var 2mm, var 8mm], end = [var 5mm, var 7mm])
  line1.start.at[0] == 2
  line1.start.at[1] == 8
  line1.end.at[0] == 5
  line1.end.at[1] == 7
  distance([line1.start, line1.end]) == 100mm
}
"#;
        let report = run_constraint_report(kcl).await;
        assert_eq!(report.over_constrained.len(), 1);
        assert_eq!(report.errors.len(), 0);
        assert_eq!(report.over_constrained[0].status, ConstraintKind::OverConstrained);
        assert!(report.over_constrained[0].conflict_count > 0);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_constraint_report_multiple_sketches() {
        // Two sketches: one fully constrained, one under-constrained.
        let kcl = r#"
@settings(experimentalFeatures = allow)

s1 = sketch(on = YZ) {
  line1 = line(start = [var 2mm, var 8mm], end = [var 5mm, var 7mm])
  line1.start.at[0] == 2
  line1.start.at[1] == 8
  line1.end.at[0] == 5
  line1.end.at[1] == 7
}

s2 = sketch(on = XZ) {
  line1 = line(start = [var 1mm, var 2mm], end = [var 3mm, var 4mm])
}
"#;
        let report = run_constraint_report(kcl).await;
        assert_eq!(
            report.fully_constrained.len()
                + report.under_constrained.len()
                + report.over_constrained.len()
                + report.errors.len(),
            2,
            "Expected 2 sketches total"
        );
        assert_eq!(report.fully_constrained.len(), 1);
        assert_eq!(report.under_constrained.len(), 1);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_constraint_report_reports_sketch_names() {
        // One file holding a fully constrained, an under-constrained, and an
        // over-constrained sketch. Every entry carries the name of the
        // variable its sketch was assigned to, so a caller can say which
        // sketch needs correcting.
        let kcl = r#"
@settings(experimentalFeatures = allow)

fixedSketch = sketch(on = YZ) {
  line1 = line(start = [var 2mm, var 8mm], end = [var 5mm, var 7mm])
  line1.start.at[0] == 2
  line1.start.at[1] == 8
  line1.end.at[0] == 5
  line1.end.at[1] == 7
}

looseSketch = sketch(on = XZ) {
  line1 = line(start = [var 1mm, var 2mm], end = [var 3mm, var 4mm])
}

conflictSketch = sketch(on = XY) {
  line1 = line(start = [var 2mm, var 8mm], end = [var 5mm, var 7mm])
  line1.start.at[0] == 2
  line1.start.at[1] == 8
  line1.end.at[0] == 5
  line1.end.at[1] == 7
  distance([line1.start, line1.end]) == 100mm
}
"#;
        let report = run_constraint_report(kcl).await;
        assert_eq!(report.errors.len(), 0);
        assert_eq!(report.fully_constrained.len(), 1);
        assert_eq!(report.under_constrained.len(), 1);
        assert_eq!(report.over_constrained.len(), 1);
        assert_eq!(report.fully_constrained[0].name, "fixedSketch");
        assert_eq!(report.under_constrained[0].name, "looseSketch");
        assert_eq!(report.over_constrained[0].name, "conflictSketch");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_constraint_report_name_empty_without_declaration() {
        // A sketch written as an expression statement has no enclosing
        // variable declaration, so there is no name to report. This pins the
        // documented limitation of SketchConstraintStatus::name.
        let kcl = r#"
sketch(on = YZ) {
  line1 = line(start = [var 1.32mm, var -1.93mm], end = [var 6.08mm, var 2.51mm])
}
"#;
        let report = run_constraint_report(kcl).await;
        assert_eq!(report.under_constrained.len(), 1);
        assert_eq!(report.under_constrained[0].name, "");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_constraint_report_names_repeat_across_calls() {
        // Both sketches come from the same declaration inside the function
        // body, so both entries carry that declaration's name and the report
        // cannot tell them apart. This pins the documented limitation of
        // SketchConstraintStatus::name.
        let kcl = r#"
fn makeSketch() {
  inner = sketch(on = XY) {
    line1 = line(start = [var 1mm, var 2mm], end = [var 3mm, var 4mm])
  }
  return inner
}

first = makeSketch()
second = makeSketch()
"#;
        let report = run_constraint_report(kcl).await;
        assert_eq!(report.under_constrained.len(), 2);
        assert_eq!(report.under_constrained[0].name, "inner");
        assert_eq!(report.under_constrained[1].name, "inner");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn user_aliases_and_enums_require_v3_even_with_experimental_opt_in() {
        for version in ["1.0", "2.0"] {
            for opt_in in ["", ", experimentalFeatures = allow"] {
                for (feature, declaration) in [
                    ("Type aliases", "type Distance = number(mm)"),
                    ("Enum declarations", "type Color { | Red }"),
                ] {
                    let code = format!("@settings(kclVersion = \"{version}\"{opt_in})\n{declaration}\n");
                    assert_eq!(
                        parse_execute(&code).await.unwrap_err().message(),
                        format!("{feature} require KCL 3.0-preview, but this program uses KCL {version}."),
                        "code: {code}"
                    );
                }
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn user_aliases_and_enums_execute_in_v3_without_experimental_opt_in() {
        for code in [
            "@settings(kclVersion = \"3.0-preview\")\ntype Distance = number(mm)\nx = 1mm: Distance\n",
            "@settings(kclVersion = \"3.0-preview\")\ntype Color { | Red }\nx = Color::Red\n",
        ] {
            let result = parse_execute(code).await.unwrap();
            assert!(result.exec_state.issues().is_empty(), "code: {code}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn standard_library_type_aliases_remain_available_before_v3() {
        for version in ["1.0", "2.0"] {
            let code = format!("@settings(kclVersion = \"{version}\")\nx = 1mm: mm\n");
            let result = parse_execute(&code).await.unwrap();
            assert!(result.exec_state.issues().is_empty(), "code: {code}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_declaration_registers_type() {
        // Plain and exported declarations both execute. Nothing references the
        // enum yet, so this only asserts that declaring one is no longer an
        // error; constructor use is exercised separately.
        let code = r#"@settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
type Color { | Red | Green }
"#;
        parse_execute(code).await.unwrap();

        let code = r#"@settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
export type Color { | Red | Green }
"#;
        parse_execute(code).await.unwrap();

        // A zero-variant enum is a valid declaration.
        let code = r#"@settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
type Empty { | }
"#;
        parse_execute(code).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_declaration_rejects_nested_scope() {
        // Identity is (module, declared name), so two same-named declarations in
        // one file would collide. The parser and formatter accept this shape, so
        // execution is the only thing that can reject it.
        //
        // The rule is about nesting, not about one kind of block, so all routes
        // to `BodyType::Block` are covered here.
        let allow = "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\n";
        for (case, code) in [
            (
                "function body",
                format!("{allow}fn palette() {{\n  type Color {{ | Red }}\n  return 0\n}}\npalette()\n"),
            ),
            (
                "sketch block",
                format!(
                    "{allow}sketch(on = XY) {{\n  type Color {{ | Red }}\n  l1 = line(start = [var 0mm, var 0mm], end = [var 10mm, var 0mm])\n}}\n"
                ),
            ),
            (
                "if arm",
                format!("{allow}x = if true {{\n  type Color {{ | Red }}\n  0\n}} else {{\n  0\n}}\n"),
            ),
        ] {
            assert_eq!(
                parse_execute(&code).await.unwrap_err().message(),
                "Enum declarations are only supported at the top-level of a file. Move `type Color` to the top-level.",
                "case: {case}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_alone_is_restricted_to_top_level() {
        // Pins the asymmetry the rule above creates: a type alias may be declared
        // in any block, an enum may not. The difference is required by enum
        // identity rather than chosen -- two nested aliases shadow each other
        // harmlessly, while two nested `type Color` declarations would be one type
        // with two variant sets. Tightening aliases to match, or relaxing enums,
        // has to break this test first.
        let allow = "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\n";
        for (case, code) in [
            (
                "function body",
                format!("{allow}fn f() {{\n  type Temperature = number(_)\n  return 0\n}}\nx = f()\n"),
            ),
            (
                "sketch block",
                format!(
                    "{allow}sketch(on = XY) {{\n  type Temperature = number(_)\n  l1 = line(start = [var 0mm, var 0mm], end = [var 10mm, var 0mm])\n}}\n"
                ),
            ),
        ] {
            parse_execute(&code)
                .await
                .unwrap_or_else(|err| panic!("a type alias should be allowed in a {case}: {}", err.message()));
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn local_type_exports_are_diagnosed_at_the_declaration_in_v4() {
        let settings = "@settings(kclVersion = \"4.0-preview\", experimentalFeatures = allow)";
        let alias = "export type Distance = number(mm)";
        for body in [
            format!(
                "sketch(on = XY) {{\n  {alias}\n  l = line(start = [var 0mm, var 0mm], end = [var 10mm, var 0mm])\n}}"
            ),
            format!("assembly() {{\n  {alias}\n}}"),
            format!("fn f() {{\n  {alias}\n  return 1\n}}\nx = f()"),
        ] {
            let code = format!("{settings}\n{body}\n");
            let result = parse_execute(&code).await.unwrap();
            assert_eq!(result.issues().len(), 1, "{body}");
            let issue = &result.issues()[0];
            assert_eq!(issue.severity, Severity::Error);
            assert!(issue.message.starts_with("Exports are only supported at the top-level"));
            let range = issue.source_range;
            assert_eq!(&code[range.start()..range.end()], "export type Distance");

            let private = code.replace("export ", "");
            assert!(parse_execute(&private).await.unwrap().issues().is_empty(), "{body}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn local_type_exports_follow_the_entry_point_version() {
        let body = "fn f() {\n  export type Distance = number(mm)\n  return 1\n}\nx = f()\n";
        let v4 = "@settings(kclVersion = \"4.0-preview\")\n";
        let glob = format!("{v4}import * from \"lib.kcl\"\ntype Width = LengthAlias\n");
        let lib = format!("export type LengthAlias = number(mm)\n{body}");
        run_versioned_modules(&glob, &[("lib.kcl", &lib)]).await.unwrap();

        // KCL 3 registered the local name, making a private alias with the same name importable.
        let shadowed = format!("type Distance = number(in)\n{body}");
        let modules = [("lib.kcl", shadowed.as_str())];
        let import = "import Distance from \"lib.kcl\"\n";
        let v3 = "@settings(kclVersion = 3.0)\n";
        assert!(parse_execute(&format!("{v3}{body}")).await.unwrap().issues().is_empty());
        run_versioned_modules(&format!("{v3}{import}"), &modules).await.unwrap();
        let err = run_versioned_modules(&format!("{v4}{import}"), &modules)
            .await
            .unwrap_err();
        assert_eq!(err.message(), "`Distance` is not defined");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_declaration_rejects_duplicate() {
        let code = r#"@settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
type Color { | Red | Green | Red }
"#;
        assert_eq!(
            parse_execute(code).await.unwrap_err().message(),
            "Duplicate variant `Red` in enum `Color`."
        );
    }

    /// Runs `main` with `modules` written beside it, so import paths resolve.
    async fn execute_with_modules(main: &str, modules: &[(&str, &str)]) -> Result<ExecTestResults, KclError> {
        let tmpdir = tempfile::TempDir::with_prefix("zma_kcl_enum_clash").unwrap();
        for (name, source) in modules {
            tokio::fs::write(tmpdir.path().join(name), source).await.unwrap();
        }

        parse_execute_with_project_dir(main, Some(crate::TypedPath(tmpdir.path().into()))).await
    }

    // Simulation snapshots omit non-fatal diagnostics. Inspect the severity and source range directly.
    #[tokio::test(flavor = "multi_thread")]
    async fn experimental_features_in_forwarded_sketch_use_lexical_policy() {
        for (defining, consuming, expected) in [
            ("deny", "allow", Some(Severity::Error)),
            ("warn", "deny", Some(Severity::Warning)),
            ("allow", "deny", None),
        ] {
            let library = format!(
                r#"@settings(experimentalFeatures = {defining})
fn save(body: Block) {{ return body }}
export fn make() {{
  return save() {{
    x = var
    x == 1mm
    spline = controlPointSpline(points = [[0mm, 0mm], [1mm, 1mm], [2mm, 0mm]])
  }}
}}
"#
            );
            let main = format!(
                r#"@settings(kclVersion = "4.0-preview", experimentalFeatures = {consuming})
import make from "lib.kcl"
saved = make()
sketch(on = XY, block = saved)
"#
            );
            let result = execute_with_modules(&main, &[("lib.kcl", &library)]).await.unwrap();
            for (feature, expression) in [
                ("sketch var without initial value", "var"),
                ("scalar fixed constraint", "x == 1mm"),
                (
                    "`controlPointSpline`",
                    "controlPointSpline(points = [[0mm, 0mm], [1mm, 1mm], [2mm, 0mm]])",
                ),
            ] {
                let message = format!("Use of {feature} is experimental and may change or be removed.");
                let mut issues = result.issues().iter().filter(|issue| issue.message == message);
                let issue = issues.next();
                assert_eq!(
                    issue.map(|i| i.severity),
                    expected,
                    "{feature}: library={defining}, consumer={consuming}"
                );
                if let Some(issue) = issue {
                    let range = issue.source_range;
                    let source = &result.exec_state.global.id_to_source[&range.module_id()].source;
                    assert_eq!(source, &library);
                    assert_eq!(&source[range.start()..range.end()], expression);
                }
                assert!(issues.next().is_none());
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn sketch_vars_in_nested_assemblies_are_diagnosed_once() {
        let code = r#"@settings(kclVersion = "4.0-preview", experimentalFeatures = deny)
sketch(on = XY) {
  a = point(at = [var, 0mm])
  definition = assembly() {
    b = point(at = [var, var 1mm])
  }
}
"#;
        let result = parse_execute(code).await.unwrap();
        let ranges: Vec<_> = result
            .issues()
            .iter()
            .filter(|i| i.message.contains("sketch var without initial value"))
            .map(|i| {
                assert_eq!(i.severity, Severity::Error);
                i.source_range.start()..i.source_range.end()
            })
            .collect();
        let expected: Vec<_> = code.match_indices("var,").map(|(start, _)| start..start + 3).collect();
        assert_eq!(ranges, expected);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn sketch_vars_in_nested_assemblies_use_lexical_policy() {
        for (defining, consuming, expected) in [
            ("deny", "allow", Some(Severity::Error)),
            ("warn", "deny", Some(Severity::Warning)),
            ("allow", "deny", None),
        ] {
            let library = format!(
                r#"@settings(experimentalFeatures = {defining})
fn save(body: Block) {{ return body }}
export fn make() {{
  return save() {{
    x = var
  }}
}}
"#
            );
            let main = format!(
                r#"@settings(kclVersion = "4.0-preview", experimentalFeatures = {consuming})
import make from "lib.kcl"
fn forward(body: Block) {{ return assembly(block = body) }}
saved = make()
sketch(on = XY) {{
  definition = forward(body = saved)
}}
"#
            );
            let result = execute_with_modules(&main, &[("lib.kcl", &library)]).await.unwrap();
            let mut issues = result
                .issues()
                .iter()
                .filter(|i| i.message.contains("sketch var without initial value"));
            let issue = issues.next();
            assert_eq!(
                issue.map(|i| i.severity),
                expected,
                "library={defining}, consumer={consuming}"
            );
            if let Some(issue) = issue {
                let range = issue.source_range;
                let source = &result.exec_state.global.id_to_source[&range.module_id()].source;
                assert_eq!(source, &library);
                assert_eq!(&source[range.start()..range.end()], "var");
            }
            assert!(issues.next().is_none());
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn experimental_features_in_imported_helper_switch_to_lexical_policy_in_v4() {
        let library = r#"@settings(experimentalFeatures = warn)
@(experimental = true)
export fn feature(@value, @(experimental = true) label?) { return value }
@(experimental = true)
type Width = number(mm)
@(experimental = true)
type Color { | Red }
fn pair(@values: [number; 2]) { return values }
export fn helper(@input) {
  width = input: Width
  color = Color::Red
  values = pair(3, 4)
  return feature(width, label = "inner")
}
"#;
        for (version, helper_severity) in [("3.0", Severity::Error), ("4.0-preview", Severity::Warning)] {
            let main = format!(
                r#"@settings(kclVersion = "{version}", experimentalFeatures = deny)
import helper, feature from "lib.kcl"
helper(1mm)
feature(2mm, label = "outer")
"#
            );
            let result = execute_with_modules(&main, &[("lib.kcl", library)]).await.unwrap();
            let uses: Vec<_> = result
                .issues()
                .iter()
                .filter(|i| i.message.contains(" is experimental"))
                .map(|i| {
                    let range = i.source_range;
                    let source = &result.exec_state.global.id_to_source[&range.module_id()].source;
                    (&source[range.start()..range.end()], i.severity)
                })
                .collect();
            // Before KCL 4 the type ascription was diagnosed at the input value's origin.
            let type_location = if version == "3.0" { "1mm" } else { "Width" };
            assert_eq!(
                uses,
                [
                    (type_location, helper_severity),
                    ("Red", helper_severity),
                    ("3, 4", helper_severity),
                    ("feature(width, label = \"inner\")", helper_severity),
                    ("\"inner\"", helper_severity),
                    ("feature(2mm, label = \"outer\")", Severity::Error),
                    ("\"outer\"", Severity::Error),
                ],
                "KCL {version}"
            );
        }
    }

    /// Like [`execute_with_modules`], with hints enabled for user declarations;
    /// see [`parse_execute_hinting_all`].
    async fn execute_with_modules_hinting_all(
        main: &str,
        modules: &[(&str, &str)],
    ) -> Result<ExecTestResults, KclError> {
        let tmpdir = tempfile::TempDir::with_prefix("zma_kcl_added_in").unwrap();
        for (name, source) in modules {
            tokio::fs::write(tmpdir.path().join(name), source).await.unwrap();
        }

        parse_execute_hinting_all(main, Some(crate::TypedPath(tmpdir.path().into()))).await
    }

    /// Runs `main` with an empty imported module named `m.kcl` in mock
    /// execution and returns the recorded compilation issues; the run may
    /// end in an error (e.g. from operating on the module's missing return
    /// value).
    ///
    /// The `m.kcl` module lives in an in-memory file system under a
    /// synthetic project directory, so parallel tests share no on-disk
    /// state and there is nothing to clean up even if the process is
    /// killed.
    async fn issues_with_empty_module(main: &str) -> Vec<crate::errors::CompilationIssue> {
        use futures::FutureExt;

        let project_dir = crate::TypedPath::new("/zma-kcl-member-ranges");
        // Key the file by the same join that import resolution performs, so
        // the lookup matches on every platform.
        let files = [(project_dir.join("m.kcl").to_string(), Vec::new())]
            .into_iter()
            .collect();

        let program = crate::Program::parse_no_errs(main).unwrap();
        let ctx = ExecutorContext {
            engine: Arc::new(EngineManager::new_mock()),
            cache: Cache::default(),
            engine_batch: EngineBatchContext::default(),
            fs: crate::fs::new_file_system_handle(crate::InMemoryFiles::new(files)),
            settings: ExecutorSettings {
                project_directory: Some(project_dir),
                ..Default::default()
            },
            context_type: ContextType::Mock,
            execution_callbacks: Default::default(),
            node_path_format: Default::default(),
            machine_call_depth_limit: crate::execution::machine::DEFAULT_MACHINE_CALL_DEPTH_LIMIT,
            configure_engine_render: true,
            needs_oit: Default::default(),
        };
        let mut exec_state = ExecState::new(&ctx);
        // Close the context even if execution panics, then let the panic
        // continue. An Err from the run itself is expected here (operating
        // on the module's missing return value) and is deliberately ignored.
        let run_result = std::panic::AssertUnwindSafe(ctx.run(&program, &mut exec_state))
            .catch_unwind()
            .await;
        ctx.close().await;
        if let Err(panic) = run_result {
            std::panic::resume_unwind(panic);
        }
        exec_state.issues().to_vec()
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn member_object_diagnostics_use_object_range() {
        // A diagnostic raised while evaluating a member expression's object
        // (here, the imported module's missing-return warning) points at the
        // object's own span, not the whole member expression.
        // Both member evaluation orders (pre-KCL-3.0 and KCL 3.0) must
        // attribute the diagnostic the same way.
        for header in ["", "@settings(kclVersion = \"3.0-preview\")\n"] {
            let main = format!("{header}import \"m.kcl\" as m\nx = m.field\n");
            let issues = issues_with_empty_module(&main).await;
            let warning = issues
                .iter()
                .find(|issue| issue.message.contains("no return value"))
                .expect("missing-return warning should be recorded");
            let object_start = main.rfind("m.field").unwrap();
            assert_eq!(
                (warning.source_range.start(), warning.source_range.end()),
                (object_start, object_start + 1),
                "warning should point at the object's span (header={header:?})"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn member_property_diagnostics_use_property_range() {
        // Same for the computed property: the warning points at the index
        // expression's span inside the brackets.
        for header in ["", "@settings(kclVersion = \"3.0-preview\")\n"] {
            let main = format!("{header}import \"m.kcl\" as m\narr = [1]\nx = arr[m]\n");
            let issues = issues_with_empty_module(&main).await;
            let warning = issues
                .iter()
                .find(|issue| issue.message.contains("no return value"))
                .expect("missing-return warning should be recorded");
            let prop_start = main.rfind("[m]").unwrap() + 1;
            assert_eq!(
                (warning.source_range.start(), warning.source_range.end()),
                (prop_start, prop_start + 1),
                "warning should point at the property's span (header={header:?})"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn backtrace_reports_fully_qualified_fn_names() {
        // An error inside a function called by a qualified name records the
        // full path (m::f), not just the final segment (f), in the
        // structured backtrace's unwind locations.
        let main = "import \"m.kcl\" as m\nx = m::f()\n";
        let modules = [("m.kcl", "export fn f() {\n  return undefinedVariable\n}\n")];
        let err = execute_with_modules(main, &modules).await.unwrap_err();
        let fn_names: Vec<_> = err.backtrace().into_iter().filter_map(|item| item.fn_name).collect();
        assert_eq!(fn_names, vec!["m::f".to_owned()]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn whole_module_name_executes_as_operand() {
        // A whole-module import used as a binary or unary operand executes
        // the module and operates on its final-expression value, exactly like
        // using the name in expression position (x = m).
        let main = r#"import "m.kcl" as m
sum = m + m
neg = -m
"#;
        let result = execute_with_modules(main, &[("m.kcl", "42\n")]).await.unwrap();
        assert_eq!(
            mem_get_json(result.exec_state.stack(), result.mem_env, "sum").as_f64(),
            Some(84.0)
        );
        assert_eq!(
            mem_get_json(result.exec_state.stack(), result.mem_env, "neg").as_f64(),
            Some(-42.0)
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn whole_module_without_return_as_operand_errors() {
        // Matches expression-position behavior: the module still executes,
        // the missing-return fallback produces a KclNone, and the binary
        // operation then rejects it. (A trailing declaration would count as
        // the module's return value, so the module body must be empty.)
        let main = "import \"m.kcl\" as m
x = m + 1
";
        let err = execute_with_modules(main, &[("m.kcl", "")]).await.unwrap_err();
        assert!(
            err.message().contains("Expected a number, but found none"),
            "expected the operand to be the module's missing-return KclNone, got: {}",
            err.message()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_rejects_name_clash_with_module() {
        // One rule reached six ways: by declaring the enum or an enum alias
        // second, by importing the module after either one, and by importing the
        // enum itself either by name or through a glob. A glob arrives by a
        // different code path because it copies exported keys with their
        // namespace prefix intact.
        let plain_module = ("Color.kcl", "export x = 1\n");
        let enum_module = (
            "enums.kcl",
            "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nexport type Color { | Red }\n",
        );

        for (case, main, modules) in [
            (
                "module then enum",
                "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nimport \"Color.kcl\"\ntype Color { | Red }\n",
                vec![plain_module],
            ),
            (
                "enum then module",
                "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\ntype Color { | Red }\nimport \"Color.kcl\"\n",
                vec![plain_module],
            ),
            (
                "named import of an enum",
                "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nimport \"Color.kcl\"\nimport Color from 'enums.kcl'\n",
                vec![plain_module, enum_module],
            ),
            (
                "glob import of an enum",
                "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nimport \"Color.kcl\"\nimport * from 'enums.kcl'\n",
                vec![plain_module, enum_module],
            ),
            (
                "module then enum alias",
                "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\ntype Base { | Red }\nimport \"Color.kcl\"\ntype Color = Base\n",
                vec![plain_module],
            ),
            (
                "enum alias then module",
                "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\ntype Base { | Red }\ntype Color = Base\nimport \"Color.kcl\"\n",
                vec![plain_module],
            ),
        ] {
            let err = execute_with_modules(main, &modules).await.unwrap_err();
            assert_eq!(
                err.message(),
                "An enum and a module cannot share the name `Color` in the same scope, because `Color::x` would be ambiguous. Rename one of them.",
                "case: {case}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_alias_can_shadow_module_from_outer_scope() {
        let main = r#"@settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
type Color { | Red }
import "Shade.kcl"

fn pick(): Color {
  type Shade = Color
  return Shade::Red
}

result = pick()
"#;
        let result = execute_with_modules(main, &[("Shade.kcl", "export value = 1\n")])
            .await
            .unwrap();
        let KclValue::Enum { value } = mem_get_json(result.exec_state.stack(), result.mem_env, "result") else {
            panic!("`result` should hold an enum value");
        };
        assert_eq!(value.qualified_name(), "Color::Red");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_constructs_variant() {
        let allow = "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\n";
        let colors = (
            "colors.kcl",
            "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nexport type Color { | Red | Green }\n",
        );

        for (case, main, modules) in [
            (
                "declared locally",
                format!("{allow}type Color {{ | Red | Green }}\nx = Color::Red\n"),
                vec![],
            ),
            (
                // Also the regression test for the export check: a module's exports
                // record the prefixed key `__ty_Color`, not the bare name.
                "reached through a module path",
                format!("{allow}import \"colors.kcl\"\nx = colors::Color::Red\n"),
                vec![colors],
            ),
            (
                "imported by name",
                format!("{allow}import Color from 'colors.kcl'\nx = Color::Red\n"),
                vec![colors],
            ),
            (
                // An import alias renames the binding, not the type, so identity
                // and therefore the reported name stay those of the declaration.
                "imported under an alias",
                format!("{allow}import Color as Shade from 'colors.kcl'\nx = Shade::Red\n"),
                vec![colors],
            ),
        ] {
            let result = execute_with_modules(&main, &modules)
                .await
                .unwrap_or_else(|err| panic!("case: {case}: {}", err.message()));
            let KclValue::Enum { value } = mem_get_json(result.exec_state.stack(), result.mem_env, "x") else {
                panic!("case: {case}: `x` should hold an enum value");
            };
            assert_eq!(value.qualified_name(), "Color::Red", "case: {case}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_aliases_preserve_the_original_declaration() {
        let code = r#"@settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
type Color { | Red | Green }
type C = Color
type D = C

original = Color::Red
directAlias = C::Red
chainedAlias = D::Red
directEqualsOriginal = directAlias == original
chainEqualsOriginal = chainedAlias == original

fn passThroughAlias(@color: C): Color {
  return color
}

passed = passThroughAlias(D::Green)
"#;

        let result = parse_execute(code).await.unwrap();
        let memory = result.exec_state.stack();

        let KclValue::Type {
            value: TypeDef::Enum(original_def),
            ..
        } = mem_get_json(memory, result.mem_env, &format!("{}Color", memory::TYPE_PREFIX))
        else {
            panic!("`Color` should hold an enum definition");
        };
        for alias in ["C", "D"] {
            let KclValue::Type {
                value: TypeDef::Enum(alias_def),
                ..
            } = mem_get_json(memory, result.mem_env, &format!("{}{alias}", memory::TYPE_PREFIX))
            else {
                panic!("`{alias}` should hold an enum definition");
            };
            assert!(Arc::ptr_eq(&original_def, &alias_def), "alias: {alias}");
        }

        for name in ["directEqualsOriginal", "chainEqualsOriginal"] {
            let KclValue::Bool { value, .. } = mem_get_json(memory, result.mem_env, name) else {
                panic!("`{name}` should hold a boolean");
            };
            assert!(value, "comparison: {name}");
        }

        let KclValue::Enum { value: passed } = mem_get_json(memory, result.mem_env, "passed") else {
            panic!("`passed` should hold an enum value");
        };
        assert_eq!(passed.enum_id(), original_def.id());
        assert_eq!(passed.variant(), "Green");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_aliases_survive_qualified_imports_and_reexports() {
        let main = r#"@settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
import "colors.kcl"
import "aliases.kcl"
import "tones.kcl"
import Paint as Finish from "aliases.kcl"
import * from "aliases.kcl"

original = colors::Color::Red
qualifiedAlias = aliases::Paint::Red
namedImportAlias = Finish::Green
globImportAlias = Paint::Red
namedTargetAlias = tones::Tint::Green
aliasesEqualOriginal = qualifiedAlias == original

fn throughAlias(@color: Finish): colors::Color {
  return color
}

fn throughOriginal(@color: colors::Color): Finish {
  return color
}

fromAlias = throughAlias(Finish::Green)
originalIntoAlias = throughAlias(colors::Color::Green)
fromOriginal = throughOriginal(colors::Color::Red)
"#;
        let modules = [
            (
                "colors.kcl",
                "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nexport type Color { | Red | Green }\n",
            ),
            (
                "palette.kcl",
                "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nimport \"colors.kcl\" as swatches\nexport type Shade = swatches::Color\n",
            ),
            (
                "aliases.kcl",
                "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nimport \"palette.kcl\"\nexport type Paint = palette::Shade\n",
            ),
            (
                "tones.kcl",
                "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nimport Color from \"colors.kcl\"\nexport type Tint = Color\n",
            ),
        ];

        let result = execute_with_modules(main, &modules).await.unwrap();
        let memory = result.exec_state.stack();
        let KclValue::Enum { value: original } = mem_get_json(memory, result.mem_env, "original") else {
            panic!("`original` should hold an enum value");
        };
        let original_id = original.enum_id();

        for (name, variant) in [
            ("qualifiedAlias", "Red"),
            ("namedImportAlias", "Green"),
            ("globImportAlias", "Red"),
            ("namedTargetAlias", "Green"),
            ("fromAlias", "Green"),
            ("originalIntoAlias", "Green"),
            ("fromOriginal", "Red"),
        ] {
            let KclValue::Enum { value } = mem_get_json(memory, result.mem_env, name) else {
                panic!("`{name}` should hold an enum value");
            };
            assert_eq!(value.enum_id(), original_id, "value: {name}");
            assert_eq!(value.variant(), variant, "value: {name}");
        }

        let KclValue::Bool { value, .. } = mem_get_json(memory, result.mem_env, "aliasesEqualOriginal") else {
            panic!("`aliasesEqualOriginal` should hold a boolean");
        };
        assert!(value);

        let KclValue::Type {
            value: TypeDef::Enum(finish_def),
            ..
        } = mem_get_json(memory, result.mem_env, &format!("{}Finish", memory::TYPE_PREFIX))
        else {
            panic!("`Finish` should hold an enum definition");
        };
        assert_eq!(finish_def.id(), original_id);
    }

    // The next five tests pin lexical resolution of signature types: a type
    // name written in a function signature resolves in the scope where the
    // declaration executes, never in the caller's scope. Before
    // definition-time resolution, signature types were looked up at each call
    // in the caller's environment, so a std or user module whose exported
    // types a caller had not imported under their bare names was uncallable.

    #[tokio::test(flavor = "multi_thread")]
    async fn signature_types_resolve_in_declaring_module() {
        let colors = (
            "colors.kcl",
            "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nexport type Color { | Red | Green }\n\nexport fn paint(@c: Color) {\n  return c\n}\n",
        );
        // The caller can reach `colors::Color` but never binds the bare name
        // `Color`, so resolving the signature in the caller's scope would fail.
        let main = "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nimport \"colors.kcl\"\nr = colors::paint(colors::Color::Red)\n";

        let result = execute_with_modules(main, &[colors]).await.unwrap();
        let KclValue::Enum { value } = mem_get_json(result.exec_state.stack(), result.mem_env, "r") else {
            panic!("`r` should hold an enum value");
        };
        assert_eq!(value.qualified_name(), "Color::Red");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn qualified_type_paths_resolve_in_aliases_and_ascriptions() {
        let main = r#"@settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
type ViewOrientation = view::Orientation
front = view::Orientation::Front: view::Orientation
"#;

        parse_execute(main).await.unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn unknown_qualified_type_reports_the_written_name() {
        let main = "fn f(@value: missing::Orientation) {}\n";

        let err = parse_execute(main).await.unwrap_err();
        assert_eq!(err.message(), "Unknown type: missing::Orientation");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn signature_types_resolve_under_import_alias() {
        // An import alias renames the caller's binding for the module. The
        // declaring module's scope is unaffected, so the signature must
        // resolve identically under any alias.
        let colors = (
            "colors.kcl",
            "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nexport type Color { | Red | Green }\n\nexport fn paint(@c: Color) {\n  return c\n}\n",
        );
        let main = "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nimport \"colors.kcl\" as painter\nr = painter::paint(painter::Color::Red)\n";

        let result = execute_with_modules(main, &[colors]).await.unwrap();
        let KclValue::Enum { value } = mem_get_json(result.exec_state.stack(), result.mem_env, "r") else {
            panic!("`r` should hold an enum value");
        };
        assert_eq!(value.qualified_name(), "Color::Red");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn signature_types_ignore_caller_scope() {
        // `broken.kcl` names a type it does not define. The caller defines
        // that name, which caller-scope resolution would have used. The
        // declaration must fail when the module loads, without consulting the
        // caller's binding.
        let broken = (
            "broken.kcl",
            "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nexport fn f(@x: Missing) {\n  return x\n}\n",
        );
        let main = "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\ntype Missing = string\nimport \"broken.kcl\"\nr = broken::f(\"hi\")\n";

        let err = execute_with_modules(main, &[broken]).await.unwrap_err();
        assert!(
            err.message().contains("Unknown type: Missing"),
            "message: {}",
            err.message()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn signature_types_reject_forward_reference() {
        // Resolution happens when the declaration executes, so a type declared
        // later in the file is not visible. The function is never called; the
        // error must surface at the declaration itself.
        let main = "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nfn f(@x: Later) {\n  return x\n}\ntype Later = string\n";

        let err = parse_execute(main).await.unwrap_err();
        assert!(
            err.message().contains("Unknown type: Later"),
            "message: {}",
            err.message()
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn signature_types_resolve_in_enclosing_scope() {
        // The declaring scope is the closure's scope, not merely the declaring
        // module: the anonymous function's signature must see the alias in the
        // enclosing function body. Caller-scope resolution would use the
        // module-level `Width = string` and fail to coerce `42`.
        let main = "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\ntype Width = string\nfn makeMeasure() {\n  type Width = number(mm)\n  return fn(@w: Width) { return w }\n}\nmeasure = makeMeasure()\nr = measure(42)\n";

        let result = parse_execute(main).await.unwrap();
        let KclValue::Number { value, .. } = mem_get_json(result.exec_state.stack(), result.mem_env, "r") else {
            panic!("`r` should hold a number");
        };
        assert_eq!(value, 42.0);
    }

    // Pins that numeric types in signatures are settings-independent, so
    // definition-time resolution changed nothing for them: in type
    // annotations, bare `number` maps to `Any` before the settings-reading
    // path, and every explicit suffix maps to a settings-free type. A literal
    // argument therefore takes its unit from the CALLER's module defaults;
    // the declaring module's defaults (`in` here) must never leak in. If a
    // future change makes a signature's number type depend on module default
    // units, the declaring-module scope of definition-time resolution starts
    // to matter and this pin fails.
    #[tokio::test(flavor = "multi_thread")]
    async fn signature_number_types_ignore_module_default_units() {
        let units_in = (
            "units_in.kcl",
            "@settings(defaultLengthUnit = in)\nexport fn passThrough(@x: number(Length)) {\n  return x\n}\n",
        );
        // The caller's default length unit is mm (the test default), so the
        // unitless literal is 42 mm by the time it reaches the parameter.
        let main = "import \"units_in.kcl\"\na = units_in::passThrough(42)\nb = units_in::passThrough(42mm)\nc = units_in::passThrough(42in)\n";

        let result = execute_with_modules(main, &[units_in]).await.unwrap();
        for (name, expected_ty) in [
            // The unitless literal keeps its `Default` type, and that type
            // records the CALLER's module settings. Declaring-module leakage
            // would show here as `len: Inches`.
            //
            // That the coercion to `number(Length)` leaves the type as
            // `Default` rather than concretizing it to `Known(Millimeters)`
            // is pre-existing coercion behavior which this test observes but
            // does not endorse. If coercion later concretizes, update the
            // expected type; the pin here is the settings provenance.
            (
                "a",
                kcl_api::NumericType::Default {
                    len: kcl_api::UnitLength::Millimeters,
                    angle: kcl_api::UnitAngle::Degrees,
                },
            ),
            (
                "b",
                kcl_api::NumericType::Known(kcl_api::UnitType::Length(kcl_api::UnitLength::Millimeters)),
            ),
            (
                "c",
                kcl_api::NumericType::Known(kcl_api::UnitType::Length(kcl_api::UnitLength::Inches)),
            ),
        ] {
            let KclValue::Number { value, ty, .. } = mem_get_json(result.exec_state.stack(), result.mem_env, name)
            else {
                panic!("`{name}` should hold a number");
            };
            assert_eq!(value, 42.0, "`{name}` should keep its magnitude");
            assert_eq!(ty, expected_ty, "`{name}` should keep the caller-side unit context");
        }
    }

    // Pins the sharpest shadowing case, from a hand-written example during
    // review: BOTH scopes define the same type name with different meanings,
    // so the test observes which one the signature uses, not merely whether a
    // name is present. `m1.kcl`'s `A` is `string` and is NOT exported; the
    // caller's own `A` is `number(mm)`. The signature must use m1's `A`, so
    // passing `2mm` is a type error. Caller-scope resolution would have used
    // the caller's `A` and accepted the call.
    #[tokio::test(flavor = "multi_thread")]
    async fn signature_types_use_declaring_scope_when_both_scopes_define_the_name() {
        let m1 = (
            "m1.kcl",
            "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\ntype A = string\n\nexport fn test(@a: A) {\n  return a\n}\n",
        );
        let main = "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nimport * from \"m1.kcl\"\ntype A = number(mm)\nx = test(2mm)\n";

        let err = execute_with_modules(main, &[m1]).await.unwrap_err();
        assert_eq!(
            err.message(),
            "The input argument of `test` requires a value with type `A`, but found a number (mm) (with type `number(mm)`)."
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_rejects_bad_variant_paths() {
        let allow = "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\n";

        for (case, main, modules, message) in [
            (
                "unknown variant",
                format!("{allow}type Color {{ | Red | Green }}\nx = Color::Blue\n"),
                vec![],
                "`Blue` is not a variant of enum `Color`. Its variants are: Red, Green.",
            ),
            (
                "unknown variant through an alias",
                format!("{allow}type Color {{ | Red | Green }}\ntype Paint = Color\nx = Paint::Blue\n"),
                vec![],
                "`Blue` is not a variant of enum `Color`. Its variants are: Red, Green.",
            ),
            (
                "enum with no variants",
                format!("{allow}type Empty {{ | }}\nx = Empty::Red\n"),
                vec![],
                "`Red` is not a variant of enum `Empty`. Enum `Empty` has no variants.",
            ),
            (
                "path continues past the enum",
                format!("{allow}type Color {{ | Red }}\nx = Color::Red::more\n"),
                vec![],
                "`Color` is an enum, so only a variant name can follow it. There is nothing to reach through `Color::Red`.",
            ),
            (
                "variant name is case sensitive",
                format!("{allow}type Color {{ | Red }}\nx = Color::red\n"),
                vec![],
                "`red` is not a variant of enum `Color`. Its variants are: Red.",
            ),
            (
                "enum not exported from its module",
                format!("{allow}import \"colors.kcl\"\nx = colors::Color::Red\n"),
                vec![(
                    "colors.kcl",
                    "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\ntype Color { | Red }\n",
                )],
                "Item Color not found in module's exported items",
            ),
            (
                "a non-enum type alias cannot head a path",
                format!("{allow}type T = number(_)\nx = T::foo\n"),
                vec![],
                "`T` is a type that does not resolve to an enum, so it cannot be used as the head of a `::` path.",
            ),
            (
                "a chained non-enum type alias cannot head a path",
                format!("{allow}type T = number(_)\ntype U = T\nx = U::foo\n"),
                vec![],
                "`U` is a type that does not resolve to an enum, so it cannot be used as the head of a `::` path.",
            ),
            (
                "a qualified non-enum type alias cannot head a path",
                format!("{allow}import \"types.kcl\"\nx = types::T::foo\n"),
                vec![(
                    "types.kcl",
                    "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nexport type T = number(_)\n",
                )],
                "`T` is a type that does not resolve to an enum, so it cannot be used as the head of a `::` path.",
            ),
            (
                "an alias containing an enum is not an enum alias",
                format!("{allow}type Color {{ | Red }}\ntype T = Color | string\nx = T::Red\n"),
                vec![],
                "`T` is a type that does not resolve to an enum, so it cannot be used as the head of a `::` path.",
            ),
            (
                // The other half of allowing a value and an enum to share a name:
                // a value on its own can never head a path.
                "a value cannot head a path",
                "Color = 5\nx = Color::Red\n".to_owned(),
                vec![],
                "`Color` is not defined",
            ),
        ] {
            let err = execute_with_modules(&main, &modules).await.unwrap_err();
            assert_eq!(err.message(), message, "case: {case}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_compares_by_variant() {
        let code = r#"@settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
type Color { | Red | Green }
sameEq = Color::Red == Color::Red
sameNeq = Color::Red != Color::Red
otherEq = Color::Red == Color::Green
otherNeq = Color::Red != Color::Green
"#;
        let result = parse_execute(code).await.unwrap();

        for (name, expected) in [
            ("sameEq", true),
            ("sameNeq", false),
            ("otherEq", false),
            ("otherNeq", true),
        ] {
            let KclValue::Bool { value, .. } = mem_get_json(result.exec_state.stack(), result.mem_env, name) else {
                panic!("`{name}` should hold a bool");
            };
            assert_eq!(value, expected, "variable: {name}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_usable_inside_sketch_block() {
        // Only enum declarations are restricted to the top level; uses are not
        // restricted at all. A sketch block executes its body with sketch-mode
        // skipping turned off, and memory lookups walk outward, so the enum
        // declared above resolves inside the block.
        //
        // `assertIs` runs inside the block because block-local bindings live in a
        // child scope that the root environment cannot read afterwards. A wrong
        // comparison therefore fails this test instead of passing unnoticed.
        let code = r#"@settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
type Color { | Red | Green }
sketch(on = XY) {
  c = Color::Red
  assertIs(Color::Red != Color::Green)
  assertIs(!(Color::Red != Color::Red))
  l1 = line(start = [var 0mm, var 0mm], end = [var 10mm, var 0mm])
}
"#;
        parse_execute(code)
            .await
            .unwrap_or_else(|err| panic!("enum use inside a sketch block should work: {}", err.message()));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_eq_reserved_inside_sketch_block() {
        // Inside a sketch block, `==` declares an equivalence constraint, so it is
        // not available for ordinary comparison. Enums are not singled out: the
        // interception happens before any value-comparison arm is reached, and
        // strings and numbers are refused in the same words. The string and number
        // rows are here to keep that visible -- if a later change makes enums
        // report something different from the other types, this test says so.
        //
        // `!=` is deliberately absent: the interception tests `Eq` only, so `!=`
        // still compares, which `enum_usable_inside_sketch_block` covers.
        let allow = "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\n";
        let tail = "  l1 = line(start = [var 0mm, var 0mm], end = [var 10mm, var 0mm])\n}\n";
        for (case, declaration, comparison, types) in [
            (
                "enums",
                "type Color { | Red | Green }\n",
                "Color::Red == Color::Green",
                "a value of enum `Color` and a value of enum `Color`",
            ),
            ("strings", "", "\"a\" == \"b\"", "a string and a string"),
            ("numbers", "", "1 == 2", "a number and a number"),
        ] {
            let code = format!("{allow}{declaration}sketch(on = XY) {{\n  x = {comparison}\n{tail}");
            assert_eq!(
                parse_execute(&code).await.unwrap_err().message(),
                format!("Cannot create an equivalence constraint between values of these types: {types}"),
                "case: {case}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_same_file_imported_twice_is_one_type() {
        // Two names for one declaration, so they are the same type and compare
        // equal. Identity is the declaration, not the binding, which is what makes
        // this different from two files that each declare a `Color`.
        let main = r#"@settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
import Color as A from 'colors.kcl'
import Color as B from 'colors.kcl'
x = A::Red == B::Red
y = A::Red == B::Green
"#;
        let result = execute_with_modules(
            main,
            &[(
                "colors.kcl",
                "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nexport type Color { | Red | Green }\n",
            )],
        )
        .await
        .unwrap();

        for (name, expected) in [("x", true), ("y", false)] {
            let KclValue::Bool { value, .. } = mem_get_json(result.exec_state.stack(), result.mem_env, name) else {
                panic!("`{name}` should hold a bool");
            };
            assert_eq!(value, expected, "variable: {name}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_rejects_comparison_across_types() {
        let allow = "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\n";
        let color = (
            "a.kcl",
            "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nexport type Color { | Red }\n",
        );
        let other_color = (
            "b.kcl",
            "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nexport type Color { | Red }\n",
        );

        for (case, main, modules, message) in [
            (
                "two enums declared separately",
                format!("{allow}type Color {{ | Red }}\ntype Shade {{ | Red }}\nx = Color::Red == Shade::Red\n"),
                vec![],
                "Cannot compare enum `Color` with enum `Shade`. They are different types.",
            ),
            (
                // Identity is the declaration, not the name, so two enums that
                // share a name are still different types. Pins that the message
                // says so rather than naming `Color` twice.
                "two enums sharing a name",
                format!(
                    "{allow}import Color as A from 'a.kcl'\nimport Color as B from 'b.kcl'\nx = A::Red == B::Red\n"
                ),
                vec![color, other_color],
                "Cannot compare two different enums that are both named `Color`. They come from separate declarations.",
            ),
            (
                "an enum and a number",
                format!("{allow}type Color {{ | Red }}\nx = Color::Red == 5\n"),
                vec![],
                "Cannot compare enum `Color::Red` with a number.",
            ),
            (
                "a number and an enum, in that order",
                format!("{allow}type Color {{ | Red }}\nx = 5 == Color::Red\n"),
                vec![],
                "Cannot compare enum `Color::Red` with a number.",
            ),
            (
                "an enum and a string",
                format!("{allow}type Color {{ | Red }}\nx = Color::Red == \"Red\"\n"),
                vec![],
                "Cannot compare enum `Color::Red` with a string.",
            ),
        ] {
            let err = execute_with_modules(&main, &modules).await.unwrap_err();
            assert_eq!(err.message(), message, "case: {case}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_rejects_bare_type_name_as_value() {
        let allow = "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\n";
        let colors = (
            "colors.kcl",
            "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\nexport type Color { | Red | Green }\n",
        );

        for (case, main, modules, message) in [
            (
                "enum suggests a variant",
                format!("{allow}type Color {{ | Red | Green }}\nx = Color\n"),
                vec![],
                "`Color` is a type, not a value. Use one of its variants, such as `Color::Red`.",
            ),
            (
                // The suggestion has to be pasteable into the file that produced
                // the error, so it uses the local name rather than the declared one.
                "suggestion uses the import alias",
                format!("{allow}import Color as Shade from 'colors.kcl'\nx = Shade\n"),
                vec![colors],
                "`Shade` is a type, not a value. Use one of its variants, such as `Shade::Red`.",
            ),
            (
                "suggestion uses the type alias",
                format!("{allow}type Color {{ | Red | Green }}\ntype Paint = Color\nx = Paint\n"),
                vec![],
                "`Paint` is a type, not a value. Use one of its variants, such as `Paint::Red`.",
            ),
            (
                "enum with no variants suggests nothing",
                format!("{allow}type Empty {{ | }}\nx = Empty\n"),
                vec![],
                "`Empty` is a type, not a value.",
            ),
            (
                "a type alias reports the same way",
                format!("{allow}type T = number(_)\nx = T\n"),
                vec![],
                "`T` is a type, not a value.",
            ),
            (
                // Unchanged behavior: with no type of that name, the old message
                // is still the right one.
                "an unknown name is still undefined",
                "x = Nope\n".to_owned(),
                vec![],
                "`Nope` is not defined",
            ),
        ] {
            let err = execute_with_modules(&main, &modules).await.unwrap_err();
            assert_eq!(err.message(), message, "case: {case}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn imported_user_type_declarations_require_v3_even_with_opt_in() {
        for version in ["1.0", "2.0"] {
            for module_settings in [format!("@settings(kclVersion = \"{version}\")\n"), String::new()] {
                for (feature, declaration, use_type) in [
                    (
                        "Type aliases",
                        "export type Distance = number(mm)",
                        "x = 1mm: types::Distance",
                    ),
                    (
                        "Enum declarations",
                        "export type Color { | Red }",
                        "x = types::Color::Red",
                    ),
                ] {
                    let main = format!(
                        "@settings(kclVersion = \"{version}\", experimentalFeatures = allow)\nimport \"types.kcl\"\n{use_type}\n"
                    );
                    let module = format!("{module_settings}{declaration}\n");
                    let err = execute_with_modules(&main, &[("types.kcl", &module)])
                        .await
                        .unwrap_err();
                    assert_eq!(
                        err.message(),
                        format!("{feature} require KCL 3.0-preview, but this program uses KCL {version}."),
                        "main: {main}; module: {module}"
                    );
                }
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn named_view_access_in_unversioned_import_uses_entry_point_version() {
        let dep = "export camera = view::directed([0, 1, -2])\n";
        for version in ["1.0", "2.0"] {
            let main = format!("@settings(kclVersion = \"{version}\")\nimport \"dep.kcl\"\nx = dep::camera\n");
            let err = execute_with_modules(&main, &[("dep.kcl", dep)]).await.unwrap_err();
            assert!(
                err.message()
                    .contains(&format!("added in KCL 3.0, but this program uses KCL {version}")),
                "error: {}",
                err.message()
            );
        }

        let main = "@settings(kclVersion = \"3.0-preview\")\nimport \"dep.kcl\"\nx = dep::camera\n";
        let result = execute_with_modules(main, &[("dep.kcl", dep)]).await.unwrap();
        assert!(result.exec_state.issues().is_empty());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_use_is_not_experimental_in_v3() {
        let code = r#"@settings(kclVersion = "3.0-preview")
type Color { | Red }
x = Color::Red
"#;
        let result = parse_execute(code).await.unwrap();
        assert!(
            result.exec_state.global.issues.is_empty(),
            "issues: {:?}",
            result.exec_state.global.issues
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn v3_enum_variant_warning_follows_explicit_annotations() {
        for (case, declarations, binding, expected_warnings) in [
            ("unannotated enum", "type Color { | Red }", "Color", 0),
            (
                "annotated enum",
                "@(experimental = true)\ntype Color { | Red }",
                "Color",
                1,
            ),
            (
                "alias of annotated enum",
                "@(experimental = true)\ntype Color { | Red }\ntype Shade = Color",
                "Shade",
                1,
            ),
            (
                "annotated alias",
                "type Color { | Red }\n@(experimental = true)\ntype Shade = Color",
                "Shade",
                1,
            ),
        ] {
            let code = format!(
                "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = warn)\n{declarations}\nx = {binding}::Red\n"
            );
            let result = parse_execute(&code)
                .await
                .unwrap_or_else(|err| panic!("case: {case}: {}", err.message()));
            let variant_warnings: Vec<_> = result
                .exec_state
                .issues()
                .iter()
                .filter(|issue| {
                    issue.message == "Use of the enum `Color` is experimental and may change or be removed."
                })
                .collect();
            assert_eq!(variant_warnings.len(), expected_warnings, "case: {case}");
            assert!(
                variant_warnings.iter().all(|issue| issue.severity == Severity::Warning),
                "case: {case}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_allows_name_sharing_outside_modules() {
        // Pins two deliberate exemptions from the clash rule above, so that
        // tightening it later has to be a decision rather than an accident.
        //
        // Only a module or a type binding that resolves to an enum can head a
        // `Color::Red` path, so only those two can be ambiguous. A non-enum type
        // alias cannot head a `::` path, and an ordinary value is never looked up
        // for a path head at all.
        for (case, main, modules) in [
            (
                // The module arrives second, which is the path carrying the
                // "only `TypeDef::Enum` conflicts" guard.
                "an alias may share a name with a module",
                "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\ntype Temperature = number(_)\nimport \"Temperature.kcl\"\nx = Temperature::x\n",
                vec![("Temperature.kcl", "export x = 1\n")],
            ),
            (
                "a value may share a name with an enum",
                "@settings(kclVersion = \"3.0-preview\", experimentalFeatures = allow)\ntype Color { | Red }\nColor = 5\n",
                vec![],
            ),
        ] {
            if let Err(err) = execute_with_modules(main, &modules).await {
                panic!("case: {case}: {}", err.message());
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn enum_declaration_rejects_redefinition() {
        let code = r#"@settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
type Color { | Red }
type Color { | Green }
"#;
        assert_eq!(
            parse_execute(code).await.unwrap_err().message(),
            "Redefinition of type Color."
        );
    }

    /// Projection yields the variant's declared representation, which in V1 is
    /// always the variant name. Every row binds `x` so the rows differ only in the
    /// shape being projected, and the alias row is here because the target is
    /// resolved before projection decides anything, so an alias must behave
    /// exactly like the type it names.
    #[tokio::test(flavor = "multi_thread")]
    async fn enum_projects_to_string() {
        let header = r#"
            @settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
            type Color { | Red | Green }
            type Label = string
        "#;

        for (case, body, expected) in [
            ("a variant", "x = Color::Red: string", "Red"),
            ("another variant of the same enum", "x = Color::Green: string", "Green"),
            ("an alias of the target type", "x = Color::Red: Label", "Red"),
            (
                "an element of a projected array",
                r#"
                    pair = [Color::Red, Color::Green]: [string]
                    x = pair[1]
                "#,
                "Green",
            ),
            (
                "an element of a nested projected array",
                r#"
                    grid = [[Color::Green]]: [[string]]
                    x = grid[0][0]
                "#,
                "Green",
            ),
            (
                "a one-element array against a bare string",
                "x = [Color::Red]: string",
                "Red",
            ),
        ] {
            let result = parse_execute(&format!("{header}{body}\n"))
                .await
                .unwrap_or_else(|err| panic!("case: {case}: {}", err.message()));
            let KclValue::String { value, .. } = mem_get_json(result.exec_state.stack(), result.mem_env, "x") else {
                panic!("case: {case}: `x` should hold a string");
            };
            assert_eq!(value, expected, "case: {case}");
        }
    }

    /// Ascribing the enum's own type, directly or through an alias, is a check
    /// rather than a conversion: the value stays an enum and still compares equal
    /// to the variant it came from.
    #[tokio::test(flavor = "multi_thread")]
    async fn enum_ascription_keeps_the_enum() {
        let header = r#"
            @settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
            type Color { | Red | Green }
            type Paint = Color
        "#;

        for (case, expression, expected) in [
            ("its own type", "(Color::Red: Color) == Color::Red", true),
            ("an alias of its own type", "(Color::Red: Paint) == Color::Red", true),
            (
                "the ascription does not change which variant it is",
                "(Color::Red: Color) == Color::Green",
                false,
            ),
        ] {
            let result = parse_execute(&format!("{header}x = {expression}\n"))
                .await
                .unwrap_or_else(|err| panic!("case: {case}: {}", err.message()));
            let KclValue::Bool { value, .. } = mem_get_json(result.exec_state.stack(), result.mem_env, "x") else {
                panic!("case: {case}: `x` should hold a bool");
            };
            assert_eq!(value, expected, "case: {case}");
        }
    }

    /// A boundary the user did not write must not project, or a nominal parameter
    /// type would mean nothing. The rows are the separate coercion sites: the
    /// unlabeled argument, a labeled argument, and the return.
    #[tokio::test(flavor = "multi_thread")]
    async fn enum_projection_is_not_implicit() {
        let header = r#"
            @settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
            type Color { | Red | Green }
        "#;
        let found = "but found a value of enum `Color` (with type `Color`).";

        for (case, body, expected) in [
            (
                "unlabeled argument",
                r#"
                    fn label(@text: string) { return text }
                    x = label(Color::Red)
                "#,
                format!("The input argument of `label` requires a value with type `string`, {found}"),
            ),
            (
                "labeled argument",
                r#"
                    fn label(text: string) { return text }
                    x = label(text = Color::Red)
                "#,
                format!("text requires a value with type `string`, {found}"),
            ),
            (
                "return",
                r#"
                    fn label(): string { return Color::Red }
                    x = label()
                "#,
                format!("This function requires its result to be a value with type `string`, {found}"),
            ),
            (
                // The reported type is `[any; 1]` rather than `[Color; 1]` because
                // an array literal does not infer a homogeneous element type. That
                // is pre-existing and unrelated to enums; it is pinned here so the
                // row is not read as an enum-specific quirk.
                "inside an array at an argument boundary",
                r#"
                    fn labels(@text: [string]) { return text }
                    x = labels([Color::Red])
                "#,
                "The input argument of `labels` requires an array of strings (`[string]`), but found an array of `Color` with 1 value (with type `[any; 1]`).".to_owned(),
            ),
        ] {
            assert_eq!(
                parse_execute(&format!("{header}{body}\n")).await.unwrap_err().message(),
                expected,
                "case: {case}"
            );
        }
    }

    /// What an explicit ascription refuses, and what it says about it. The numeric
    /// rows deliberately do not name the mechanism a later version would use.
    #[tokio::test(flavor = "multi_thread")]
    async fn enum_ascription_rejections() {
        let header = r#"
            @settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
            type Color { | Red }
            type Shade { | Red }
        "#;
        let no_number = "Cannot project enum `Color` to a number. An enum projects to `string`; projecting to a number is not supported yet.";

        for (case, expression, expected) in [
            ("a number target", "Color::Red: number(_)", no_number.to_owned()),
            (
                "a number target reached through an array, so the reason survives the walk",
                "[Color::Red]: [number(_)]",
                no_number.to_owned(),
            ),
            (
                "a boolean target, which is not a projection at all",
                "Color::Red: bool",
                "could not coerce a value of enum `Color` (with type `Color`) to type `bool`".to_owned(),
            ),
            (
                "another enum whose variants happen to match",
                "Color::Red: Shade",
                "could not coerce a value of enum `Color` (with type `Color`) to type `Shade`".to_owned(),
            ),
        ] {
            assert_eq!(
                parse_execute(&format!("{header}x = {expression}\n"))
                    .await
                    .unwrap_err()
                    .message(),
                expected,
                "case: {case}"
            );
        }
    }

    /// The mirror of `enum_projection_is_not_implicit`: where the declared type is
    /// the enum itself, a value flows through every boundary unchanged. Each row
    /// binds `x` to a comparison that must hold, so a value that arrived altered
    /// would fail rather than pass unnoticed. `Some(message)` marks a row that must
    /// be refused instead, which is what keeps the check nominal rather than
    /// merely permissive.
    #[tokio::test(flavor = "multi_thread")]
    async fn enum_flows_through_declared_types() {
        let header = r#"
            @settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
            type Color { | Red | Green }
            type Paint = Color
            type Shade { | Red }
        "#;

        for (case, body, expected) in [
            (
                "an alias parameter accepts the original enum",
                r#"
                    fn paint(@c: Paint) { return c }
                    x = paint(Color::Red) == Paint::Red
                "#,
                None,
            ),
            (
                "an unlabeled parameter",
                r#"
                    fn paint(@c: Color) { return c }
                    x = paint(Color::Red) == Color::Red
                "#,
                None,
            ),
            (
                "a labeled parameter",
                r#"
                    fn paint(c: Color) { return c }
                    x = paint(c = Color::Green) == Color::Green
                "#,
                None,
            ),
            (
                "a declared return type",
                r#"
                    fn pick(): Color { return Color::Red }
                    x = pick() == Color::Red
                "#,
                None,
            ),
            (
                "an array parameter",
                r#"
                    fn firstOf(@cs: [Color]) { return cs[0] }
                    x = firstOf([Color::Red, Color::Green]) == Color::Red
                "#,
                None,
            ),
            (
                // The field check is `has_type`, which an enum satisfies, so an
                // object passes here while the projection row of
                // `enum_projects_by_target_shape` fails. Both behaviors come from
                // the same unfinished object coercion.
                "an object field",
                r#"
                    fn take(@o: { c: Color }) { return o.c }
                    x = take({ c = Color::Green }) == Color::Green
                "#,
                None,
            ),
            (
                "a union that names the enum",
                r#"
                    fn either(@v: Color | string) { return v }
                    x = either(Color::Red) == Color::Red
                "#,
                None,
            ),
            (
                "the same union given the other member",
                r#"
                    fn either(@v: Color | string) { return v }
                    x = either("plain") == "plain"
                "#,
                None,
            ),
            (
                "an alias parameter rejects a different enum",
                r#"
                    fn paint(@c: Paint) { return c }
                    x = paint(Shade::Red) == Shade::Red
                "#,
                Some(
                    "The input argument of `paint` requires a value with type `Paint`, but found a value of enum `Shade` (with type `Shade`).",
                ),
            ),
            (
                "another declaration at the same boundary",
                r#"
                    fn paint(@c: Color) { return c }
                    x = paint(Shade::Red) == Shade::Red
                "#,
                Some(
                    "The input argument of `paint` requires a value with type `Color`, but found a value of enum `Shade` (with type `Shade`).",
                ),
            ),
        ] {
            let code = format!("{header}{body}\n");
            match expected {
                None => {
                    let result = parse_execute(&code)
                        .await
                        .unwrap_or_else(|err| panic!("case: {case}: {}", err.message()));
                    let KclValue::Bool { value, .. } = mem_get_json(result.exec_state.stack(), result.mem_env, "x")
                    else {
                        panic!("case: {case}: `x` should hold a bool");
                    };
                    assert!(value, "case: {case}: the value did not survive the boundary");
                }
                Some(message) => assert_eq!(
                    parse_execute(&code).await.unwrap_err().message(),
                    message,
                    "case: {case}"
                ),
            }
        }
    }

    // ---- `added_in` on whole declarations ----

    /// Runs `body` under `kcl_version` and returns the fatal error message, or
    /// `None` if it ran without issues. Experimental features are allowed for
    /// unrelated syntax in the test programs. Hints are enabled for user
    /// declarations, since in production only std gets them.
    async fn added_in_error(kcl_version: &str, body: &str) -> Option<String> {
        let program = format!("@settings(kclVersion = {kcl_version}, experimentalFeatures = allow)\n{body}");
        match parse_execute_hinting_all(&program, None).await {
            Ok(result) => {
                assert!(
                    result.issues().is_empty(),
                    "kclVersion {kcl_version}: unexpected issues: {:#?}",
                    result.issues()
                );
                None
            }
            Err(err) => Some(err.message().to_owned()),
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn not_yet_added_function_is_undefined() {
        let body = r#"@(added_in = "3.0")
fn newFn() { return 1 }
x = newFn()
"#;
        assert_eq!(
            added_in_error("2.0", body).await.as_deref(),
            Some("`newFn` is not defined; it was added in KCL 3.0, but this program uses KCL 2.0")
        );
        assert_eq!(added_in_error("\"3.0-preview\"", body).await, None);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn not_yet_added_function_cannot_be_referenced_as_a_value() {
        // Any reference fails, not only a call: the name is simply not bound.
        let body = r#"@(added_in = "3.0")
fn newFn() { return 1 }
f = newFn
"#;
        assert_eq!(
            added_in_error("2.0", body).await.as_deref(),
            Some("`newFn` is not defined; it was added in KCL 3.0, but this program uses KCL 2.0")
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn added_in_boundary_is_inclusive_and_prerelease_counts_as_release() {
        for (kcl_version, added_in) in [
            ("1.0", "1.0"),
            ("2.0", "1.0"),
            ("2.0", "2.0"),
            ("\"3.0-preview\"", "3.0"),
            ("3.0", "3.0"),
        ] {
            let body = format!("@(added_in = \"{added_in}\")\nfn newFn() {{ return 1 }}\nx = newFn()\n");
            assert_eq!(
                added_in_error(kcl_version, &body).await,
                None,
                "kclVersion {kcl_version}, added_in {added_in}"
            );
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn not_yet_added_error_reports_default_kcl_version() {
        // No `@settings(kclVersion = ...)`: the message names the default version.
        let program = r#"@(added_in = "2.0")
fn newFn() { return 1 }
x = newFn()
"#;
        assert_eq!(
            parse_execute_hinting_all(program, None).await.unwrap_err().message(),
            "`newFn` is not defined; it was added in KCL 2.0, but this program uses KCL 1.0"
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn not_yet_added_constant_is_undefined() {
        let body = r#"@(added_in = "3.0")
newConst = 5
x = newConst
"#;
        assert_eq!(
            added_in_error("2.0", body).await.as_deref(),
            Some("`newConst` is not defined; it was added in KCL 3.0, but this program uses KCL 2.0")
        );
        assert_eq!(added_in_error("\"3.0-preview\"", body).await, None);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn not_yet_added_type_is_unknown() {
        let body = r#"@(added_in = "3.0")
type NewT = [number; 2]
x = [1, 2]: NewT
"#;
        assert_eq!(
            added_in_error("2.0", body).await.as_deref(),
            Some("Unknown type: NewT; it was added in KCL 3.0, but this program uses KCL 2.0")
        );
        assert_eq!(added_in_error("\"3.0-preview\"", body).await, None);
    }

    /// A function naming a later-added type in its signature fails at its
    /// declaration with the type's error, unless it is gated at or above the type.
    #[tokio::test(flavor = "multi_thread")]
    async fn function_using_not_yet_added_type_fails_at_its_declaration() {
        let ty = "@(added_in = \"3.0\")\ntype NewT = [number; 2]\n";
        let type_error = Some("Unknown type: NewT; it was added in KCL 3.0, but this program uses KCL 2.0");

        // Ungated function: the type is missing on 2.0.
        let body = format!("{ty}fn usesNew(@p: NewT) {{ return p }}\n");
        assert_eq!(added_in_error("2.0", &body).await.as_deref(), type_error);
        // Gated below the type: same.
        let body = format!("{ty}@(added_in = \"2.0\")\nfn usesNew(@p: NewT) {{ return p }}\n");
        assert_eq!(added_in_error("2.0", &body).await.as_deref(), type_error);
        // The return type is part of the signature too.
        let body = format!("{ty}fn makesNew(): NewT {{ return [1, 2] }}\n");
        assert_eq!(added_in_error("2.0", &body).await.as_deref(), type_error);

        // Gated at the type's version: both are skipped.
        let body = format!("{ty}@(added_in = \"3.0\")\nfn usesNew(@p: NewT) {{ return p }}\n");
        assert_eq!(added_in_error("2.0", &body).await, None);
        let body = format!("{body}x = usesNew([1, 2])\n");
        assert_eq!(
            added_in_error("2.0", &body).await.as_deref(),
            Some("`usesNew` is not defined; it was added in KCL 3.0, but this program uses KCL 2.0")
        );

        // On a new enough program, nothing is gated.
        let body = format!("{ty}fn usesNew(@p: NewT) {{ return p }}\nx = usesNew([1, 2])\n");
        assert_eq!(added_in_error("\"3.0-preview\"", &body).await, None);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn not_yet_added_declaration_is_absent_from_imports() {
        // The module runs on a cloned state, so these also cover the record's
        // trip through the module's execution outcome.
        let dep = "@(added_in = \"3.0\")\nexport fn newFn() { return 1 }\nexport fn oldFn() { return 2 }\n";

        // An explicit import fails with the version help.
        let main = "@settings(kclVersion = 2.0)\nimport newFn from \"dep.kcl\"\nx = newFn()\n";
        assert_eq!(
            execute_with_modules_hinting_all(main, &[("dep.kcl", dep)])
                .await
                .unwrap_err()
                .message(),
            "newFn is not defined in module; it was added in KCL 3.0, but this program uses KCL 2.0"
        );

        // So does a qualified path.
        let main = "@settings(kclVersion = 2.0)\nimport \"dep.kcl\"\nx = dep::newFn()\n";
        assert_eq!(
            execute_with_modules_hinting_all(main, &[("dep.kcl", dep)])
                .await
                .unwrap_err()
                .message(),
            "`newFn` is not defined; it was added in KCL 3.0, but this program uses KCL 2.0"
        );

        // A glob import silently omits it while the rest of the module works.
        let main = "@settings(kclVersion = 2.0)\nimport * from \"dep.kcl\"\nx = oldFn()\ny = newFn()\n";
        assert_eq!(
            execute_with_modules_hinting_all(main, &[("dep.kcl", dep)])
                .await
                .unwrap_err()
                .message(),
            "`newFn` is not defined; it was added in KCL 3.0, but this program uses KCL 2.0"
        );

        // On a new enough program the import works.
        let main = "@settings(kclVersion = \"3.0-preview\")\nimport newFn from \"dep.kcl\"\nx = newFn()\n";
        let result = execute_with_modules_hinting_all(main, &[("dep.kcl", dep)])
            .await
            .unwrap();
        assert_eq!(variable_f64(&result, "x"), 1.0);
    }

    /// In production only std declarations get the version help; user
    /// declarations keep the plain message.
    #[tokio::test(flavor = "multi_thread")]
    async fn not_yet_added_user_declarations_get_no_hint() {
        let program = "@settings(kclVersion = 2.0)\n@(added_in = \"3.0\")\nfn newFn() { return 1 }\nx = newFn()\n";
        assert_eq!(
            parse_execute(program).await.unwrap_err().message(),
            "`newFn` is not defined"
        );

        let dep = "@(added_in = \"3.0\")\nexport fn newFn() { return 1 }\n";
        let main = "@settings(kclVersion = 2.0)\nimport newFn from \"dep.kcl\"\n";
        assert_eq!(
            execute_with_modules(main, &[("dep.kcl", dep)])
                .await
                .unwrap_err()
                .message(),
            "newFn is not defined in module"
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn not_yet_added_records_whether_the_declaration_is_std() {
        let ctx = new_mock_executor_context(None);
        let mut exec_state = ExecState::new(&ctx);
        let version = |s: &str| annotations::VersionConstraint::parse(s).unwrap();

        exec_state.record_not_yet_added("userFn".to_owned(), version("3.0"), false);
        exec_state.mod_local.path = ModulePath::Std {
            value: "solid".to_owned(),
        };
        exec_state.record_not_yet_added("stdFn".to_owned(), version("3.0"), true);

        let records = &exec_state.mod_local.not_yet_added;
        assert!(!records["userFn"].item.is_std);
        assert!(!records["userFn"].exported);
        assert!(records["stdFn"].item.is_std);
        assert!(records["stdFn"].exported);
        ctx.close().await;
    }

    /// `export import *` re-exports records along with names.
    #[tokio::test(flavor = "multi_thread")]
    async fn not_yet_added_records_follow_glob_re_exports() {
        let dep = "@(added_in = \"3.0\")\nexport fn newFn() { return 1 }\n";
        let mid = "export import * from \"dep.kcl\"\n";
        let modules = [("dep.kcl", dep), ("mid.kcl", mid)];

        let main = "@settings(kclVersion = 2.0)\nimport * from \"mid.kcl\"\nx = newFn()\n";
        assert_eq!(
            execute_with_modules_hinting_all(main, &modules)
                .await
                .unwrap_err()
                .message(),
            "`newFn` is not defined; it was added in KCL 3.0, but this program uses KCL 2.0"
        );

        let main = "@settings(kclVersion = 2.0)\nimport newFn from \"mid.kcl\"\nx = newFn()\n";
        assert_eq!(
            execute_with_modules_hinting_all(main, &modules)
                .await
                .unwrap_err()
                .message(),
            "newFn is not defined in module; it was added in KCL 3.0, but this program uses KCL 2.0"
        );
    }

    /// A record is as private as its name: no `export`, no hint for importers.
    #[tokio::test(flavor = "multi_thread")]
    async fn private_not_yet_added_records_stay_private() {
        let dep = "@(added_in = \"3.0\")\nfn privateFn() { return 1 }\nexport fn oldFn() { return 2 }\n";

        let main = "@settings(kclVersion = 2.0)\nimport * from \"dep.kcl\"\nx = privateFn()\n";
        assert_eq!(
            execute_with_modules_hinting_all(main, &[("dep.kcl", dep)])
                .await
                .unwrap_err()
                .message(),
            "`privateFn` is not defined"
        );

        let main = "@settings(kclVersion = 2.0)\nimport privateFn from \"dep.kcl\"\n";
        assert_eq!(
            execute_with_modules_hinting_all(main, &[("dep.kcl", dep)])
                .await
                .unwrap_err()
                .message(),
            "privateFn is not defined in module"
        );

        // `mid` imports the record without `export`, so it does not pass it on.
        let dep = "@(added_in = \"3.0\")\nexport fn newFn() { return 1 }\n";
        let mid = "import * from \"dep.kcl\"\nexport fn other() { return 2 }\n";
        let main = "@settings(kclVersion = 2.0)\nimport * from \"mid.kcl\"\nx = newFn()\n";
        assert_eq!(
            execute_with_modules_hinting_all(main, &[("dep.kcl", dep), ("mid.kcl", mid)])
                .await
                .unwrap_err()
                .message(),
            "`newFn` is not defined"
        );
    }

    /// The mock memory cache carries std's records, since a run reusing cached
    /// memory skips the prelude that writes them.
    #[tokio::test(flavor = "multi_thread")]
    async fn std_not_yet_added_records_survive_the_mock_memory_cache() {
        let ctx = new_mock_executor_context(None);
        let mut exec_state = ExecState::new(&ctx);
        let version = |s: &str| annotations::VersionConstraint::parse(s).unwrap();
        let program = crate::Program::parse_no_errs("x = 1").unwrap();
        let (main_ref, _) = ctx.run(&program, &mut exec_state).await.unwrap();
        exec_state.global.std_not_yet_added.insert(
            "cube".to_owned(),
            NotYetAdded {
                added_in: version("3.0"),
                is_std: true,
            },
        );

        let cached = cache::GlobalState::new(
            exec_state,
            ctx.settings.clone(),
            program.kcl_version,
            program.ast.clone(),
            main_ref,
        );
        let mem = cached.mock_memory_state().unwrap();
        assert_eq!(mem.std_not_yet_added["cube"].added_in, version("3.0"));

        let mock_config = MockConfig::default();
        let mut restored = ExecState::new_mock(&ctx, &mock_config);
        ExecutorContext::restore_mock_memory(&mut restored, mem, 0).unwrap();
        assert!(
            !restored.stack().memory.requires_std(),
            "cached memory already has the prelude"
        );
        assert_eq!(
            restored.not_yet_added_in_scope("cube").map(|r| &r.added_in),
            Some(&version("3.0"))
        );
        // A std record explains a failed lookup without any test override.
        let err = KclError::new_undefined_value(
            KclErrorDetails::new("`cube` is not defined".to_owned(), Vec::new()),
            None,
        );
        assert_eq!(
            restored.with_not_yet_added_hint(&["cube"], err).message(),
            "`cube` is not defined; it was added in KCL 3.0, but this program uses KCL 1.0"
        );
        ctx.close().await;
    }

    // ---- mock memory reuse across settings changes ----

    /// Runs `code` in mock execution reusing the previous memory, as the LSP
    /// worker does for every execution.
    async fn run_mock_reusing_memory(ctx: &ExecutorContext, code: &str) -> Result<ExecOutcome, KclErrorWithOutputs> {
        let program = crate::Program::parse_no_errs(code).unwrap();
        ctx.run_mock(
            &program,
            &MockConfig {
                use_prev_memory: true,
                ..Default::default()
            },
        )
        .await
    }

    #[track_caller]
    fn outcome_f64(outcome: &ExecOutcome, name: &str) -> f64 {
        let Some(KclValueView::Number { value, .. }) = outcome.variables.get(name) else {
            panic!(
                "expected `{name}` to be a number, got {:?}",
                outcome.variables.get(name)
            );
        };
        *value
    }

    /// Memory written under one kclVersion still binds declarations the other
    /// version skips, so a mock run reusing it must rebuild instead. Nothing
    /// else invalidates the LSP worker's memory.
    #[tokio::test(flavor = "multi_thread")]
    async fn mock_memory_is_rebuilt_on_a_kcl_version_downgrade() {
        let ctx = ExecutorContext::new_mock(None).await;
        let body = "@(added_in = \"3.0\")\nfn newFn() {\n  return 42\n}\n\nanswer = newFn()\n";

        let outcome = run_mock_reusing_memory(&ctx, &format!("@settings(kclVersion = \"3.0-preview\")\n{body}"))
            .await
            .unwrap();
        assert_eq!(outcome_f64(&outcome, "answer"), 42.0);

        // Only the version changes; `newFn` is still bound in the cached memory.
        let err = run_mock_reusing_memory(&ctx, &format!("@settings(kclVersion = 2.0)\n{body}"))
            .await
            .unwrap_err();
        assert_eq!(err.error.message(), "`newFn` is not defined");

        ctx.close().await;
    }

    /// A mock execution context whose project directory holds `modules`.
    async fn mock_context_with_modules(modules: &[(&str, &str)]) -> (ExecutorContext, tempfile::TempDir) {
        let tmpdir = tempfile::TempDir::with_prefix("zma_kcl_mock_memory").unwrap();
        for (name, source) in modules {
            tokio::fs::write(tmpdir.path().join(name), source).await.unwrap();
        }
        let ctx = ExecutorContext::new_mock(Some(ExecutorSettings {
            project_directory: Some(crate::TypedPath(tmpdir.path().into())),
            ..Default::default()
        }))
        .await;
        (ctx, tmpdir)
    }

    const GATED_DEP: &str =
        "@(added_in = \"3.0\")\nexport fn newFn() {\n  return 42\n}\nexport fn oldFn() {\n  return 1\n}\n";

    /// A module's cached outcome keeps the exports of the version it ran
    /// under, so an upgrade must rebuild to see newly available functions.
    #[tokio::test(flavor = "multi_thread")]
    async fn mock_memory_is_rebuilt_on_a_kcl_version_upgrade_with_imports() {
        let (ctx, _tmpdir) = mock_context_with_modules(&[("dep.kcl", GATED_DEP)]).await;

        let outcome = run_mock_reusing_memory(
            &ctx,
            "@settings(kclVersion = 2.0)\nimport * from \"dep.kcl\"\nx = oldFn()\n",
        )
        .await
        .unwrap();
        assert_eq!(outcome_f64(&outcome, "x"), 1.0);

        let outcome = run_mock_reusing_memory(
            &ctx,
            "@settings(kclVersion = \"3.0-preview\")\nimport * from \"dep.kcl\"\nanswer = newFn()\n",
        )
        .await
        .unwrap();
        assert_eq!(outcome_f64(&outcome, "answer"), 42.0);

        ctx.close().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn mock_memory_is_rebuilt_on_a_kcl_version_downgrade_with_imports() {
        let (ctx, _tmpdir) = mock_context_with_modules(&[("dep.kcl", GATED_DEP)]).await;

        let outcome = run_mock_reusing_memory(
            &ctx,
            "@settings(kclVersion = \"3.0-preview\")\nimport newFn from \"dep.kcl\"\nanswer = newFn()\n",
        )
        .await
        .unwrap();
        assert_eq!(outcome_f64(&outcome, "answer"), 42.0);

        let err = run_mock_reusing_memory(
            &ctx,
            "@settings(kclVersion = 2.0)\nimport newFn from \"dep.kcl\"\nanswer = newFn()\n",
        )
        .await
        .unwrap_err();
        assert_eq!(err.error.message(), "newFn is not defined in module");

        ctx.close().await;
    }

    /// Only the version decides reuse. Adding the first spline makes the
    /// frontend add `experimentalFeatures = allow` and then execute just that
    /// sketch, which needs the cached memory and cannot rebuild it.
    #[tokio::test(flavor = "multi_thread")]
    async fn mock_memory_is_reused_when_only_other_settings_change() {
        let ctx = ExecutorContext::new_mock(None).await;

        run_mock_reusing_memory(&ctx, "@settings(kclVersion = 2.0)\nx = 2\n")
            .await
            .unwrap();
        let outcome = run_mock_reusing_memory(
            &ctx,
            "@settings(kclVersion = 2.0, experimentalFeatures = allow)\ny = x\n",
        )
        .await
        .unwrap();
        assert_eq!(outcome_f64(&outcome, "y"), 2.0);

        ctx.close().await;
    }

    /// An undeclared version is the default version, so declaring the default
    /// explicitly is not a change, while declaring another version is.
    #[tokio::test(flavor = "multi_thread")]
    async fn mock_memory_treats_an_undeclared_kcl_version_as_the_default() {
        let ctx = ExecutorContext::new_mock(None).await;

        run_mock_reusing_memory(&ctx, "x = 2\n").await.unwrap();
        let outcome = run_mock_reusing_memory(&ctx, "@settings(kclVersion = 1.0)\ny = x\n")
            .await
            .unwrap();
        assert_eq!(outcome_f64(&outcome, "y"), 2.0);
        let err = run_mock_reusing_memory(&ctx, "@settings(kclVersion = 2.0)\nz = x\n")
            .await
            .unwrap_err();
        assert_eq!(err.error.message(), "`x` is not defined");

        ctx.close().await;
    }
}
