use std::collections::BTreeMap;
use std::collections::VecDeque;
use std::str::FromStr;
use std::sync::Arc;

use ahash::AHashMap;
use ahash::AHashSet;
use anyhow::Result;
use indexmap::IndexMap;
use kcl_api::Number;
use kcl_api::Object;
use kcl_api::ObjectId;
use kcl_api::ObjectKind;
use kcl_api::UnitAngle;
use kcl_api::UnitLength;
use kcl_api::artifact::BooleanResult;
use kcl_api::artifact::CompositeSolidSubType;
pub use kittycad_modeling_cmds::KclVersion;
use serde::Deserialize;
use serde::Serialize;
use uuid::Uuid;

use crate::CompilationIssue;
use crate::ExecutorContext;
use crate::KclErrorWithOutputs;
use crate::MockConfig;
use crate::NodePath;
use crate::SegmentDragAnchor;
use crate::SourceRange;
use crate::collections::AhashIndexSet;
use crate::engine::engine_manager::EngineManager;
use crate::errors::KclError;
use crate::errors::KclErrorDetails;
use crate::errors::Severity;
use crate::exec::DefaultPlanes;
use crate::execution::Artifact;
use crate::execution::ArtifactCommand;
use crate::execution::ArtifactGraph;
use crate::execution::ArtifactId;
use crate::execution::ConstrainableLine2d;
use crate::execution::EnvironmentRef;
use crate::execution::ExecOutcome;
use crate::execution::ExecutorSettings;
use crate::execution::ExtrudeSurface;
use crate::execution::Geometry;
use crate::execution::KclValue;
use crate::execution::KclValueView;
use crate::execution::OperationCallbackArgs;
use crate::execution::OperationsByModule;
use crate::execution::ProfileClosed;
use crate::execution::ProgramLookup;
use crate::execution::Sketch;
use crate::execution::SketchVarId;
use crate::execution::Solid;
use crate::execution::TagIdentifier;
use crate::execution::UnsolvedSegment;
use crate::execution::annotations;
use crate::execution::block::BlockLanguage;
use crate::execution::cad_op::Operation;
use crate::execution::gdt_transforms::GdtEdgeOwners;
use crate::execution::gdt_transforms::GdtTransforms;
use crate::execution::id_generator::IdGenerator;
#[cfg(test)]
use crate::execution::memory::MemoryBackendKind;
use crate::execution::memory::ProgramMemory;
use crate::execution::memory::Stack;
use crate::execution::sketch_solve::Solved;
use crate::execution::types::NumericType;
use crate::id::IncIdGenerator;
use crate::modules::ModuleId;
use crate::modules::ModuleInfo;
use crate::modules::ModuleLoader;
use crate::modules::ModulePath;
use crate::modules::ModulePathExt as _;
use crate::modules::ModuleRepr;
use crate::modules::ModuleSource;
use crate::named_views::ResolvedViewBatch;
use crate::parsing::ast::types::Annotation;
use crate::parsing::ast::types::Node;
use crate::parsing::ast::types::NodeRef;
use crate::parsing::ast::types::Program;
use crate::parsing::ast::types::TagNode;

/// State for executing a program.
#[derive(Debug, Clone)]
pub struct ExecState {
    pub(super) execution_callbacks: Option<std::sync::Arc<dyn crate::execution::ExecutionCallbacks>>,
    pub(super) global: GlobalState,
    pub(super) mod_local: ModuleState,
}

pub type ModuleInfoMap = IndexMap<ModuleId, ModuleInfo>;

#[derive(Debug, Clone)]
struct DraftSourceCaps {
    start: Option<Uuid>,
    end: Option<Uuid>,
    body_type: Option<kittycad_modeling_cmds::shared::BodyType>,
    surfaces: Vec<ExtrudeSurface>,
    tags: Vec<TagIdentifier>,
}

#[derive(Debug, Clone)]
pub(super) struct GlobalState {
    /// The deepest machine-executor call depth reached by executions sharing
    /// this state: the root module, its callbacks, and module bodies executed
    /// inline on it. Imported modules pre-executed in parallel run on cloned
    /// state whose counter is dropped, so their depths are not aggregated
    /// here. Used to survey real-world depth against the runaway guard's
    /// limit; see `machine::DEFAULT_MACHINE_CALL_DEPTH_LIMIT`.
    pub(crate) machine_depth_high_water: usize,
    /// Map from source file absolute path to module ID.
    pub path_to_source_id: IndexMap<ModulePath, ModuleId>,
    /// Map from module ID to source file.
    pub id_to_source: IndexMap<ModuleId, ModuleSource>,
    /// Map from module ID to module info.
    pub module_infos: ModuleInfoMap,
    /// `never` type uses in local imports, retained until their versions are validated.
    pub never_type_ranges: IndexMap<ModuleId, Vec<SourceRange>>,
    /// Module loader.
    pub mod_loader: ModuleLoader,
    /// Errors and warnings.
    pub issues: Vec<CompilationIssue>,
    /// If set, use this version only when deciding whether to emit
    /// `deprecated_since` warnings. Runtime behavior still uses the version
    /// declared by the KCL program.
    pub deprecation_version_override: Option<String>,
    /// The entry-point (root) module's declared kclVersion, or `None` when it
    /// declares none. When this is KCL 3.0 or later, this single version
    /// governs version-conditional runtime behavior for the whole execution --
    /// every module and every function body. Otherwise (1.0, 2.0, or
    /// undeclared) the legacy per-module lookup and its caller-version quirk
    /// apply, see [`ExecState::legacy_caller_kcl_version`], and no imported
    /// file may declare KCL 3.0 or later, see
    /// [`ExecState::check_imported_module_kcl_version`]. Assigned
    /// unconditionally at the start of every execution.
    pub entry_point_kcl_version: Option<KclVersion>,
    /// Global artifacts that represent the entire program.
    pub artifacts: ArtifactState,
    /// Resolved views from successful execution.
    pub(super) named_views: Option<ResolvedViewBatch>,
    /// Artifacts for only the root module.
    pub root_module_artifacts: ModuleArtifactState,
    /// Transforms GD&T annotations follow after they are created.
    pub(super) gdt_transforms: GdtTransforms,
    /// The segments that were edited that triggered this execution.
    pub segment_ids_edited: AhashIndexSet<ObjectId>,
    /// Segment-body drag anchors that temporarily pull a point on a segment toward the cursor.
    pub drag_anchors: Vec<SegmentDragAnchor>,
    pub(super) preview_sketch: Option<ObjectId>,
    pub(super) prepared_sketch_input: Option<super::sketch_solve::SketchSolveInput>,
    /// True if this execution is sketch mode execution, executing a single
    /// sketch block. Unlike [`ModuleState::sketch_mode`], this is constant for
    /// the entire execution, including while executing the body of the sketch
    /// block being edited.
    pub sketch_mode: bool,
    pub edited_argument_ranges: Vec<(usize, usize)>,
    pub unique_call_start: Option<usize>,
    pub unique_call_count: usize,
    /// The mock had to guess a geometry query. Do not publish this replay as editor memory.
    pub estimated_geometry: bool,
    /// Face IDs removed while validating a draft, including uses through older solid bindings.
    pub(crate) draft_removed_faces: AHashSet<(Uuid, Uuid)>,
    pub(crate) draft_uncertain_region_paths: AHashSet<Uuid>,
    /// Simple cylinder extrusions whose curved face is known in a draft without engine inspection.
    draft_known_cylinders: AHashSet<Uuid>,
    /// Missing swept edges keyed by the sketch that owns each path. Mock clones can share path IDs.
    pub(crate) draft_missing_swept_paths: AHashSet<(Uuid, Uuid)>,
    /// Mock transforms leave sketch path coordinates unchanged.
    draft_transformed_sketches: AHashSet<Uuid>,
    /// Caps before a draft deletion, keyed by source topology for useOriginal copies.
    draft_source_caps: AHashMap<Uuid, DraftSourceCaps>,
    /// Mock sketch and solid copies retain their source child IDs until the engine remaps them.
    draft_mock_copies: AHashSet<Uuid>,
    /// Imports may execute in a different order. Calls within each module must agree.
    pub boolean_results: AHashMap<ModuleId, VecDeque<BooleanResult>>,
    /// Only editor replay may defer edge resolution to the uploaded project.
    pub replay_edges: Option<Box<super::remote::edges::ReplayEdges>>,
    /// True when the engine being used for execution is CPU only with no graphical environment
    pub geometry_only: bool,
    /// Std's exported declarations skipped as not yet added. Set once by
    /// `eval_prelude`, since root environments reach the prelude without an
    /// import statement; the mock memory cache carries it like `module_infos`.
    pub std_not_yet_added: IndexMap<String, NotYetAdded>,
    /// Test-only: explain missing names for user declarations too, so tests
    /// can cover the hint path while std declares nothing gated.
    #[cfg(test)]
    pub(crate) hint_all_not_yet_added: bool,
}

/// A declaration skipped because the program's KCL version predates its
/// `added_in`, kept so a failed lookup of the name can explain why. Records
/// flow like names: module scope, the module's outcome if exported, glob imports.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NotYetAdded {
    /// The KCL version the declaration is available from.
    pub added_in: annotations::VersionConstraint,
    /// Whether the declaration belongs to std. Only std declarations get the hint.
    pub is_std: bool,
}

/// A record in a module's scope and whether the module exports it, by its own
/// `export` or an `export import *`. Only exported records leave in the outcome.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ScopedNotYetAdded {
    pub item: NotYetAdded,
    pub exported: bool,
}

pub(super) fn collect_execution_issues(
    mut issues: Vec<CompilationIssue>,
    named_views: Option<&ResolvedViewBatch>,
) -> Vec<CompilationIssue> {
    if let Some(views) = named_views {
        issues.extend(
            views
                .failures()
                .iter()
                .map(|failure| CompilationIssue::err(failure.source_range, failure.message.clone())),
        );
    }
    issues
}

impl GlobalState {
    pub(crate) fn operations_by_module(&self) -> OperationsByModule {
        let mut operations = OperationsByModule::default();
        operations.insert(ModuleId::default(), self.root_module_artifacts.operations.clone());

        for (module_id, module_info) in &self.module_infos {
            match &module_info.repr {
                ModuleRepr::Root => {}
                ModuleRepr::Kcl(_, Some(outcome)) => {
                    operations.insert(*module_id, outcome.artifacts.operations.clone());
                }
                ModuleRepr::Foreign(_, Some((_, artifacts))) => {
                    operations.insert(*module_id, artifacts.operations.clone());
                }
                ModuleRepr::Kcl(_, None) | ModuleRepr::Foreign(_, None) | ModuleRepr::Dummy => {}
            }
        }

        operations
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum ConstraintKey {
    LineCircle([usize; 10]),
    CircleCircle([usize; 12]),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TangencyMode {
    LineCircle(ezpz::LineSide),
    CircleCircle(ezpz::CircleSide),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ConstraintState {
    Tangency(TangencyMode),
}

#[derive(Debug, Clone, Default)]
pub(super) struct ArtifactState {
    /// Internal map of UUIDs to exec artifacts.  This needs to persist across
    /// executions to allow the graph building to refer to cached artifacts.
    pub artifacts: IndexMap<ArtifactId, Artifact>,
    /// Output artifact graph.
    pub graph: ArtifactGraph,
}

/// Which stdlib edge function produced this refactor metadata (for lint/code mod).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum EdgeRefactorStdlibFn {
    GetOppositeEdge,
    GetNextAdjacentEdge,
    GetPreviousAdjacentEdge,
    GetCommonEdge,
    EdgeId,
    DirectEdgeTag,
}

/// Metadata collected when a deprecated edge stdlib function runs, for refactor-to-edgeRefs lint/code mod.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct EdgeRefactorMeta {
    pub edge_id: Uuid,
    pub face_ids: [Uuid; 2],
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub end_face_ids: Vec<Uuid>,
    pub source_range: SourceRange,
    pub stdlib_fn: EdgeRefactorStdlibFn,
}

/// Metadata for a deprecated edge stdlib function whose edge ID was resolved,
/// but whose adjacent face IDs could not be recorded at the helper callsite.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PendingEdgeRefactorMeta {
    pub edge_id: Uuid,
    pub source_range: SourceRange,
    pub stdlib_fn: EdgeRefactorStdlibFn,
}

/// One tag entry in a fillet/chamfer call that used `tags` directly (for refactor to edgeRefs).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct DirectTagFilletTagEntry {
    pub tag_identifier: String,
    pub edge_id: Uuid,
    pub face_ids: [Uuid; 2],
}

