//! Clients can execute a project on their existing engine connection.
use std::borrow::Cow;
use std::collections::VecDeque;
#[cfg(not(target_arch = "wasm32"))]
use std::path::PathBuf;

use indexmap::IndexMap;
#[cfg(any(target_arch = "wasm32", test))]
use kcl_api::artifact::BooleanResult;
use kittycad_modeling_cmds::exec_kcl::ExecKclProjectErr;
use kittycad_modeling_cmds::exec_kcl::ExecKclProjectOk;
use kittycad_modeling_cmds::exec_kcl::KclFile;
use kittycad_modeling_cmds::exec_kcl::KclProject;
use kittycad_modeling_cmds::shared::safe_filepath::SafeFilepath;
use kittycad_modeling_cmds::websocket::OkWebSocketResponseData;
use kittycad_modeling_cmds::websocket::WebSocketRequest;

use super::ExecOutcome;
use super::ExecState;
use super::ExecutorContext;
use super::IdGenerator;
use super::OperationsByModule;
use crate::Program;
use crate::SourceRange;
use crate::TypedPath;
use crate::engine::GridScaleBehavior;
use crate::errors::KclError;
use crate::errors::KclErrorDetails;
use crate::errors::KclErrorWithOutputs;
use crate::modules::ModuleId;
use crate::modules::ModulePath;
use crate::modules::ModuleSource;
use crate::parsing::ast::types::ImportPath;

// The native interpreter shares the mock hooks, but only Studio consumes replay results.
#[cfg_attr(not(any(target_arch = "wasm32", test)), allow(dead_code))]
pub(super) mod edges;

impl ExecutorContext {
    pub(super) async fn reuse_remote(&self, program: &Program) -> Result<Option<ExecOutcome>, KclErrorWithOutputs> {
        let Some(result) = self.cache.unchanged_remote(program, &self.settings).await else {
            return Ok(None);
        };
        // Equal digests can hide shifted diagnostics. Check both the highlight and any suggested edit.
        let old = &result.program;
        let ranges = result.outcome.issues.iter().flat_map(|issue| {
            std::iter::once(issue.source_range).chain(issue.suggestion.as_ref().map(|s| s.source_range))
        });
        if !ranges.filter(SourceRange::is_top_level_module).all(|range| {
            old.original_file_contents.get(..range.end()) == program.original_file_contents.get(..range.end())
                || old.ast.get_expr_for_position(range.start()).is_some_and(|expr| {
                    SourceRange::from(expr).contains_range(&range)
                        && program.ast.get_expr_for_position(range.start()) == Some(expr)
                })
        }) {
            return Ok(None);
        }
        self.engine
            .validate_session(&self.engine_batch, SourceRange::default())
            .map_err(KclErrorWithOutputs::no_outputs)?;
        self.cache.write_old_memory(result.memory.clone()).await;
        Ok(Some(result.outcome.clone()))
    }

    pub(crate) async fn sketch_exit_outcome(&self, program: &Program) -> crate::front::ExecResult<Option<ExecOutcome>> {
        if self.cache.has_remote_execution().await {
            // Restore the whole scene on an unchanged exit. The editor rebuilds edits after draft cleanup.
            return self.for_project_execution().await?.reuse_remote(program).await;
        }
        self.run_with_caching(program.clone()).await.map(Some)
    }

    /// Default planes already exist. As for editing an existing sketch, keep
    /// the loaded solid in Engine until the user commits the draft.
    pub(crate) async fn draft_on_default_plane(
        &self,
        previous: &Program,
        draft: &Program,
    ) -> Result<Option<ExecOutcome>, KclErrorWithOutputs> {
        let ctx = self.for_project_execution().await?;
        let Some(result) = ctx.cache.unchanged_remote(previous, &ctx.settings).await else {
            return Ok(None);
        };
        let mut local = ctx.clone();
        local.engine = std::sync::Arc::new(super::EngineManager::new_mock());
        local.context_type = super::ContextType::Mock;
        local.engine_batch = Default::default();
        local.execution_callbacks = None;
        // Interpret just the new sketch to cache its plane without replaying earlier Booleans.
        if draft.ast.body.len() != previous.ast.body.len() + 1 {
            return Ok(None);
        }
        let mut appended = draft.clone();
        appended.ast.body.drain(..previous.ast.body.len());
        let mut state = ExecState::new_mock(&local, &super::MockConfig::default());
        Self::restore_mock_memory(&mut state, result.memory.clone(), result.outcome.scene_objects.len())?;
        let main = local.run_mock_with_memory(&appended, &mut state).await?;
        if state.global.estimated_geometry || state.issues().iter().any(|issue| issue.severity.is_err()) {
            return Ok(None);
        }
        let (mut outcome, memory) = local.finish_mock(state, main).await?;
        ctx.engine
            .validate_session(&ctx.engine_batch, SourceRange::default())
            .map_err(KclErrorWithOutputs::no_outputs)?;
        ctx.cache.write_old_memory(memory).await;
        let mut variables = result.outcome.variables.clone();
        variables.append(&mut outcome.variables);
        outcome.variables = variables;
        outcome.engine_scene_generation = result.outcome.engine_scene_generation;
        outcome.default_planes = result.outcome.default_planes.clone();
        Ok(Some(outcome))
    }

    /// Engine owns the full build. Local replay can supplement the response
    /// with editor state, but must never replace it with another build.
    #[cfg(any(target_arch = "wasm32", test))]
    pub async fn execute_editor_project(
        &self,
        program: &Program,
        mock: &ExecutorContext,
    ) -> Result<ExecOutcome, KclErrorWithOutputs> {
        let ctx = self.for_project_execution().await?;
        if let Some(outcome) = ctx.reuse_remote(program).await? {
            return Ok(outcome);
        }
        let project = UploadedProject::collect(&ctx, program)
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;
        ctx.engine
            .validate_session(&ctx.engine_batch, SourceRange::default())
            .map_err(KclErrorWithOutputs::no_outputs)?;
        ctx.bust_cache().await;
        ctx.cache.clear_mem_cache().await;
        let mut state = ExecState::new(&ctx);
        let (mut outcome, _) = ctx.execute_uploaded_project(program, &mut state, project).await?;
        let mut local = mock.clone();
        local.settings = ctx.settings.clone();
        local.execution_callbacks = None;
        let mut pairs = edges::FacePairs::default();
        let candidate = local.replay_editor_state(program, &outcome, &mut pairs).await;
        outcome.named_views = Some(crate::named_views::resolve_all_with_inspection(
            &outcome.artifact_graph,
            &outcome.operations.map,
            &outcome.filenames,
            |artifact| pairs.observe(artifact),
        ));
        // Resolving imported modules can yield to a reconnect during replay.
        ctx.engine
            .validate_session(&ctx.engine_batch, SourceRange::default())
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let verified = candidate.filter(|(metadata, _)| {
            if !pairs.unique() {
                return false;
            }
            restore_sketch_argument_paths(&mut outcome.scene_objects, &metadata.scene_objects);
            // Sketch entry indexes the local stack by remote object ID.
            matching_scene(&outcome.scene_objects, &metadata.scene_objects)
        });
        let Some((metadata, mut memory)) = verified else {
            // Keep Engine's dimensions available to command inputs without rebuilding
            // the scene or publishing an unverified sketch stack.
            ctx.cache.store_command_inputs(program, &outcome).await;
            return Ok(outcome);
        };
        memory.scene_objects.clone_from(&outcome.scene_objects);
        outcome.refactor_metadata = metadata.refactor_metadata;
        outcome.source_range_to_object = metadata.source_range_to_object;
        outcome.var_solutions = metadata.var_solutions;
        ctx.cache.write_old_memory(memory.clone()).await;
        if !program.ast.has_import_statements() {
            ctx.cache
                .store_remote(super::cache::RemoteExecution {
                    program: program.clone(),
                    settings: ctx.settings.clone(),
                    outcome: outcome.clone(),
                    memory,
                })
                .await;
        }
        Ok(outcome)
    }

