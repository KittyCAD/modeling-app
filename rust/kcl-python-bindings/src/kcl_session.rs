//! Offers methods to execute KCL, then keep the connection alive so you can
//! execute follow-up methods, like exporting or snapshotting, without re-executing the KCL.
use std::collections::BTreeMap;
use std::sync::Arc;

use kittycad_modeling_cmds::ImageFormat;
use kittycad_modeling_cmds::format::Export3dFormat;
use kittycad_modeling_cmds::format::KclExportFormat;
use kittycad_modeling_cmds::format::SldprtExportOptions;
use kittycad_modeling_cmds::kcl_project::KclProject;
use kittycad_modeling_cmds::shared::FileExportFormat;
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
    connection: Mutex<Option<SessionConnection>>,
    state: Mutex<kcl_lib::ExecState>,
    program: kcl_lib::Program,
    outcome: ExecOutcome,
}

#[derive(Clone)]
struct SessionConnection {
    ctx: kcl_lib::ExecutorContext,
    // Keep the exact upload for source-based commands until this connection closes.
    project: Option<Arc<KclProject>>,
}

impl SessionState {
    async fn context(&self) -> PyResult<kcl_lib::ExecutorContext> {
        Ok(self.connection().await?.ctx)
    }

    async fn connection(&self) -> PyResult<SessionConnection> {
        self.connection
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
        let Some(SessionConnection { ctx, .. }) = self.executed_kcl.connection.lock().await.take() else {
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

    /// Export the visible bodies on this session as a 3DM preview.
    #[gen_stub(override_return_type(type_repr = "bytes"))]
    pub async fn preview_export(&self, max_bytes: u64) -> PyResult<Py<pyo3::types::PyBytes>> {
        let ctx = self.executed_kcl.context().await?;
        spawn_py(async move {
            let result = ctx.engine.preview_export(&ctx.engine_batch, max_bytes).await;
            ctx.engine.take_responses().await;
            let file = result
                .map_err(into_kcl_exception)?
                .into_iter()
                .next()
                .ok_or_else(|| PyException::new_err("Missing 3DM preview"))?;
            Ok(Python::attach(|py| {
                pyo3::types::PyBytes::new(py, &file.contents).unbind()
            }))
        })
        .await
    }

    /// Export the executed KCL project to a native SolidWorks part.
    /// SolidWorks export must be enabled for the authenticated account or organization.
    pub async fn export_sldprt(&self) -> PyResult<Vec<RawFile>> {
        let SessionConnection { ctx, project } = self.executed_kcl.connection().await?;
        let project =
            project.ok_or_else(|| PyException::new_err("SolidWorks export requires a hosted modeling session"))?;
        let format = Export3dFormat::Kcl(KclExportFormat::Sldprt(SldprtExportOptions::default()));
        spawn_py(async move {
            let result = ctx
                .export_with_source(format, Some(Arc::unwrap_or_clone(project)), None)
                .await
                .map_err(into_kcl_exception);
            ctx.engine.take_responses().await;
            result
        })
        .await
    }
}

/// Execute this KCL project.
/// Return an executed KCL project with its connection still available.
/// You can call follow-up methods, like exporting or snapshotting or measuring, on the returned session.
/// `geometry_only` uses the CPU engine pool without initializing rendering.
/// `token` and `base_url` override the client environment settings for this session.
/// Omitted values retain the client's existing environment defaults.
/// `headers` adds HTTP and WebSocket handshake headers. A supplied User-Agent replaces the default.
///
/// `progressive_preview` is `(max_bytes, claim, publish)` and uses client-side KCL execution with a live engine.
/// `max_bytes` caps the uncompressed 3DM size in bytes. After a nonempty modeling batch succeeds,
/// `claim()` is called if the export throttle permits. Return `True` to request a snapshot.
/// `publish(data, None)` receives 3DM bytes on success. `publish(None, diagnostic)` reports an export failure
/// without interrupting execution. A Zstandard frame starts with the bytes `28 B5 2F FD` (hex).
/// Both callbacks run synchronously on a Rust runtime thread with Python attached. Use
/// `loop.call_soon_threadsafe` to hand work to an asyncio event loop. Callback errors are reported through
/// `sys.unraisablehook`.
#[pyo3_stub_gen::derive::gen_stub_pyfunction]
#[gen_stub(override_return_type(type_repr = "KclSession"))]
#[pyfunction(signature = (path, *, mock=false, geometry_only=false, highlight_edges=None, video_res_width=None, video_res_height=None, token=None, base_url=None, headers=None, progressive_preview=None))]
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
    #[gen_stub(override_type(
        type_repr = "tuple[int, typing.Callable[[], bool], typing.Callable[[bytes | None, str | None], None]] | None",
        imports = ("typing")
    ))]
    progressive_preview: Option<(u64, Py<PyAny>, Py<PyAny>)>,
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
            progressive_preview,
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
///
/// `progressive_preview` is `(max_bytes, claim, publish)` and uses client-side KCL execution with a live engine.
/// `max_bytes` caps the uncompressed 3DM size in bytes. After a nonempty modeling batch succeeds,
/// `claim()` is called if the export throttle permits. Return `True` to request a snapshot.
/// `publish(data, None)` receives 3DM bytes on success. `publish(None, diagnostic)` reports an export failure
/// without interrupting execution. A Zstandard frame starts with the bytes `28 B5 2F FD` (hex).
/// Both callbacks run synchronously on a Rust runtime thread with Python attached. Use
/// `loop.call_soon_threadsafe` to hand work to an asyncio event loop. Callback errors are reported through
/// `sys.unraisablehook`.
#[pyo3_stub_gen::derive::gen_stub_pyfunction]
#[gen_stub(override_return_type(type_repr = "KclSession"))]
#[pyfunction(signature = (code, *, mock=false, geometry_only=false, highlight_edges=None, video_res_width=None, video_res_height=None, token=None, base_url=None, headers=None, progressive_preview=None))]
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
    #[gen_stub(override_type(
        type_repr = "tuple[int, typing.Callable[[], bool], typing.Callable[[bytes | None, str | None], None]] | None",
        imports = ("typing")
    ))]
    progressive_preview: Option<(u64, Py<PyAny>, Py<PyAny>)>,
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
            progressive_preview,
        )
        .await
    })
    .await
}

