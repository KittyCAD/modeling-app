//! Clients can execute a project on their existing engine connection.
use std::borrow::Cow;
use std::collections::VecDeque;
#[cfg(not(target_arch = "wasm32"))]
use std::path::PathBuf;

use indexmap::IndexMap;
use kittycad_modeling_cmds::exec_kcl::ExecKclParams;
use kittycad_modeling_cmds::exec_kcl::ExecKclProjectErr;
use kittycad_modeling_cmds::exec_kcl::ExecKclProjectOk;
use kittycad_modeling_cmds::exec_kcl::ExecKclSketchParams;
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
use crate::engine::engine_manager::EngineSessionId;
use crate::errors::KclError;
use crate::errors::KclErrorDetails;
use crate::errors::KclErrorWithOutputs;
use crate::modules::ModuleId;
use crate::modules::ModulePath;
use crate::modules::ModuleSource;
use crate::parsing::ast::types::ImportPath;

/// Revision and source mapping for sketch-only execution on an engine connection.
pub struct RemoteSketchSession {
    project: UploadedProject,
    revision: uuid::Uuid,
    scene_generation: usize,
    engine_session: EngineSessionId,
    current_file: Option<TypedPath>,
    prepared_sketch: Option<PreparedRemoteSketch>,
    accepted_source: String,
}

struct PreparedRemoteSketch {
    sketch_id: usize,
    solver: Vec<u8>,
    outcome: ExecOutcome,
}

impl RemoteSketchSession {
    /// Source of the most recent revision accepted on this connection.
    pub fn accepted_source(&self) -> &str {
        &self.accepted_source
    }

    /// Request ID of the most recent accepted revision.
    pub fn revision(&self) -> uuid::Uuid {
        self.revision
    }

    /// Solver and scene data for the sketch in the most recent accepted revision.
    pub fn prepared_sketch(&self, sketch_id: usize) -> Option<(&[u8], &ExecOutcome)> {
        let sketch = self.prepared_sketch.as_ref()?;
        (sketch.sketch_id == sketch_id).then_some((sketch.solver.as_slice(), &sketch.outcome))
    }
}