    // Leave the Engine result usable even when a face plane or ambiguous
    // edge prevents us from safely restoring local sketch memory.
    #[cfg(any(target_arch = "wasm32", test))]
    async fn replay_editor_state(
        &self,
        program: &Program,
        outcome: &ExecOutcome,
        pairs: &mut edges::FacePairs,
    ) -> Option<(ExecOutcome, super::cache::SketchModeState)> {
        let calls = &outcome.artifact_graph.boolean_results;
        let (mut metadata, mut memory, edges) = self.replay_editor_project(program, calls, Default::default()).await?;
        let resolved = edges.resolve(&metadata, outcome, pairs)?;
        if !resolved.answers.is_empty() {
            // Helpers can be stored in variables, closures and solids. Rebuild only
            // the editor stack with Engine's answers before publishing any memory.
            let (confirmed, stack, edges) = self
                .replay_editor_project(program, calls, resolved.answers.clone())
                .await?;
            if edges.resolve(&confirmed, outcome, pairs)? != resolved {
                return None;
            }
            metadata = confirmed;
            memory = stack;
        }
        metadata.refactor_metadata.extend(resolved.metadata);
        Some((metadata, memory))
    }

    #[cfg(any(target_arch = "wasm32", test))]
    async fn replay_editor_project(
        &self,
        program: &Program,
        boolean_results: &[BooleanResult],
        answers: IndexMap<SourceRange, uuid::Uuid>,
    ) -> Option<(ExecOutcome, super::cache::SketchModeState, edges::ReplayEdges)> {
        let config = super::MockConfig {
            use_prev_memory: false,
            ..Default::default()
        };
        let mut state = ExecState::new_mock(self, &config);
        // Each local pass consumes its own ordered copy of the same Engine results.
        for call in boolean_results {
            state
                .global
                .boolean_results
                .entry(call.module_id)
                .or_default()
                .push_back(call.clone());
        }
        state.global.replay_edges = Some(Box::new(edges::ReplayEdges::new(answers)));
        // Engine discovers project imports before loading the prelude. Assign the same
        // module IDs here so the replay stack and all its source ranges agree with Engine.
        if program.ast.has_import_statements() {
            self.get_universe(program, &mut state).await.ok()?;
        }
        let (mut state, main) = self.run_mock_in_state(program, &config, state).await.ok()?;
        // Missing, mismatched or unused calls mean the replay diverged from the engine.
        if state.global.estimated_geometry
            || state.global.boolean_results.values().any(|calls| !calls.is_empty())
            || state.issues().iter().any(|issue| issue.severity.is_err())
        {
            return None;
        }
        let edges = state.global.replay_edges.take()?;
        let (outcome, memory) = self.finish_mock(state, main).await.ok()?;
        Some((outcome, memory, *edges))
    }

    /// Execute KCL on the engine, retaining this connection for follow-up commands.
    /// `state` holds only client-side follow-up settings, not interpreter memory.
    pub async fn execute_remote_project(
        &self,
        program: &Program,
        state: &mut ExecState,
    ) -> Result<ExecOutcome, KclErrorWithOutputs> {
        self.execute_remote_project_with_source(program, state)
            .await
            .map(|(outcome, _)| outcome)
    }

    /// Execute KCL on the engine and return the uploaded project for source-based commands.
    pub async fn execute_remote_project_with_source(
        &self,
        program: &Program,
        state: &mut ExecState,
    ) -> Result<(ExecOutcome, KclProject), KclErrorWithOutputs> {
        let project = UploadedProject::collect(self, program)
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;
        self.execute_uploaded_project(program, state, project).await
    }

    async fn execute_uploaded_project(
        &self,
        program: &Program,
        state: &mut ExecState,
        project: UploadedProject,
    ) -> Result<(ExecOutcome, KclProject), KclErrorWithOutputs> {
        self.engine
            .validate_session(&self.engine_batch, SourceRange::default())
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let id = uuid::Uuid::new_v4();
        let range = SourceRange::synthetic();
        self.cache.bump_engine_scene_generation().await;
        let engine_scene_generation = self.cache.engine_scene_generation().await;
        let response = self
            .engine
            .transport
            .inner_send_modeling_cmd(
                id,
                range,
                WebSocketRequest::exec_kcl_project(
                    id,
                    project.request.clone(),
                    kittycad_modeling_cmds::exec_kcl::ExecKclParams::default(),
                ),
                Default::default(),
            )
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;
        self.engine
            .validate_session(&self.engine_batch, range)
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let response = self
            .engine
            .parse_websocket_response(response, range)
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let OkWebSocketResponseData::ExecKclProject { result } = response else {
            return Err(KclErrorWithOutputs::no_outputs(remote_error(
                "Engine did not return an ExecKclProject response. Update Engine to support remote KCL execution.",
            )));
        };
        let outcome = project.outcome(*result, engine_scene_generation)?;

        state.mod_local.settings = program
            .meta_settings()
            .map_err(KclErrorWithOutputs::no_outputs)?
            .unwrap_or_default();
        state.mod_local.id_generator = IdGenerator::remote_session();
        *self.engine.get_default_planes().write().await = outcome.default_planes.clone();
        // The engine executes without client graphics settings. Reapply them before
        // snapshots, including overrides such as highlight_edges=False.
        let grid_scale = if self.settings.fixed_size_grid {
            GridScaleBehavior::Fixed(Some(state.length_unit()))
        } else {
            GridScaleBehavior::ScaleWithZoom
        };
        self.engine
            .reapply_settings(
                &self.engine_batch,
                &self.settings,
                range,
                state.id_generator(),
                grid_scale,
            )
            .await
            .map_err(|err| KclErrorWithOutputs::from_error_outcome(err, outcome.clone()))?;
        if !self.settings.geometry_only && self.settings.enable_ssao {
            self.engine
                .send_modeling_cmd(
                    &self.engine_batch,
                    state.next_uuid(),
                    range,
                    &kittycad_modeling_cmds::ModelingCmd::from(
                        kittycad_modeling_cmds::SetOrderIndependentTransparency::builder()
                            .enabled(false)
                            .build(),
                    ),
                )
                .await
                .map_err(|err| KclErrorWithOutputs::from_error_outcome(err, outcome.clone()))?;
        }
        Ok((outcome, project.request))
    }
}

/// Engine still encodes the value of `sketch(on = ...)` as `SketchBlockArgs`,
/// which deserializes as `CallKwArgs`. Restore the indexed path only for a
/// surface created directly in that sketch's argument. The full source range
/// and path must still match the replay before we can use the result.
#[cfg(any(target_arch = "wasm32", test))]
fn restore_sketch_argument_paths(remote: &mut [kcl_api::Object], local: &[kcl_api::Object]) {
    use kcl_api::ObjectKind;
    use kcl_api::SourceRef;
    use kcl_api::Step;

    for object in local {
        if let ObjectKind::Sketch(sketch) = &object.kind
            && let SourceRef::Simple {
                node_path: Some(parent),
                ..
            } = &object.source
            && let Some(surface) = remote.get_mut(sketch.plane.0)
            && matches!(surface.kind, ObjectKind::Plane(_) | ObjectKind::Face(_))
            && let SourceRef::Simple {
                node_path: Some(path), ..
            } = &mut surface.source
            && let Some((last, prefix)) = path.steps.split_last_mut()
            && *last == Step::CallKwArgs
            && prefix == parent.steps.as_slice()
        {
            *last = Step::CallKwArg { index: 0 };
        }
    }
}

#[cfg(any(target_arch = "wasm32", test))]
fn matching_scene(remote: &[kcl_api::Object], local: &[kcl_api::Object]) -> bool {
    remote.len() == local.len()
        && remote.iter().zip(local).all(|(a, b)| {
            a.id == b.id && a.source == b.source && std::mem::discriminant(&a.kind) == std::mem::discriminant(&b.kind)
        })
}

fn remote_error(message: impl Into<String>) -> KclError {
    KclError::new_semantic(KclErrorDetails::new(message.into(), vec![SourceRange::synthetic()]))
}

/// Normalize uploaded virtual paths without accessing the host filesystem.
fn normalize(path: &TypedPath) -> TypedPath {
    #[cfg(target_arch = "wasm32")]
    {
        TypedPath(path.0.normalize())
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        TypedPath(PathBuf::from(
            typed_path::TypedPath::derive(path.0.as_os_str().as_encoded_bytes())
                .normalize()
                .to_string_lossy()
                .as_ref(),
        ))
    }
}

