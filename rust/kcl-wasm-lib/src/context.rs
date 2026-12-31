//! The wasm engine interface.

use std::sync::Arc;

use gloo_utils::format::JsValueSerdeExt;
use kcl_lib::ExecOutcome;
use kcl_lib::ExecutionCallbacks;
use kcl_lib::KclError;
use kcl_lib::KclErrorWithOutputs;
use kcl_lib::MockConfig;
use kcl_lib::OperationCallbackArgs;
use kcl_lib::Program;
use kcl_lib::ProjectManager;
use kcl_lib::front::FrontendState;
use kcl_lib::front::SceneGraphDelta;
use kcl_lib::wasm_engine::FileManager;
use wasm_bindgen::prelude::*;

pub(crate) const TRUE_BUG: &str = "This is a bug in KCL and not in your code, please report this to Zoo.";
const UNVERIFIED_GEOMETRY_EDIT: &str =
    "The editor cannot verify this edit because geometry measurements are estimated. Edit the call in the code editor.";

#[wasm_bindgen]
extern "C" {
    #[derive(Debug, Clone)]
    pub type JsExecutionCallbacks;

    #[wasm_bindgen(method, js_name = onOperation)]
    fn on_operation(this: &JsExecutionCallbacks, args: JsValue);
}

impl ExecutionCallbacks for JsExecutionCallbacks {
    fn on_operation(&self, args: OperationCallbackArgs) {
        let js_args = match JsValue::from_serde(&args) {
            Ok(value) => value,
            Err(err) => {
                web_sys::console::error_1(&JsValue::from_str(&format!(
                    "Failed to serialize operation callback args: {err}"
                )));
                return;
            }
        };

        self.on_operation(js_args);
    }
}

#[wasm_bindgen]
pub struct Context {
    engine_manager: kcl_lib::wasm_engine::EngineCommandManager,
    pub(crate) cache: kcl_lib::Cache,
    executor: kcl_lib::ExecutorContext,
    mock_executor: kcl_lib::ExecutorContext,
    response_context: Arc<kcl_lib::wasm_engine::ResponseContext>,
    pub(crate) project_manager: ProjectManager,
    pub(crate) frontend: Arc<tokio::sync::RwLock<FrontendState>>,
}

pub(crate) enum ExecutionMode {
    Engine,
    Mock,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct DraftCall {
    start: usize,
    edited_argument_ranges: Vec<(usize, usize)>,
    labels: Vec<String>,
    implicit_input: bool,
    editable: Vec<Option<String>>,
}

enum MockMode {
    Shared {
        use_prev_memory: bool,
    },
    Validate {
        call_start: Option<usize>,
        edited_argument_ranges: Vec<(usize, usize)>,
    },
}

fn has_non_finite_draft_number(value: &kcl_api::OpKclValue) -> bool {
    match value {
        kcl_api::OpKclValue::Number { value, .. } | kcl_api::OpKclValue::SketchVar { value, .. } => !value.is_finite(),
        kcl_api::OpKclValue::Array { value } => value.iter().any(has_non_finite_draft_number),
        kcl_api::OpKclValue::Object { value } => value.values().any(has_non_finite_draft_number),
        _ => false,
    }
}

#[wasm_bindgen]
impl Context {
    #[wasm_bindgen(constructor)]
    pub fn new(
        engine_manager: kcl_lib::wasm_engine::EngineCommandManager,
        fs_manager: kcl_lib::wasm_engine::FileSystemManager,
        execution_callbacks: Option<JsExecutionCallbacks>,
    ) -> Result<Self, JsValue> {
        console_error_panic_hook::set_once();
        // Initialize the thread pool for rayon. For some reason, this wasn't
        // happening automatically. It may return an error if it was already
        // initialized, so ignore the result.
        let _ = rayon::ThreadPoolBuilder::new()
            .num_threads(1)
            .use_current_thread()
            .build_global();

        let response_context = Arc::new(kcl_lib::wasm_engine::ResponseContext::new());
        let cache = kcl_lib::Cache::default();
        let engine = Arc::new(kcl_lib::wasm_engine::EngineConnection::new_wasm_transport(
            engine_manager.clone(),
            response_context.clone(),
        ));
        let fs = kcl_lib::new_file_system_handle(FileManager::new(fs_manager));
        let mut executor =
            kcl_lib::ExecutorContext::new(engine, fs.clone(), Default::default()).with_cache(cache.clone());
        executor.execution_callbacks =
            execution_callbacks.map(|callbacks| Arc::new(callbacks) as Arc<dyn ExecutionCallbacks>);
        let mut mock_executor = kcl_lib::ExecutorContext::new_mock(
            Arc::new(kcl_lib::wasm_engine::EngineConnection::new_mock()),
            fs,
            Default::default(),
        )
        .with_cache(cache.clone());
        mock_executor.execution_callbacks = executor.execution_callbacks.clone();
        Ok(Self {
            engine_manager,
            cache,
            executor,
            mock_executor,
            response_context,
            project_manager: ProjectManager::default(),
            frontend: Arc::new(tokio::sync::RwLock::new(FrontendState::new())),
        })
    }

