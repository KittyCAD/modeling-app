//! Offers methods to execute KCL, then keep the connection alive so you can
//! execute follow-up methods, like exporting or snapshotting, without re-executing the KCL.
use std::collections::BTreeMap;
use std::path::Path;
use std::path::PathBuf;
use std::sync::Arc;

use kcl_api::modules::ModulePath;
use kittycad_modeling_cmds::ImageFormat;
use kittycad_modeling_cmds::format::Export3dFormat;
use kittycad_modeling_cmds::format::KclExportFormat;
use kittycad_modeling_cmds::format::SldprtExportOptions;
use kittycad_modeling_cmds::kcl_project::KclFile;
use kittycad_modeling_cmds::kcl_project::KclProject;
use kittycad_modeling_cmds::shared::FileExportFormat;
use kittycad_modeling_cmds::shared::safe_filepath::SafeFilepath;
use kittycad_modeling_cmds::websocket::RawFile;
use pyo3::Py;
use pyo3::PyResult;
use pyo3::Python;
use pyo3::exceptions::PyException;
use pyo3::pyclass;
use pyo3::pyfunction;
use pyo3::pymethods;
use pyo3::types::PyAny;
use tokio::sync::Mutex;

use crate::ExecOutcome;
use crate::KclInput;
use crate::KclProgram;
use crate::SnapshotOptions;
use crate::bridge::physical_properties::PhysicalPropertiesRequest;
use crate::bridge::physical_properties::PhysicalPropertiesResponse;
use crate::bridge::sketch_constraints::SketchConstraintReport;
use crate::execute_in_context;
use crate::into_kcl_exception;
use crate::into_miette_for_parse;
use crate::into_rich_error;
use crate::load_and_parse;
use crate::measure_model_properties;
use crate::new_context_state;
use crate::spawn_py;
use crate::take_snaps;
use crate::to_py_exception;

/// Created after executing a KCL project.
/// Lets you call follow-up methods, like exporting or snapshotting, without re-executing the KCL.
#[derive(Clone)]
#[pyo3_stub_gen::derive::gen_stub_pyclass]
#[pyclass(from_py_object)]
pub struct KclSession {
    executed_kcl: Arc<SessionState>,
    api_call_id: Option<String>,
    websocket_upgrade_request_id: Option<String>,
}

struct SessionState {
    ctx: Mutex<Option<kcl_lib::ExecutorContext>>,
    state: Mutex<kcl_lib::ExecState>,
    program: kcl_lib::Program,
    outcome: ExecOutcome,
    inline_directory: Option<PathBuf>,
}

impl SessionState {
    async fn context(&self) -> PyResult<kcl_lib::ExecutorContext> {
        self.ctx
            .lock()
            .await
            .clone()
            .ok_or_else(|| PyException::new_err("Connection already closed"))
    }
}

impl std::fmt::Debug for KclSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Connection")
            .field("executed_kcl.filename", &self.executed_kcl.outcome.filename)
            .finish()
    }
}

#[pyo3_stub_gen::derive::gen_stub_pymethods]
#[pymethods]
impl KclSession {
    /// Saved diagnostics, constraint reports, and sketch rendering from this execution.
    /// Available after close(); accessing it neither re-executes KCL nor copies the execution state.
    #[getter]
    #[gen_stub(override_return_type(type_repr = "ExecOutcome"))]
    fn outcome(&self) -> ExecOutcome {
        self.executed_kcl.outcome.clone()
    }

    /// Engine API call ID for correlating this modeling session with engine logs.
    #[getter]
    fn api_call_id(&self) -> Option<String> {
        self.api_call_id.clone()
    }

    /// Request ID for the HTTP request that upgraded to this engine WebSocket.
    #[getter]
    fn websocket_upgrade_request_id(&self) -> Option<String> {
        self.websocket_upgrade_request_id.clone()
    }

    // This is for entering a Python 'async with' context.
    // See <https://docs.python.org/3/reference/datamodel.html#object.__aenter__>
    /// Enter this session without executing KCL again.
    #[gen_stub(override_return_type(type_repr = "KclSession"))]
    async fn __aenter__(slf: Py<Self>) -> PyResult<Py<Self>> {
        // Get the context, so that we can check it's still there and hasn't been closed/taken yet.
        Python::attach(|py| -> PyResult<_> { Ok(slf.try_borrow(py)?.executed_kcl.clone()) })?
            .context()
            .await?;
        Ok(slf)
    }