/// Metadata for one fillet/chamfer call that used `tags` directly (no stdlib call).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct DirectTagFilletMeta {
    pub call_source_range: SourceRange,
    pub tags: Vec<DirectTagFilletTagEntry>,
}

/// Information needed to rewrite one legacy `angle` call while preserving its
/// currently solved directed-angle branch.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct LegacyAngleRefactorMeta {
    pub source_range: SourceRange,
    pub sector: u8,
    pub inverse: bool,
}

/// Unified metadata stream for Z0006 and future execution-backed refactors.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "kind", content = "data", rename_all = "camelCase")]
pub enum RefactorMetadata {
    EdgeRefactor(Box<EdgeRefactorMeta>),
    DirectTagFillet(DirectTagFilletMeta),
    LegacyAngle(LegacyAngleRefactorMeta),
}

#[derive(Debug, Clone)]
pub(crate) struct PendingLegacyAngleRefactorMeta {
    pub source_range: SourceRange,
    pub lines: [ConstrainableLine2d; 2],
    pub desired_angle_radians: f64,
}

/// Artifact state for a single module.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct ModuleArtifactState {
    /// Internal map of UUIDs to exec artifacts.
    pub artifacts: IndexMap<ArtifactId, Artifact>,
    /// Outgoing engine commands that have not yet been processed and integrated
    /// into the artifact graph.
    #[serde(skip)]
    pub unprocessed_commands: Vec<ArtifactCommand>,
    #[serde(skip)]
    pub(crate) unprocessed_boolean_results: Vec<BooleanResult>,
    /// Outgoing engine commands.
    pub commands: Vec<ArtifactCommand>,
    /// Incoming engine commands.
    #[cfg(feature = "snapshot-engine-responses")]
    pub responses: IndexMap<Uuid, kittycad_modeling_cmds::websocket::WebSocketResponse>,
    /// Operations that have been performed in execution order, for display in
    /// the Feature Tree.
    pub operations: Vec<Operation>,
    /// [`ObjectId`] generator.
    pub object_id_generator: IncIdGenerator<usize>,
    /// Objects in the scene, created from execution.
    pub scene_objects: Vec<Object>,
    /// Map from source range to object ID for lookup of objects by their source
    /// range.
    pub source_range_to_object: BTreeMap<SourceRange, ObjectId>,
    /// Map from artifact ID to object ID in the scene.
    pub artifact_id_to_scene_object: IndexMap<ArtifactId, ObjectId>,
    /// Solutions for sketch variables.
    pub var_solutions: Vec<(SourceRange, Option<NodePath>, Number)>,
    /// Metadata collected during execution for refactor lint/code-mod paths (Z0006 and future).
    pub refactor_metadata: Vec<RefactorMetadata>,
    /// Deprecated edge helper callsites that may be completed by a downstream
    /// operation that knows the target solid.
    #[serde(skip)]
    pub(crate) pending_edge_refactor_metadata: Vec<PendingEdgeRefactorMeta>,
    /// The solid each extruded sketch edge became part of, for GD&T annotations
    /// on an edge tag saved before extrusion.
    #[serde(skip)]
    pub(crate) gdt_edge_owners: GdtEdgeOwners,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(super) enum EngineRestriction {
    #[default]
    None,
    Stdlib,
    Block(BlockLanguage),
}

#[derive(Debug, Clone)]
pub(super) struct ModuleState {
    /// The id of this module.
    pub module_id: ModuleId,
    /// The id generator for this module.
    pub id_generator: IdGenerator,
    pub stack: Stack,
    /// The size of the call stack. This is used to prevent stack overflows with
    /// recursive function calls. In general, this doesn't match `stack`'s size
    /// since it's conservative in reclaiming frames between executions.
    pub(super) call_stack_size: usize,
    /// Live call depth of the machine executor within this module, for its
    /// runaway-recursion guard. The machine's analog of `call_stack_size`.
    pub(crate) machine_call_depth: usize,
    /// Count machine roots separately for each module, including lazy imports.
    #[cfg(test)]
    pub(super) machine_roots_started: usize,
    /// The current value of the pipe operator returned from the previous
    /// expression.  If we're not currently in a pipeline, this will be None.
    pub pipe_value: Option<KclValue>,
    /// The closest variable declaration being executed in any parent node in the AST.
    /// This is used to provide better error messages, e.g. noticing when the user is trying
    /// to use the variable `length` inside the RHS of its own definition, like `length = tan(length)`.
    pub being_declared: Option<String>,
    /// Present if we're currently executing inside a sketch block.
    pub sketch_block: Option<SketchBlockState>,
    /// Keep outer restrictions active when different block languages nest.
    pub active_blocks: Vec<BlockLanguage>,
    /// Tracks if KCL being executed is currently inside a stdlib function or not.
    /// This matters because e.g. we shouldn't emit artifacts from declarations declared inside a stdlib function.
    pub inside_stdlib: bool,
    /// The source range where we entered the standard library.
    pub stdlib_entry_source_range: Option<SourceRange>,
    /// Identifiers that have been exported from the current module.
    pub module_exports: Vec<String>,
    /// Not-yet-added records in scope here: this module's own plus those from
    /// glob imports. Only the exported ones travel in the module's outcome.
    pub not_yet_added: IndexMap<String, ScopedNotYetAdded>,
    /// Settings specified from annotations.
    pub settings: MetaSettings,
    /// True if executing in sketch mode. Only a single sketch block will be
    /// executed. All other code is ignored.
    pub sketch_mode: bool,
    /// True to do more costly analysis of whether the sketch block segments are
    /// under-constrained. The only time we disable this is when a user is
    /// dragging segments.
    pub freedom_analysis: bool,
    pub(super) explicit_length_units: bool,
    pub(super) path: ModulePath,
    /// Artifacts for only this module.
    pub artifacts: ModuleArtifactState,
    /// Sticky per-constraint state persisted across sketch-mode mock solves.
    /// Maps from sketch block ID to a map for that sketch.
    /// Then the inner map is per constraint (in that sketch block) to its state.
    pub constraint_state: IndexMap<ObjectId, IndexMap<ConstraintKey, ConstraintState>>,

    pub(super) allowed_warnings: Vec<&'static str>,
    pub(super) denied_warnings: Vec<&'static str>,

    /// Map from consumed solid values to information about the operation that
    /// consumed them. Populated by operations that destroy their inputs so that
    /// subsequent attempts to use a consumed solid produce a clear KCL-level
    /// error rather than a cryptic engine error.
    pub(super) consumed_solids: AHashMap<ConsumedSolidKey, ConsumedSolidInfo>,
    /// Defensive map from consumed engine UUID to consumption info.
    /// Rust code may create a `Solid` with a consumed `engine_id` and a
    /// different `instance_id` that was not recorded in `consumed_solids`. When
    /// the exact key lookup misses, this map lets us reject that solid by
    /// `engine_id`, unless the key is a recorded operation output.
    pub(super) consumed_solid_ids: AHashMap<Uuid, ConsumedSolidInfo>,
    /// Region engine UUIDs consumed by successful modeling operations. Regions
    /// use the KCL `Sketch` representation, so this state keeps stale Region
    /// values from reaching an engine object that has become something else.
    pub(super) consumed_regions: AHashMap<Uuid, ConsumedRegionInfo>,
}

/// Information about the operation that consumed a Region.
#[derive(Debug, Clone, Copy)]
pub(crate) struct ConsumedRegionInfo {
    operation: ConsumedRegionOperation,
}

impl ConsumedRegionInfo {
    pub(crate) fn new(operation: ConsumedRegionOperation) -> Self {
        Self { operation }
    }

    pub(crate) fn operation(self) -> ConsumedRegionOperation {
        self.operation
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ConsumedRegionOperation {
    Extrude,
    Revolve,
    Sweep,
    Delete,
}

impl std::fmt::Display for ConsumedRegionOperation {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Extrude => f.write_str("extrude"),
            Self::Revolve => f.write_str("revolve"),
            Self::Sweep => f.write_str("sweep"),
            Self::Delete => f.write_str("delete"),
        }
    }
}

/// Internal identity for one runtime KCL solid value.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct ConsumedSolidKey {
    /// The engine body UUID.
    engine_id: Uuid,
    /// Distinguishes this KCL runtime instance from other values that may reuse
    /// the same engine body UUID.
    instance_id: Uuid,
}

impl ConsumedSolidKey {
    pub(crate) fn new(engine_id: Uuid, instance_id: Uuid) -> Self {
        Self { engine_id, instance_id }
    }

    pub(crate) fn engine_id(&self) -> Uuid {
        self.engine_id
    }

    pub(crate) fn instance_id(&self) -> Uuid {
        self.instance_id
    }
}

/// Information about a solid value that was consumed by an operation.
/// Stored in `ModuleState.consumed_solids` so subsequent attempts to use the
/// solid produce a clear error pointing at the operation that consumed it.
#[derive(Debug, Clone)]
pub(crate) struct ConsumedSolidInfo {
    /// The operation that consumed the solid.
    operation: ConsumedSolidOperation,
    /// First returned solid value, used only for replacement suggestions in
    /// error messages. When present, this key is also included in
    /// `returned_solid_keys`.
    suggested_replacement_key: Option<ConsumedSolidKey>,
    /// All solid values returned by that operation. This is used as the
    /// allow-list for returned solids that reuse a consumed engine UUID.
    returned_solid_keys: Vec<ConsumedSolidKey>,
}

impl ConsumedSolidInfo {
    pub(crate) fn new(operation: ConsumedSolidOperation, returned_solid_keys: Vec<ConsumedSolidKey>) -> Self {
        Self {
            operation,
            suggested_replacement_key: returned_solid_keys.first().copied(),
            returned_solid_keys,
        }
    }

    pub(crate) fn operation(&self) -> ConsumedSolidOperation {
        self.operation
    }

    pub(crate) fn suggested_replacement_key(&self) -> Option<ConsumedSolidKey> {
        self.suggested_replacement_key
    }

    pub(crate) fn should_report_reused_engine_id_as_consumed(&self, key: ConsumedSolidKey) -> bool {
        !self.returned_solid_keys.contains(&key)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ConsumedSolidOperation {
    Part,
    Union,
    Intersect,
    Subtract,
    Split,
    JoinSurfaces,
}

impl ConsumedSolidOperation {
    pub(crate) fn indefinite_article(self) -> &'static str {
        match self {
            Self::Intersect => "an",
            Self::Part | Self::Union | Self::Subtract | Self::Split | Self::JoinSurfaces => "a",
        }
    }
}

impl std::fmt::Display for ConsumedSolidOperation {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Part => f.write_str("part"),
            Self::Union => f.write_str("union"),
            Self::Intersect => f.write_str("intersect"),
            Self::Subtract => f.write_str("subtract"),
            Self::Split => f.write_str("split"),
            Self::JoinSurfaces => f.write_str("joinSurfaces"),
        }
    }
}

#[derive(Debug, Clone, Default)]
pub(crate) struct SketchBlockState {
    pub sketch_vars: Vec<KclValue>,
    pub sketch_id: Option<ObjectId>,
    pub sketch_constraints: Vec<ObjectId>,
    pub solver_constraints: Vec<ezpz::Constraint>,
    pub solver_optional_constraints: Vec<ezpz::Constraint>,
    pub temporary_drag_variables: Vec<ezpz::Id>,
    pub needed_by_engine: Vec<UnsolvedSegment>,
    pub segment_tags: IndexMap<ObjectId, TagNode>,
    pub pending_legacy_angle_refactor_metadata: Vec<PendingLegacyAngleRefactorMeta>,
}