    #[wasm_bindgen(js_name = cloneWithExecuteCallbacks)]
    pub fn clone_with_execute_callbacks(&self, execution_callbacks: JsExecutionCallbacks) -> Self {
        let callbacks = Some(Arc::new(execution_callbacks) as Arc<dyn ExecutionCallbacks>);
        let mut executor = self.executor.clone();
        executor.execution_callbacks = callbacks.clone();
        let mut mock_executor = self.mock_executor.clone();
        mock_executor.execution_callbacks = callbacks;
        Self {
            engine_manager: self.engine_manager.clone(),
            cache: self.cache.clone(),
            executor,
            mock_executor,
            response_context: self.response_context.clone(),
            project_manager: self.project_manager.clone(),
            frontend: self.frontend.clone(),
        }
    }

    /// Borrow this runtime's execution resources while holding its frontend owner.
    /// An optional JS path is only an assertion against the registered active file,
    /// never permission to select another cache owner or create an anonymous one.
    pub(crate) async fn executor_for_operation(
        &self,
        settings: &str,
        requested_path: Option<&str>,
        mode: ExecutionMode,
    ) -> Result<
        (
            tokio::sync::RwLockWriteGuard<'_, FrontendState>,
            kcl_lib::ExecutorContext,
        ),
        KclErrorWithOutputs,
    > {
        let owner = self.frontend.write().await;
        let resolved: Result<_, String> = async {
            let file = self
                .project_manager
                .execution_file(requested_path)
                .await
                .map_err(|error| error.msg)?;
            let config: kcl_lib::Configuration = serde_json::from_str(settings).map_err(|error| error.to_string())?;
            Ok((file, config))
        }
        .await;
        let (file, config) = match resolved {
            Ok(resolved) => resolved,
            Err(message) => {
                return Err(KclErrorWithOutputs {
                    default_planes: self.executor.engine.get_default_planes().read().await.clone(),
                    ..KclErrorWithOutputs::no_outputs(KclError::internal(message))
                });
            }
        };
        let mut settings: kcl_lib::ExecutorSettings = config.into();
        let mut ctx = match mode {
            ExecutionMode::Engine => {
                // The mode can change on reconnect, so read it from the live connection.
                settings.geometry_only = self.engine_manager.geometry_only();
                self.executor.clone()
            }
            ExecutionMode::Mock => self.mock_executor.clone(),
        };
        settings.enable_ssao &= !settings.geometry_only;
        if let Some(file) = file {
            settings.with_current_file(file);
        }
        ctx.settings = settings;
        Ok((owner, ctx))
    }

    /// Parse an execution entry point using Rust-owned scene/cache lifecycle.
    #[wasm_bindgen(js_name = parseForExecution)]
    pub async fn parse_for_execution(
        &self,
        source: &str,
        settings: &str,
        path: Option<String>,
    ) -> Result<JsValue, JsValue> {
        let (_owner, ctx) = self
            .executor_for_operation(settings, path.as_deref(), ExecutionMode::Engine)
            .await
            .map_err(|error| {
                JsValue::from_serde(&error).unwrap_or_else(|error| JsValue::from_str(&error.to_string()))
            })?;
        // Use the same owner lock as execution so parsing another entry point
        // cannot clear a scene while its previous execution is publishing.
        match ctx.parse_for_execution(source).await {
            Ok(parsed) => JsValue::from_serde(&parsed).map_err(|error| JsValue::from_str(&error.to_string())),
            Err(error) => Err(JsValue::from_serde(&error).map_err(|error| JsValue::from_str(&error.to_string()))?),
        }
    }

