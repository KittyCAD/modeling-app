use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::Ordering::Relaxed;

use anyhow::Result;
pub use engine_transport::EngineTransport;
use indexmap::IndexMap;
use kcmc::KclVersion;
use kcmc::ModelingCmd;
use kcmc::each_cmd as mcmd;
use kcmc::shared::Color;
use kcmc::websocket::BatchResponse;
use kcmc::websocket::ModelingCmdReq;
use kcmc::websocket::ModelingSessionData;
use kcmc::websocket::OkWebSocketResponseData;
use kcmc::websocket::WebSocketRequest;
use kcmc::websocket::WebSocketResponse;
use kittycad_modeling_cmds::ModelingCmdEndpoint;
use kittycad_modeling_cmds::length_unit::LengthUnit;
use kittycad_modeling_cmds::ok_response::OkModelingCmdResponse;
use kittycad_modeling_cmds::websocket::ModelingBatch;
use kittycad_modeling_cmds::{self as kcmc};
use tokio::sync::RwLock;
use uuid::Uuid;
use web_time::Instant;

use crate::ExecutorSettings;
use crate::SourceRange;
use crate::engine::AsyncTasks;
use crate::engine::DEFAULT_PLANE_INFO;
use crate::engine::EngineBatchContext;
use crate::engine::EngineStats;
use crate::engine::GRID_OBJECT_ID;
use crate::engine::GRID_SCALE_TEXT_OBJECT_ID;
use crate::engine::GridScaleBehavior;
use crate::engine::PlaneName;
use crate::errors::KclError;
use crate::errors::KclErrorDetails;
use crate::execution::DefaultPlanes;
use crate::execution::IdGenerator;
use crate::execution::PlaneInfo;
use crate::settings::types::default_backface_color;
use crate::settings::types::default_backface_color_struct;

pub enum TransportCloseError {}

mod engine_transport;
mod mock_transport;
#[cfg(target_arch = "wasm32")]
pub mod wasm_transport;
#[cfg(not(target_arch = "wasm32"))]
pub mod ws_transport;

/// Information about the responses from the engine.
#[derive(Clone, Debug)]
pub struct ResponseInformation {
    /// The responses from the engine.
    responses: Arc<RwLock<IndexMap<uuid::Uuid, WebSocketResponse>>>,
}

impl ResponseInformation {
    /// Basic constructor.
    pub fn new(responses: Arc<RwLock<IndexMap<uuid::Uuid, WebSocketResponse>>>) -> Self {
        Self { responses }
    }

    /// Add a new response from the engine.
    pub async fn add(&self, id: Uuid, response: WebSocketResponse) {
        self.responses.write().await.insert(id, response);
    }
}

#[derive(bon::Builder)]
pub struct EngineManager {
    #[builder(default = Uuid::new_v4())]
    session_id: Uuid,
    // Replaces `engine_req_tx: mpsc::Sender<ToEngineReq>`
    // from the original native connection type.
    pub transport: Arc<Box<dyn EngineTransport>>,
    responses: ResponseInformation,
    pending_errors: Arc<RwLock<Vec<KclError>>>,
    socket_health: Arc<RwLock<SocketHealth>>,
    ids_of_async_commands: Arc<RwLock<IndexMap<Uuid, SourceRange>>>,

    /// The default planes for the scene.
    #[builder(default)]
    default_planes: Arc<RwLock<Option<DefaultPlanes>>>,
    /// If the server sends session data, it'll be copied to here.
    session_data: Arc<RwLock<Option<ModelingSessionData>>>,

    /// Request ID returned by the HTTP request that upgraded to this WebSocket.
    websocket_upgrade_request_id: Option<String>,

    #[builder(default)]
    stats: EngineStats,

    #[builder(default)]
    async_tasks: AsyncTasks,
}

/// Identity of the engine scene currently owned by a manager and its transport.
/// Manager handles share an identity; replacing a transport session changes it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EngineSessionId {
    manager_id: Uuid,
    transport_id: Option<String>,
}

impl std::fmt::Debug for EngineManager {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("EngineManager")
            .field("responses", &self.responses)
            .field("pending_errors", &self.pending_errors)
            .field("socket_health", &self.socket_health)
            .field("ids_of_async_commands", &self.ids_of_async_commands)
            .field("default_planes", &self.default_planes)
            .field("session_data", &self.session_data)
            .field("websocket_upgrade_request_id", &self.websocket_upgrade_request_id)
            .field("stats", &self.stats)
            .field("async_tasks", &self.async_tasks)
            .finish()
    }
}