impl ExecState {
    /// Returns calculated views from the latest successful actual execution.
    pub fn named_views(&self) -> Option<&ResolvedViewBatch> {
        self.global.named_views.as_ref()
    }

    pub(super) fn resolve_named_views(&mut self) {
        self.global.named_views = Some(crate::named_views::resolve_all(
            &self.global.artifacts.graph,
            &self.global.operations_by_module().map,
            &self.global.filenames(),
        ));
    }

    pub fn new(exec_context: &super::ExecutorContext) -> Self {
        ExecState {
            execution_callbacks: exec_context.execution_callbacks.clone(),
            global: GlobalState::new(&exec_context.settings, Default::default()),
            mod_local: ModuleState::new(ModulePath::Main, ProgramMemory::new(), Default::default(), false, true),
        }
    }

    #[cfg(test)]
    pub(crate) fn new_with_memory_backend(exec_context: &super::ExecutorContext, backend: MemoryBackendKind) -> Self {
        ExecState {
            execution_callbacks: exec_context.execution_callbacks.clone(),
            global: GlobalState::new(&exec_context.settings, Default::default()),
            mod_local: ModuleState::new(
                ModulePath::Main,
                ProgramMemory::new_with_backend(backend),
                Default::default(),
                false,
                true,
            ),
        }
    }

    pub(crate) fn mark_estimated_geometry(&mut self) {
        self.global.estimated_geometry = true;
    }

    pub(crate) fn is_validating_draft(&self) -> bool {
        self.global.unique_call_start.is_some()
    }

    pub(crate) fn mark_unverified_geometry(&mut self) {
        // A draft must not trust a guessed mock geometry result. Ordinary engine
        // replays verify the actual result and keep their cache path.
        if self.is_validating_draft() {
            self.mark_estimated_geometry();
        }
    }

    pub(crate) fn mark_draft_mock_copy(&mut self, solid_id: Uuid) {
        if self.is_validating_draft() {
            self.global.draft_mock_copies.insert(solid_id);
        }
    }

    pub(crate) fn draft_mock_copy_has_foreign_tag(&self, solid: &Solid, geometry: &Geometry) -> bool {
        if !self.is_validating_draft() {
            return false;
        }
        let owner_id = geometry.id();
        if !self.global.draft_mock_copies.contains(&solid.id)
            && !solid
                .sketch_id()
                .is_some_and(|id| self.global.draft_mock_copies.contains(&id))
            && !self.global.draft_mock_copies.contains(&owner_id)
        {
            return false;
        }
        match geometry {
            Geometry::Sketch(sketch) => solid.sketch_id() != Some(sketch.id),
            Geometry::Solid(owner) => owner.id != solid.id,
        }
    }

    pub(crate) fn apply_draft_removed_caps(&self, solid: &mut Solid) {
        self.apply_draft_removed_caps_from(solid, solid.id);
    }

    pub(crate) fn apply_draft_removed_caps_from(&self, solid: &mut Solid, source_id: Uuid) {
        if !self.is_validating_draft() {
            return;
        }
        let removed = &self.global.draft_removed_faces;
        let mut changed = false;
        if solid.start_cap_id.is_some_and(|id| removed.contains(&(source_id, id))) {
            solid.start_cap_id = None;
            changed = true;
        }
        if solid.end_cap_id.is_some_and(|id| removed.contains(&(source_id, id))) {
            solid.end_cap_id = None;
            changed = true;
        }
        if changed {
            solid.best_guess_body_type = Some(kittycad_modeling_cmds::shared::BodyType::Surface);
        }
    }

    pub(crate) fn record_draft_source_caps(&mut self, solid: &Solid) {
        if self.is_validating_draft() {
            self.global
                .draft_source_caps
                .entry(solid.topology_id())
                .or_insert_with(|| {
                    let cap_ids = [solid.start_cap_id, solid.end_cap_id];
                    let surfaces = solid
                        .value
                        .iter()
                        .filter(|surface| cap_ids.contains(&Some(surface.face_id())))
                        .cloned()
                        .collect::<Vec<_>>();
                    let tag_names = surfaces
                        .iter()
                        .filter_map(|surface| surface.get_tag().map(|tag| tag.name.clone()))
                        .collect::<Vec<_>>();
                    let tags = solid
                        .faces
                        .values()
                        .filter(|tag| tag_names.contains(&tag.value))
                        .cloned()
                        .collect();
                    DraftSourceCaps {
                        start: solid.start_cap_id,
                        end: solid.end_cap_id,
                        body_type: solid.best_guess_body_type,
                        surfaces,
                        tags,
                    }
                });
        }
    }

    pub(crate) fn apply_draft_source_caps(&self, solid: &mut Solid, source_id: Uuid) {
        if let Some(caps) = self.global.draft_source_caps.get(&source_id) {
            solid.start_cap_id = caps.start;
            solid.end_cap_id = caps.end;
            solid.best_guess_body_type = caps.body_type;
            for surface in &caps.surfaces {
                if !solid.value.iter().any(|value| value.face_id() == surface.face_id()) {
                    solid.value.push(surface.clone());
                }
            }
            for tag in &caps.tags {
                solid.faces.insert(tag.value.clone(), tag.clone());
            }
        }
        self.apply_draft_removed_caps_from(solid, source_id);
    }

    pub(crate) fn draft_face_was_removed(&self, solid_id: Uuid, face_id: Uuid) -> bool {
        self.is_validating_draft() && self.global.draft_removed_faces.contains(&(solid_id, face_id))
    }

    pub(crate) fn draft_region_path_is_uncertain(&self, path_id: Uuid) -> bool {
        self.is_validating_draft() && self.global.draft_uncertain_region_paths.contains(&path_id)
    }

    pub(crate) fn mark_draft_region_path_uncertain(&mut self, path_id: Uuid) {
        if self.is_validating_draft() {
            self.global.draft_uncertain_region_paths.insert(path_id);
        }
    }

    pub(crate) fn mark_draft_known_cylinder(&mut self, solid_id: Uuid) {
        if self.is_validating_draft() {
            self.global.draft_known_cylinders.insert(solid_id);
        }
    }

    pub(crate) fn draft_known_cylinder(&self, solid_id: Uuid) -> bool {
        self.is_validating_draft() && self.global.draft_known_cylinders.contains(&solid_id)
    }

    pub(crate) fn invalidate_draft_known_cylinder(&mut self, solid_id: Uuid) {
        self.global.draft_known_cylinders.remove(&solid_id);
    }

    pub(crate) fn draft_swept_path_is_missing(&self, geometry: &Geometry, path_id: Uuid) -> bool {
        if !self.is_validating_draft() {
            return false;
        }
        let sketch_id = match geometry {
            Geometry::Sketch(sketch) => Some(sketch.id),
            Geometry::Solid(solid) => solid.sketch_id(),
        };
        sketch_id.is_some_and(|id| self.global.draft_missing_swept_paths.contains(&(id, path_id)))
    }

    pub(crate) fn mark_draft_swept_path_missing(&mut self, sketch_id: Uuid, path_id: Uuid) {
        if self.is_validating_draft() {
            self.global.draft_missing_swept_paths.insert((sketch_id, path_id));
        }
    }

    pub(crate) fn mark_draft_solid_missing_paths(&mut self, solid: &Solid) {
        if let Some(sketch_id) = solid.sketch_id() {
            for path_id in &solid.draft_missing_edges {
                self.mark_draft_swept_path_missing(sketch_id, *path_id);
            }
        }
    }

    pub(crate) fn draft_sketch_was_transformed(&self, sketch_id: Uuid) -> bool {
        self.is_validating_draft() && self.global.draft_transformed_sketches.contains(&sketch_id)
    }

    pub(crate) fn draft_profile_closure_unverified(&self, sketch: &Sketch) -> bool {
        matches!(sketch.is_closed, ProfileClosed::Maybe) && self.draft_sketch_was_transformed(sketch.id)
    }

    pub(crate) fn mark_draft_sketch_transformed(&mut self, sketch_id: Uuid) {
        if self.is_validating_draft() {
            self.global.draft_transformed_sketches.insert(sketch_id);
        }
    }

    pub(crate) fn mark_draft_face_removed(&mut self, solid_id: Uuid, face_id: Uuid) {
        if self.is_validating_draft() {
            self.global.draft_removed_faces.insert((solid_id, face_id));
        }
    }

    pub(crate) fn draft_removed_faces_for(&self, source_id: Uuid) -> Vec<Uuid> {
        if !self.is_validating_draft() {
            return Vec::new();
        }
        self.global
            .draft_removed_faces
            .iter()
            .filter_map(|(solid_id, face_id)| (*solid_id == source_id).then_some(*face_id))
            .collect()
    }

    pub(crate) fn copy_draft_removed_faces(&mut self, removed_face_ids: &[Uuid], copy_id: Uuid) {
        self.global
            .draft_removed_faces
            .extend(removed_face_ids.iter().map(|face_id| (copy_id, *face_id)));
    }

    pub(crate) fn take_boolean_result(
        &mut self,
        range: SourceRange,
        operation: CompositeSolidSubType,
    ) -> Option<BooleanResult> {
        let result = self
            .global
            .boolean_results
            .get_mut(&self.mod_local.module_id)
            .and_then(VecDeque::pop_front)
            .filter(|call| call.source_range == range && call.operation == operation);
        if result.is_none() {
            self.mark_estimated_geometry();
        }
        result
    }

    pub fn new_mock(exec_context: &super::ExecutorContext, mock_config: &MockConfig) -> Self {
        let segment_ids_edited = mock_config.segment_ids_edited.clone();
        let mut global = GlobalState::new(&exec_context.settings, segment_ids_edited);
        global.drag_anchors = mock_config.drag_anchors.clone();
        global.sketch_mode = mock_config.sketch_block_id.is_some();
        global.edited_argument_ranges = mock_config.edited_argument_ranges.clone();
        global.unique_call_start = mock_config.unique_call_start;
        ExecState {
            execution_callbacks: exec_context.execution_callbacks.clone(),
            global,
            mod_local: ModuleState::new(
                ModulePath::Main,
                ProgramMemory::new(),
                Default::default(),
                mock_config.sketch_block_id.is_some(),
                mock_config.freedom_analysis,
            ),
        }
    }

    #[cfg(test)]
    pub(crate) fn new_mock_with_memory_backend(
        exec_context: &super::ExecutorContext,
        mock_config: &MockConfig,
        backend: MemoryBackendKind,
    ) -> Self {
        let segment_ids_edited = mock_config.segment_ids_edited.clone();
        let mut global = GlobalState::new(&exec_context.settings, segment_ids_edited);
        global.drag_anchors = mock_config.drag_anchors.clone();
        global.sketch_mode = mock_config.sketch_block_id.is_some();
        global.edited_argument_ranges = mock_config.edited_argument_ranges.clone();
        global.unique_call_start = mock_config.unique_call_start;
        ExecState {
            execution_callbacks: exec_context.execution_callbacks.clone(),
            global,
            mod_local: ModuleState::new(
                ModulePath::Main,
                ProgramMemory::new_with_backend(backend),
                Default::default(),
                mock_config.sketch_block_id.is_some(),
                mock_config.freedom_analysis,
            ),
        }
    }

    pub(super) fn reset(&mut self, exec_context: &super::ExecutorContext) {
        let global = GlobalState::new(&exec_context.settings, Default::default());

        *self = ExecState {
            execution_callbacks: exec_context.execution_callbacks.clone(),
            global,
            mod_local: ModuleState::new(
                self.mod_local.path.clone(),
                ProgramMemory::new(),
                Default::default(),
                false,
                true,
            ),
        };
    }