    // This is for exiting a Python 'async with' context.
    // See <https://docs.python.org/3/reference/datamodel.html#object.__aexit__>
    /// Close the session, including when the context body raises an exception.
    #[pyo3(signature = (exc_type, exc_value, traceback))]
    async fn __aexit__(
        &mut self,
        #[gen_stub(override_type(type_repr = "builtins.type[builtins.BaseException] | None"))] exc_type: Option<
            Py<PyAny>,
        >,
        #[gen_stub(override_type(type_repr = "builtins.BaseException | None"))] exc_value: Option<Py<PyAny>>,
        #[gen_stub(override_type(type_repr = "types.TracebackType | None", imports = ("types")))] traceback: Option<
            Py<PyAny>,
        >,
    ) -> PyResult<()> {
        let _ = (exc_type, exc_value, traceback);
        self.close().await
    }

    /// After calling this, calling any methods that use the connection will raise an exception.
    pub async fn close(&mut self) -> PyResult<()> {
        let Some(ctx) = self.executed_kcl.ctx.lock().await.take() else {
            return Ok(());
        };
        spawn_py(async move {
            ctx.close().await;
            Ok(())
        })
        .await
    }

    /// Measure the active model's physical properties.
    /// Supports choosing any of the available properties, like volume, mass, bounding box, or any combination of them.
    /// It is NOT safe to concurrently call methods on this object. Only call one of measure, export, etc at a time.
    pub async fn measure(&self, request: PhysicalPropertiesRequest) -> PyResult<PhysicalPropertiesResponse> {
        let ctx = self.executed_kcl.context().await?;
        spawn_py(async move {
            let result = measure_model_properties(&ctx, request).await;
            ctx.engine.take_responses().await;
            result
        })
        .await
    }

    /// Analyze the executed sketches and report their constraint status and execution issues.
    /// Uses the saved execution state without executing KCL again.
    /// It is NOT safe to concurrently call methods on this object. Only call one of measure, export, etc at a time.
    pub async fn sketch_constraint_report(&self) -> PyResult<SketchConstraintReport> {
        self.executed_kcl.context().await?;
        let outcome = self.outcome();
        spawn_py(async move { Ok(outcome.sketch_constraint_report()) }).await
    }

    /// Get 2D images of the model.
    /// It is NOT safe to concurrently call methods on this object. Only call one of measure, export, etc at a time.
    #[pyo3(signature = (image_format, snapshot_options, *, zoom=true))]
    pub async fn snapshots(
        &self,
        image_format: ImageFormat,
        snapshot_options: Vec<SnapshotOptions>,
        zoom: bool,
    ) -> PyResult<Vec<Vec<u8>>> {
        let ctx = self.executed_kcl.context().await?;
        let executed_kcl = self.executed_kcl.clone();
        spawn_py(async move {
            let mut state = executed_kcl.state.lock().await;
            let result = take_snaps(&ctx, &mut state, image_format, snapshot_options, zoom).await;
            ctx.engine.take_responses().await;
            result
        })
        .await
    }

    /// Get 3D files containing this model.
    /// It is NOT safe to concurrently call methods on this object. Only call one of measure, export, etc at a time.
    pub async fn export(&self, export_format: FileExportFormat) -> PyResult<Vec<RawFile>> {
        let executed_kcl = self.executed_kcl.clone();
        let ctx = executed_kcl.context().await?;
        spawn_py(async move {
            let result = crate::export_from_executed(
                &ctx,
                &executed_kcl.program,
                &executed_kcl.outcome.code,
                &executed_kcl.outcome.filename,
                export_format,
            )
            .await;
            ctx.engine.take_responses().await;
            result
        })
        .await
    }

    /// Export the executed KCL project to a native SolidWorks part.
    /// SolidWorks export must be enabled for the authenticated account or organization.
    pub async fn export_sldprt(&self) -> PyResult<Vec<RawFile>> {
        let ctx = self.executed_kcl.context().await?;
        if ctx.is_mock() {
            return Err(PyException::new_err(
                "SolidWorks export requires a hosted modeling session",
            ));
        }
        let project = solidworks_project(
            &self.executed_kcl.outcome.inner,
            self.executed_kcl.inline_directory.as_deref(),
        )?;
        let format = Export3dFormat::Kcl(KclExportFormat::Sldprt(SldprtExportOptions::default()));
        spawn_py(async move {
            let result = ctx
                .export_with_source(format, Some(project), None)
                .await
                .map_err(into_kcl_exception);
            ctx.engine.take_responses().await;
            result
        })
        .await
    }
}