impl EngineManager {
    #[cfg(target_arch = "wasm32")]
    pub fn new_wasm_transport(
        manager: wasm_transport::EngineCommandManager,
        response_context: Arc<wasm_transport::ResponseContext>,
    ) -> Self {
        let session_data: Arc<RwLock<Option<ModelingSessionData>>> = Arc::new(RwLock::new(None));
        let ids_of_async_commands: Arc<RwLock<IndexMap<Uuid, SourceRange>>> = Arc::new(RwLock::new(IndexMap::new()));
        let socket_health = Arc::new(RwLock::new(SocketHealth::Active));
        let pending_errors = Arc::new(RwLock::new(Vec::new()));
        let responses = response_context.response_information();

        Self {
            session_id: Uuid::new_v4(),
            transport: Arc::new(Box::new(wasm_transport::WasmTransport::new(manager))),
            responses,
            pending_errors,
            socket_health,
            ids_of_async_commands,
            default_planes: Default::default(),
            session_data,
            websocket_upgrade_request_id: None,
            stats: Default::default(),
            async_tasks: Default::default(),
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub async fn new_websocket_transport(ws: reqwest::Upgraded, heartbeats: Option<u64>) -> Self {
        Self::new_websocket_transport_with_request_id(ws, heartbeats, None).await
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) async fn new_websocket_transport_with_request_id(
        ws: reqwest::Upgraded,
        heartbeats: Option<u64>,
        request_id: Option<String>,
    ) -> Self {
        use crate::engine::engine_manager::ws_transport::WebSocketTransport;

        let session_data: Arc<RwLock<Option<ModelingSessionData>>> = Arc::new(RwLock::new(None));
        let ids_of_async_commands: Arc<RwLock<IndexMap<Uuid, SourceRange>>> = Arc::new(RwLock::new(IndexMap::new()));
        let socket_health = Arc::new(RwLock::new(SocketHealth::Active));
        let pending_errors = Arc::new(RwLock::new(Vec::new()));
        let responses = ResponseInformation {
            responses: Arc::new(RwLock::new(IndexMap::new())),
        };

        let transport = WebSocketTransport::spawn(
            ws,
            heartbeats,
            responses.clone(),
            Arc::clone(&session_data),
            Arc::clone(&pending_errors),
            Arc::clone(&socket_health),
            request_id.clone(),
        )
        .await;

        Self {
            session_id: Uuid::new_v4(),
            transport: Arc::new(Box::new(transport)),
            responses,
            pending_errors,
            socket_health,
            ids_of_async_commands,
            default_planes: Default::default(),
            session_data,
            websocket_upgrade_request_id: request_id,
            stats: Default::default(),
            async_tasks: Default::default(),
        }
    }

    /// Mock connection that doesn't actually connect to anything.
    /// Used for testing.
    pub fn new_mock() -> Self {
        let session_data: Arc<RwLock<Option<ModelingSessionData>>> = Arc::new(RwLock::new(None));
        let ids_of_async_commands: Arc<RwLock<IndexMap<Uuid, SourceRange>>> = Arc::new(RwLock::new(IndexMap::new()));
        let socket_health = Arc::new(RwLock::new(SocketHealth::Active));
        let pending_errors = Arc::new(RwLock::new(Vec::new()));
        let responses = ResponseInformation {
            responses: Arc::new(RwLock::new(IndexMap::new())),
        };
        Self {
            session_id: Uuid::new_v4(),
            transport: Arc::new(Box::new(mock_transport::MockTransport::new(responses.clone()))),
            responses,
            pending_errors,
            socket_health,
            ids_of_async_commands,
            default_planes: Default::default(),
            session_data,
            websocket_upgrade_request_id: None,
            stats: Default::default(),
            async_tasks: Default::default(),
        }
    }

    /// Take the ids of async commands that have accumulated so far and clear them.
    async fn take_ids_of_async_commands(
        &self,
        batch_context: &EngineBatchContext,
    ) -> Result<IndexMap<Uuid, SourceRange>, KclError> {
        let mut ids = self.ids_of_async_commands.write().await;
        self.validate_session(batch_context, SourceRange::default())?;
        Ok(std::mem::take(&mut *ids))
    }

    /// Take the responses that have accumulated so far and clear them.
    pub async fn take_responses(&self) -> IndexMap<Uuid, WebSocketResponse> {
        std::mem::take(&mut *self.responses().write().await)
    }

    pub async fn clear_scene(
        &self,
        batch_context: &EngineBatchContext,
        id_generator: &mut IdGenerator,
        source_range: SourceRange,
        kcl_version: Option<KclVersion>,
        geometry_only: bool,
    ) -> Result<(), crate::errors::KclError> {
        self.validate_session(batch_context, source_range)?;
        // Clear any batched commands leftover from previous scenes.
        self.clear_queues(batch_context).await;

        if let Some(kcl_version) = kcl_version {
            self.batch_modeling_cmd(
                batch_context,
                id_generator.next_uuid(),
                source_range,
                &ModelingCmd::SetKclVersion(mcmd::SetKclVersion::builder().kcl_version(kcl_version).build()),
            )
            .await?;
        } else {
            self.batch_modeling_cmd(
                batch_context,
                id_generator.next_uuid(),
                source_range,
                &ModelingCmd::SceneClearAll(mcmd::SceneClearAll::default()),
            )
            .await?;
        }

        // Flush the batch queue, so clear is run right away.
        // Otherwise the hooks below won't work.
        self.flush_batch(batch_context, false, source_range).await?;

        // Do the after clear scene hook.
        self.clear_scene_post_hook(batch_context, id_generator, source_range, geometry_only)
            .await?;

        Ok(())
    }

    /// Ensure a specific async command has been completed.
    pub async fn ensure_async_command_completed(
        &self,
        batch_context: &EngineBatchContext,
        id: uuid::Uuid,
        source_range: Option<SourceRange>,
    ) -> Result<OkWebSocketResponseData, KclError> {
        self.validate_session(batch_context, source_range.unwrap_or_default())?;
        let source_range = if let Some(source_range) = source_range {
            source_range
        } else {
            // Look it up if we don't have it.
            self.ids_of_async_commands()
                .read()
                .await
                .get(&id)
                .cloned()
                .unwrap_or_default()
        };

        // The previous 60s ceiling here was too aggressive for long-running
        // engine commands - notably large STEP / B-rep imports, which the
        // engine itself routinely takes several minutes to process. When the
        // ceiling fired first the user got a generic "async command timed
        // out" message and the eventual engine response (success OR error)
        // was discarded, masking the real outcome. 600s (10 min) gives the
        // engine room to finish or to surface its own error.
        const ASYNC_CMD_TIMEOUT_SECS: u64 = 600;
        let current_time = Instant::now();
        while current_time.elapsed().as_secs() < ASYNC_CMD_TIMEOUT_SECS {
            self.validate_session(batch_context, source_range)?;
            let responses = self.responses().read().await.clone();
            self.validate_session(batch_context, source_range)?;
            let Some(resp) = responses.get(&id) else {
                // Yield to the event loop so that we don’t block the UI thread.
                // No seriously WE DO NOT WANT TO PAUSE THE WHOLE APP ON THE JS SIDE.
                #[cfg(target_arch = "wasm32")]
                {
                    let duration = web_time::Duration::from_millis(1);
                    wasm_timer::Delay::new(duration).await.map_err(|err| {
                        KclError::new_internal(KclErrorDetails::new(
                            format!("Failed to sleep: {:?}", err),
                            vec![source_range],
                        ))
                    })?;
                }
                #[cfg(not(target_arch = "wasm32"))]
                tokio::task::yield_now().await;
                continue;
            };

            // If the response is an error, return it.
            // Parsing will do that and we can ignore the result, we don't care.
            let response = self.parse_websocket_response(resp.clone(), source_range)?;
            return Ok(response);
        }

        Err(KclError::new_engine(KclErrorDetails::new(
            format!(
                "async command timed out after {ASYNC_CMD_TIMEOUT_SECS}s (client-side ceiling, not an engine error)"
            ),
            vec![source_range],
        )))
    }

    /// Ensure ALL async commands have been completed.
    pub async fn ensure_async_commands_completed(&self, batch_context: &EngineBatchContext) -> Result<(), KclError> {
        self.validate_session(batch_context, SourceRange::default())?;
        // Check if all async commands have been completed.
        let ids = self.take_ids_of_async_commands(batch_context).await?;

        // Try to get them from the responses.
        for (id, source_range) in ids {
            self.ensure_async_command_completed(batch_context, id, Some(source_range))
                .await?;
        }

        // Make sure we check for all async tasks as well.
        // The reason why we ignore the error here is that, if a model fillets an edge
        // we previously called something on, it might no longer exist. In which case,
        // the artifact graph won't care either if its gone since you can't select it
        // anymore anyways.
        if let Err(err) = self.async_tasks().join_all().await {
            crate::log::logln!(
                "Error waiting for async tasks (this is typically fine and just means that an edge became something else): {:?}",
                err
            );
        }

        // Flush the batch to make sure nothing remains.
        self.flush_batch(batch_context, true, SourceRange::default()).await?;

        Ok(())
    }

    /// Set the visibility of edges.
    async fn set_edge_visibility(
        &self,
        batch_context: &EngineBatchContext,
        visible: bool,
        source_range: SourceRange,
        id_generator: &mut IdGenerator,
    ) -> Result<(), crate::errors::KclError> {
        self.batch_modeling_cmd(
            batch_context,
            id_generator.next_uuid(),
            source_range,
            &ModelingCmd::from(mcmd::EdgeLinesVisible::builder().hidden(!visible).build()),
        )
        .await?;

        Ok(())
    }

    /// Apply graphics settings, if the engine is not CPU-only (geometry-only) mode.
    pub async fn reapply_settings(
        &self,
        batch_context: &EngineBatchContext,
        settings: &crate::ExecutorSettings,
        source_range: SourceRange,
        id_generator: &mut IdGenerator,
        grid_scale_unit: GridScaleBehavior,
    ) -> Result<(), crate::errors::KclError> {
        if settings.geometry_only {
            return Ok(());
        }
        self.apply_graphics_settings(batch_context, settings, source_range, id_generator, grid_scale_unit)
            .await
    }

    /// Unconditionally apply graphics settings.
    pub async fn apply_graphics_settings(
        &self,
        batch_context: &EngineBatchContext,
        settings: &crate::ExecutorSettings,
        source_range: SourceRange,
        id_generator: &mut IdGenerator,
        grid_scale_unit: GridScaleBehavior,
    ) -> Result<(), crate::errors::KclError> {
        // Set the edge visibility.
        self.set_edge_visibility(batch_context, settings.highlight_edges, source_range, id_generator)
            .await?;

        // Send the command to show the grid.

        self.modify_grid(
            batch_context,
            !settings.show_grid,
            grid_scale_unit,
            source_range,
            id_generator,
        )
        .await?;

        // Set up user's color choices.
        self.set_user_colors(batch_context, settings, source_range, id_generator)
            .await?;

        // We do not have commands for changing ssao on the fly.

        // Flush the batch queue, so the settings are applied right away.
        self.flush_batch(batch_context, false, source_range).await?;

        Ok(())
    }

    // Add a modeling command to the batch but don't fire it right away.
    pub async fn batch_modeling_cmd(
        &self,
        batch_context: &EngineBatchContext,
        id: uuid::Uuid,
        source_range: SourceRange,
        cmd: &ModelingCmd,
    ) -> Result<(), crate::errors::KclError> {
        self.validate_session(batch_context, source_range)?;
        let req = WebSocketRequest::ModelingCmdReq(ModelingCmdReq {
            cmd: cmd.clone(),
            cmd_id: id.into(),
        });

        // Add cmd to the batch.
        let mut batch = batch_context.batch.write().await;
        self.validate_session(batch_context, source_range)?;
        batch.push((req, source_range));
        self.stats().commands_batched.fetch_add(1, Relaxed);

        Ok(())
    }

    // Add a vector of modeling commands to the batch but don't fire it right away.
    // This allows you to force them all to be added together in the same order.
    // When we are running things in parallel this prevents race conditions that might come
    // if specific commands are run before others.
    pub async fn batch_modeling_cmds(
        &self,
        batch_context: &EngineBatchContext,
        source_range: SourceRange,
        cmds: &[ModelingCmdReq],
    ) -> Result<(), crate::errors::KclError> {
        self.validate_session(batch_context, source_range)?;
        // Add cmds to the batch.
        let mut extended_cmds = Vec::with_capacity(cmds.len());
        for cmd in cmds {
            extended_cmds.push((WebSocketRequest::ModelingCmdReq(cmd.clone()), source_range));
        }
        self.stats().commands_batched.fetch_add(extended_cmds.len(), Relaxed);
        let mut batch = batch_context.batch.write().await;
        self.validate_session(batch_context, source_range)?;
        batch.extend(extended_cmds);

        Ok(())
    }

    /// Add a command to the batch that needs to be executed at the very end.
    /// This for stuff like fillets or chamfers where if we execute too soon the
    /// engine will eat the ID and we can't reference it for other commands.
    pub async fn batch_end_cmd(
        &self,
        batch_context: &EngineBatchContext,
        id: uuid::Uuid,
        source_range: SourceRange,
        cmd: &ModelingCmd,
    ) -> Result<(), crate::errors::KclError> {
        self.validate_session(batch_context, source_range)?;
        let req = WebSocketRequest::ModelingCmdReq(ModelingCmdReq {
            cmd: cmd.clone(),
            cmd_id: id.into(),
        });

        // Add cmd to the batch end.
        let mut batch_end = batch_context.batch_end.write().await;
        self.validate_session(batch_context, source_range)?;
        batch_end.insert(id, (req, source_range));
        self.stats().commands_batched.fetch_add(1, Relaxed);
        Ok(())
    }

    /// Capture the current scene without replaying the program or changing the command batch.
    pub async fn preview_export(
        &self,
        batch_context: &EngineBatchContext,
        max_bytes: u64,
    ) -> Result<Vec<kcmc::websocket::RawFile>, KclError> {
        let request_id = Uuid::new_v4();
        let range = SourceRange::default();
        let request = WebSocketRequest::PreviewExport {
            request_id,
            entity_ids: Vec::new(),
            max_bytes: Some(max_bytes),
            compression: Some(kcmc::shared::CompressionType::Zstd),
            execution_id: None,
        };
        let response = self
            .inner_send_modeling_cmd(batch_context, request_id, range, request, HashMap::new())
            .await?;
        self.responses().write().await.shift_remove(&request_id);
        match self.parse_websocket_response(response, range)? {
            OkWebSocketResponseData::Export { files } => Ok(files),
            _ => Err(KclError::new_engine(KclErrorDetails::new(
                "Expected a preview export".to_owned(),
                vec![range],
            ))),
        }
    }

    /// Send the modeling cmd and wait for the response.
    pub async fn send_modeling_cmd(
        &self,
        batch_context: &EngineBatchContext,
        id: uuid::Uuid,
        source_range: SourceRange,
        cmd: &ModelingCmd,
    ) -> Result<OkWebSocketResponseData, crate::errors::KclError> {
        self.validate_session(batch_context, source_range)?;
        let mut requests = batch_context.take_batch().await;

        // Add the command to the batch.
        requests.push((
            WebSocketRequest::ModelingCmdReq(ModelingCmdReq {
                cmd: cmd.clone(),
                cmd_id: id.into(),
            }),
            source_range,
        ));
        self.stats().commands_batched.fetch_add(1, Relaxed);

        // Flush the batch queue.
        self.run_batch(batch_context, requests, source_range).await
    }

    /// Send the modeling cmd async and don't wait for the response.
    /// Add it to our list of async commands.
    pub async fn async_modeling_cmd(
        &self,
        batch_context: &EngineBatchContext,
        id: uuid::Uuid,
        source_range: SourceRange,
        cmd: &ModelingCmd,
    ) -> Result<(), crate::errors::KclError> {
        self.validate_session(batch_context, source_range)?;
        // Add the command ID to the list of async commands.
        {
            let mut ids = self.ids_of_async_commands.write().await;
            self.validate_session(batch_context, source_range)?;
            ids.insert(id, source_range);
        }

        self.validate_session(batch_context, source_range)?;
        // Fire off the command now, but don't wait for the response, we don't care about it.
        self.transport
            .inner_fire_modeling_cmd(
                id,
                source_range,
                WebSocketRequest::ModelingCmdReq(ModelingCmdReq {
                    cmd: cmd.clone(),
                    cmd_id: id.into(),
                }),
                HashMap::from([(id, source_range)]),
            )
            .await?;

        Ok(())
    }

    /// Run the batch for the specific commands.
    async fn run_batch(
        &self,
        batch_context: &EngineBatchContext,
        orig_requests: Vec<(WebSocketRequest, SourceRange)>,
        source_range: SourceRange,
    ) -> Result<OkWebSocketResponseData, crate::errors::KclError> {
        self.validate_session(batch_context, source_range)?;
        // Return early if we have no commands to send.
        if orig_requests.is_empty() {
            return Ok(OkWebSocketResponseData::Modeling {
                modeling_response: OkModelingCmdResponse::Empty {},
            });
        }

        let requests: Vec<ModelingCmdReq> = orig_requests
            .iter()
            .filter_map(|(val, _)| match val {
                WebSocketRequest::ModelingCmdReq(ModelingCmdReq { cmd, cmd_id }) => Some(ModelingCmdReq {
                    cmd: cmd.clone(),
                    cmd_id: *cmd_id,
                }),
                _ => None,
            })
            .collect();

        let batched_requests = WebSocketRequest::ModelingCmdBatchReq(ModelingBatch {
            requests,
            batch_id: uuid::Uuid::new_v4().into(),
            responses: true,
        });

        let final_req = if orig_requests.len() == 1 {
            // We can unwrap here because we know the batch has only one element.
            orig_requests.first().unwrap().0.clone()
        } else {
            batched_requests
        };

        // Create the map of original command IDs to source range.
        // This is for the wasm side, kurt needs it for selections.
        let mut id_to_source_range = HashMap::new();

        let mut id_to_command = HashMap::new();
        for (req, range) in orig_requests.iter() {
            match req {
                WebSocketRequest::ModelingCmdReq(ModelingCmdReq { cmd, cmd_id }) => {
                    let id = Uuid::from(*cmd_id);
                    id_to_source_range.insert(id, *range);
                    id_to_command.insert(id, ModelingCmdEndpoint::from(cmd));
                }
                _ => {
                    return Err(KclError::new_engine(KclErrorDetails::new(
                        format!("The request is not a modeling command: {req:?}"),
                        vec![*range],
                    )));
                }
            }
        }

        self.stats().batches_sent.fetch_add(1, Relaxed);

        // We pop off the responses to cleanup our mappings.
        let result = match final_req {
            WebSocketRequest::ModelingCmdBatchReq(ModelingBatch {
                ref requests,
                batch_id,
                responses: _,
            }) => {
                // Get the last command ID.
                let last_id = requests.last().unwrap().cmd_id;
                let ws_resp = self
                    .inner_send_modeling_cmd(
                        batch_context,
                        batch_id.into(),
                        source_range,
                        final_req,
                        id_to_source_range.clone(),
                    )
                    .await?;
                let response = self.parse_websocket_response(ws_resp, source_range)?;

                // If we have a batch response, we want to return the specific id we care about.
                if let OkWebSocketResponseData::ModelingBatch { responses } = response {
                    self.parse_batch_responses(last_id.into(), id_to_source_range, id_to_command, responses)
                } else {
                    // We should never get here.
                    Err(KclError::new_engine(KclErrorDetails::new(
                        format!("Failed to get batch response: {response:?}"),
                        vec![source_range],
                    )))
                }
            }
            WebSocketRequest::ModelingCmdReq(ModelingCmdReq { cmd: _, cmd_id }) => {
                // You are probably wondering why we can't just return the source range we were
                // passed with the function. Well this is actually really important.
                // If this is the last command in the batch and there is only one and we've reached
                // the end of the file, this will trigger a flush batch function, but it will just
                // send default or the end of the file as it's source range not the origin of the
                // request so we need the original request source range in case the engine returns
                // an error.
                let source_range = id_to_source_range.get(cmd_id.as_ref()).cloned().ok_or_else(|| {
                    KclError::new_engine(KclErrorDetails::new(
                        format!("Failed to get source range for command ID: {cmd_id:?}"),
                        vec![],
                    ))
                })?;
                let ws_resp = self
                    .inner_send_modeling_cmd(
                        batch_context,
                        cmd_id.into(),
                        source_range,
                        final_req,
                        id_to_source_range,
                    )
                    .await?;
                self.parse_websocket_response(ws_resp, source_range)
            }
            _ => Err(KclError::new_engine(KclErrorDetails::new(
                format!("The final request is not a modeling command: {final_req:?}"),
                vec![source_range],
            ))),
        };
        if result.is_ok()
            && let Some(preview) = &batch_context.execution_preview
            // Skip the snapshot if another batch already owns the export slot.
            && let Ok(mut next_export_at) = preview.next_export_at.try_lock()
            && next_export_at.is_none_or(|time| time <= std::time::Instant::now())
            && (preview.claim)()
        {
            let started = std::time::Instant::now();
            let snapshot = self
                .preview_export(batch_context, preview.max_bytes)
                .await
                .map_err(|error| error.to_string())
                .and_then(|files| {
                    files
                        .into_iter()
                        .next()
                        .map(|file| file.contents)
                        .ok_or_else(|| "Engine returned no 3DM file".to_owned())
                });
            // Preview encoding runs on the modeling thread. Give modeling time
            // proportional to the last export's cost before capturing again.
            *next_export_at = Some(std::time::Instant::now() + started.elapsed() * 9);
            drop(next_export_at);
            (preview.publish)(snapshot);
        }
        result
    }

    /// Force flush the batch queue.
    pub async fn flush_batch(
        &self,
        batch_context: &EngineBatchContext,
        // Whether or not to flush the end commands as well.
        // We only do this at the very end of the file.
        batch_end: bool,
        source_range: SourceRange,
    ) -> Result<OkWebSocketResponseData, crate::errors::KclError> {
        self.validate_session(batch_context, source_range)?;
        let all_requests = if batch_end {
            let mut requests = batch_context.take_batch().await;
            requests.extend(batch_context.take_batch_end().await.values().cloned());
            requests
        } else {
            batch_context.take_batch().await
        };

        self.run_batch(batch_context, all_requests, source_range).await
    }

    async fn make_default_plane(
        &self,
        batch_context: &EngineBatchContext,
        plane_id: uuid::Uuid,
        info: &PlaneInfo,
        color: Option<Color>,
        source_range: SourceRange,
        id_generator: &mut IdGenerator,
    ) -> Result<uuid::Uuid, KclError> {
        // Create new default planes.
        let default_size = 100.0;

        self.batch_modeling_cmd(
            batch_context,
            plane_id,
            source_range,
            &ModelingCmd::from(
                mcmd::MakePlane::builder()
                    .clobber(false)
                    .origin(info.origin.into())
                    .size(LengthUnit(default_size))
                    .x_axis(info.x_axis.into())
                    .y_axis(info.y_axis.into())
                    .hide(true)
                    .build(),
            ),
        )
        .await?;

        if let Some(color) = color {
            // Set the color.
            self.batch_modeling_cmd(
                batch_context,
                id_generator.next_uuid(),
                source_range,
                &ModelingCmd::from(mcmd::PlaneSetColor::builder().color(color).plane_id(plane_id).build()),
            )
            .await?;
        }

        Ok(plane_id)
    }

    async fn new_default_planes(
        &self,
        batch_context: &EngineBatchContext,
        id_generator: &mut IdGenerator,
        source_range: SourceRange,
        geometry_only: bool,
    ) -> Result<DefaultPlanes, KclError> {
        let plane_opacity = 0.1;
        let plane_color =
            |red, green, blue| (!geometry_only).then(|| Color::from_rgba(red, green, blue, plane_opacity));
        let plane_settings: Vec<(PlaneName, Uuid, Option<Color>)> = vec![
            (PlaneName::Xy, id_generator.next_uuid(), plane_color(0.7, 0.28, 0.28)),
            (PlaneName::Yz, id_generator.next_uuid(), plane_color(0.28, 0.7, 0.28)),
            (PlaneName::Xz, id_generator.next_uuid(), plane_color(0.28, 0.28, 0.7)),
            (PlaneName::NegXy, id_generator.next_uuid(), None),
            (PlaneName::NegYz, id_generator.next_uuid(), None),
            (PlaneName::NegXz, id_generator.next_uuid(), None),
        ];

        let mut planes = HashMap::new();
        for (name, plane_id, color) in plane_settings {
            let info = DEFAULT_PLANE_INFO.get(&name).ok_or_else(|| {
                // We should never get here.
                KclError::new_engine(KclErrorDetails::new(
                    format!("Failed to get default plane info for: {name:?}"),
                    vec![source_range],
                ))
            })?;
            planes.insert(
                name,
                self.make_default_plane(batch_context, plane_id, info, color, source_range, id_generator)
                    .await?,
            );
        }

        // Flush the batch queue, so these planes are created right away.
        self.flush_batch(batch_context, false, source_range).await?;

        Ok(DefaultPlanes {
            xy: planes[&PlaneName::Xy],
            neg_xy: planes[&PlaneName::NegXy],
            xz: planes[&PlaneName::Xz],
            neg_xz: planes[&PlaneName::NegXz],
            yz: planes[&PlaneName::Yz],
            neg_yz: planes[&PlaneName::NegYz],
        })
    }

    pub(crate) fn parse_websocket_response(
        &self,
        response: WebSocketResponse,
        source_range: SourceRange,
    ) -> Result<OkWebSocketResponseData, crate::errors::KclError> {
        match response {
            WebSocketResponse::Success(success) => Ok(success.resp),
            WebSocketResponse::Failure(fail) => {
                let _request_id = fail.request_id;
                if fail.errors.is_empty() {
                    return Err(KclError::new_engine(KclErrorDetails::new(
                        "Failure response with no error details".to_owned(),
                        vec![source_range],
                    )));
                }
                Err(KclError::new_engine(KclErrorDetails::new(
                    fail.errors
                        .iter()
                        .map(|e| e.message.clone())
                        .collect::<Vec<_>>()
                        .join("\n"),
                    vec![source_range],
                )))
            }
        }
    }

    fn parse_batch_responses(
        &self,
        // The last response we are looking for.
        id: uuid::Uuid,
        // The mapping of source ranges to command IDs.
        id_to_source_range: HashMap<uuid::Uuid, SourceRange>,
        // Allows us to print which command failed
        id_to_command: HashMap<uuid::Uuid, ModelingCmdEndpoint>,
        // The response from the engine.
        responses: HashMap<kcmc::id::ModelingCmdId, BatchResponse>,
    ) -> Result<OkWebSocketResponseData, crate::errors::KclError> {
        let mut any_err: Option<crate::errors::KclError> = None;
        let mut target_ok: Option<OkWebSocketResponseData> = None;
        // Iterate over the responses and check for errors.
        // Any error takes precedent over any Ok.
        #[expect(
            clippy::iter_over_hash_type,
            reason = "modeling command uses a HashMap and keys are random, so we don't really have a choice"
        )]
        for (cmd_id, resp) in responses.iter() {
            let cmd_id = Uuid::from(*cmd_id);
            match resp {
                BatchResponse::Success { response } if cmd_id == id => {
                    // This is the response we care about.
                    // Keep looking for errors after locating it.
                    target_ok = Some(OkWebSocketResponseData::Modeling {
                        modeling_response: response.clone(),
                    });
                }
                BatchResponse::Success { .. } => continue,
                BatchResponse::Failure { errors } => {
                    let command = id_to_command
                        .get(&cmd_id)
                        .map(ModelingCmdEndpoint::to_string)
                        .unwrap_or("[missing entry]".to_string());
                    // Get the source range for the command.
                    let source_range = id_to_source_range.get(&cmd_id).cloned().ok_or_else(|| {
                        KclError::new_engine(KclErrorDetails::new(
                            format!("Failed to get source range for command {command} with ID: {cmd_id:?}"),
                            vec![],
                        ))
                    })?;
                    if errors.is_empty() {
                        any_err = Some(KclError::new_engine(KclErrorDetails::new(
                            format!("Failure response for batch with no error details at command {command}"),
                            vec![source_range],
                        )));
                        break;
                    }
                    let errors = errors.iter().map(|e| e.message.clone()).collect::<Vec<_>>().join("\n");
                    any_err = Some(KclError::new_engine(KclErrorDetails::new(
                        format!("command {command} resulted in errors: \n {errors}"),
                        vec![source_range],
                    )));
                    break;
                }
            }
        }

        match (any_err, target_ok) {
            (Some(err), _) => Err(err),
            (None, Some(ok)) => Ok(ok),
            (None, None) => {
                // Return an error that we did not get an error or the response we wanted.
                // This should never happen but who knows.
                Err(KclError::new_engine(KclErrorDetails::new(
                    format!("Failed to find response for command ID: {id:?}"),
                    vec![],
                )))
            }
        }
    }