    /// Log a non-fatal error.
    pub fn err(&mut self, e: CompilationIssue) {
        self.global.issues.push(e);
    }

    /// Log a warning.
    pub fn warn(&mut self, mut e: CompilationIssue, name: &'static str) {
        debug_assert!(annotations::WARN_VALUES.contains(&name));

        if self.mod_local.allowed_warnings.contains(&name) {
            return;
        }

        if self.mod_local.denied_warnings.contains(&name) {
            e.severity = Severity::Error;
        } else {
            e.severity = Severity::Warning;
        }

        self.global.issues.push(e);
    }

    pub fn warn_experimental(&mut self, feature_name: &str, source_range: SourceRange) -> Result<(), KclError> {
        let module_id = source_range.module_id();
        let lexical_policy = self.entry_point_version_at_least(KclVersion::V4Preview);
        let level = if lexical_policy && module_id != self.mod_local.module_id {
            let Some(ModuleRepr::Kcl(program, _)) = self.global.module_infos.get(&module_id).map(|info| &info.repr)
            else {
                return Err(KclError::new_internal(KclErrorDetails::new(
                    "Missing source module for experimental feature".to_owned(),
                    vec![source_range],
                )));
            };
            program.meta_settings()?.unwrap_or_default().experimental_features
        } else {
            self.mod_local.settings.experimental_features
        };
        let Some(severity) = level.severity() else {
            return Ok(());
        };
        let error = CompilationIssue {
            source_range,
            message: format!("Use of {feature_name} is experimental and may change or be removed."),
            suggestion: None,
            severity,
            tag: crate::errors::Tag::None,
        };

        self.global.issues.push(error);
        Ok(())
    }

    pub fn clear_units_warnings(&mut self, source_range: &SourceRange) {
        self.global.issues = std::mem::take(&mut self.global.issues)
            .into_iter()
            .filter(|e| {
                e.severity != Severity::Warning
                    || !source_range.contains_range(&e.source_range)
                    || e.tag != crate::errors::Tag::UnknownNumericUnits
            })
            .collect();
    }

    pub fn issues(&self) -> &[CompilationIssue] {
        &self.global.issues
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) fn error_from_issue(&self, issue: &CompilationIssue) -> KclErrorWithOutputs {
        let mut error = KclErrorWithOutputs::no_outputs(KclError::new_semantic(issue.clone().into()));
        let module_id = issue.source_range.module_id();
        // The diagnostic renderer receives the entry point's text separately.
        if !module_id.is_top_level()
            && let Some(source) = self.global.get_source(module_id)
        {
            error.source_files.insert(module_id, source.clone());
        }
        error
    }

    pub(crate) fn deprecation_version(&self) -> &str {
        self.global
            .deprecation_version_override
            .as_deref()
            .unwrap_or(self.mod_local.settings.kcl_version.as_str())
    }

    /// The entry point's declared KCL version, or the default. `added_in`
    /// gating uses this rather than [`Self::kcl_version`] because std modules
    /// declare no version of their own.
    pub(crate) fn entry_point_kcl_version(&self) -> KclVersion {
        self.global.entry_point_kcl_version.unwrap_or_default()
    }

    /// Record that `key` was skipped in the current module because the
    /// program's KCL version predates `added_in`.
    pub(crate) fn record_not_yet_added(
        &mut self,
        key: String,
        added_in: annotations::VersionConstraint,
        exported: bool,
    ) {
        let item = NotYetAdded {
            added_in,
            is_std: matches!(self.mod_local.path, ModulePath::Std { .. }),
        };
        self.mod_local
            .not_yet_added
            .insert(key, ScopedNotYetAdded { item, exported });
    }

    /// Bring a glob-imported module's exported records into this scope, as
    /// `import *` does for names. Records already here are left alone.
    pub(crate) fn import_not_yet_added(&mut self, records: &IndexMap<String, NotYetAdded>, exported: bool) {
        for (key, item) in records {
            self.mod_local
                .not_yet_added
                .entry(key.clone())
                .or_insert_with(|| ScopedNotYetAdded {
                    item: item.clone(),
                    exported,
                });
        }
    }

    /// The record for `key` in this module's scope, then in std's.
    pub(crate) fn not_yet_added_in_scope(&self, key: &str) -> Option<&NotYetAdded> {
        self.mod_local
            .not_yet_added
            .get(key)
            .map(|scoped| &scoped.item)
            .or_else(|| self.global.std_not_yet_added.get(key))
    }

    /// Append the version help to `err` if one of `keys` is a std declaration
    /// skipped in the current scope, mirroring the not-yet-added parameter
    /// message.
    pub(crate) fn with_not_yet_added_hint(&self, keys: &[&str], err: KclError) -> KclError {
        match keys.iter().find_map(|key| self.not_yet_added_in_scope(key)) {
            Some(item) if self.hints_for(item) => self.not_yet_added_hint(item, err),
            _ => err,
        }
    }

    /// Like [`Self::with_not_yet_added_hint`], but consulting another module's
    /// exported `records`.
    pub(crate) fn with_not_yet_added_hint_from(
        &self,
        records: &IndexMap<String, NotYetAdded>,
        keys: &[&str],
        err: KclError,
    ) -> KclError {
        match keys.iter().find_map(|key| records.get(*key)) {
            Some(item) if self.hints_for(item) => self.not_yet_added_hint(item, err),
            _ => err,
        }
    }

    /// Whether a failed lookup should mention `item`. Only std declarations
    /// qualify, so a mismatch with the library is explained while user code
    /// keeps the plain message; hints for user code would also have to follow
    /// lexical scope, which these records do not.
    fn hints_for(&self, item: &NotYetAdded) -> bool {
        #[cfg(test)]
        if self.global.hint_all_not_yet_added {
            return true;
        }
        item.is_std
    }

    fn not_yet_added_hint(&self, item: &NotYetAdded, mut err: KclError) -> KclError {
        let details = err.details_mut();
        details.message = format!(
            "{}; it was added in KCL {}, but this program uses KCL {}",
            details.message,
            item.added_in,
            self.entry_point_kcl_version().as_str()
        );
        err
    }

    #[cfg(test)]
    pub(crate) fn set_deprecation_version_override(&mut self, version: Option<&str>) {
        self.global.deprecation_version_override = version.map(str::to_owned);
    }

    #[cfg(test)]
    pub(crate) fn program_memory_for_tests(
        &self,
        main_ref: EnvironmentRef,
    ) -> Result<IndexMap<String, KclValue>, KclError> {
        self.mod_local.variables(main_ref)
    }

    /// Convert to execution outcome when running in WebAssembly.  We want to
    /// reduce the amount of data that crosses the WASM boundary as much as
    /// possible.
    pub async fn into_exec_outcome(
        self,
        main_ref: EnvironmentRef,
        ctx: &ExecutorContext,
    ) -> Result<ExecOutcome, KclError> {
        // Fields are opt-in so that we don't accidentally leak private internal
        // state when we add more to ExecState.
        let variables = self.mod_local.variables(main_ref)?;
        #[cfg(test)]
        let test_program_memory = variables.clone();
        let variables = variables
            .into_iter()
            .map(|(key, value)| (key, KclValueView::from(value)))
            .collect();
        let filenames = self.global.filenames();
        let operations = self.global.operations_by_module();
        let issues = collect_execution_issues(self.global.issues, self.global.named_views.as_ref());
        Ok(ExecOutcome {
            estimated_geometry: self.global.estimated_geometry,
            variables,
            filenames,
            engine_scene_generation: ctx.cache.engine_scene_generation().await,
            operations,
            artifact_graph: self.global.gdt_transforms.apply_to_graph(self.global.artifacts.graph),
            named_views: self.global.named_views,
            scene_objects: self.global.root_module_artifacts.scene_objects,
            source_range_to_object: self.global.root_module_artifacts.source_range_to_object,
            var_solutions: self.global.root_module_artifacts.var_solutions,
            refactor_metadata: self.global.root_module_artifacts.refactor_metadata.clone(),
            issues,
            source_files: self.global.id_to_source,
            default_planes: ctx.engine.get_default_planes().read().await.clone(),
            #[cfg(test)]
            test_program_memory,
        })
    }

    #[cfg(feature = "snapshot-engine-responses")]
    pub(crate) fn take_root_module_responses(
        &mut self,
    ) -> IndexMap<Uuid, kittycad_modeling_cmds::websocket::WebSocketResponse> {
        std::mem::take(&mut self.global.root_module_artifacts.responses)
    }

    pub(crate) fn geometry_only(&self) -> bool {
        self.global.geometry_only
    }

    pub(crate) fn stack(&self) -> &Stack {
        &self.mod_local.stack
    }

    pub(crate) fn mut_stack(&mut self) -> &mut Stack {
        &mut self.mod_local.stack
    }

    /// Increment the user-level call stack size, returning an error if it
    /// exceeds the maximum.
    pub(super) fn inc_call_stack_size(&mut self, range: SourceRange) -> Result<(), KclError> {
        // If you change this, make sure to test in WebAssembly in the app since
        // that's the limiting factor.
        const LIMIT: usize = 50;
        if self.mod_local.call_stack_size >= LIMIT {
            return Err(KclError::new_max_call_stack(KclErrorDetails::new(
                format!(
                    "Call depth limit ({LIMIT}) exceeded. This usually means a function is recursing without a base case."
                ),
                vec![range],
            )));
        }
        self.mod_local.call_stack_size += 1;
        Ok(())
    }

    /// Decrement the user-level call stack size, returning an error if it would
    /// go below zero.
    pub(super) fn dec_call_stack_size(&mut self, range: SourceRange) -> Result<(), KclError> {
        // Prevent underflow.
        if self.mod_local.call_stack_size == 0 {
            let message = "call stack size below zero".to_owned();
            debug_assert!(false, "{message}");
            return Err(KclError::new_internal(KclErrorDetails::new(message, vec![range])));
        }
        self.mod_local.call_stack_size -= 1;
        Ok(())
    }

    /// The deepest machine-executor call depth reached in this execution.
    /// The machine maintains the counter in all builds; today only the test
    /// harnesses' depth survey reads it.
    // Unused outside test builds, but kept available so release diagnostics
    // can read the counter the machine already maintains.
    #[allow(dead_code)]
    pub(crate) fn machine_depth_high_water(&self) -> usize {
        self.global.machine_depth_high_water
    }

    /// Returns true if we're executing in sketch mode for the current module.
    /// In sketch mode, we still want to execute the prelude and other stdlib
    /// modules as normal, so it can vary per module within a single overall
    /// execution.
    pub(crate) fn sketch_mode(&self) -> bool {
        self.mod_local.sketch_mode
            && match &self.mod_local.path {
                ModulePath::Main => true,
                ModulePath::Local { .. } => true,
                ModulePath::Std { .. } => false,
            }
    }

    /// Returns true if this execution is sketch mode execution, executing a
    /// single sketch block. Unlike [`Self::sketch_mode`], this doesn't vary
    /// during the execution.
    pub(crate) fn is_sketch_mode_execution(&self) -> bool {
        self.global.sketch_mode
    }

    pub fn next_object_id(&mut self) -> ObjectId {
        ObjectId(self.mod_local.artifacts.object_id_generator.next_id())
    }

    pub fn peek_object_id(&self) -> ObjectId {
        ObjectId(self.mod_local.artifacts.object_id_generator.peek_id())
    }

    pub(crate) fn constraint_state(&self, sketch_block_id: ObjectId, key: &ConstraintKey) -> Option<ConstraintState> {
        let map = self.mod_local.constraint_state.get(&sketch_block_id)?;
        map.get(key).copied()
    }

    pub(crate) fn set_constraint_state(
        &mut self,
        sketch_block_id: ObjectId,
        key: ConstraintKey,
        state: ConstraintState,
    ) {
        let map = self.mod_local.constraint_state.entry(sketch_block_id).or_default();
        map.insert(key, state);
    }