impl ExecutorContext {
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
        let (outcome, project, _) = self
            .send_remote_project(program, state, ExecKclParams::default())
            .await?;
        Ok((outcome, project.request))
    }

    /// Begin an interactive KCL session. Sketch edits will use the engine's retained bindings.
    pub async fn start_remote_sketch_session(
        &self,
        program: &Program,
        state: &mut ExecState,
    ) -> Result<(ExecOutcome, RemoteSketchSession), KclErrorWithOutputs> {
        let engine_session = self.engine.session_identity();
        let params = ExecKclParams::builder().retain_sketch_state(true).build();
        let (outcome, project, revision) = self.send_remote_project(program, state, params).await?;
        if outcome.issues.iter().any(|issue| issue.is_err()) {
            return Err(KclErrorWithOutputs::from_error_outcome(
                remote_error("The engine could not retain the KCL execution."),
                outcome,
            ));
        }
        let scene_generation = outcome.engine_scene_generation;
        Ok((
            outcome,
            RemoteSketchSession {
                project,
                revision,
                scene_generation,
                engine_session,
                current_file: self.settings.current_file.clone(),
                prepared_sketch: None,
                accepted_source: program.original_file_contents.clone(),
            },
        ))
    }

    /// Evaluate an edited sketch using the latest accepted revision. The returned
    /// geometry is for sketch mode; a full execution updates downstream features.
    pub async fn execute_remote_sketch_edit(
        &self,
        session: &mut RemoteSketchSession,
        sketch_id: usize,
        source: &str,
    ) -> Result<ExecOutcome, KclErrorWithOutputs> {
        self.validate_remote_sketch_session(session).await?;
        let id = uuid::Uuid::new_v4();
        let range = SourceRange::synthetic();
        let response = self
            .engine
            .transport
            .inner_send_modeling_cmd(
                id,
                range,
                WebSocketRequest::ExecKclSketch {
                    request_id: id,
                    params: ExecKclSketchParams {
                        base_request_id: session.revision,
                        sketch_id,
                        source: source.to_owned(),
                    },
                },
                Default::default(),
            )
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let response = self
            .engine
            .parse_websocket_response(response, range)
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let OkWebSocketResponseData::ExecKclProject { result } = response else {
            return Err(KclErrorWithOutputs::no_outputs(remote_error(
                "Engine did not return a KCL sketch execution result.",
            )));
        };
        self.validate_remote_sketch_session(session).await?;
        let mut result = *result;
        let accepted = result.is_ok();
        let prepared_solver = result
            .as_mut()
            .ok()
            .and_then(|reply| reply.prepared_sketch_solver.take());
        let outcome = session
            .project
            .outcome(result, session.scene_generation, Some(source))?;
        if !accepted {
            return Err(KclErrorWithOutputs::from_error_outcome(
                remote_error("The engine did not accept the sketch edit."),
                outcome,
            ));
        }
        session.revision = id;
        session.prepared_sketch = prepared_solver.map(|solver| PreparedRemoteSketch {
            sketch_id,
            solver,
            outcome: outcome.clone(),
        });
        session.accepted_source = source.to_owned();
        Ok(outcome)
    }

    pub(super) async fn evaluate_remote_expression(
        &self,
        session: &RemoteSketchSession,
        source: &str,
    ) -> Result<ExecOutcome, KclErrorWithOutputs> {
        self.validate_remote_sketch_session(session).await?;
        let id = uuid::Uuid::new_v4();
        let range = SourceRange::synthetic();
        let response = self
            .engine
            .transport
            .inner_send_modeling_cmd(
                id,
                range,
                WebSocketRequest::ExecKclExpression {
                    request_id: id,
                    base_request_id: session.revision,
                    source: source.to_owned(),
                },
                Default::default(),
            )
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let response = self
            .engine
            .parse_websocket_response(response, range)
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let OkWebSocketResponseData::ExecKclProject { result } = response else {
            return Err(KclErrorWithOutputs::no_outputs(remote_error(
                "Engine did not return a KCL expression result.",
            )));
        };
        self.validate_remote_sketch_session(session).await?;
        session.project.outcome(*result, session.scene_generation, Some(source))
    }

    async fn validate_remote_sketch_session(&self, session: &RemoteSketchSession) -> Result<(), KclErrorWithOutputs> {
        if session.scene_generation != self.cache.engine_scene_generation().await
            || session.current_file != self.settings.current_file
            || session.engine_session != self.engine.session_identity()
        {
            return Err(KclErrorWithOutputs::no_outputs(remote_error(
                "The active file or engine scene changed. Execute the project again before editing its sketch.",
            )));
        }
        Ok(())
    }

    async fn send_remote_project(
        &self,
        program: &Program,
        state: &mut ExecState,
        params: ExecKclParams,
    ) -> Result<(ExecOutcome, UploadedProject, uuid::Uuid), KclErrorWithOutputs> {
        let project = UploadedProject::collect(self, program)
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let id = uuid::Uuid::new_v4();
        let range = SourceRange::synthetic();
        self.cache.bust_cache().await;
        self.cache.clear_mem_cache().await;
        let engine_session = self.engine.session_identity();
        self.cache.bump_engine_scene_generation().await;
        let engine_scene_generation = self.cache.engine_scene_generation().await;
        let response = self
            .engine
            .transport
            .inner_send_modeling_cmd(
                id,
                range,
                WebSocketRequest::exec_kcl_project(id, project.request.clone(), params),
                Default::default(),
            )
            .await
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let response = self
            .engine
            .parse_websocket_response(response, range)
            .map_err(KclErrorWithOutputs::no_outputs)?;
        let OkWebSocketResponseData::ExecKclProject { result } = response else {
            return Err(KclErrorWithOutputs::no_outputs(remote_error(
                "Engine did not return an ExecKclProject response; update the engine to support remote KCL execution.",
            )));
        };
        if engine_session != self.engine.session_identity()
            || engine_scene_generation != self.cache.engine_scene_generation().await
        {
            return Err(KclErrorWithOutputs::no_outputs(remote_error(
                "The engine scene or connection changed during KCL execution.",
            )));
        }
        let outcome = project.outcome(*result, engine_scene_generation, None)?;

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
        Ok((outcome, project, id))
    }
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
        let root = normalize(
            &ctx.settings
                .current_file
                .as_ref()
                .map(|path| {
                    if path.is_absolute() {
                        path.clone()
                    } else {
                        cwd.join_typed(path)
                    }
                })
                .unwrap_or_else(|| {
                    ctx.settings
                        .project_directory
                        .as_ref()
                        .map(|dir| {
                            if dir.is_absolute() {
                                dir.clone()
                            } else {
                                cwd.join_typed(dir)
                            }
                        })
                        .unwrap_or(cwd)
                        .join(&format!("__zoo_kcl_{}.kcl", uuid::Uuid::new_v4()))
                }),
        );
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

    fn sources(
        &self,
        filenames: &mut IndexMap<ModuleId, ModulePath>,
        edited_entrypoint: Option<&str>,
    ) -> IndexMap<ModuleId, ModuleSource> {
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
                    edited_entrypoint.map_or(bytes, str::as_bytes)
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
        edited_entrypoint: Option<&str>,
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
                    error.source_files = self.sources(&mut error.filenames, edited_entrypoint);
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
        let source_files = self.sources(&mut filenames, edited_entrypoint);
        let source_range_to_object = response
            .scene_objects
            .iter()
            .filter_map(|object| {
                let range = match &object.source {
                    kcl_api::SourceRef::Simple { range, .. } => Some(*range),
                    kcl_api::SourceRef::BackTrace { ranges } => ranges.first().map(|(range, _)| *range),
                };
                range.map(|range| (range, object.id))
            })
            .collect();
        // Named views resolve from the completed execution data, including the
        // client paths restored above. Sketch and expression results are partial.
        let named_views = edited_entrypoint
            .is_none()
            .then(|| crate::named_views::resolve_all(&response.artifact_graph, &response.operations, &filenames));
        Ok(ExecOutcome {
            variables: response.variables,
            operations: OperationsByModule {
                map: response.operations,
            },
            artifact_graph: response.artifact_graph,
            named_views,
            scene_objects: response.scene_objects,
            source_range_to_object,
            var_solutions: response.sketch_var_solutions,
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
    async fn project_result_resolves_declared_views_using_client_paths() {
        use kcl_api::artifact::ArtifactCameraLook;
        use kcl_api::artifact::ArtifactCameraView;
        use kcl_api::artifact::ArtifactOrientation;
        use kcl_api::artifact::ArtifactProjection;
        use kcl_api::artifact::ArtifactVisibility;
        use kcl_api::artifact::NamedViewArtifact;

        let (dir, project) = project().await;
        let mut response = response();
        let id = uuid::Uuid::new_v4().into();
        let module = ModuleId::from_usize(1);
        response.artifact_graph = kcl_api::artifact::ArtifactGraph::from_parts(
            IndexMap::from([(
                id,
                kcl_api::artifact::Artifact::NamedView(NamedViewArtifact {
                    id,
                    name: "Front".to_owned(),
                    declaring_module_id: module,
                    camera: ArtifactCameraView {
                        look: ArtifactCameraLook::Oriented {
                            orientation: ArtifactOrientation::Front,
                        },
                        target: None,
                        distance: None,
                        projection: ArtifactProjection::Orthographic,
                    },
                    baseline: ArtifactVisibility::Show,
                    show_ids: Vec::new(),
                    hide_ids: Vec::new(),
                    code_ref: Default::default(),
                }),
            )]),
            1,
        );
        let outcome = project.outcome(Ok(response), 1, None).unwrap();
        let views = outcome.named_views.unwrap().list_named_views();
        assert_eq!(views[0].name, "Front");
        assert_eq!(
            views[0].module_path.to_string(),
            dir.path().join("sub/main.kcl").display().to_string(),
        );
    }

    #[tokio::test]
    async fn reconstructs_sources_from_uploaded_bytes_after_files_change() {
        let (dir, project) = project().await;
        std::fs::write(dir.path().join("main.kcl"), "changed").unwrap();
        let outcome = project.outcome(Ok(response()), 1, None).unwrap();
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
                None,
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
                None,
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
                None,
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

    struct RecordingTransport {
        requests: Arc<tokio::sync::Mutex<Vec<WebSocketRequest>>>,
    }

    #[async_trait::async_trait]
    impl EngineTransport for RecordingTransport {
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
                WebSocketRequest::ExecKclProject { .. } => OkWebSocketResponseData::ExecKclProject {
                    result: Box::new(Ok(response())),
                },
                WebSocketRequest::ExecKclExpression { .. } => OkWebSocketResponseData::ExecKclProject {
                    result: Box::new(Ok(response())),
                },
                WebSocketRequest::ExecKclSketch { params, .. } => {
                    let result = if params.source == "rejected" {
                        Err(ExecKclProjectErr::error_before_execution(remote_error("invalid edit")))
                    } else {
                        let mut response = response();
                        response.prepared_sketch_solver = params.source.contains("point(").then_some(vec![1, 2]);
                        response.sketch_var_solutions.push((
                            SourceRange::synthetic(),
                            None,
                            kcl_api::Number {
                                value: 0.0,
                                units: kcl_api::NumericSuffix::Mm,
                            },
                        ));
                        Ok(response)
                    };
                    OkWebSocketResponseData::ExecKclProject {
                        result: Box::new(result),
                    }
                }
                WebSocketRequest::ModelingCmdReq(request) if matches!(&request.cmd, ModelingCmd::Export3d(_)) => {
                    OkWebSocketResponseData::Export { files: Vec::new() }
                }
                _ => OkWebSocketResponseData::Modeling {
                    modeling_response: kittycad_modeling_cmds::ok_response::OkModelingCmdResponse::Empty {},
                },
            };
            self.requests.lock().await.push(request);
            Ok(WebSocketResponse::success(Some(id), response))
        }
        async fn close(&self) -> Result<(), crate::engine_connection::TransportCloseError> {
            Ok(())
        }
    }

    #[tokio::test]
    async fn executes_once_and_keeps_the_transport_for_followups() {
        let requests = Arc::new(tokio::sync::Mutex::new(Vec::new()));
        let mut engine = EngineManager::new_mock();
        engine.transport = Arc::new(Box::new(RecordingTransport {
            requests: requests.clone(),
        }));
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
    async fn remote_sketch_edits_chain_the_accepted_revision() {
        let requests = Arc::new(tokio::sync::Mutex::new(Vec::new()));
        let mut engine = EngineManager::new_mock();
        engine.transport = Arc::new(Box::new(RecordingTransport {
            requests: requests.clone(),
        }));
        let ctx = ExecutorContext::new_with_engine(
            Arc::new(engine),
            ExecutorSettings {
                geometry_only: true,
                ..Default::default()
            },
        );
        let mut state = ExecState::new(&ctx);
        let source = "@settings(kclVersion = 3.0)\nsketch(on = XY) {}";
        let (_, mut session) = ctx
            .start_remote_sketch_session(&Program::parse_no_errs(source).unwrap(), &mut state)
            .await
            .unwrap();
        let edited = "@settings(kclVersion = 3.0)\nsketch(on = XY) { point(at = [var 0mm, var 0mm]) }";
        let outcome = ctx.execute_remote_sketch_edit(&mut session, 3, edited).await.unwrap();
        assert_eq!(outcome.source_files[&ModuleId::default()].source, edited);
        assert_eq!(outcome.var_solutions.len(), 1);
        let accepted_revision = session.revision();
        let (solver, prepared_outcome) = session.prepared_sketch(3).unwrap();
        assert_eq!(solver, [1, 2]);
        assert_eq!(prepared_outcome.source_files[&ModuleId::default()].source, edited);
        assert!(session.prepared_sketch(4).is_none());
        let error = ctx
            .execute_remote_sketch_edit(&mut session, 3, "rejected")
            .await
            .unwrap_err();
        assert_eq!(error.error.message(), "invalid edit");
        assert_eq!(session.revision(), accepted_revision);
        assert_eq!(session.prepared_sketch(3).unwrap().0, [1, 2]);
        ctx.execute_remote_sketch_edit(&mut session, 3, source).await.unwrap();
        assert_ne!(session.revision(), accepted_revision);
        assert!(session.prepared_sketch(3).is_none());

        let revision_before_expression = session.revision();
        let expression = ctx.evaluate_remote_expression(&session, "result = 2").await.unwrap();
        assert!(expression.named_views.is_none());
        assert_eq!(session.revision(), revision_before_expression);

        let sent_requests = requests.lock().await;
        let [
            WebSocketRequest::ExecKclProject {
                request_id: base,
                params: full,
                ..
            },
            WebSocketRequest::ExecKclSketch {
                request_id: first,
                params: first_params,
            },
            WebSocketRequest::ExecKclSketch { params: rejected, .. },
            WebSocketRequest::ExecKclSketch {
                request_id: second,
                params: second_params,
            },
            WebSocketRequest::ExecKclExpression {
                base_request_id,
                source: expression_source,
                ..
            },
        ] = sent_requests.as_slice()
        else {
            panic!("expected a retained execution followed by two sketch edits");
        };
        assert!(full.retain_sketch_state);
        assert_eq!(&first_params.base_request_id, base);
        assert_eq!(first_params.source, edited);
        assert_eq!(first_params.sketch_id, 3);
        assert_eq!(&rejected.base_request_id, first);
        assert_eq!(&second_params.base_request_id, first);
        assert_eq!(&session.revision, second);
        assert_eq!(base_request_id, second);
        assert_eq!(expression_source, "result = 2");
        assert_eq!(ctx.cache.engine_scene_generation().await, 1);
        drop(sent_requests);

        ctx.cache.bump_engine_scene_generation().await;
        let err = ctx
            .execute_remote_sketch_edit(&mut session, 3, source)
            .await
            .unwrap_err();
        assert!(err.error.message().contains("active file or engine scene changed"));
        assert_eq!(requests.lock().await.len(), 5);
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
        engine.transport = Arc::new(Box::new(RecordingTransport {
            requests: requests.clone(),
        }));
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