    /// Execute a program.
    #[wasm_bindgen]
    pub async fn execute(
        &self,
        program_ast_json: &str,
        path: Option<String>,
        settings: &str,
        engine_source: Option<String>,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        self.execute_typed(program_ast_json, path, settings, engine_source)
            .await
            .and_then(|outcome| {
                JsValue::from_serde(&outcome).map_err(|e| {
                    // The serde-wasm-bindgen does not work here because of weird HashMap issues.
                    // DO NOT USE serde_wasm_bindgen::to_value it will break the frontend.
                    KclErrorWithOutputs::no_outputs(KclError::internal(format!(
                        "Could not serialize successful KCL result. {TRUE_BUG} Details: {e}"
                    )))
                })
            })
            .map_err(|e: KclErrorWithOutputs| JsValue::from_serde(&e).unwrap())
    }

    async fn execute_typed(
        &self,
        program_ast_json: &str,
        path: Option<String>,
        settings: &str,
        engine_source: Option<String>,
    ) -> Result<SceneGraphDelta, KclErrorWithOutputs> {
        let mut program: Program = serde_json::from_str(program_ast_json).map_err(|e| {
            let err = KclError::internal(format!("Could not deserialize KCL AST. {TRUE_BUG} Details: {e}"));
            KclErrorWithOutputs::no_outputs(err)
        })?;
        let (mut guard, ctx) = self
            .executor_for_operation(settings, path.as_deref(), ExecutionMode::Engine)
            .await?;

        if let Some(source) = engine_source.filter(|_| ctx.settings.geometry_only) {
            program.original_file_contents = source;
            let program = program.fill_node_paths();
            let result = ctx.execute_editor_project(&program, &self.mock_executor).await;
            guard.accept_execution(program, result)
        } else {
            guard.engine_execute(&ctx, program.fill_node_paths()).await
        }
    }

    /// Preview a geometry drag from the last evaluated sketch.
    #[wasm_bindgen(js_name = previewSketchDrag)]
    pub async fn preview_sketch_drag(
        &self,
        sketch_id: usize,
        segments_json: &str,
        anchors_json: &str,
        body_anchors_json: &str,
    ) -> Result<JsValue, JsValue> {
        let segments = serde_json::from_str(segments_json).map_err(|error| error.to_string())?;
        let anchors: Vec<kcl_api::ObjectId> = serde_json::from_str(anchors_json).map_err(|error| error.to_string())?;
        let body_anchors: Vec<kcl_lib::SegmentDragAnchor> =
            serde_json::from_str(body_anchors_json).map_err(|error| error.to_string())?;
        let preview = self
            .frontend
            .read()
            .await
            .preview_point_drag(
                &self.cache,
                kcl_api::ObjectId(sketch_id),
                segments,
                &anchors,
                &body_anchors,
            )
            .await
            .map_err(|error| error.error.message().to_owned())?;
        JsValue::from_serde(&preview).map_err(|error| error.to_string().into())
    }

    #[wasm_bindgen(js_name = previewConstraintLabelDrag)]
    pub async fn preview_constraint_label_drag(
        &self,
        sketch_id: usize,
        constraint_id: usize,
        position_json: &str,
    ) -> Result<JsValue, JsValue> {
        let position = serde_json::from_str(position_json).map_err(|error| error.to_string())?;
        let preview = self
            .frontend
            .read()
            .await
            .preview_constraint_label_drag(
                &self.cache,
                kcl_api::ObjectId(sketch_id),
                kcl_api::ObjectId(constraint_id),
                position,
            )
            .await
            .map_err(|error| error.error.message().to_owned())?;
        JsValue::from_serde(&preview).map_err(|error| error.to_string().into())
    }

    /// Send a response to kcl lib's engine.
    #[wasm_bindgen(js_name = sendResponse)]
    pub async fn send_response(&self, data: js_sys::Uint8Array) {
        self.response_context.send_response(data).await
    }