    pub fn add_scene_object(&mut self, obj: Object, source_range: SourceRange) -> ObjectId {
        let id = obj.id;
        debug_assert!(
            id.0 == self.mod_local.artifacts.scene_objects.len(),
            "Adding scene object with ID {} but next ID is {}",
            id.0,
            self.mod_local.artifacts.scene_objects.len()
        );
        let artifact_id = obj.artifact_id;
        self.mod_local.artifacts.scene_objects.push(obj);
        self.mod_local.artifacts.source_range_to_object.insert(source_range, id);
        self.mod_local
            .artifacts
            .artifact_id_to_scene_object
            .insert(artifact_id, id);
        id
    }

    /// Add a placeholder scene object. This is useful when we need to reserve
    /// an ID before we have all the information to create the full object.
    pub fn add_placeholder_scene_object(
        &mut self,
        id: ObjectId,
        source_range: SourceRange,
        node_path: Option<NodePath>,
    ) -> ObjectId {
        debug_assert!(id.0 == self.mod_local.artifacts.scene_objects.len());
        self.mod_local
            .artifacts
            .scene_objects
            .push(Object::placeholder(id, source_range, node_path));
        self.mod_local.artifacts.source_range_to_object.insert(source_range, id);
        id
    }

    /// Update a scene object. This is useful to replace a placeholder.
    pub fn set_scene_object(&mut self, object: Object) {
        let id = object.id;
        let artifact_id = object.artifact_id;
        self.mod_local.artifacts.scene_objects[id.0] = object;
        self.mod_local
            .artifacts
            .artifact_id_to_scene_object
            .insert(artifact_id, id);
    }

    pub fn scene_object_id_by_artifact_id(&self, artifact_id: ArtifactId) -> Option<ObjectId> {
        self.mod_local
            .artifacts
            .artifact_id_to_scene_object
            .get(&artifact_id)
            .cloned()
    }

    pub fn segment_ids_edited_contains(&self, object_id: &ObjectId) -> bool {
        self.global.segment_ids_edited.contains(object_id)
    }

    pub fn drag_anchor_target(&self, object_id: &ObjectId) -> Option<&kcl_api::Point2d<kcl_api::Number>> {
        self.global
            .drag_anchors
            .iter()
            .find(|anchor| &anchor.segment_id == object_id)
            .map(|anchor| &anchor.target)
    }

    pub(super) fn in_assembly(&self) -> bool {
        self.mod_local.active_blocks.contains(&BlockLanguage::Assembly)
    }

    pub(super) fn engine_restriction(&self) -> EngineRestriction {
        // The module path changes for initialization and stays with the caller
        // when it invokes a standard library function.
        if matches!(self.mod_local.path, ModulePath::Std { .. }) {
            EngineRestriction::Stdlib
        } else if let Some(&language) = self.mod_local.active_blocks.last() {
            EngineRestriction::Block(language)
        } else {
            EngineRestriction::None
        }
    }

    pub(crate) fn sketch_block_mut(&mut self) -> Option<&mut SketchBlockState> {
        self.mod_local.sketch_block.as_mut()
    }

    pub(crate) fn sketch_block(&mut self) -> Option<&SketchBlockState> {
        self.mod_local.sketch_block.as_ref()
    }

    pub fn next_uuid(&mut self) -> Uuid {
        self.mod_local.id_generator.next_uuid()
    }

    pub fn next_artifact_id(&mut self) -> ArtifactId {
        self.mod_local.id_generator.next_artifact_id()
    }

    pub fn id_generator(&mut self) -> &mut IdGenerator {
        &mut self.mod_local.id_generator
    }

    /// Record that a solid value has been consumed by a CSG boolean operation.
    pub(crate) fn mark_solid_consumed(&mut self, consumed_key: ConsumedSolidKey, info: ConsumedSolidInfo) {
        self.mod_local.consumed_solids.insert(consumed_key, info);
    }

    /// Record that an engine body UUID has been consumed by a CSG boolean
    /// operation.
    pub(crate) fn mark_solid_id_consumed(&mut self, consumed_id: Uuid, info: ConsumedSolidInfo) {
        self.mod_local.consumed_solid_ids.insert(consumed_id, info);
    }

    /// Look up whether a solid value was consumed by a previous CSG boolean
    /// operation.
    pub(crate) fn check_solid_consumed(&self, key: &ConsumedSolidKey) -> Option<&ConsumedSolidInfo> {
        self.mod_local.consumed_solids.get(key)
    }

    /// Look up whether an engine body UUID was consumed by a previous CSG
    /// boolean operation.
    pub(crate) fn check_solid_id_consumed(&self, id: &Uuid) -> Option<&ConsumedSolidInfo> {
        self.mod_local.consumed_solid_ids.get(id)
    }

    pub(crate) fn mark_region_consumed(&mut self, id: Uuid, info: ConsumedRegionInfo) {
        self.mod_local.consumed_regions.insert(id, info);
    }

    pub(crate) fn check_region_consumed(&self, id: &Uuid) -> Option<ConsumedRegionInfo> {
        self.mod_local.consumed_regions.get(id).copied()
    }

    /// Find the current variable containing a Region engine UUID. This runs
    /// only while constructing a diagnostic, so recursively searching arrays
    /// and objects is preferable to storing variable names in liveness state.
    pub(crate) fn find_var_name_for_region_id(&self, target_id: Uuid) -> Result<Option<String>, KclError> {
        fn contains_region_id(value: &KclValue, target_id: Uuid) -> bool {
            match value {
                KclValue::Sketch { value } => value.origin_sketch_id.is_some() && value.id == target_id,
                KclValue::HomArray { value, .. } | KclValue::Tuple { value, .. } => {
                    value.iter().any(|value| contains_region_id(value, target_id))
                }
                KclValue::Object { value, .. } => value.values().any(|value| contains_region_id(value, target_id)),
                _ => false,
            }
        }

        self.mod_local
            .stack
            .find_var_name_in_all_envs(|value| contains_region_id(value, target_id))
    }

    /// Follow direct replacement links until we find the latest known output.
    /// Used only on error paths so diagnostics can suggest the current solid.
    pub(crate) fn latest_consumed_output(
        &self,
        suggested_replacement_key: Option<ConsumedSolidKey>,
    ) -> Option<ConsumedSolidKey> {
        let mut latest = suggested_replacement_key?;
        let mut seen = AhashIndexSet::default();

        while seen.insert(latest) {
            let Some(next) = self
                .mod_local
                .consumed_solids
                .get(&latest)
                .and_then(|info| info.suggested_replacement_key())
            else {
                break;
            };
            latest = next;
        }

        Some(latest)
    }

    /// Search the live environment for the name of a variable holding a Solid
    /// (or an array of Solids) whose value identity matches `target_key`. Used only on
    /// error paths to recover variable names for diagnostics.
    pub(crate) fn find_var_name_for_solid_key(&self, target_key: ConsumedSolidKey) -> Result<Option<String>, KclError> {
        fn contains_solid_key(value: &KclValue, target_key: ConsumedSolidKey) -> bool {
            match value {
                KclValue::Solid { value } => {
                    value.id == target_key.engine_id() && value.value_id == target_key.instance_id()
                }
                KclValue::HomArray { value, .. } => value.iter().any(|v| contains_solid_key(v, target_key)),
                _ => false,
            }
        }
        self.mod_local
            .stack
            .find_var_name_in_all_envs(|value| contains_solid_key(value, target_key))
    }

    pub(crate) fn add_artifact(&mut self, artifact: Artifact) {
        let id = artifact.id();
        self.mod_local.artifacts.artifacts.insert(id, artifact);
    }

    /// The declaring module and display name of every named view registered so
    /// far. `view::named` needs these to reject a name that a view declared by
    /// the same module already uses.
    ///
    /// Both artifact maps are scanned, because incremental re-execution divides
    /// the views between them:
    /// - a run that clears the scene empties `global.artifacts` beforehand, so
    ///   every view it can see is one the current run registered into
    ///   `mod_local.artifacts`;
    /// - a run that only appends statements to an unchanged prefix does not
    ///   re-execute that prefix, so the views the prefix declared stay in
    ///   `global.artifacts` from the previous run while the appended
    ///   declarations register into `mod_local.artifacts`.
    ///
    /// Reading one map alone would accept a duplicate name on one of those
    /// paths and reject it on the other, which an author would see as the same
    /// file being accepted while typed and rejected after an unrelated edit.
    /// Neither path can report a view against its own earlier registration: a
    /// re-executed declaration is only reached after `global.artifacts` was
    /// cleared, and an appended declaration has no earlier registration.
    pub(crate) fn registered_named_views(&self) -> impl Iterator<Item = (ModuleId, &str)> {
        self.mod_local
            .artifacts
            .artifacts
            .values()
            .chain(self.global.artifacts.artifacts.values())
            .filter_map(|artifact| match artifact {
                Artifact::NamedView(view) => Some((view.declaring_module_id, view.name.as_str())),
                _ => None,
            })
    }

    pub(crate) fn artifact_mut(&mut self, id: ArtifactId) -> Option<&mut Artifact> {
        self.mod_local.artifacts.artifacts.get_mut(&id)
    }

    pub(crate) fn is_sketch_block_path(&self, path_id: ArtifactId) -> bool {
        self.mod_local
            .artifacts
            .artifacts
            .values()
            .chain(self.global.artifacts.artifacts.values())
            .any(|artifact| {
                matches!(artifact, Artifact::SketchBlock(sketch_block) if sketch_block.path_id == Some(path_id))
            })
    }

    pub(crate) fn push_op(&mut self, op: Operation) {
        let index = self.mod_local.artifacts.operations.len();
        self.mod_local.artifacts.operations.push(op);
        if let Some(operation) = self.mod_local.artifacts.operations.last().cloned()
            && let Some(callbacks) = &self.execution_callbacks
        {
            callbacks.on_operation(OperationCallbackArgs {
                module_id: self.mod_local.module_id,
                operation,
                index,
            });
        }
    }

    pub(crate) fn push_command(&mut self, command: ArtifactCommand) {
        self.global.gdt_transforms.record_command(&command.command);
        self.mod_local.artifacts.unprocessed_commands.push(command);
    }

    pub(crate) fn record_boolean_result(
        &mut self,
        source_range: SourceRange,
        operation: CompositeSolidSubType,
        command_id: Uuid,
        outputs: &[Solid],
    ) {
        let result = BooleanResult {
            module_id: self.mod_local.module_id,
            source_range,
            operation,
            command_id,
            output_ids: outputs.iter().map(|solid| solid.id).collect(),
        };
        self.mod_local.artifacts.unprocessed_boolean_results.push(result);
    }

    pub(super) fn next_module_id(&self) -> ModuleId {
        ModuleId::from_usize(self.global.path_to_source_id.len())
    }

    pub(super) fn id_for_module(&self, path: &ModulePath) -> Option<ModuleId> {
        self.global.path_to_source_id.get(path).cloned()
    }

    pub(super) fn add_path_to_source_id(&mut self, path: ModulePath, id: ModuleId) {
        debug_assert!(!self.global.path_to_source_id.contains_key(&path));
        self.global.path_to_source_id.insert(path, id);
    }

    pub(crate) fn add_root_module_contents(&mut self, program: &crate::Program) {
        let root_id = ModuleId::default();
        // Get the path for the root module.
        let path = self
            .global
            .path_to_source_id
            .iter()
            .find(|(_, v)| **v == root_id)
            .unwrap()
            .0
            .clone();
        self.add_id_to_source(
            root_id,
            ModuleSource {
                path,
                source: program.original_file_contents.to_string(),
            },
        );
    }

    pub(super) fn add_id_to_source(&mut self, id: ModuleId, source: ModuleSource) {
        self.global.id_to_source.insert(id, source);
    }

    pub(super) fn add_module(&mut self, id: ModuleId, path: ModulePath, repr: ModuleRepr) {
        debug_assert!(self.global.path_to_source_id.contains_key(&path));
        let module_info = ModuleInfo { id, repr, path };
        self.global.module_infos.insert(id, module_info);
    }