fn solidworks_project(outcome: &kcl_lib::ExecOutcome, inline_directory: Option<&Path>) -> PyResult<KclProject> {
    let entrypoint = outcome
        .source_files
        .iter()
        .find_map(|(id, source)| id.is_top_level().then_some(source))
        .ok_or_else(|| PyException::new_err("The executed KCL project's entrypoint source is missing"))?;
    let entrypoint_path = match &entrypoint.path {
        ModulePath::Main => inline_directory
            .ok_or_else(|| PyException::new_err("The KCL working directory is unavailable"))?
            .join(format!("__zoo_kcl_{}.kcl", uuid::Uuid::new_v4())),
        ModulePath::Local { value, .. } => value.0.clone(),
        ModulePath::Std { .. } => return Err(PyException::new_err("A KCL project requires a local entrypoint")),
    };

    let mut sources = BTreeMap::from([(entrypoint_path.as_path(), entrypoint.source.as_str())]);
    for (id, source) in &outcome.source_files {
        if !id.is_top_level()
            && let ModulePath::Local { value, .. } = &source.path
        {
            sources.insert(value.0.as_path(), source.source.as_str());
        }
    }

    // Use the captured paths and bytes so edits made after execution cannot change the result.
    let mut directory = entrypoint_path
        .parent()
        .ok_or_else(|| PyException::new_err("KCL project has no parent directory"))?;
    for path in sources.keys() {
        while !path.starts_with(directory) {
            directory = directory
                .parent()
                .ok_or_else(|| PyException::new_err("KCL files do not share a project root"))?;
        }
    }

    let relative_path = |path: &Path| -> PyResult<SafeFilepath> {
        let path = path.strip_prefix(directory).map_err(to_py_exception)?;
        let path = path
            .to_str()
            .ok_or_else(|| PyException::new_err("KCL file paths must be UTF-8"))?;
        SafeFilepath::validate(&path.replace('\\', "/")).map_err(|error| PyException::new_err(error.to_string()))
    };
    let files = sources
        .into_iter()
        .map(|(path, source)| Ok(KclFile::new(relative_path(path)?, source.as_bytes().to_vec())))
        .collect::<PyResult<_>>()?;
    Ok(KclProject::new(files, relative_path(&entrypoint_path)?))
}

/// Execute this KCL project.
/// Return an executed KCL project with its connection still available.
/// You can call follow-up methods, like exporting or snapshotting or measuring, on the returned session.
/// `geometry_only` uses the CPU engine pool without initializing rendering.
/// `token` and `base_url` override the client environment settings for this session.
/// Omitted values retain the client's existing environment defaults.
/// `headers` adds HTTP and WebSocket handshake headers. A supplied User-Agent replaces the default.
#[pyo3_stub_gen::derive::gen_stub_pyfunction]
#[gen_stub(override_return_type(type_repr = "KclSession"))]
#[pyfunction(signature = (path, *, mock=false, geometry_only=false, highlight_edges=None, video_res_width=None, video_res_height=None, token=None, base_url=None, headers=None))]
#[allow(clippy::too_many_arguments)] // Independent Python keyword options.
pub async fn new_kcl_session(
    path: String,
    mock: bool,
    geometry_only: bool,
    highlight_edges: Option<bool>,
    video_res_width: Option<u32>,
    video_res_height: Option<u32>,
    token: Option<String>,
    base_url: Option<String>,
    headers: Option<BTreeMap<String, String>>,
) -> PyResult<KclSession> {
    let input = KclInput::Path(path);
    spawn_py(async move {
        new_kcl_session_impl(
            input,
            crate::ContextParams {
                mock,
                geometry_only,
                highlight_edges,
                video_res_width,
                video_res_height,
                token,
                base_url,
                headers,
                ..Default::default()
            },
        )
        .await
    })
    .await
}