    async fn set_user_colors(
        &self,
        batch_context: &EngineBatchContext,
        settings: &ExecutorSettings,
        source_range: SourceRange,
        id_generator: &mut IdGenerator,
    ) -> Result<(), KclError> {
        let bf = settings
            .default_backface_color
            .clone()
            .unwrap_or(default_backface_color());
        let backface = csscolorparser::parse(&bf)
            .map(|color| kcmc::shared::Color::from_rgba(color.r, color.g, color.b, color.a))
            .unwrap_or(default_backface_color_struct());
        self.batch_modeling_cmd(
            batch_context,
            id_generator.next_uuid(),
            source_range,
            &ModelingCmd::from(
                mcmd::SetDefaultSystemProperties::builder()
                    .backface_color(backface)
                    .build(),
            ),
        )
        .await?;
        Ok(())
    }

    async fn modify_grid(
        &self,
        batch_context: &EngineBatchContext,
        hidden: bool,
        grid_scale_behavior: GridScaleBehavior,
        source_range: SourceRange,
        id_generator: &mut IdGenerator,
    ) -> Result<(), KclError> {
        // Hide/show the grid.
        self.batch_modeling_cmd(
            batch_context,
            id_generator.next_uuid(),
            source_range,
            &ModelingCmd::from(
                mcmd::ObjectVisible::builder()
                    .hidden(hidden)
                    .object_id(*GRID_OBJECT_ID)
                    .build(),
            ),
        )
        .await?;

        self.batch_modeling_cmd(
            batch_context,
            id_generator.next_uuid(),
            source_range,
            &grid_scale_behavior.into_modeling_cmd(),
        )
        .await?;

        // Hide/show the grid scale text.
        self.batch_modeling_cmd(
            batch_context,
            id_generator.next_uuid(),
            source_range,
            &ModelingCmd::from(
                mcmd::ObjectVisible::builder()
                    .hidden(hidden)
                    .object_id(*GRID_SCALE_TEXT_OBJECT_ID)
                    .build(),
            ),
        )
        .await?;

        Ok(())
    }