    pub fn get_module(&mut self, id: ModuleId) -> Option<&ModuleInfo> {
        self.global.module_infos.get(&id)
    }

    #[cfg(test)]
    pub(crate) fn modules(&self) -> &ModuleInfoMap {
        &self.global.module_infos
    }

    #[cfg(test)]
    pub(crate) fn root_module_artifact_state(&self) -> &ModuleArtifactState {
        &self.global.root_module_artifacts
    }

    /// Record metadata from a deprecated edge stdlib call for the Z0006 refactor.
    pub(crate) fn record_edge_refactor_meta(&mut self, meta: EdgeRefactorMeta) {
        self.mod_local
            .artifacts
            .refactor_metadata
            .push(RefactorMetadata::EdgeRefactor(Box::new(meta)));
    }

    pub(crate) fn record_pending_edge_refactor_meta(&mut self, meta: PendingEdgeRefactorMeta) {
        self.mod_local.artifacts.pending_edge_refactor_metadata.push(meta);
    }

    pub(crate) fn pending_edge_refactor_meta(
        &self,
        edge_id: Uuid,
        argument_source_range: SourceRange,
    ) -> Option<PendingEdgeRefactorMeta> {
        if let Some(pending) = self
            .mod_local
            .artifacts
            .pending_edge_refactor_metadata
            .iter()
            .find(|meta| meta.edge_id == edge_id && argument_source_range.contains_range(&meta.source_range))
        {
            return Some(pending.clone());
        }

        // A helper assigned to a variable is outside the argument's source
        // range. Fall back to the edge ID only when it identifies one helper.
        let mut matches = self
            .mod_local
            .artifacts
            .pending_edge_refactor_metadata
            .iter()
            .filter(|meta| meta.edge_id == edge_id);
        let pending = matches.next()?.clone();
        matches.next().is_none().then_some(pending)
    }

    pub(crate) fn record_edge_refactor_meta_from_pending(
        &mut self,
        edge_id: Uuid,
        source_range: SourceRange,
        face_ids: [Uuid; 2],
    ) -> bool {
        if self.mod_local.artifacts.refactor_metadata.iter().any(|meta| {
            matches!(
                meta,
                RefactorMetadata::EdgeRefactor(meta)
                    if meta.edge_id == edge_id && meta.source_range == source_range
            )
        }) {
            return true;
        }

        let exact_pending_meta = self
            .mod_local
            .artifacts
            .pending_edge_refactor_metadata
            .iter()
            .find(|meta| meta.edge_id == edge_id && meta.source_range == source_range)
            .cloned();

        let edge_pending_meta = || {
            let mut matches = self
                .mod_local
                .artifacts
                .pending_edge_refactor_metadata
                .iter()
                .filter(|meta| meta.edge_id == edge_id);
            let pending_meta = matches.next()?.clone();
            matches.next().is_none().then_some(pending_meta)
        };

        let Some(pending_meta) = exact_pending_meta.or_else(edge_pending_meta) else {
            return false;
        };

        self.record_edge_refactor_meta(EdgeRefactorMeta {
            edge_id,
            face_ids,
            end_face_ids: Vec::new(),
            source_range: pending_meta.source_range,
            stdlib_fn: pending_meta.stdlib_fn,
        });

        true
    }

    /// Record metadata from a fillet/chamfer call that used `tags` directly.
    pub(crate) fn record_direct_tag_fillet_meta(&mut self, meta: DirectTagFilletMeta) {
        self.mod_local
            .artifacts
            .refactor_metadata
            .push(RefactorMetadata::DirectTagFillet(meta));
    }

    /// Refactor metadata collected when deprecated edge stdlib functions run (for tests and lint).
    pub fn edge_refactor_metadata(&self) -> Vec<EdgeRefactorMeta> {
        self.global
            .root_module_artifacts
            .refactor_metadata
            .iter()
            .filter_map(|m| match m {
                RefactorMetadata::EdgeRefactor(meta) => Some(meta.as_ref().clone()),
                RefactorMetadata::DirectTagFillet(_) | RefactorMetadata::LegacyAngle(_) => None,
            })
            .collect()
    }

    /// Direct-tag fillet/chamfer metadata (for Z0006 code mod).
    pub fn direct_tag_fillet_metadata(&self) -> Vec<DirectTagFilletMeta> {
        self.global
            .root_module_artifacts
            .refactor_metadata
            .iter()
            .filter_map(|m| match m {
                RefactorMetadata::EdgeRefactor(_) | RefactorMetadata::LegacyAngle(_) => None,
                RefactorMetadata::DirectTagFillet(meta) => Some(meta.clone()),
            })
            .collect()
    }

    pub fn current_default_units(&self) -> NumericType {
        NumericType::Default {
            len: self.length_unit(),
            angle: self.angle_unit(),
        }
    }

    pub fn length_unit(&self) -> UnitLength {
        self.mod_local.settings.default_length_units
    }

    pub fn angle_unit(&self) -> UnitAngle {
        self.mod_local.settings.default_angle_units
    }

    pub(super) fn circular_import_error(&self, path: &ModulePath, source_range: SourceRange) -> KclError {
        KclError::new_import_cycle(KclErrorDetails::new(
            format!(
                "circular import of modules is not allowed: {} -> {}",
                self.global
                    .mod_loader
                    .import_stack
                    .iter()
                    .map(|p| p.to_string_lossy())
                    .collect::<Vec<_>>()
                    .join(" -> "),
                path,
            ),
            vec![source_range],
        ))
    }

    pub(crate) fn pipe_value(&self) -> Option<&KclValue> {
        self.mod_local.pipe_value.as_ref()
    }

    pub(crate) fn error_with_outputs(
        &self,
        error: KclError,
        main_ref: Option<EnvironmentRef>,
        default_planes: Option<DefaultPlanes>,
    ) -> KclErrorWithOutputs {
        let module_id_to_module_path: IndexMap<ModuleId, ModulePath> = self
            .global
            .path_to_source_id
            .iter()
            .map(|(k, v)| ((*v), k.clone()))
            .collect();

        let mut result = KclErrorWithOutputs::new(
            error,
            self.issues().to_vec(),
            main_ref
                .and_then(|main_ref| self.mod_local.variables(main_ref).ok())
                .unwrap_or_default(),
            self.global.operations_by_module(),
            Default::default(),
            self.global
                .gdt_transforms
                .apply_to_graph(self.global.artifacts.graph.clone()),
            self.global.root_module_artifacts.scene_objects.clone(),
            self.global.root_module_artifacts.source_range_to_object.clone(),
            self.global.root_module_artifacts.var_solutions.clone(),
            self.global.root_module_artifacts.refactor_metadata.clone(),
            module_id_to_module_path,
            self.global.id_to_source.clone(),
            default_planes,
        );
        result.estimated_geometry = self.global.estimated_geometry;
        result
    }

    pub(crate) fn build_program_lookup(
        &self,
        current: crate::parsing::ast::types::Node<crate::parsing::ast::types::Program>,
        node_path_format: super::NodePathFormat,
    ) -> ProgramLookup {
        let mut programs = ProgramLookup::new(current, self.global.module_infos.clone());
        programs.node_path_format = node_path_format;
        programs
    }

    pub(crate) async fn build_artifact_graph(
        &mut self,
        engine: &Arc<EngineManager>,
        program: NodeRef<'_, crate::parsing::ast::types::Program>,
        programs: &ProgramLookup,
    ) -> Result<(), KclError> {
        let mut new_commands = Vec::new();
        let mut new_exec_artifacts = IndexMap::new();
        let mut initial_graph = self.global.artifacts.graph.clone();
        let mut boolean_results = std::mem::take(&mut initial_graph.boolean_results);
        for module in self.global.module_infos.values_mut() {
            match &mut module.repr {
                ModuleRepr::Kcl(_, Some(outcome)) => {
                    new_commands.extend(Arc::make_mut(outcome).artifacts.process_commands(&mut boolean_results));
                    new_exec_artifacts.extend(outcome.artifacts.artifacts.clone());
                }
                ModuleRepr::Foreign(_, Some((_, module_artifacts))) => {
                    new_commands.extend(module_artifacts.process_commands(&mut boolean_results));
                    new_exec_artifacts.extend(module_artifacts.artifacts.clone());
                }
                ModuleRepr::Root | ModuleRepr::Kcl(_, None) | ModuleRepr::Foreign(_, None) | ModuleRepr::Dummy => {}
            }
        }
        // Take from the module artifacts so that we don't try to process them
        // again next time due to execution caching.
        new_commands.extend(self.global.root_module_artifacts.process_commands(&mut boolean_results));
        // Note: These will get re-processed, but since we're just adding them
        // to a map, it's fine.
        new_exec_artifacts.extend(self.global.root_module_artifacts.artifacts.clone());
        let new_responses = engine.take_responses().await;

        // Move the artifacts into ExecState global to simplify cache
        // management.
        for (id, exec_artifact) in new_exec_artifacts {
            // Only insert if it wasn't already present. We don't want to
            // overwrite what was previously there. We haven't filled in node
            // paths yet.
            self.global.artifacts.artifacts.entry(id).or_insert(exec_artifact);
        }

        // Build the artifact graph.
        let graph_result = crate::execution::artifact::build_artifact_graph(
            &new_commands,
            &new_responses,
            program,
            &mut self.global.artifacts.artifacts,
            initial_graph,
            programs,
            &self.global.module_infos,
        );

        #[cfg(feature = "snapshot-engine-responses")]
        {
            // Store engine responses for debugging.
            self.global.root_module_artifacts.responses.extend(new_responses);
        }

        let mut artifact_graph = graph_result?;
        artifact_graph.boolean_results = boolean_results;
        self.global.artifacts.graph = artifact_graph;

        Ok(())
    }

    /// The KCL version governing version-conditional runtime behavior.
    ///
    /// If the entry-point module declared kclVersion 3.0-preview (or later),
    /// that single version governs the entire execution -- all modules and
    /// all function bodies. Otherwise, falls back to the legacy per-module
    /// lookup; see [`Self::legacy_caller_kcl_version`].
    pub(crate) fn kcl_version(&self) -> KclVersion {
        match self.global.entry_point_kcl_version {
            Some(version) if version >= KclVersion::V3Preview => version,
            _ => self.legacy_caller_kcl_version(),
        }
    }

    /// The legacy kclVersion lookup: the current module-local settings.
    ///
    /// Quirk (fixed when the entry point declares 3.0-preview or later):
    /// `mod_local` is swapped only around module top-level execution, never
    /// around function calls, so module-level code sees its own module's
    /// declared version, but a function body sees the CALLING module's
    /// version -- a function defined in a 1.0 module but called from a 2.0
    /// module observes 2.0 here.
    pub(crate) fn legacy_caller_kcl_version(&self) -> KclVersion {
        self.mod_local.settings.kcl_version
    }

    /// Return whether the entry point declares a version at or above `minimum`.
    pub(crate) fn entry_point_version_at_least(&self, minimum: KclVersion) -> bool {
        self.global.entry_point_kcl_version.is_some_and(|v| v >= minimum)
    }

    /// Record the entry-point program's declared kclVersion for this
    /// execution, or `None` when it declares no kclVersion. Must be assigned
    /// unconditionally at the start of every execution since the state may be
    /// reused across executions whose programs declare different versions.
    pub(crate) fn set_entry_point_kcl_version(&mut self, program: &crate::Program) -> Result<(), KclError> {
        let version = program.language_version()?;
        // Import diagnostics distinguish an explicit version from the default.
        self.global.entry_point_kcl_version = declared_kcl_version(&program.ast)?.map(|_| version);
        Ok(())
    }