/// Execute this KCL source code string.
/// Return an executed KCL project with its connection still available.
/// You can call follow-up methods, like exporting or snapshotting or measuring, on the returned session.
/// `geometry_only` uses the CPU engine pool without initializing rendering.
/// `token` and `base_url` override the client environment settings for this session.
/// Omitted values retain the client's existing environment defaults.
/// `headers` adds HTTP and WebSocket handshake headers. A supplied User-Agent replaces the default.
#[pyo3_stub_gen::derive::gen_stub_pyfunction]
#[gen_stub(override_return_type(type_repr = "KclSession"))]
#[pyfunction(signature = (code, *, mock=false, geometry_only=false, highlight_edges=None, video_res_width=None, video_res_height=None, token=None, base_url=None, headers=None))]
#[allow(clippy::too_many_arguments)] // Independent Python keyword options.
pub async fn new_kcl_session_code(
    code: String,
    mock: bool,
    geometry_only: bool,
    highlight_edges: Option<bool>,
    video_res_width: Option<u32>,
    video_res_height: Option<u32>,
    token: Option<String>,
    base_url: Option<String>,
    headers: Option<BTreeMap<String, String>>,
) -> PyResult<KclSession> {
    let input = KclInput::Code(code);
    spawn_py(async move {
        new_kcl_session_impl(
            input,
            crate::ContextParams {
                mock,
                geometry_only,
                highlight_edges,
                video_res_width,
                video_res_height,
                token,
                base_url,
                headers,
                ..Default::default()
            },
        )
        .await
    })
    .await
}

/// Execute this KCL project.
/// Return an executed KCL project with its connection still available.
async fn new_kcl_session_impl(input: KclInput, mut params: crate::ContextParams) -> PyResult<KclSession> {
    // I/O or parse failures should raise an exception.
    // There's no more useful data to include.
    // So it's fine to use ? here.
    let KclProgram {
        code,
        program,
        path,
        filename,
    } = load_and_parse(input).await?;
    let inline_directory = path.is_none().then(std::env::current_dir).and_then(Result::ok);
    params.current_file = path;

    // Connect to the engine.
    // If you can't even connect to the engine, just raise an exception.
    // So it's fine to use ? here.
    let (ctx, mut state) = new_context_state(
        program
            .language_version()
            .map_err(|err| into_miette_for_parse(&filename, &code, err))?,
        params,
    )
    .await
    .map_err(to_py_exception)?;

    // Failures here should keep the execution outcome, so that users can still
    // call sketch report or sketch debug visualization.
    let inner = match execute_in_context(&ctx, &mut state, &program).await {
        Ok(result) => result,
        Err(err) => {
            ctx.close().await;
            return Err(into_rich_error(err, &filename, &code));
        }
    };
    let api_call_id = ctx.engine.get_session_data().await.map(|session| session.api_call_id);
    let websocket_upgrade_request_id = ctx.engine.websocket_upgrade_request_id().map(str::to_owned);

    let outcome = ExecOutcome {
        inner: Arc::new(inner),
        code: code.into(),
        filename: filename.into(),
    };

    // Execution succeeded, return the data.
    let executed_kcl = Arc::new(SessionState {
        ctx: Mutex::new(Some(ctx)),
        state: Mutex::new(state),
        program,
        outcome,
        inline_directory,
    });
    Ok(KclSession {
        executed_kcl,
        api_call_id,
        websocket_upgrade_request_id,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn solidworks_export_retains_the_executed_entrypoint_and_imports() {
        let project_dir = concat!(env!("CARGO_MANIFEST_DIR"), "/files/imported_warning");
        let session = new_kcl_session_impl(
            KclInput::Path(project_dir.to_owned()),
            crate::ContextParams {
                mock: true,
                ..Default::default()
            },
        )
        .await
        .unwrap();

        let project = solidworks_project(&session.executed_kcl.outcome.inner, None).unwrap();
        assert_eq!(project.entrypoint.to_string(), "main.kcl");
        let files: BTreeMap<_, _> = project
            .files
            .into_iter()
            .map(|file| (file.path.to_string(), file.contents))
            .collect();
        assert_eq!(files.len(), 2);
        assert_eq!(files["main.kcl"], include_bytes!("../files/imported_warning/main.kcl"));
        assert_eq!(
            files["derived.kcl"],
            include_bytes!("../files/imported_warning/derived.kcl")
        );
    }

    #[tokio::test]
    async fn follow_up_error_drains_responses_and_close_releases_context() {
        let mut session = new_kcl_session_impl(
            KclInput::Code("@settings(kclVersion = 2.0)\nvalue = 1".to_owned()),
            crate::ContextParams {
                mock: true,
                ..Default::default()
            },
        )
        .await
        .unwrap();

        session.snapshots(ImageFormat::Png, Vec::new(), true).await.unwrap_err();
        let ctx = session.executed_kcl.context().await.unwrap();
        assert!(ctx.engine.take_responses().await.is_empty());

        session.close().await.unwrap();
        session.executed_kcl.context().await.unwrap_err();
        assert!(session.outcome().report_all().is_empty());
    }
}