    /// Execute a program in mock mode.
    #[wasm_bindgen(js_name = executeMock)]
    pub async fn execute_mock(
        &self,
        program_ast_json: &str,
        path: Option<String>,
        settings: &str,
        use_prev_memory: bool,
    ) -> Result<JsValue, JsValue> {
        console_error_panic_hook::set_once();

        self.execute_mock_typed(program_ast_json, path, settings, MockMode::Shared { use_prev_memory })
            .await
            .and_then(|outcome| {
                JsValue::from_serde(&outcome).map_err(|e| {
                    // The serde-wasm-bindgen does not work here because of weird HashMap issues.
                    // DO NOT USE serde_wasm_bindgen::to_value it will break the frontend.
                    KclErrorWithOutputs::no_outputs(KclError::internal(format!(
                        "Could not serialize successful KCL result. {TRUE_BUG} Details: {e}"
                    )))
                })
            })
            .map_err(|e: KclErrorWithOutputs| JsValue::from_serde(&e).unwrap())
    }

    /// Validate a draft without publishing its variables to the active model.
    #[wasm_bindgen(js_name = validateProgram)]
    pub async fn validate_program(
        &self,
        program_ast_json: &str,
        settings: &str,
        call_json: Option<String>,
    ) -> Result<(), JsError> {
        let call = call_json
            .as_deref()
            .map(serde_json::from_str::<DraftCall>)
            .transpose()?;
        let outcome = self
            .execute_mock_typed(
                program_ast_json,
                None,
                settings,
                MockMode::Validate {
                    call_start: call.as_ref().map(|call| call.start),
                    edited_argument_ranges: call
                        .as_ref()
                        .map(|call| call.edited_argument_ranges.clone())
                        .unwrap_or_default(),
                },
            )
            .await
            .map_err(|err| {
                if call.is_some() && err.estimated_geometry {
                    JsError::new(UNVERIFIED_GEOMETRY_EDIT)
                } else {
                    let message = err.error.get_message();
                    if call.is_some() && err.error.message().starts_with("Cannot verify `") {
                        if let Some(range) = err
                            .error
                            .source_ranges()
                            .first()
                            .filter(|range| range.module_id() == kcl_lib::ModuleId::default())
                        {
                            JsError::new(&format!("{message} (source offset {})", range.start()))
                        } else {
                            JsError::new(&message)
                        }
                    } else {
                        JsError::new(&message)
                    }
                }
            })?;
        if let Some(issue) = outcome.errors().next() {
            return Err(JsError::new(&issue.message));
        }
        let Some(call) = call else {
            return Ok(());
        };
        let calls = outcome.operations.get(&kcl_lib::ModuleId::default());
        let Some((source_range, labeled_args, unlabeled_arg)) = calls.into_iter().flatten().find_map(|op| match op {
            kcl_api::Operation::GroupBegin {
                group:
                    kcl_api::Group::FunctionCall {
                        labeled_args,
                        unlabeled_arg,
                        ..
                    },
                source_range,
                ..
            } if source_range.module_id().is_top_level() && source_range.start() == call.start => {
                Some((source_range, labeled_args, unlabeled_arg))
            }
            _ => None,
        }) else {
            if outcome.estimated_geometry {
                return Err(JsError::new(UNVERIFIED_GEOMETRY_EDIT));
            }
            return Err(JsError::new("Cannot find this function call in the draft."));
        };

        // A bare name can become shorthand and leave the pipe to supply the input.
        let implicit_input = unlabeled_arg
            .as_ref()
            .is_some_and(|arg| arg.source_range() == *source_range);
        if implicit_input != call.implicit_input
            || labeled_args.len() != call.labels.len()
            || !call.labels.iter().all(|label| labeled_args.contains_key(label))
        {
            return Err(JsError::new(
                "Cannot confirm this edit supplies the same arguments. Edit the call in the code editor.",
            ));
        }
        // Every field the dialog showed must still be editable after Submit.
        for name in &call.editable {
            let arg = match name {
                Some(name) => labeled_args.get(name),
                None => unlabeled_arg.as_ref(),
            };
            use kcl_api::OpKclValue::Bool;
            use kcl_api::OpKclValue::Number;
            use kcl_api::OpKclValue::String as Text;
            let value = arg.map(kcl_api::OpArg::value);
            if matches!(value, Some(Number { value, .. }) if !value.is_finite()) {
                return Err(JsError::new(&format!(
                    "Enter a finite number for {}.",
                    name.as_deref().unwrap_or("the unlabeled input")
                )));
            }
            if !matches!(value, Some(Bool { .. } | Number { .. } | Text { .. })) {
                return Err(JsError::new(&format!(
                    "Enter a number, boolean, or string for {}.",
                    name.as_deref().unwrap_or("the unlabeled input")
                )));
            }
        }
        if outcome.operations.map.values().flatten().any(|operation| {
            let kcl_api::Operation::StdLibCall {
                unlabeled_arg,
                labeled_args,
                ..
            } = operation
            else {
                return false;
            };
            unlabeled_arg
                .as_ref()
                .is_some_and(|arg| has_non_finite_draft_number(arg.value()))
                || labeled_args
                    .values()
                    .any(|arg| has_non_finite_draft_number(arg.value()))
        }) {
            return Err(JsError::new("This edit produces a non-finite number."));
        }
        if outcome.estimated_geometry {
            return Err(JsError::new(UNVERIFIED_GEOMETRY_EDIT));
        }
        Ok(())
    }