struct UploadedProject {
    request: KclProject,
    /// Original client filenames in the same order as the upload files.
    original_paths: IndexMap<String, TypedPath>,
    inline: bool,
}

impl UploadedProject {
    async fn collect(ctx: &ExecutorContext, program: &Program) -> Result<Self, KclError> {
        #[cfg(not(target_arch = "wasm32"))]
        let cwd = TypedPath(std::env::current_dir().map_err(|err| remote_error(err.to_string()))?);
        #[cfg(target_arch = "wasm32")]
        let cwd = TypedPath::default();
        let absolute = |path: &TypedPath| {
            if path.is_absolute() {
                path.clone()
            } else {
                cwd.join_typed(path)
            }
        };
        let root = normalize(&ctx.settings.current_file.as_ref().map(absolute).unwrap_or_else(|| {
            ctx.settings
                .project_directory
                .as_ref()
                .map(absolute)
                .unwrap_or_else(|| cwd.clone())
                .join(&format!("__zoo_kcl_{}.kcl", uuid::Uuid::new_v4()))
        }));
        let mut files = IndexMap::new();
        files.insert(root.clone(), program.original_file_contents.as_bytes().to_vec());
        let mut pending = VecDeque::from([(root.clone(), Cow::Borrowed(program), Vec::<TypedPath>::new())]);
        while let Some((path, program, ancestors)) = pending.pop_front() {
            #[cfg(not(target_arch = "wasm32"))]
            let mut ancestors = ancestors;
            #[cfg(not(target_arch = "wasm32"))]
            if let Ok(real_path) = tokio::fs::canonicalize(&path.0).await.map(TypedPath) {
                if ancestors.contains(&real_path) {
                    continue;
                }
                ancestors.push(real_path);
            }
            let imports = std::cell::RefCell::new(Vec::new());
            crate::walk::walk(&program.ast, |node| {
                if let crate::walk::Node::ImportStatement(import) = node {
                    match &import.path {
                        ImportPath::Kcl { filename } => imports.borrow_mut().push((filename.clone(), true)),
                        ImportPath::Foreign { path } => imports.borrow_mut().push((path.clone(), false)),
                        ImportPath::Std { .. } => {}
                    }
                }
                Ok::<_, KclError>(true)
            })
            .map_err(|err| remote_error(err.to_string()))?;
            for (import, is_kcl) in imports.into_inner() {
                reject_absolute_import(&import.to_string())?;
                let imported_path = normalize(&path.parent().unwrap_or_default().join_typed(&import));
                if files.contains_key(&imported_path) {
                    continue;
                }
                // Leave missing files and invalid modules to the engine so its
                // diagnostics retain the correct source ranges and partial output.
                let Ok(bytes) = ctx.fs.read(&imported_path, SourceRange::synthetic()).await else {
                    continue;
                };
                if is_kcl {
                    if let Ok(source) = std::str::from_utf8(&bytes)
                        && let Ok(imported) = Program::parse_no_errs(source)
                    {
                        pending.push_back((imported_path.clone(), Cow::Owned(imported), ancestors.clone()));
                    }
                } else if imported_path
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("gltf") || ext.eq_ignore_ascii_case("glb"))
                    && !bytes.starts_with(b"glTF")
                    && let Ok(gltf) = gltf_json::Root::from_slice(&bytes)
                {
                    for buffer in gltf.buffers {
                        if let Some(uri) = buffer.uri
                            && !uri.starts_with("data:")
                        {
                            reject_absolute_import(&uri)?;
                            let buffer_path = normalize(&imported_path.parent().unwrap_or_default().join(&uri));
                            if let Ok(data) = ctx.fs.read(&buffer_path, SourceRange::synthetic()).await {
                                files.entry(buffer_path).or_insert(data);
                            }
                        }
                    }
                }
                files.insert(imported_path, bytes);
            }
        }

        // A common root keeps relative parent imports inside the uploaded project.
        let mut directory = root.parent().unwrap_or_default();
        for path in files.keys() {
            while !path.starts_with(&directory) {
                if !directory.0.pop() {
                    return Err(remote_error("Imported files do not share a project root"));
                }
            }
        }
        let relative = |path: &TypedPath| -> Result<String, KclError> {
            path.0
                .strip_prefix(&directory.0)
                .map(|path| path.to_string_lossy().replace('\\', "/"))
                .map_err(|err| remote_error(err.to_string()))
        };
        let entrypoint = safe_path(&relative(&root)?)?;
        let files: IndexMap<_, _> = files
            .into_iter()
            .map(|(path, bytes)| Ok((relative(&path)?, (path, bytes))))
            .collect::<Result<_, KclError>>()?;
        let mut original_paths = IndexMap::with_capacity(files.len());
        let mut upload_files = Vec::with_capacity(files.len());
        for (name, (path, bytes)) in files {
            upload_files.push(KclFile::new(safe_path(&name)?, bytes));
            original_paths.insert(name, path);
        }
        Ok(Self {
            request: KclProject::new(upload_files, entrypoint),
            original_paths,
            inline: ctx.settings.current_file.is_none(),
        })
    }

    fn file(&self, upload_name: &str) -> Option<(&TypedPath, &[u8])> {
        let (index, _, path) = self.original_paths.get_full(upload_name)?;
        let file = self.request.files.get(index)?;
        Some((path, file.contents.as_slice()))
    }

    fn sources(&self, filenames: &mut IndexMap<ModuleId, ModulePath>) -> IndexMap<ModuleId, ModuleSource> {
        let mut sources = IndexMap::new();
        let entrypoint = self.request.entrypoint.to_string();
        for (id, path) in filenames {
            let source = if id.is_top_level() {
                self.file(&entrypoint).map(|(original, bytes)| {
                    *path = if self.inline {
                        ModulePath::Main
                    } else {
                        ModulePath::Local {
                            value: original.clone(),
                            original_import_path: None,
                        }
                    };
                    bytes
                })
            } else {
                match path {
                    ModulePath::Main => self.file(&entrypoint).map(|(_, bytes)| bytes),
                    ModulePath::Local { value, .. } => {
                        let name = normalize(value).to_string_lossy().replace('\\', "/");
                        self.file(&name).map(|(original, bytes)| {
                            *value = original.clone();
                            bytes
                        })
                    }
                    ModulePath::Std { value } => crate::modules::read_std(value).map(str::as_bytes),
                }
            };
            if let Some(source) = source.and_then(|source| std::str::from_utf8(source).ok()) {
                sources.insert(
                    *id,
                    ModuleSource {
                        path: path.clone(),
                        source: source.to_owned(),
                    },
                );
            }
        }
        sources
    }

    fn outcome(
        &self,
        result: Result<ExecKclProjectOk, ExecKclProjectErr>,
        engine_scene_generation: usize,
    ) -> Result<ExecOutcome, KclErrorWithOutputs> {
        let mut response = match result {
            Ok(response) => response,
            Err(response) => {
                if let Some(mut error) = response.error {
                    self.restore_entrypoint_name(&mut error.details_mut().message);
                    let mut error = KclErrorWithOutputs::no_outputs(error);
                    error.non_fatal = response.non_fatal;
                    for issue in &mut error.non_fatal {
                        self.restore_entrypoint_name(&mut issue.message);
                    }
                    error.variables = response.variables;
                    error.operations = OperationsByModule {
                        map: response.operations,
                    };
                    error.artifact_graph = response.artifact_graph;
                    error.scene_objects = response.scene_objects;
                    error.filenames = response.filenames;
                    error.source_files = self.sources(&mut error.filenames);
                    error.default_planes = response.default_planes.map(|planes| *planes);
                    error.engine_scene_generation = Some(engine_scene_generation);
                    return Err(error);
                }
                // Completed execution with non-fatal errors still returns an
                // outcome, as the local interpreter does.
                ExecKclProjectOk::builder()
                    .variables(response.variables)
                    .operations(response.operations)
                    .artifact_graph(response.artifact_graph)
                    .scene_objects(response.scene_objects)
                    .filenames(response.filenames)
                    .issues(response.non_fatal)
                    .maybe_default_planes(response.default_planes)
                    .build()
            }
        };
        for issue in &mut response.issues {
            self.restore_entrypoint_name(&mut issue.message);
        }
        let mut filenames = response.filenames;
        let source_files = self.sources(&mut filenames);
        Ok(ExecOutcome {
            variables: response.variables,
            operations: OperationsByModule {
                map: response.operations,
            },
            artifact_graph: response.artifact_graph,
            named_views: None,
            scene_objects: response.scene_objects,
            source_range_to_object: Default::default(),
            var_solutions: Default::default(),
            refactor_metadata: Default::default(),
            issues: response.issues,
            filenames,
            engine_scene_generation,
            source_files,
            default_planes: response.default_planes.map(|planes| *planes),
            #[cfg(test)]
            test_program_memory: Default::default(),
        })
    }

    fn restore_entrypoint_name(&self, message: &mut String) {
        let upload_name = self.request.entrypoint.to_string();
        let client_name = if self.inline {
            "main".to_owned()
        } else {
            self.original_paths
                .get(&upload_name)
                .map(TypedPath::to_string_lossy)
                .unwrap_or_else(|| upload_name.clone())
        };
        *message = message.replace(&format!("`{upload_name}`"), &format!("`{client_name}`"));
    }
}