    /// KCL 3.0: the entry point's declared kclVersion decides which kclVersion
    /// an imported file may declare, so that KCL 3.0 semantics never apply to
    /// only part of a program.
    ///
    /// - When the entry point declares 3.0-preview or later, that version
    ///   governs the whole execution (see [`Self::kcl_version`]), and an
    ///   imported file may not declare a different one.
    /// - Otherwise (1.0, 2.0, or undeclared), the legacy per-module lookup
    ///   applies, and an imported file may not declare 3.0-preview or later,
    ///   which the legacy lookup would honor for that file only. Mixing 1.0
    ///   and 2.0 remains allowed, as it always has been.
    ///
    /// A file that declares no kclVersion does not cause a version mismatch:
    /// it runs under the version the lookup gives it. Only user files (local
    /// imports) are checked. Standard library modules are exempt: they ship
    /// with the interpreter, always run under the entry point's pinned
    /// version, and the user cannot edit them to resolve a mismatch. Foreign
    /// imports carry no KCL settings.
    ///
    /// `import_range` is the import statement when the check runs at the
    /// import site, which is included in the error.
    pub(crate) fn check_imported_module_kcl_version(
        &self,
        path: &ModulePath,
        program: &Node<Program>,
        import_range: Option<SourceRange>,
    ) -> Result<(), KclError> {
        if !path.is_local() {
            // stdlib is exempt from the restriction, and `Main` is the version
            // we're checking against.
            return Ok(());
        }
        let Some((declared, declared_range)) = declared_kcl_version(program)? else {
            return Ok(());
        };
        let entry_point_version = self.global.entry_point_kcl_version;
        let allowed = if self.entry_point_version_at_least(KclVersion::V3Preview) {
            Some(declared) == entry_point_version
        } else {
            declared < KclVersion::V3Preview
        };
        if allowed {
            return Ok(());
        }

        // The root module's path is the executor's current file, which is
        // empty when execution was started without one.
        let entry_point = match self
            .global
            .module_infos
            .get(&ModuleId::default())
            .map(|info| &info.path)
        {
            Some(root @ ModulePath::Local { .. }) if !root.to_string().is_empty() => {
                format!("The entry point `{root}`")
            }
            _ => "The entry point".to_owned(),
        };
        let (entry_point_declares, fix) = match entry_point_version {
            Some(version) => (
                format!("declares kclVersion {}", version.as_str()),
                "Update the kclVersion setting in one of these files to match the other.",
            ),
            None => (
                "does not declare a kclVersion".to_owned(),
                "Declare the same kclVersion in the entry point, or update the setting in the imported file.",
            ),
        };
        let mut source_ranges = vec![declared_range];
        source_ranges.extend(import_range);
        Err(KclError::new_semantic(KclErrorDetails::new(
            format!(
                "Mixing KCL versions in a single program is not allowed. {entry_point} {entry_point_declares}, but the imported file `{path}` declares kclVersion {}. {fix}",
                declared.as_str(),
            ),
            source_ranges,
        )))
    }

    /// Check an imported file before executing it. Version mismatches take
    /// priority over versioned syntax restrictions.
    /// The loader-assigned module ID identifies source and syntax metadata;
    /// an empty parsed program retains the default AST module ID.
    pub(crate) fn validate_imported_module(
        &self,
        path: &ModulePath,
        module_id: ModuleId,
        program: &Node<Program>,
        import_range: Option<SourceRange>,
    ) -> Result<(), KclError> {
        self.check_imported_module_kcl_version(path, program, import_range)?;
        if !path.is_local() {
            return Ok(());
        }

        let ranges = self.global.never_type_ranges.get(&module_id).ok_or_else(|| {
            KclError::new_internal(KclErrorDetails::new(
                format!("Missing `never` type ranges for imported KCL module `{path}`"),
                import_range.into_iter().collect(),
            ))
        })?;
        crate::parsing::validate_never_type_ranges(
            ranges,
            crate::parsing::SyntaxSource::UserCode(self.entry_point_kcl_version()),
        )
        .map_err(|error| match import_range {
            Some(range) => error.add_import_location(&path.import_name(), range),
            None => error,
        })?;
        if !self.entry_point_version_at_least(KclVersion::V3Preview) {
            return Ok(());
        }

        let source = self.global.id_to_source.get(&module_id).ok_or_else(|| {
            KclError::new_internal(KclErrorDetails::new(
                format!("Missing source for imported KCL module `{path}`"),
                import_range.into_iter().collect(),
            ))
        })?;
        let validation = crate::parsing::validate_use_keyword_source(&source.source, module_id)
            .and_then(|_| crate::parsing::validate_enum_keyword_source(&source.source, module_id))
            .and_then(|_| crate::parsing::validate_import_modifier_source(&source.source, module_id));
        validation.map_err(|error| match import_range {
            Some(range) => error.add_import_location(&path.import_name(), range),
            None => error,
        })
    }
}

/// The kclVersion that a program's `@settings` annotations declare, with the
/// source range of the declaring property, or `None` when the program does not
/// declare one. The last declaration wins, as in
/// [`MetaSettings::update_from_annotation`], so this searches from the end and
/// stops at the first match.
pub(crate) fn declared_kcl_version(program: &Node<Program>) -> Result<Option<(KclVersion, SourceRange)>, KclError> {
    let Some(property) = program
        .inner_attrs
        .iter()
        .rev()
        .filter(|annotation| annotation.name() == Some(annotations::SETTINGS))
        .find_map(|annotation| {
            annotation
                .properties
                .as_deref()
                .unwrap_or_default()
                .iter()
                .rev()
                .find(|property| &*property.inner.key.name == annotations::SETTINGS_VERSION)
        })
    else {
        return Ok(None);
    };
    let value = annotations::expect_kcl_version(&property.inner.value)?;
    let version = value.parse::<KclVersion>().map_err(|err| {
        KclError::new_semantic(KclErrorDetails::new(err.to_string(), vec![property.as_source_range()]))
    })?;
    Ok(Some((version, property.as_source_range())))
}

/// The effective kclVersion that a program will be run with. If there's an
/// error parsing, the default is used.
pub(crate) fn computed_kcl_version(program: &Node<Program>) -> KclVersion {
    match declared_kcl_version(program) {
        Ok(Some((version, _))) => version,
        Ok(None) => KclVersion::default(),
        Err(_) => KclVersion::default(),
    }
}

impl GlobalState {
    fn new(settings: &ExecutorSettings, segment_ids_edited: AhashIndexSet<ObjectId>) -> Self {
        let mut global = GlobalState {
            machine_depth_high_water: 0,
            path_to_source_id: Default::default(),
            module_infos: Default::default(),
            never_type_ranges: Default::default(),
            artifacts: Default::default(),
            named_views: None,
            root_module_artifacts: Default::default(),
            gdt_transforms: Default::default(),
            mod_loader: Default::default(),
            issues: Default::default(),
            deprecation_version_override: None,
            entry_point_kcl_version: None,
            id_to_source: Default::default(),
            segment_ids_edited,
            drag_anchors: Vec::new(),
            preview_sketch: None,
            prepared_sketch_input: None,
            sketch_mode: false,
            edited_argument_ranges: Vec::new(),
            unique_call_start: None,
            unique_call_count: 0,
            estimated_geometry: false,
            draft_removed_faces: Default::default(),
            draft_uncertain_region_paths: Default::default(),
            draft_known_cylinders: Default::default(),
            draft_missing_swept_paths: Default::default(),
            draft_transformed_sketches: Default::default(),
            draft_source_caps: Default::default(),
            draft_mock_copies: Default::default(),
            replay_edges: None,
            boolean_results: AHashMap::default(),
            geometry_only: settings.geometry_only,
            std_not_yet_added: Default::default(),
            #[cfg(test)]
            hint_all_not_yet_added: false,
        };

        let root_id = ModuleId::default();
        let root_path = settings.current_file.clone().unwrap_or_default();
        global.module_infos.insert(
            root_id,
            ModuleInfo {
                id: root_id,
                path: ModulePath::Local {
                    value: root_path.clone(),
                    original_import_path: None,
                },
                repr: ModuleRepr::Root,
            },
        );
        global.path_to_source_id.insert(
            ModulePath::Local {
                value: root_path,
                original_import_path: None,
            },
            root_id,
        );
        global
    }

    pub(super) fn filenames(&self) -> IndexMap<ModuleId, ModulePath> {
        self.path_to_source_id.iter().map(|(k, v)| ((*v), k.clone())).collect()
    }

    pub(super) fn get_source(&self, id: ModuleId) -> Option<&ModuleSource> {
        self.id_to_source.get(&id)
    }
}

impl ArtifactState {
    pub fn cached_body_items(&self) -> usize {
        self.graph.item_count()
    }

    pub(crate) fn clear(&mut self) {
        self.artifacts.clear();
        self.graph.clear();
    }
}

impl ModuleArtifactState {
    pub fn legacy_angle_refactor_metadata(&self) -> Vec<LegacyAngleRefactorMeta> {
        self.refactor_metadata
            .iter()
            .filter_map(|metadata| match metadata {
                RefactorMetadata::LegacyAngle(metadata) => Some(*metadata),
                RefactorMetadata::EdgeRefactor(_) | RefactorMetadata::DirectTagFillet(_) => None,
            })
            .collect()
    }

    pub(crate) fn clear(&mut self) {
        self.artifacts.clear();
        self.unprocessed_commands.clear();
        self.unprocessed_boolean_results.clear();
        self.commands.clear();
        self.operations.clear();
        self.refactor_metadata.clear();
    }

    pub(crate) fn restore_scene_objects(&mut self, scene_objects: &[Object]) {
        self.scene_objects = scene_objects.to_vec();
        self.object_id_generator = IncIdGenerator::new(self.scene_objects.len());
        self.source_range_to_object.clear();
        self.artifact_id_to_scene_object.clear();

        for (expected_id, object) in self.scene_objects.iter().enumerate() {
            debug_assert_eq!(
                object.id.0, expected_id,
                "Restored cached scene object ID {} does not match its position {}",
                object.id.0, expected_id
            );

            match &object.kind {
                ObjectKind::Wall(wall) => {
                    self.source_range_to_object.insert(wall.source.solid.range, object.id);
                }
                ObjectKind::Cap(cap) => {
                    self.source_range_to_object.insert(cap.source.solid.range, object.id);
                }
                _ => match &object.source {
                    kcl_api::SourceRef::Simple { range, node_path: _ } => {
                        self.source_range_to_object.insert(*range, object.id);
                    }
                    kcl_api::SourceRef::BackTrace { ranges } => {
                        // Don't map the entire backtrace, only the most specific
                        // range.
                        if let Some((range, _)) = ranges.first() {
                            self.source_range_to_object.insert(*range, object.id);
                        }
                    }
                },
            }

            // Ignore placeholder artifacts.
            if object.artifact_id != ArtifactId::placeholder() {
                self.artifact_id_to_scene_object.insert(object.artifact_id, object.id);
            }
        }
    }

    /// When self is a cached state, extend it with new state.
    pub(crate) fn extend(&mut self, other: ModuleArtifactState) {
        self.artifacts.extend(other.artifacts);
        self.unprocessed_commands.extend(other.unprocessed_commands);
        self.unprocessed_boolean_results
            .extend(other.unprocessed_boolean_results);
        self.commands.extend(other.commands);
        self.operations.extend(other.operations);
        if other.scene_objects.len() > self.scene_objects.len() {
            self.scene_objects
                .extend(other.scene_objects[self.scene_objects.len()..].iter().cloned());
        }
        self.source_range_to_object.extend(other.source_range_to_object);
        self.artifact_id_to_scene_object
            .extend(other.artifact_id_to_scene_object);
        self.var_solutions.extend(other.var_solutions);
        self.refactor_metadata.extend(other.refactor_metadata);
        self.gdt_edge_owners.extend(other.gdt_edge_owners);
    }

    // Drain both lists so cached executions don't process the same calls twice.
    fn process_commands(&mut self, boolean_results: &mut Vec<BooleanResult>) -> Vec<ArtifactCommand> {
        boolean_results.append(&mut self.unprocessed_boolean_results);
        let unprocessed = std::mem::take(&mut self.unprocessed_commands);
        let new_module_commands = unprocessed.clone();
        self.commands.extend(unprocessed);
        new_module_commands
    }