    pub async fn clear_queues(&self, batch_context: &EngineBatchContext) {
        batch_context.clear().await;
        let mut ids = self.ids_of_async_commands.write().await;
        if self.validate_session(batch_context, SourceRange::default()).is_err() {
            return;
        }
        ids.clear();
        drop(ids);
        self.async_tasks().clear().await;
    }

    fn responses(&self) -> Arc<RwLock<IndexMap<Uuid, WebSocketResponse>>> {
        self.responses.responses.clone()
    }

    fn ids_of_async_commands(&self) -> Arc<RwLock<IndexMap<Uuid, SourceRange>>> {
        self.ids_of_async_commands.clone()
    }

    fn async_tasks(&self) -> AsyncTasks {
        self.async_tasks.clone()
    }

    pub fn stats(&self) -> &EngineStats {
        &self.stats
    }

    pub fn get_default_planes(&self) -> Arc<RwLock<Option<DefaultPlanes>>> {
        self.default_planes.clone()
    }

    async fn clear_scene_post_hook(
        &self,
        batch_context: &EngineBatchContext,
        id_generator: &mut IdGenerator,
        source_range: SourceRange,
        geometry_only: bool,
    ) -> Result<(), KclError> {
        // Remake the default planes, since they would have been removed after the scene was cleared.
        let new_planes = self
            .new_default_planes(batch_context, id_generator, source_range, geometry_only)
            .await?;
        let mut default_planes = self.default_planes.write().await;
        self.validate_session(batch_context, source_range)?;
        *default_planes = Some(new_planes);
        drop(default_planes);

        self.validate_session(batch_context, source_range)?;
        self.transport.start_new_session(source_range).await?;

        Ok(())
    }