fn reject_absolute_import(path: &str) -> Result<(), KclError> {
    if typed_path::UnixPath::new(path).is_absolute() || typed_path::WindowsPath::new(path).has_root() {
        return Err(remote_error(format!(
            "Absolute import paths are not supported by engine execution: {path}"
        )));
    }
    Ok(())
}

fn safe_path(path: &str) -> Result<SafeFilepath, KclError> {
    path.parse()
        .map_err(|err| remote_error(format!("Cannot upload project path {path}: {err}")))
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use std::sync::Arc;

    use kittycad_modeling_cmds::ModelingCmd;
    use kittycad_modeling_cmds::format::Export3dFormat;
    use kittycad_modeling_cmds::format::KclExportFormat;
    use kittycad_modeling_cmds::format::SldprtExportOptions;
    use kittycad_modeling_cmds::websocket::WebSocketResponse;

    use super::*;
    use crate::ExecutorSettings;
    use crate::engine_connection::EngineManager;
    use crate::engine_connection::EngineTransport;
    use crate::frontend::api::FileId;
    use crate::frontend::api::ProjectId;
    use crate::frontend::api::Version;
    use crate::frontend::sketch::SketchApi;

    const ROOT: &str = "@settings(kclVersion = 3.0)\nimport \"sub/main.kcl\"\nvalue = 1\n";

    async fn project() -> (tempfile::TempDir, UploadedProject) {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("sub")).unwrap();
        std::fs::write(
            dir.path().join("sub/main.kcl"),
            "@settings(kclVersion = 3.0)\nimport \"main.kcl\"\nexport value = 2\n",
        )
        .unwrap();
        std::fs::write(dir.path().join("main.kcl"), ROOT).unwrap();
        std::fs::write(dir.path().join("unrelated.txt"), "must not upload").unwrap();
        let ctx = ExecutorContext::new_mock(Some(ExecutorSettings {
            current_file: Some(TypedPath(dir.path().join("main.kcl"))),
            ..Default::default()
        }))
        .await;
        let uploaded = UploadedProject::collect(&ctx, &Program::parse_no_errs(ROOT).unwrap())
            .await
            .unwrap();
        (dir, uploaded)
    }

    fn response() -> ExecKclProjectOk {
        ExecKclProjectOk::builder()
            .artifact_graph(Default::default())
            .variables(Default::default())
            .operations(Default::default())
            .issues(Vec::new())
            .scene_objects(Vec::new())
            .filenames(IndexMap::from([
                (
                    ModuleId::default(),
                    ModulePath::Local {
                        value: "main.kcl".into(),
                        original_import_path: None,
                    },
                ),
                (
                    ModuleId::from_usize(1),
                    ModulePath::Local {
                        value: "sub/main.kcl".into(),
                        original_import_path: Some("sub/main.kcl".into()),
                    },
                ),
            ]))
            .build()
    }

    #[tokio::test]
    async fn uploads_only_dependencies_and_stops_at_cycles() {
        let (_, project) = project().await;
        assert_eq!(project.request.entrypoint.to_string(), "main.kcl");
        assert_eq!(
            project
                .request
                .files
                .iter()
                .map(|file| file.path.to_string())
                .collect::<Vec<_>>(),
            ["main.kcl", "sub/main.kcl"]
        );
    }

    #[tokio::test]
    async fn reconstructs_sources_from_uploaded_bytes_after_files_change() {
        let (dir, project) = project().await;
        std::fs::write(dir.path().join("main.kcl"), "changed").unwrap();
        let outcome = project.outcome(Ok(response()), 1).unwrap();
        assert_eq!(outcome.source_files[&ModuleId::default()].source, ROOT);
        assert_eq!(
            outcome.filenames[&ModuleId::default()].to_string(),
            dir.path().join("main.kcl").display().to_string()
        );
        assert_eq!(outcome.source_files.len(), 2);
    }

    #[tokio::test]
    async fn diagnostics_keep_the_client_entrypoint_name() {
        let ctx = ExecutorContext::new_mock(None).await;
        let program = Program::parse_no_errs("@settings(kclVersion = 3.0)\nvalue = 1").unwrap();
        let project = UploadedProject::collect(&ctx, &program).await.unwrap();
        let error = project
            .outcome(
                Err(ExecKclProjectErr::error_before_execution(remote_error(format!(
                    "The entry point `{}` failed",
                    project.request.entrypoint
                )))),
                1,
            )
            .unwrap_err();
        assert_eq!(error.error.message(), "The entry point `main` failed");
    }

    #[tokio::test]
    async fn retains_partial_output_on_fatal_errors_and_all_nonfatal_issues() {
        let (_, project) = project().await;
        let success = response();
        let mut warning = crate::CompilationIssue::err(SourceRange::synthetic(), "keep warning");
        warning.severity = crate::errors::Severity::Warning;
        let error = project
            .outcome(
                Err(ExecKclProjectErr::builder()
                    .error(remote_error("failed"))
                    .non_fatal(vec![warning.clone()])
                    .variables(success.variables)
                    .operations(success.operations)
                    .artifact_graph(success.artifact_graph)
                    .scene_objects(success.scene_objects)
                    .filenames(success.filenames)
                    .build()),
                1,
            )
            .unwrap_err();
        assert_eq!(error.non_fatal, [warning.clone()]);
        assert_eq!(error.engine_scene_generation, Some(1));
        assert_eq!(error.source_files.len(), 2);
        let response = response();
        let outcome = project
            .outcome(
                Err(ExecKclProjectErr::builder()
                    .non_fatal(vec![warning.clone()])
                    .variables(response.variables)
                    .operations(response.operations)
                    .artifact_graph(response.artifact_graph)
                    .scene_objects(response.scene_objects)
                    .filenames(response.filenames)
                    .build()),
                1,
            )
            .unwrap();
        assert_eq!(outcome.issues, [warning]);
        assert_eq!(outcome.engine_scene_generation, 1);
    }

    #[test]
    fn absolute_imports_are_rejected_on_all_platforms() {
        for path in ["/tmp/part.kcl", "C:\\project\\part.kcl", "\\\\server\\part.kcl"] {
            assert!(reject_absolute_import(path).is_err(), "{path}");
        }
        reject_absolute_import("../part.kcl").unwrap();
    }

    #[tokio::test]
    async fn includes_gltf_buffers_without_interpreting_them_as_modules() {
        let dir = tempfile::tempdir().unwrap();
        let source = "@settings(kclVersion = 3.0)\nimport \"shape.gltf\" as shape\n";
        std::fs::write(
            dir.path().join("shape.gltf"),
            r#"{"asset":{"version":"2.0"},"buffers":[{"uri":"buffer.bin","byteLength":4}]}"#,
        )
        .unwrap();
        std::fs::write(dir.path().join("buffer.bin"), [0, 255, 1, 2]).unwrap();
        let ctx = ExecutorContext::new_mock(Some(ExecutorSettings {
            current_file: Some(TypedPath(dir.path().join("main.kcl"))),
            ..Default::default()
        }))
        .await;
        let project = UploadedProject::collect(&ctx, &Program::parse_no_errs(source).unwrap())
            .await
            .unwrap();
        assert_eq!(project.file("buffer.bin").unwrap().1, [0, 255, 1, 2]);
    }

    #[tokio::test]
    async fn uploaded_nested_entrypoints_resolve_parent_relative_assets() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("sub")).unwrap();
        let code = "@settings(kclVersion = 3.0)\nimport \"../part.step\" as part\n";
        std::fs::write(dir.path().join("part.step"), b"step file sent to the engine").unwrap();
        let client = ExecutorContext::new_mock(Some(ExecutorSettings {
            current_file: Some(TypedPath(dir.path().join("sub/main.kcl"))),
            ..Default::default()
        }))
        .await;
        let program = Program::parse_no_errs(code).unwrap();
        let project = UploadedProject::collect(&client, &program).await.unwrap().request;
        let entrypoint = TypedPath::new(&project.entrypoint.to_string());
        let files = crate::InMemoryFiles::new(
            project
                .files
                .into_iter()
                .map(|file| (file.path.to_string(), file.contents))
                .collect(),
        );
        // This is the same filesystem and directory setup used by the engine,
        // with a mock modeling transport so no external process is required.
        let ctx = ExecutorContext::new_with_engine_and_fs(
            Arc::new(EngineManager::new_mock()),
            crate::new_file_system_handle(files),
            ExecutorSettings {
                project_directory: entrypoint.parent(),
                current_file: Some(entrypoint),
                geometry_only: true,
                ..Default::default()
            },
        );
        let mut state = ExecState::new(&ctx);
        ctx.run(&program, &mut state).await.unwrap();
    }

    type Requests = Arc<tokio::sync::Mutex<Vec<WebSocketRequest>>>;

    enum TestTransport {
        Record(Requests),
        ExecuteProject(Option<Requests>),
        FixedProject {
            result: Box<ExecKclProjectOk>,
            requests: Requests,
        },
    }

    impl ExecutorContext {
        // Use the KCL version under test on both sides of the project protocol.
        // Only the producer talks to the geometry engine. It has its own cache.
        pub(crate) fn for_remote_sketch_tests() -> Self {
            let mut engine = EngineManager::new_mock();
            engine.transport = Arc::new(Box::new(TestTransport::ExecuteProject(None)));
            Self::new_with_engine(
                Arc::new(engine),
                ExecutorSettings {
                    geometry_only: true,
                    ..Default::default()
                },
            )
        }
    }

    async fn execute_test_project(project: &KclProject) -> ExecKclProjectOk {
        let [file] = project.files.as_slice() else {
            panic!("expected a single-file sketch")
        };
        let program = Program::parse_no_errs(std::str::from_utf8(&file.contents).unwrap()).unwrap();
        let ctx = ExecutorContext::new_geometry_only_with_version(program.language_version().unwrap())
            .await
            .unwrap();
        let mut state = ExecState::new(&ctx);
        let (main, _) = ctx.run(&program, &mut state).await.unwrap();
        let outcome = state.into_exec_outcome(main, &ctx).await.unwrap();
        ctx.close().await;
        ExecKclProjectOk::builder()
            .artifact_graph(outcome.artifact_graph)
            .variables(outcome.variables)
            .operations(outcome.operations.map)
            .issues(outcome.issues)
            .scene_objects(outcome.scene_objects)
            .filenames(outcome.filenames)
            .maybe_default_planes(outcome.default_planes.map(Box::new))
            .build()
    }

    #[async_trait::async_trait]
    impl EngineTransport for TestTransport {
        async fn inner_fire_modeling_cmd(
            &self,
            _: uuid::Uuid,
            _: SourceRange,
            _: WebSocketRequest,
            _: std::collections::HashMap<uuid::Uuid, SourceRange>,
        ) -> Result<(), KclError> {
            panic!("unexpected unawaited command")
        }
        async fn inner_send_modeling_cmd(
            &self,
            id: uuid::Uuid,
            _: SourceRange,
            request: WebSocketRequest,
            _: std::collections::HashMap<uuid::Uuid, SourceRange>,
        ) -> Result<WebSocketResponse, KclError> {
            let response = match &request {
                WebSocketRequest::ExecKclProject { project, .. } => OkWebSocketResponseData::ExecKclProject {
                    result: Box::new(Ok(match self {
                        Self::Record(_) => response(),
                        Self::ExecuteProject(_) => execute_test_project(project).await,
                        Self::FixedProject { result, .. } => (**result).clone(),
                    })),
                },
                WebSocketRequest::ModelingCmdReq(request) if matches!(&request.cmd, ModelingCmd::Export3d(_)) => {
                    OkWebSocketResponseData::Export { files: Vec::new() }
                }
                _ => OkWebSocketResponseData::Modeling {
                    modeling_response: kittycad_modeling_cmds::ok_response::OkModelingCmdResponse::Empty {},
                },
            };
            if let Self::Record(requests) | Self::ExecuteProject(Some(requests)) | Self::FixedProject { requests, .. } =
                self
            {
                requests.lock().await.push(request);
            }
            Ok(WebSocketResponse::success(Some(id), response))
        }
        async fn close(&self) -> Result<(), crate::engine_connection::TransportCloseError> {
            Ok(())
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn replay_requires_all_and_only_the_boolean_calls_that_ran() {
        use crate::csg_test_fixtures::CsgFixture;

        let program = Program::parse_no_errs(CsgFixture::UnionAddOperator.source()).unwrap();
        let ctx = ExecutorContext::for_remote_sketch_tests();
        let mock = ExecutorContext::new_mock(None).await;
        let build = ctx.execute_editor_project(&program, &mock).await.unwrap();
        let calls = &build.artifact_graph.boolean_results;
        let cached = ctx.cache.read_old_memory_var("result").await.unwrap();
        assert_eq!(cached.as_solid().unwrap().value_id, calls[0].command_id);
        assert!(
            mock.replay_editor_project(&program, &[], Default::default())
                .await
                .is_none()
        );
        let extra = [calls[0].clone(), calls[0].clone()];
        assert!(
            mock.replay_editor_project(&program, &extra, Default::default())
                .await
                .is_none()
        );

        let mut wrong = calls.clone();
        wrong[0].operation = kcl_api::artifact::CompositeSolidSubType::Split;
        assert!(
            mock.replay_editor_project(&program, &wrong, Default::default())
                .await
                .is_none()
        );
        wrong[0] = calls[0].clone();
        wrong[0].source_range = SourceRange::synthetic();
        assert!(
            mock.replay_editor_project(&program, &wrong, Default::default())
                .await
                .is_none()
        );
    }

    #[tokio::test]
    async fn editor_preserves_command_variables_when_replay_is_rejected() {
        let mut unused_call = response();
        unused_call.artifact_graph.boolean_results.push(BooleanResult {
            module_id: ModuleId::default(),
            source_range: SourceRange::synthetic(),
            operation: kcl_api::artifact::CompositeSolidSubType::Subtract,
            command_id: uuid::Uuid::new_v4(),
            output_ids: Vec::new(),
        });
        let mut different_scene = response();
        different_scene.scene_objects.push(kcl_api::Object::placeholder(
            kcl_api::ObjectId(0),
            SourceRange::synthetic(),
            None,
        ));

        for mut result in [unused_call, different_scene] {
            let requests = Arc::new(tokio::sync::Mutex::new(Vec::new()));
            // Supply the authoritative value even when the local replay disagrees.
            result.variables.insert(
                "width".into(),
                crate::execution::KclValueView::Number {
                    value: 10.0,
                    ty: kcl_api::NumericType::Known(kcl_api::UnitType::Length(kcl_api::UnitLength::Millimeters)),
                },
            );
            let mut engine = EngineManager::new_mock();
            engine.transport = Arc::new(Box::new(TestTransport::FixedProject {
                result: Box::new(result),
                requests: requests.clone(),
            }));
            let ctx = ExecutorContext::new_with_engine(
                Arc::new(engine),
                ExecutorSettings {
                    geometry_only: true,
                    ..Default::default()
                },
            );
            let mock = ExecutorContext::new_mock(None).await.with_cache(ctx.cache.clone());
            let program = Program::parse_no_errs("@settings(kclVersion = 3.0)\nwidth = 9mm").unwrap();
            let outcome = ctx.execute_editor_project(&program, &mock).await.unwrap();
            let mut frontend = crate::frontend::FrontendState::new();
            frontend.accept_execution(program, Ok(outcome)).unwrap();
            let input = Program::parse_no_errs("__result__ = width * 2").unwrap();
            let evaluated = frontend.evaluate_expression(&mock, input).await.unwrap();
            assert_eq!(
                evaluated.variables["__result__"],
                crate::execution::KclValueView::Number {
                    value: 20.0,
                    ty: kcl_api::NumericType::Known(kcl_api::UnitType::Length(kcl_api::UnitLength::Millimeters)),
                }
            );
            assert!(!ctx.cache.has_remote_execution().await);
            assert!(ctx.cache.read_old_memory().await.is_none());
            assert!(matches!(
                requests.lock().await.as_slice(),
                [WebSocketRequest::ExecKclProject { .. }]
            ));
            ctx.cache.clear_mem_cache().await;
            let input = Program::parse_no_errs("__result__ = width * 2").unwrap();
            frontend.evaluate_expression(&mock, input).await.unwrap_err();
        }
    }

    #[tokio::test]
    async fn remote_warning_tracks_the_expression_after_indentation() {
        let source = "@settings(kclVersion = 3.0)\na = PI * 2";
        let program = Program::parse_no_errs(source).unwrap();
        let mock = ExecutorContext::new_mock(None).await;
        let outcome = mock.run_mock(&program, &Default::default()).await.unwrap();
        let ctx = ExecutorContext::new_with_engine(Arc::new(EngineManager::new_mock()), Default::default())
            .for_project_execution()
            .await
            .unwrap();
        ctx.cache
            .store_remote(crate::execution::cache::RemoteExecution {
                program,
                settings: ctx.settings.clone(),
                outcome,
                memory: mock.cache.read_old_memory().await.unwrap(),
            })
            .await;

        let trailing = Program::parse_no_errs(&format!("{source}  \n")).unwrap();
        let cached = ctx.reuse_remote(&trailing).await.unwrap().unwrap();
        assert_eq!(cached.issues[0].tag, crate::errors::Tag::UnknownNumericUnits);

        let same_position = Program::parse_no_errs("@settings(kclVersion = 3.0)\na  =PI * 2").unwrap();
        assert!(ctx.reuse_remote(&same_position).await.unwrap().is_some());

        let indented = "@settings(kclVersion = 3.0)\n    a = PI * 2";
        let edited = Program::parse_no_errs(indented).unwrap();
        let result = ctx.run_with_caching(edited).await.unwrap();
        assert_eq!(result.issues[0].tag, crate::errors::Tag::UnknownNumericUnits);
        let range = result.issues[0].source_range;
        assert_eq!(&indented[range.start()..range.end()], "PI * 2");
    }

    #[tokio::test]
    async fn editor_keeps_replayed_memory_without_a_second_build() {
        let requests = Arc::new(tokio::sync::Mutex::new(Vec::new()));
        let mut engine = EngineManager::new_mock();
        engine.transport = Arc::new(Box::new(TestTransport::Record(requests.clone())));
        let ctx = ExecutorContext::new_with_engine(
            Arc::new(engine),
            ExecutorSettings {
                geometry_only: true,
                ..Default::default()
            },
        );
        let mock = ExecutorContext::new_mock(None).await;
        let program = Program::parse_no_errs("@settings(kclVersion = 3.0)\nwidth = 42").unwrap();
        let outcome = ctx.execute_editor_project(&program, &mock).await.unwrap();
        assert!(ctx.cache.read_old_memory_var("width").await.is_some());
        assert!(!ctx.cache.has_cached_execution().await);
        let count = requests.lock().await.len();
        assert_eq!(count, 1);
        let whitespace = Program::parse_no_errs("@settings(kclVersion = 3.0)\nwidth = 42\n  \n").unwrap();
        ctx.execute_editor_project(&whitespace, &mock).await.unwrap();
        let mut frontend = crate::frontend::FrontendState::new();
        frontend.accept_execution(program.clone(), Ok(outcome)).unwrap();
        let (_, _, sketch) = frontend
            .new_sketch(
                &ctx,
                ProjectId(0),
                FileId(0),
                Version(0),
                kcl_api::SketchCtor {
                    on: kcl_api::Plane::Default(crate::engine::PlaneName::Xy),
                },
            )
            .await
            .unwrap();
        let local = mock.clone().with_cache(ctx.cache.clone());
        frontend
            .edit_sketch(&local, ProjectId(0), FileId(0), Version(0), sketch)
            .await
            .unwrap();
        assert!(matches!(
            ctx.cache.read_old_memory_var("width").await,
            Some(crate::execution::KclValue::Number { value: 42.0, .. })
        ));
        assert!(ctx.cache.prepared_drag().await.is_some());
        ctx.run_with_caching(program.clone()).await.unwrap();
        assert!(ctx.cache.prepared_drag().await.is_none());
        assert_eq!(requests.lock().await.len(), count);
        ctx.bust_cache().await;
        ctx.execute_editor_project(&program, &mock).await.unwrap();
        assert_eq!(requests.lock().await.len(), count + 1);
        assert!(matches!(
            requests.lock().await.first(),
            Some(WebSocketRequest::ExecKclProject { .. })
        ));

        requests.lock().await.clear();
        assert!(ctx.cache.read_old_memory_var("width").await.is_some());
        // The recording peer omits the edge arguments and scene objects.
        let tagged = Program::parse_no_errs(&format!(
            "{TAGGED_PLATE}result = fillet(body, radius = 1mm, tags = [r.tags.left])"
        ))
        .unwrap();
        let outcome = ctx.execute_editor_project(&tagged, &mock).await.unwrap();
        assert!(outcome.named_views.is_some());
        assert!(outcome.refactor_metadata.is_empty());
        assert!(ctx.cache.read_old_memory().await.is_none());
        assert!(ctx.reuse_remote(&tagged).await.unwrap().is_none());
        ctx.execute_editor_project(&Program::empty(), &mock).await.unwrap();
        assert!(!ctx.cache.has_cached_execution().await);
        assert!(matches!(
            requests.lock().await.as_slice(),
            [
                WebSocketRequest::ExecKclProject { .. },
                WebSocketRequest::ExecKclProject { .. }
            ]
        ));
    }

    const TAGGED_PLATE: &str = r#"@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
    bottom = line(start = [0mm, 0mm], end = [30mm, 0mm])
    right = line(start = [30mm, 0mm], end = [30mm, 20mm])
    top = line(start = [30mm, 20mm], end = [0mm, 20mm])
    left = line(start = [0mm, 20mm], end = [0mm, 0mm])
}
r = region(point = [15mm, 10mm], sketch = profile)
body = extrude(r, length = 12mm, tagEnd = $topCap)
"#;

    #[tokio::test(flavor = "multi_thread")]
    async fn edge_confirmation_reuses_boolean_results_without_rebuilding_geometry() {
        use crate::csg_test_fixtures::CsgFixture;

        let requests = Arc::new(tokio::sync::Mutex::new(Vec::new()));
        let mut engine = EngineManager::new_mock();
        engine.transport = Arc::new(Box::new(TestTransport::ExecuteProject(Some(requests.clone()))));
        let ctx = ExecutorContext::new_with_engine(
            Arc::new(engine),
            ExecutorSettings {
                geometry_only: true,
                ..Default::default()
            },
        );
        let mock = ExecutorContext::new_mock(None).await;
        let union = CsgFixture::UnionAddOperator.source().split_once('\n').unwrap().1;
        for radius in [1, 2] {
            let program = Program::parse_no_errs(&format!(
                "{TAGGED_PLATE}saved = getOppositeEdge(r.tags.left)\ncut = fillet(body, radius = {radius}mm, tags = [saved])\n{union}"
            )).unwrap();
            let outcome = ctx.execute_editor_project(&program, &mock).await.unwrap();
            let [call] = outcome.artifact_graph.boolean_results.as_slice() else {
                panic!("expected one union");
            };
            let cached = ctx.cache.read_old_memory_var("result").await.unwrap();
            assert_eq!(cached.as_solid().unwrap().value_id, call.command_id);
            let crate::execution::KclValueView::Uuid { value: edge } = outcome.variables["saved"] else {
                panic!("expected a resolved edge");
            };
            assert!(
                matches!(ctx.cache.read_old_memory_var("saved").await, Some(crate::execution::KclValue::Uuid { value, .. }) if value == edge)
            );
            ctx.execute_editor_project(&program, &mock).await.unwrap();
            assert!(matches!(
                requests.lock().await.as_slice(),
                [WebSocketRequest::ExecKclProject { .. }]
            ));
            requests.lock().await.clear();
        }
    }

    #[tokio::test]
    async fn editor_replay_defers_edge_cuts_but_not_face_planes() {
        let ctx = ExecutorContext::new_mock(None).await;
        for cut in [
            "fillet(body, radius = 1mm, tags = [r.tags.left, r.tags.right])",
            "chamfer(body, length = 1mm, tags = [r.tags.left])",
            "fillet(body, radius = 1mm, tags = [r.tags.left, getOppositeEdge(r.tags.left)])",
            "chamfer(body, length = 1mm, tags = getCommonEdge(faces = [r.tags.right, topCap]))",
        ] {
            let program = Program::parse_no_errs(&format!("{TAGGED_PLATE}result = {cut}")).unwrap();
            let (local, _, _) = ctx
                .replay_editor_project(&program, &[], Default::default())
                .await
                .expect(cut);
            assert!(local.refactor_metadata.is_empty());
        }
        let program = Program::parse_no_errs(&format!("{TAGGED_PLATE}result = planeOf(body, face = END)")).unwrap();
        assert!(
            ctx.replay_editor_project(&program, &[], Default::default())
                .await
                .is_none()
        );
    }

    #[tokio::test]
    async fn editor_uses_engine_edge_ids_for_tagged_cuts_and_stored_helpers() {
        use kcl_api::EdgeCutView;
        use kcl_api::KclValueView;

        use crate::execution::KclValue;
        use crate::execution::RefactorMetadata;

        let mock = ExecutorContext::new_mock(None).await;
        let direct = Program::parse_no_errs(&format!(
            "{TAGGED_PLATE}result = fillet(body, radius = 1mm, tags = [r.tags.left, r.tags.right])"
        ))
        .unwrap();
        let ctx = crate::test_server::new_context(true, None, true, direct.language_version().unwrap())
            .await
            .unwrap();
        // A previous opt-out build must not pin subsequent edits to local execution.
        ctx.run_with_caching(direct.clone()).await.unwrap();
        assert!(ctx.cache.has_cached_execution().await);
        let plane = Program::parse_no_errs(&format!("{TAGGED_PLATE}p = planeOf(body, face = END)")).unwrap();
        let before = ctx.cache.engine_scene_generation().await;
        let outcome = ctx.execute_editor_project(&plane, &mock).await.unwrap();
        assert_eq!(ctx.cache.engine_scene_generation().await, before + 1);
        assert!(matches!(outcome.variables["p"], KclValueView::Plane { .. }));
        assert!(ctx.cache.read_old_memory().await.is_none());
        assert!(!ctx.cache.has_cached_execution().await);
        let blank = ctx.execute_editor_project(&Program::empty(), &mock).await.unwrap();
        assert!(blank.scene_objects.is_empty());
        assert!(!blank.variables.contains_key("body"));

        super::edges::FACE_READS.set(0);
        let outcome = ctx.execute_editor_project(&direct, &mock).await.unwrap();
        // One shared traversal plus a direct lookup per input.
        assert_eq!(super::edges::FACE_READS.get(), outcome.artifact_graph.len() + 2);
        assert!(ctx.reuse_remote(&direct).await.unwrap().is_some());
        let [RefactorMetadata::DirectTagFillet(meta)] = outcome.refactor_metadata.as_slice() else {
            panic!("expected direct tag metadata");
        };
        let KclValueView::Solid { value: solid } = &outcome.variables["result"] else {
            panic!("expected a filleted solid");
        };
        assert_eq!(meta.tags.len(), 2);
        assert_eq!(solid.edge_cuts.len(), 2);
        for (tag, cut) in meta.tags.iter().zip(&solid.edge_cuts) {
            let EdgeCutView::Fillet { edge_id, .. } = cut else {
                panic!("expected fillet")
            };
            assert_eq!(tag.edge_id, *edge_id);
            assert!(tag.face_ids.contains(&solid.start_cap_id.unwrap()));
        }

        let helpers = Program::parse_no_errs(&format!(
            r#"{TAGGED_PLATE}saved = getPreviousAdjacentEdge(r.tags.left)
alias = saved
result = chamfer(body, length = 1mm, tags = [
    getOppositeEdge(r.tags.left),
    getNextAdjacentEdge(r.tags.left),
    alias,
    getCommonEdge(faces = [r.tags.right, topCap])
])"#
        ))
        .unwrap();
        super::edges::FACE_READS.set(0);
        let before = ctx.cache.engine_scene_generation().await;
        let outcome = ctx.execute_editor_project(&helpers, &mock).await.unwrap();
        assert_eq!(ctx.cache.engine_scene_generation().await, before + 1);
        // Confirmation repeats the four lookups but never the traversal.
        assert_eq!(super::edges::FACE_READS.get(), outcome.artifact_graph.len() + 2 * 4);
        let cached = ctx.execute_editor_project(&helpers, &mock).await.unwrap();
        assert_eq!(ctx.cache.engine_scene_generation().await, before + 1);
        assert_eq!(cached.refactor_metadata, outcome.refactor_metadata);
        let KclValueView::Solid { value: solid } = &outcome.variables["result"] else {
            panic!("expected a chamfered solid");
        };
        assert_eq!(outcome.refactor_metadata.len(), 4);
        assert_eq!(solid.edge_cuts.len(), 4);
        for cut in &solid.edge_cuts {
            let EdgeCutView::Chamfer { edge_id, .. } = cut else {
                panic!("expected chamfer")
            };
            assert!(outcome.refactor_metadata.iter().any(|m|
                matches!(m, RefactorMetadata::EdgeRefactor(meta) if meta.edge_id == *edge_id && meta.face_ids[0] != meta.face_ids[1])
            ));
        }
        let EdgeCutView::Chamfer { edge_id, .. } = solid.edge_cuts[2] else {
            panic!("expected chamfer")
        };
        for name in ["saved", "alias"] {
            assert!(
                matches!(ctx.cache.read_old_memory_var(name).await, Some(KclValue::Uuid { value, .. }) if value == edge_id)
            );
        }

        let (local, _, edges) = mock
            .replay_editor_project(&helpers, &[], Default::default())
            .await
            .unwrap();
        // A stored helper and its alias must agree with the consumed edge.
        let mut conflicting = cached;
        conflicting.variables.insert(
            "alias".into(),
            KclValueView::Uuid {
                value: uuid::Uuid::new_v4(),
            },
        );
        assert!(
            edges
                .clone()
                .resolve(&local, &conflicting, &mut Default::default())
                .is_none()
        );
        let mut missing = outcome;
        missing.artifact_graph = Default::default();
        assert!(edges.resolve(&local, &missing, &mut Default::default()).is_none());
    }

    #[tokio::test]
    async fn editor_restores_inline_axis_helpers_from_the_consuming_operation() {
        use kcl_api::OpKclValue;
        use kcl_api::Operation;

        use crate::execution::RefactorMetadata;

        let mock = ExecutorContext::new_mock(None).await;
        let ctx = crate::test_server::new_context(true, None, true, crate::KclVersion::V3)
            .await
            .unwrap();
        for (name, code) in [
            (
                "helix",
                "result = helix(axis = getOppositeEdge(r.tags.bottom), revolutions = 1, angleStart = 360deg, radius = 2mm)",
            ),
            (
                "revolve",
                r#"face = faceOf(body, face = topCap)
second = sketch(on = face) {
    circle1 = circle(start = [-1.8mm, -2.23mm], center = [-3.44mm, -2.23mm])
}
section = region(segments = [second.circle1])
result = revolve(section, angle = 180deg, axis = getOppositeEdge(r.tags.left))"#,
            ),
        ] {
            let program = Program::parse_no_errs(&format!("{TAGGED_PLATE}{code}")).unwrap();
            let outcome = ctx.execute_editor_project(&program, &mock).await.unwrap();
            let axis = outcome
                .operations
                .values()
                .flatten()
                .find_map(|op| match op {
                    Operation::StdLibCall {
                        name: function,
                        labeled_args,
                        ..
                    } if function == name => Some(labeled_args.get("axis")?.value()),
                    _ => None,
                })
                .unwrap();
            let OpKclValue::Uuid { value } = axis else {
                panic!("missing {name} edge axis")
            };
            let [RefactorMetadata::EdgeRefactor(meta)] = outcome.refactor_metadata.as_slice() else {
                panic!("missing {name} helper metadata");
            };
            assert_eq!(meta.edge_id, *value);
            assert_ne!(meta.face_ids[0], meta.face_ids[1]);
            assert!(ctx.reuse_remote(&program).await.unwrap().is_some());
        }
    }

    #[tokio::test]
    async fn editor_replay_assigns_import_ids_before_the_prelude() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("button.kcl");
        std::fs::write(
            &path,
            r#"@settings(kclVersion = 3.0, experimentalFeatures = allow)
export fn button() {
    return sketch(on = XY) {
        p = point(at = [var 0mm, var 1mm])
    }
}
"#,
        )
        .unwrap();
        let program = Program::parse_no_errs(
            r#"@settings(kclVersion = 3.0, experimentalFeatures = allow)
import button from "button.kcl"
part = button()
"#,
        )
        .unwrap();
        let mut settings = ExecutorSettings::default();
        settings.with_current_file(TypedPath(dir.path().join("main.kcl")));
        let ctx = ExecutorContext::new_mock(Some(settings)).await;
        let (outcome, memory, _) = ctx
            .replay_editor_project(&program, &[], Default::default())
            .await
            .unwrap();
        let id = ModuleId::from_usize(1);
        assert!(matches!(&outcome.filenames[&id], ModulePath::Local { value, .. } if value.0 == path));
        assert_eq!(memory.path_to_source_id[&outcome.filenames[&id]], id);
        assert!(outcome.scene_objects.iter().any(|object| {
            matches!(object.kind, kcl_api::ObjectKind::Sketch(_))
                && matches!(&object.source, kcl_api::SourceRef::Simple { range, .. } if range.module_id() == id)
        }));
    }

    #[tokio::test]
    async fn legacy_sketch_surface_paths_must_match_the_indexed_replay() {
        let program = Program::parse_no_errs(
            r#"@settings(kclVersion = 3.0, experimentalFeatures = allow)
part = sketch(on = offsetPlane(XY, offset = 1mm)) {
    p = point(at = [var 0mm, var 1mm])
}
"#,
        )
        .unwrap();
        let ctx = ExecutorContext::new_mock(None).await;
        let (local, _, _) = ctx
            .replay_editor_project(&program, &[], Default::default())
            .await
            .unwrap();
        let mut engine = ctx.clone();
        engine.node_path_format = crate::execution::NodePathFormat::LegacySketch;
        let (legacy, _, _) = engine
            .replay_editor_project(&program, &[], Default::default())
            .await
            .unwrap();
        // Decode the legacy wire tags just as the editor would.
        let wire = serde_json::to_vec(&legacy.scene_objects).unwrap();
        let mut remote: Vec<kcl_api::Object> = serde_json::from_slice(&wire).unwrap();
        let local = &local.scene_objects;
        assert!(!matching_scene(&remote, local));
        restore_sketch_argument_paths(&mut remote, local);
        assert!(matching_scene(&remote, local));

        let kcl_api::SourceRef::Simple { range, .. } = &mut remote[0].source else {
            panic!("expected an inline plane");
        };
        *range = SourceRange::new(range.start(), range.end(), ModuleId::from_usize(1));
        restore_sketch_argument_paths(&mut remote, local);
        assert!(!matching_scene(&remote, local));
    }

    #[test]
    fn reject_incompatible_sketch_indices() {
        let a = kcl_api::Object::placeholder(kcl_api::ObjectId(0), SourceRange::synthetic(), None);
        let mut b = a.clone();
        assert!(matching_scene(std::slice::from_ref(&a), std::slice::from_ref(&b)));
        b.id = kcl_api::ObjectId(1);
        assert!(!matching_scene(&[a], &[b]));
    }

    #[tokio::test]
    async fn executes_once_and_keeps_the_transport_for_followups() {
        let requests = Arc::new(tokio::sync::Mutex::new(Vec::new()));
        let mut engine = EngineManager::new_mock();
        engine.transport = Arc::new(Box::new(TestTransport::Record(requests.clone())));
        let ctx = ExecutorContext::new_with_engine(
            Arc::new(engine),
            ExecutorSettings {
                geometry_only: true,
                ..Default::default()
            },
        );
        let mut state = ExecState::new(&ctx);
        let (outcome, project) = ctx
            .execute_remote_project_with_source(
                &Program::parse_no_errs("@settings(kclVersion = 3.0)\nvalue = 1").unwrap(),
                &mut state,
            )
            .await
            .unwrap();
        ctx.engine
            .send_modeling_cmd(
                &ctx.engine_batch,
                state.next_uuid(),
                SourceRange::synthetic(),
                &kittycad_modeling_cmds::ModelingCmd::ViewIsometric(
                    kittycad_modeling_cmds::ViewIsometric::builder().padding(0.1).build(),
                ),
            )
            .await
            .unwrap();
        let format = Export3dFormat::Kcl(KclExportFormat::Sldprt(SldprtExportOptions::default()));
        ctx.export_with_source(format.clone(), Some(project), None)
            .await
            .unwrap();
        assert_eq!(outcome.engine_scene_generation, 1);
        assert_eq!(ctx.cache.engine_scene_generation().await, 1);
        let requests = requests.lock().await;
        let [
            WebSocketRequest::ExecKclProject { project: upload, .. },
            WebSocketRequest::ModelingCmdReq(followup),
            export_request,
        ] = requests.as_slice()
        else {
            panic!("expected an execution upload followed by two modeling commands");
        };
        assert!(matches!(&followup.cmd, ModelingCmd::ViewIsometric(_)));
        let wire = kcl_engine_codec::serialize_request_json(export_request).unwrap();
        let WebSocketRequest::ModelingCmdReq(request) = serde_json::from_str(&wire).unwrap() else {
            panic!("expected a modeling command request");
        };
        let ModelingCmd::Export3d(export) = &request.cmd else {
            panic!("expected Export3d");
        };
        assert_eq!(export.format, format);
        assert_eq!(export.kcl_source.as_ref(), Some(upload));
        assert_ne!(state.next_uuid(), IdGenerator::new(None).next_uuid());
    }

    #[tokio::test]
    async fn hosted_execution_retains_the_exact_upload_with_binary_imports() {
        let directory = tempfile::tempdir().unwrap();
        let entrypoint = directory.path().join("sub/main.kcl");
        let asset = directory.path().join("model.glb");
        let glb = include_bytes!("../../e2e/executor/inputs/cube.glb");
        let code = "@settings(kclVersion = 3.0)\nimport \"../model.glb\" as model\n";
        std::fs::create_dir(directory.path().join("sub")).unwrap();
        std::fs::write(&entrypoint, code).unwrap();
        std::fs::write(&asset, glb).unwrap();

        let requests = Arc::new(tokio::sync::Mutex::new(Vec::new()));
        let mut engine = EngineManager::new_mock();
        engine.transport = Arc::new(Box::new(TestTransport::Record(requests.clone())));
        let ctx = ExecutorContext::new_with_engine(
            Arc::new(engine),
            ExecutorSettings {
                current_file: Some(TypedPath(entrypoint.clone())),
                geometry_only: true,
                ..Default::default()
            },
        );
        let mut state = ExecState::new(&ctx);
        let (_, project) = ctx
            .execute_remote_project_with_source(&Program::parse_no_errs(code).unwrap(), &mut state)
            .await
            .unwrap();

        std::fs::write(&entrypoint, "changed after execution").unwrap();
        std::fs::remove_file(asset).unwrap();

        let requests = requests.lock().await;
        let [WebSocketRequest::ExecKclProject { project: upload, .. }] = requests.as_slice() else {
            panic!("expected one execution upload");
        };
        assert_eq!(&project, upload);
        assert_eq!(project.entrypoint.to_string(), "sub/main.kcl");
        let binary_import = project
            .files
            .iter()
            .find(|file| file.path.to_string() == "model.glb")
            .unwrap();
        std::str::from_utf8(&binary_import.contents).expect_err("fixture must contain non-UTF-8 bytes");
        assert_eq!(binary_import.contents, glb.as_slice());
    }
}