/// Execute this KCL project.
/// Return an executed KCL project with its connection still available.
async fn new_kcl_session_impl(
    input: KclInput,
    mut params: crate::ContextParams,
    progressive_preview: Option<(u64, Py<PyAny>, Py<PyAny>)>,
) -> PyResult<KclSession> {
    // I/O or parse failures should raise an exception.
    // There's no more useful data to include.
    // So it's fine to use ? here.
    let KclProgram {
        code,
        program,
        path,
        filename,
    } = load_and_parse(input).await?;
    params.current_file = path;

    // Connect to the engine.
    // If you can't even connect to the engine, just raise an exception.
    // So it's fine to use ? here.
    let (mut ctx, mut state) = new_context_state(
        program
            .language_version()
            .map_err(|err| into_miette_for_parse(&filename, &code, err))?,
        params,
    )
    .await
    .map_err(to_py_exception)?;

    // Failures here should keep the execution outcome, so that users can still
    // call sketch report or sketch debug visualization.
    if let Some((max_bytes, claim, publish)) = progressive_preview.filter(|_| !ctx.is_mock()) {
        ctx.engine_batch.execution_preview = Some(Arc::new(kcl_lib::ExecutionPreview {
            max_bytes,
            claim: Box::new(move || {
                Python::attach(|py| match claim.call0(py).and_then(|value| value.extract(py)) {
                    Ok(accepted) => accepted,
                    Err(error) => {
                        error.write_unraisable(py, Some(claim.bind(py)));
                        false
                    }
                })
            }),
            publish: Box::new(move |result| {
                Python::attach(|py| {
                    let (bytes, diagnostic) = match &result {
                        Ok(data) => (Some(pyo3::types::PyBytes::new(py, data)), None),
                        Err(error) => (None, Some(error.as_str())),
                    };
                    if let Err(error) = publish.call1(py, (bytes, diagnostic)) {
                        error.write_unraisable(py, None);
                    }
                })
            }),
            next_export_at: tokio::sync::Mutex::new(None),
        }));
    }
    let result = execute_in_context(&ctx, &mut state, &program).await;
    ctx.engine_batch.execution_preview = None;
    let (inner, project) = match result {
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
        connection: Mutex::new(Some(SessionConnection {
            ctx,
            project: project.map(Arc::new),
        })),
        state: Mutex::new(state),
        program,
        outcome,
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
    async fn follow_up_error_drains_responses_and_close_releases_context() {
        let mut session = new_kcl_session_impl(
            KclInput::Code("@settings(kclVersion = 2.0)\nvalue = 1".to_owned()),
            crate::ContextParams {
                mock: true,
                ..Default::default()
            },
            None,
        )
        .await
        .unwrap();

        session.snapshots(ImageFormat::Png, Vec::new(), true).await.unwrap_err();
        let ctx = session.executed_kcl.context().await.unwrap();
        assert!(ctx.engine.take_responses().await.is_empty());

        session.close().await.unwrap();
        let error = session.preview_export(1024).await.unwrap_err();
        assert!(error.to_string().contains("Connection already closed"));
        assert!(session.outcome().report_all().is_empty());
    }

    #[tokio::test]
    async fn progressive_live_execution_retains_source_for_native_export() {
        let mock = kcl_lib::ExecutorContext::new_mock(None).await;
        let mut settings = mock.settings;
        settings.geometry_only = true;
        let mut ctx = kcl_lib::ExecutorContext::new_with_engine(mock.engine, settings);
        ctx.engine_batch.execution_preview = Some(Arc::new(kcl_lib::ExecutionPreview {
            max_bytes: 1024,
            claim: Box::new(|| false),
            publish: Box::new(|_| panic!("Declined previews must not publish")),
            next_export_at: tokio::sync::Mutex::new(None),
        }));
        let code = "@settings(kclVersion = 3.0)\nvalue = 1";
        let program = kcl_lib::Program::parse_no_errs(code).unwrap();
        let mut state = kcl_lib::ExecState::new(&ctx);

        let (_, project) = execute_in_context(&ctx, &mut state, &program).await.unwrap();
        let project = project.expect("live execution retains a project for native export");
        assert_eq!(project.files.len(), 1);
        assert_eq!(project.files[0].contents, code.as_bytes());
        assert_eq!(project.files[0].path, project.entrypoint);
    }

    #[tokio::test]
    async fn native_export_requires_an_open_hosted_session() {
        let mut session = new_kcl_session_impl(
            KclInput::Code("@settings(kclVersion = 3.0)\nvalue = 1".to_owned()),
            crate::ContextParams {
                mock: true,
                ..Default::default()
            },
            None,
        )
        .await
        .unwrap();

        let error = session.export_sldprt().await.unwrap_err();
        assert!(error.to_string().contains("requires a hosted modeling session"));

        session.close().await.unwrap();
        let error = session.export_sldprt().await.unwrap_err();
        assert!(error.to_string().contains("Connection already closed"));
    }
}