    async fn inner_send_modeling_cmd(
        &self,
        batch_context: &EngineBatchContext,
        id: uuid::Uuid,
        source_range: SourceRange,
        cmd: WebSocketRequest,
        id_to_source_range: HashMap<Uuid, SourceRange>,
    ) -> Result<WebSocketResponse, KclError> {
        self.validate_session(batch_context, source_range)?;
        let response = self
            .transport
            .inner_send_modeling_cmd(id, source_range, cmd, id_to_source_range)
            .await?;

        self.validate_session(batch_context, source_range)?;
        self.responses.add(id, response.clone()).await;
        Ok(response)
    }

    pub async fn get_session_data(&self) -> Option<ModelingSessionData> {
        self.session_data.read().await.clone()
    }

    /// Observe session replacement without changing the engine scene or cache.
    pub fn session_identity(&self) -> EngineSessionId {
        EngineSessionId {
            manager_id: self.session_id,
            transport_id: self.transport.session_id(),
        }
    }

    pub(crate) fn validate_session(
        &self,
        batch_context: &EngineBatchContext,
        source_range: SourceRange,
    ) -> Result<(), KclError> {
        if batch_context
            .expected_session()
            .is_some_and(|expected| *expected != self.session_identity())
        {
            return Err(KclError::new_engine(KclErrorDetails::new(
                "Engine session changed during execution.".to_owned(),
                vec![source_range],
            )));
        }
        Ok(())
    }