    pub(crate) fn scene_object_by_id(&self, id: ObjectId) -> Option<&Object> {
        debug_assert!(
            id.0 < self.scene_objects.len(),
            "Requested object ID {} but only have {} objects",
            id.0,
            self.scene_objects.len()
        );
        self.scene_objects.get(id.0)
    }

    pub(crate) fn scene_object_by_id_mut(&mut self, id: ObjectId) -> Option<&mut Object> {
        debug_assert!(
            id.0 < self.scene_objects.len(),
            "Requested object ID {} but only have {} objects",
            id.0,
            self.scene_objects.len()
        );
        self.scene_objects.get_mut(id.0)
    }
}

impl ModuleState {
    pub(super) fn new(
        path: ModulePath,
        memory: Arc<ProgramMemory>,
        module_id: Option<ModuleId>,
        sketch_mode: bool,
        freedom_analysis: bool,
    ) -> Self {
        let state_module_id = module_id.unwrap_or_default();
        ModuleState {
            module_id: state_module_id,
            id_generator: IdGenerator::new(module_id),
            stack: memory.new_stack(),
            call_stack_size: 0,
            machine_call_depth: 0,
            #[cfg(test)]
            machine_roots_started: 0,
            pipe_value: Default::default(),
            being_declared: Default::default(),
            sketch_block: Default::default(),
            active_blocks: Vec::new(),
            stdlib_entry_source_range: Default::default(),
            module_exports: Default::default(),
            not_yet_added: Default::default(),
            explicit_length_units: false,
            path,
            settings: Default::default(),
            sketch_mode,
            freedom_analysis,
            artifacts: Default::default(),
            constraint_state: Default::default(),
            allowed_warnings: Vec::new(),
            denied_warnings: Vec::new(),
            consumed_solids: AHashMap::default(),
            consumed_solid_ids: AHashMap::default(),
            consumed_regions: AHashMap::default(),
            inside_stdlib: false,
        }
    }

    pub(super) fn variables(&self, main_ref: EnvironmentRef) -> Result<IndexMap<String, KclValue>, KclError> {
        self.stack.find_all_in_env_owned(main_ref)
    }
}

impl SketchBlockState {
    pub(crate) fn next_sketch_var_id(&self) -> SketchVarId {
        SketchVarId(self.sketch_vars.len())
    }

    /// Given a solve outcome, return the solutions for the sketch variables and
    /// enough information to update them in the source.
    pub(crate) fn var_solutions(
        &self,
        solve_outcome: &Solved,
        solution_ty: NumericType,
        sketch_block_range: SourceRange,
    ) -> Result<Vec<(SourceRange, Option<NodePath>, Number)>, KclError> {
        self.sketch_vars
            .iter()
            .map(|v| {
                let Some(sketch_var) = v.as_sketch_var() else {
                    return Err(KclError::new_internal(KclErrorDetails::new(
                        "Expected sketch variable".to_owned(),
                        vec![sketch_block_range],
                    )));
                };
                let var_index = sketch_var.id.0;
                let solved_n = solve_outcome.final_values.get(var_index).ok_or_else(|| {
                    let message = format!("No solution for sketch variable with id {}", var_index);
                    debug_assert!(false, "{}", &message);
                    KclError::new_internal(KclErrorDetails::new(
                        message,
                        sketch_var.meta.iter().map(|m| m.source_range).collect(),
                    ))
                })?;
                let solved_value = Number {
                    value: *solved_n,
                    units: solution_ty.try_into().map_err(|_| {
                        KclError::new_internal(KclErrorDetails::new(
                            "Failed to convert numeric type to units".to_owned(),
                            vec![sketch_block_range],
                        ))
                    })?,
                };
                let Some(source_range) = sketch_var.meta.first().map(|m| m.source_range) else {
                    return Ok(None);
                };
                Ok(Some((source_range, sketch_var.node_path.clone(), solved_value)))
            })
            .filter_map(Result::transpose)
            .collect::<Result<Vec<_>, KclError>>()
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct MetaSettings {
    pub default_length_units: UnitLength,
    pub default_angle_units: UnitAngle,
    pub experimental_features: annotations::WarningLevel,
    pub kcl_version: KclVersion,
}

impl Default for MetaSettings {
    fn default() -> Self {
        MetaSettings {
            default_length_units: UnitLength::Millimeters,
            default_angle_units: UnitAngle::Degrees,
            experimental_features: annotations::WarningLevel::Deny,
            kcl_version: KclVersion::default(),
        }
    }
}

impl MetaSettings {
    pub(crate) fn update_from_annotation(
        &mut self,
        annotation: &crate::parsing::ast::types::Node<Annotation>,
    ) -> Result<(bool, bool), KclError> {
        let properties = annotations::expect_properties(annotations::SETTINGS, annotation)?;

        let mut updated_len = false;
        let mut updated_angle = false;
        for p in properties {
            match &*p.inner.key.name {
                annotations::SETTINGS_UNIT_LENGTH => {
                    let value = annotations::expect_ident(&p.inner.value)?;
                    let value = super::types::length_from_str(value, annotation.as_source_range())?;
                    self.default_length_units = value;
                    updated_len = true;
                }
                annotations::SETTINGS_UNIT_ANGLE => {
                    let value = annotations::expect_ident(&p.inner.value)?;
                    let value = super::types::angle_from_str(value, annotation.as_source_range())?;
                    self.default_angle_units = value;
                    updated_angle = true;
                }
                annotations::SETTINGS_VERSION => {
                    let value = annotations::expect_kcl_version(&p.inner.value)?;
                    self.kcl_version = value.parse::<KclVersion>().map_err(|err| {
                        KclError::new_semantic(KclErrorDetails::new(err.to_string(), p.as_source_ranges()))
                    })?;
                }
                annotations::SETTINGS_EXPERIMENTAL_FEATURES => {
                    let value = annotations::expect_ident(&p.inner.value)?;
                    let value = annotations::WarningLevel::from_str(value).map_err(|_| {
                        KclError::new_semantic(KclErrorDetails::new(
                            format!(
                                "Invalid value for {} settings property, expected one of: {}",
                                annotations::SETTINGS_EXPERIMENTAL_FEATURES,
                                annotations::WARN_LEVELS.join(", ")
                            ),
                            annotation.as_source_ranges(),
                        ))
                    })?;
                    self.experimental_features = value;
                }
                name => {
                    return Err(KclError::new_semantic(KclErrorDetails::new(
                        format!(
                            "Unexpected settings key: `{name}`; expected one of `{}`, `{}`",
                            annotations::SETTINGS_UNIT_LENGTH,
                            annotations::SETTINGS_UNIT_ANGLE
                        ),
                        vec![annotation.as_source_range()],
                    )));
                }
            }
        }

        Ok((updated_len, updated_angle))
    }
}

#[cfg(test)]
mod tests {

    use kcl_api::Object;
    use kcl_api::ObjectId;
    use kcl_api::ObjectKind;
    use kcl_api::Plane;
    use kcl_api::SourceRef;
    use uuid::Uuid;

    use super::KclVersion;
    use super::ModuleArtifactState;
    use crate::NodePath;
    use crate::NodePathExt;
    use crate::SourceRange;
    use crate::execution::ArtifactId;

    #[test]
    fn declared_kcl_version_finds_the_setting_and_its_range() {
        let parse = |code: &str| crate::parsing::top_level_parse(code).unwrap();

        assert_eq!(super::declared_kcl_version(&parse("x = 1\n")).unwrap(), None);
        assert_eq!(
            super::declared_kcl_version(&parse("@settings(defaultLengthUnit = in)\nx = 1\n")).unwrap(),
            None
        );

        let code = "@settings(defaultLengthUnit = in, kclVersion = 2.0)\nx = 1\n";
        let (version, range) = super::declared_kcl_version(&parse(code)).unwrap().unwrap();
        assert_eq!(version, KclVersion::V2);
        let start = code.find("kclVersion").unwrap();
        assert_eq!((range.start(), range.end()), (start, start + "kclVersion = 2.0".len()));

        let (version, _) = super::declared_kcl_version(&parse("@settings(kclVersion = \"3.0-preview\")\n"))
            .unwrap()
            .unwrap();
        assert_eq!(version, KclVersion::V3Preview);

        // The last declaration wins, whether it is in a later annotation or
        // later within the same annotation.
        let code = "@settings(kclVersion = 1.0)\n@settings(defaultLengthUnit = in)\n@settings(kclVersion = 2.0, kclVersion = \"3.0-preview\")\n";
        let (version, range) = super::declared_kcl_version(&parse(code)).unwrap().unwrap();
        assert_eq!(version, KclVersion::V3Preview);
        let start = code.rfind("kclVersion").unwrap();
        assert_eq!(
            (range.start(), range.end()),
            (start, start + "kclVersion = \"3.0-preview\"".len())
        );

        // An unknown version is an error located at the setting.
        let code = "@settings(kclVersion = 9.0)\n";
        let error = super::declared_kcl_version(&parse(code)).unwrap_err();
        let start = code.find("kclVersion").unwrap();
        assert_eq!(
            error.source_ranges().first().map(|range| (range.start(), range.end())),
            Some((start, start + "kclVersion = 9.0".len()))
        );
    }

    #[test]
    fn kcl_version_serializes_as_canonical_setting_value() {
        assert_eq!(serde_json::to_string(&KclVersion::V1).unwrap(), r#""1.0""#);
        assert_eq!(serde_json::to_string(&KclVersion::V2).unwrap(), r#""2.0""#);
        assert_eq!(serde_json::to_string(&KclVersion::V3).unwrap(), r#""3.0""#);
        assert_eq!(
            serde_json::to_string(&KclVersion::V3Preview).unwrap(),
            r#""3.0-preview""#
        );
    }

    #[test]
    fn restore_scene_objects_rebuilds_lookup_maps() {
        let plane_artifact_id = ArtifactId::new(Uuid::from_u128(1));
        let sketch_artifact_id = ArtifactId::new(Uuid::from_u128(2));
        let plane_range = SourceRange::from([1, 4, 0]);
        let plane_node_path = Some(NodePath::placeholder());
        let sketch_ranges = vec![
            (SourceRange::from([5, 9, 0]), None),
            (SourceRange::from([10, 12, 0]), None),
        ];
        let cached_objects = vec![
            Object {
                id: ObjectId(0),
                kind: ObjectKind::Plane(Plane::Object(ObjectId(0))),
                label: Default::default(),
                comments: Default::default(),
                artifact_id: plane_artifact_id,
                source: SourceRef::new(plane_range, plane_node_path),
            },
            Object {
                id: ObjectId(1),
                kind: ObjectKind::Nil,
                label: Default::default(),
                comments: Default::default(),
                artifact_id: sketch_artifact_id,
                source: SourceRef::BackTrace {
                    ranges: sketch_ranges.clone(),
                },
            },
            Object::placeholder(ObjectId(2), SourceRange::from([13, 14, 0]), None),
        ];

        let mut artifacts = ModuleArtifactState::default();
        artifacts.restore_scene_objects(&cached_objects);

        assert_eq!(artifacts.scene_objects, cached_objects);
        assert_eq!(
            artifacts.artifact_id_to_scene_object.get(&plane_artifact_id),
            Some(&ObjectId(0))
        );
        assert_eq!(
            artifacts.artifact_id_to_scene_object.get(&sketch_artifact_id),
            Some(&ObjectId(1))
        );
        assert_eq!(
            artifacts.artifact_id_to_scene_object.get(&ArtifactId::placeholder()),
            None
        );
        assert_eq!(artifacts.source_range_to_object.get(&plane_range), Some(&ObjectId(0)));
        assert_eq!(
            artifacts.source_range_to_object.get(&sketch_ranges[0].0),
            Some(&ObjectId(1))
        );
        // We don't map all the ranges in a backtrace.
        assert_eq!(artifacts.source_range_to_object.get(&sketch_ranges[1].0), None);
    }
}