    async fn execute_mock_typed(
        &self,
        program_ast_json: &str,
        path: Option<String>,
        settings: &str,
        mode: MockMode,
    ) -> Result<ExecOutcome, KclErrorWithOutputs> {
        let program: Program = serde_json::from_str(program_ast_json).map_err(|e| {
            let err = KclError::internal(format!("Could not deserialize KCL AST. {TRUE_BUG} Details: {e}"));
            KclErrorWithOutputs::no_outputs(err)
        })?;
        let program = program.fill_node_paths();
        let (_owner, ctx) = self
            .executor_for_operation(settings, path.as_deref(), ExecutionMode::Mock)
            .await?;
        let (ctx, use_prev_memory) = match &mode {
            MockMode::Shared { use_prev_memory } => (ctx, *use_prev_memory),
            MockMode::Validate { .. } => (ctx.with_cache(kcl_lib::Cache::default()), false),
        };
        let (unique_call_start, edited_argument_ranges) = match mode {
            MockMode::Validate {
                call_start,
                edited_argument_ranges,
            } => (call_start, edited_argument_ranges),
            MockMode::Shared { .. } => (None, Vec::new()),
        };
        let mock_config = MockConfig {
            use_prev_memory,
            edited_argument_ranges,
            unique_call_start,
            ..Default::default()
        };
        ctx.run_mock(&program, &mock_config).await
    }

    /// Export a scene or KCL project to a file.
    #[wasm_bindgen]
    pub async fn export(
        &self,
        format_json: &str,
        settings: &str,
        kcl_source_json: Option<String>,
    ) -> Result<JsValue, String> {
        console_error_panic_hook::set_once();

        let format = serde_json::from_str(format_json).map_err(|e| e.to_string())?;
        let kcl_source = kcl_source_json
            .as_deref()
            .map(serde_json::from_str)
            .transpose()
            .map_err(|e| e.to_string())?;

        let (_owner, ctx) = if matches!(format, kittycad_modeling_cmds::format::Export3dFormat::Kcl(_)) {
            // Evaluating the source snapshot remotely does not read or mutate the live scene.
            (None, self.executor.clone())
        } else {
            let (owner, ctx) = self
                .executor_for_operation(settings, None, ExecutionMode::Engine)
                .await
                .map_err(|error| error.error.to_string())?;
            (Some(owner), ctx)
        };

        match ctx
            .export_with_source(
                format,
                kcl_source,
                Some(kittycad_modeling_cmds::shared::CompressionType::Zstd),
            )
            .await
        {
            Ok(outcome) => {
                let files = js_sys::Array::new();
                for file in outcome {
                    let value = js_sys::Object::new();
                    js_sys::Reflect::set(&value, &"name".into(), &file.name.into())
                        .map_err(|error| format!("{error:?}"))?;
                    // Copy into an owned JS buffer, independent of later Wasm memory growth.
                    let contents = js_sys::Uint8Array::from(file.contents.as_slice());
                    js_sys::Reflect::set(&value, &"contents".into(), &contents)
                        .map_err(|error| format!("{error:?}"))?;
                    files.push(&value);
                }
                Ok(files.into())
            }
            Err(err) => Err(serde_json::to_string(&err).map_err(|serde_err| serde_err.to_string())?),
        }
    }
}