    /// Request ID returned by the HTTP request that upgraded to this WebSocket.
    pub fn websocket_upgrade_request_id(&self) -> Option<&str> {
        self.websocket_upgrade_request_id.as_deref()
    }

    pub async fn close(&self) {
        let _ = self.transport.close().await;
    }
}

/// State of the connection to the engine.
#[derive(Debug, PartialEq)]
pub enum SocketHealth {
    Active,
    Inactive,
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use std::collections::HashMap;
    use std::sync::Arc;
    use std::sync::atomic::AtomicBool;
    use std::sync::atomic::AtomicUsize;
    use std::sync::atomic::Ordering;

    use kcmc::websocket::WebSocketRequest;
    use kcmc::websocket::WebSocketResponse;
    use kittycad_modeling_cmds as kcmc;
    use tokio::sync::Notify;
    use tokio::sync::RwLock;
    use uuid::Uuid;

    use crate::ExecutorContext;
    use crate::ExecutorSettings;
    use crate::SourceRange;
    use crate::TypedPath;
    use crate::engine::EngineBatchContext;
    use crate::engine::engine_manager::EngineManager;
    use crate::engine::engine_manager::EngineTransport;
    use crate::engine::engine_manager::TransportCloseError;
    use crate::errors::KclError;
    use crate::fs::FileManager;
    use crate::fs::FileSystem;

    struct SessionTransport {
        inner: Arc<Box<dyn EngineTransport>>,
        epoch: Arc<AtomicUsize>,
        requests: Arc<RwLock<Vec<(usize, WebSocketRequest)>>>,
        preview_payload: Option<Vec<u8>>,
        preview_release: Option<Arc<Notify>>,
    }

    #[async_trait::async_trait]
    impl EngineTransport for SessionTransport {
        fn session_id(&self) -> Option<String> {
            Some(self.epoch.load(Ordering::SeqCst).to_string())
        }

        async fn inner_fire_modeling_cmd(
            &self,
            id: Uuid,
            range: SourceRange,
            cmd: WebSocketRequest,
            id_to_range: HashMap<Uuid, SourceRange>,
        ) -> Result<(), KclError> {
            self.requests
                .write()
                .await
                .push((self.epoch.load(Ordering::SeqCst), cmd.clone()));
            self.inner.inner_fire_modeling_cmd(id, range, cmd, id_to_range).await
        }

        async fn inner_send_modeling_cmd(
            &self,
            id: Uuid,
            range: SourceRange,
            cmd: WebSocketRequest,
            id_to_range: HashMap<Uuid, SourceRange>,
        ) -> Result<WebSocketResponse, KclError> {
            self.requests
                .write()
                .await
                .push((self.epoch.load(Ordering::SeqCst), cmd.clone()));
            if matches!(cmd, WebSocketRequest::PreviewExport { .. })
                && let Some(contents) = &self.preview_payload
            {
                if let Some(release) = &self.preview_release {
                    release.notified().await;
                }
                return Ok(WebSocketResponse::Success(kcmc::websocket::SuccessWebSocketResponse {
                    request_id: Some(id),
                    resp: kcmc::websocket::OkWebSocketResponseData::Export {
                        files: vec![kcmc::websocket::RawFile {
                            name: "preview.3dm".to_owned(),
                            contents: contents.clone(),
                        }],
                    },
                    success: true,
                }));
            }
            self.inner.inner_send_modeling_cmd(id, range, cmd, id_to_range).await
        }

        async fn close(&self) -> Result<(), TransportCloseError> {
            self.inner.close().await
        }
    }

    struct SessionEngine {
        engine: Arc<EngineManager>,
        epoch: Arc<AtomicUsize>,
        requests: Arc<RwLock<Vec<(usize, WebSocketRequest)>>>,
    }

    fn session_engine() -> SessionEngine {
        session_engine_with_preview(None, None)
    }

    fn session_engine_with_preview(
        preview_payload: Option<Vec<u8>>,
        preview_release: Option<Arc<Notify>>,
    ) -> SessionEngine {
        let epoch = Arc::new(AtomicUsize::new(0));
        let requests = Arc::new(RwLock::new(Vec::new()));
        let mut engine = EngineManager::new_mock();
        engine.transport = Arc::new(Box::new(SessionTransport {
            inner: engine.transport.clone(),
            epoch: epoch.clone(),
            requests: requests.clone(),
            preview_payload,
            preview_release,
        }));
        SessionEngine {
            engine: Arc::new(engine),
            epoch,
            requests,
        }
    }

    struct FileReadGate {
        path: TypedPath,
        pending: AtomicBool,
        entered: Notify,
        release: Notify,
    }

    struct GatedFileManager {
        inner: FileManager,
        gate: Arc<FileReadGate>,
    }

    impl GatedFileManager {
        async fn after_read(&self, path: &TypedPath) {
            if path == &self.gate.path && self.gate.pending.swap(false, Ordering::SeqCst) {
                self.gate.entered.notify_one();
                self.gate.release.notified().await;
            }
        }
    }

    #[async_trait::async_trait]
    impl FileSystem for GatedFileManager {
        async fn read(&self, path: &TypedPath, range: SourceRange) -> Result<Vec<u8>, KclError> {
            let bytes = self.inner.read(path, range).await?;
            self.after_read(path).await;
            Ok(bytes)
        }

        async fn read_to_string(&self, path: &TypedPath, range: SourceRange) -> Result<String, KclError> {
            let source = self.inner.read_to_string(path, range).await?;
            self.after_read(path).await;
            Ok(source)
        }

        async fn exists(&self, path: &TypedPath, range: SourceRange) -> Result<bool, KclError> {
            self.inner.exists(path, range).await
        }

        async fn get_all_files(&self, path: &TypedPath, range: SourceRange) -> Result<Vec<TypedPath>, KclError> {
            self.inner.get_all_files(path, range).await
        }
    }

    #[test]
    fn session_identity_is_shared_by_handles_but_not_independent_managers() {
        let engine = Arc::new(EngineManager::new_mock());
        let handle = Arc::clone(&engine);
        let replacement = EngineManager::new_mock();

        assert_eq!(engine.session_identity(), handle.session_identity());
        assert_ne!(engine.session_identity(), replacement.session_identity());
    }

    #[tokio::test]
    async fn progressive_preview_obeys_claim_and_preserves_modeling_results() {
        for (claim, preview_payload) in [(false, None), (true, Some(vec![1, 2, 3])), (true, None)] {
            let SessionEngine { engine, requests, .. } = session_engine_with_preview(preview_payload.clone(), None);
            let mut batch = EngineBatchContext::for_session(engine.session_identity());
            let published = Arc::new(std::sync::Mutex::new(Vec::new()));
            let callback_results = published.clone();
            batch.execution_preview = Some(Arc::new(crate::ExecutionPreview {
                max_bytes: 1024,
                claim: Box::new(move || claim),
                publish: Box::new(move |result| callback_results.lock().unwrap().push(result)),
                next_export_at: tokio::sync::Mutex::new(None),
            }));
            let cmd = kcmc::ModelingCmd::from(kcmc::Solid3dFlip::builder().object_id(Uuid::new_v4()).build());
            let source_range = SourceRange::default();
            engine
                .batch_modeling_cmd(&batch, Uuid::new_v4(), source_range, &cmd)
                .await
                .unwrap();
            engine.flush_batch(&batch, false, source_range).await.unwrap();

            let requests = requests.read().await;
            assert!(matches!(&requests[0].1, WebSocketRequest::ModelingCmdReq(_)));
            let results = published.lock().unwrap();
            if claim {
                assert_eq!(requests.len(), 2);
                assert!(matches!(
                    &requests[1].1,
                    WebSocketRequest::PreviewExport {
                        max_bytes: Some(1024),
                        ..
                    }
                ));
                assert_eq!(results.len(), 1);
                match preview_payload {
                    Some(payload) => assert_eq!(results[0].as_ref().unwrap(), &payload),
                    None => assert!(results[0].as_ref().unwrap_err().contains("Expected a preview export")),
                }
            } else {
                assert_eq!(requests.len(), 1);
                assert!(results.is_empty());
            }
        }
    }

    #[tokio::test]
    async fn concurrent_batches_share_one_preview_export_slot() {
        let release = Arc::new(Notify::new());
        let SessionEngine { engine, requests, .. } = session_engine_with_preview(Some(vec![1]), Some(release.clone()));
        let mut first = EngineBatchContext::for_session(engine.session_identity());
        let claims = Arc::new(AtomicUsize::new(0));
        let claim_count = claims.clone();
        first.execution_preview = Some(Arc::new(crate::ExecutionPreview {
            max_bytes: 1024,
            claim: Box::new(move || {
                claim_count.fetch_add(1, Ordering::SeqCst);
                true
            }),
            publish: Box::new(|result| assert_eq!(result.unwrap(), vec![1])),
            next_export_at: tokio::sync::Mutex::new(None),
        }));
        let second = first.fresh();
        let range = SourceRange::default();
        let cmd = kcmc::ModelingCmd::from(kcmc::Solid3dFlip::builder().object_id(Uuid::new_v4()).build());
        for batch in [&first, &second] {
            engine
                .batch_modeling_cmd(batch, Uuid::new_v4(), range, &cmd)
                .await
                .unwrap();
        }

        let first_flush = engine.flush_batch(&first, false, range);
        tokio::pin!(first_flush);
        assert!(futures::poll!(&mut first_flush).is_pending());

        let second_flush = engine.flush_batch(&second, false, range);
        tokio::pin!(second_flush);
        assert!(matches!(
            futures::poll!(&mut second_flush),
            std::task::Poll::Ready(Ok(_))
        ));
        assert_eq!(claims.load(Ordering::SeqCst), 1);
        assert_eq!(requests.read().await.len(), 3);

        release.notify_one();
        first_flush.await.unwrap();
        let preview = first.execution_preview.as_ref().unwrap();
        assert!(preview.next_export_at.try_lock().unwrap().is_some());
    }

    #[tokio::test]
    async fn execution_session_lease_rejects_flush_after_waiting_for_the_queue() {
        let SessionEngine {
            engine,
            epoch,
            requests,
        } = session_engine();
        let batch = EngineBatchContext::for_session(engine.session_identity());
        let cmd = kcmc::ModelingCmd::from(kcmc::each_cmd::EndExecution::default());
        engine
            .batch_modeling_cmd(&batch, Uuid::new_v4(), SourceRange::default(), &cmd)
            .await
            .unwrap();

        let queue = batch.batch.write().await;
        let flush = engine.flush_batch(&batch, false, SourceRange::default());
        tokio::pin!(flush);
        assert!(futures::poll!(&mut flush).is_pending());
        epoch.store(1, Ordering::SeqCst);
        drop(queue);
        let error = flush.await.unwrap_err();
        assert!(error.to_string().contains("Engine session changed during execution."));
        assert!(requests.read().await.is_empty());
        assert!(
            engine
                .batch_modeling_cmd(&batch.fresh(), Uuid::new_v4(), SourceRange::default(), &cmd)
                .await
                .is_err()
        );

        // Unscoped direct commands remain usable against the current session.
        engine
            .send_modeling_cmd(&EngineBatchContext::new(), Uuid::new_v4(), SourceRange::default(), &cmd)
            .await
            .unwrap();
        assert_eq!(requests.read().await.len(), 1);
    }

    #[tokio::test]
    async fn execution_session_lease_rejects_async_send_after_waiting_for_ids() {
        let SessionEngine {
            engine,
            epoch,
            requests,
        } = session_engine();
        let batch = EngineBatchContext::for_session(engine.session_identity());
        let cmd = kcmc::ModelingCmd::from(kcmc::each_cmd::EndExecution::default());
        let ids = engine.ids_of_async_commands.write().await;
        let send = engine.async_modeling_cmd(&batch, Uuid::new_v4(), SourceRange::default(), &cmd);
        tokio::pin!(send);
        assert!(futures::poll!(&mut send).is_pending());
        epoch.store(1, Ordering::SeqCst);
        drop(ids);
        let error = send.await.unwrap_err();
        assert!(error.to_string().contains("Engine session changed during execution."));
        assert!(requests.read().await.is_empty());

        let current = EngineBatchContext::for_session(engine.session_identity());
        let current_id = Uuid::new_v4();
        engine
            .async_modeling_cmd(&current, current_id, SourceRange::default(), &cmd)
            .await
            .unwrap();
        engine.clear_queues(&batch).await;
        assert!(engine.ids_of_async_commands.read().await.contains_key(&current_id));
    }

    #[tokio::test]
    async fn execution_session_lease_stops_waiting_for_a_retired_async_response() {
        let SessionEngine { engine, epoch, .. } = session_engine();
        let batch = EngineBatchContext::for_session(engine.session_identity());
        let wait = engine.ensure_async_command_completed(&batch, Uuid::new_v4(), None);
        tokio::pin!(wait);
        assert!(futures::poll!(&mut wait).is_pending());
        epoch.store(1, Ordering::SeqCst);
        let error = tokio::time::timeout(std::time::Duration::from_secs(5), wait)
            .await
            .unwrap()
            .unwrap_err();
        assert!(error.to_string().contains("Engine session changed during execution."));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn execution_session_lease_retires_real_file_io_without_sending_to_replacement() {
        for (name, contents, source) in [
            (
                "part.obj",
                "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n",
                "@settings(kclVersion = 3.0)\nimport \"part.obj\" as part\nmodel = part\n",
            ),
            (
                "child.kcl",
                "@settings(kclVersion = 3.0)\nexport value = 7\n",
                "@settings(kclVersion = 3.0)\nimport value from \"child.kcl\"\nx = value\n",
            ),
        ] {
            let directory = tempfile::tempdir().unwrap();
            let imported_path = TypedPath(directory.path().join(name));
            tokio::fs::write(&imported_path.0, contents).await.unwrap();
            let main_path = TypedPath(directory.path().join("main.kcl"));
            tokio::fs::write(&main_path.0, source).await.unwrap();
            let gate = Arc::new(FileReadGate {
                path: imported_path,
                pending: AtomicBool::new(true),
                entered: Notify::new(),
                release: Notify::new(),
            });
            let SessionEngine {
                engine,
                epoch,
                requests,
            } = session_engine();
            let mut settings = ExecutorSettings {
                geometry_only: true,
                ..Default::default()
            };
            settings.with_current_file(main_path);
            let ctx = ExecutorContext::new_with_engine_and_fs(
                engine,
                crate::fs::new_file_system_handle(GatedFileManager {
                    inner: FileManager::new(),
                    gate: gate.clone(),
                }),
                settings,
            );
            let program = crate::Program::parse_no_errs(source).unwrap();
            let running = tokio::spawn({
                let ctx = ctx.clone();
                let program = program.clone();
                async move { ctx.run_with_caching(program).await }
            });
            tokio::time::timeout(std::time::Duration::from_secs(5), gate.entered.notified())
                .await
                .unwrap();
            epoch.store(1, Ordering::SeqCst);
            gate.release.notify_one();
            let error = tokio::time::timeout(std::time::Duration::from_secs(5), running)
                .await
                .unwrap()
                .unwrap()
                .unwrap_err();
            assert!(
                error
                    .error
                    .to_string()
                    .contains("Engine session changed during execution."),
                "{name}: {error:?}"
            );
            assert!(
                requests.read().await.iter().all(|(epoch, _)| *epoch == 0),
                "retired {name} execution reached replacement transport"
            );

            let replacement = ctx.run_with_caching(program.clone()).await.unwrap();
            assert!(requests.read().await.iter().any(|(epoch, _)| *epoch == 1));
            let cached = ctx.run_with_caching(program).await.unwrap();
            assert_eq!(cached.engine_scene_generation, replacement.engine_scene_generation);
            ctx.close().await;
        }
    }
}
