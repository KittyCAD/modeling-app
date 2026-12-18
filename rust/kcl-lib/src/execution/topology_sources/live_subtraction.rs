use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

use kittycad_modeling_cmds::ModelingCmd;
use kittycad_modeling_cmds::each_cmd as mcmd;
use kittycad_modeling_cmds::ok_response::OkModelingCmdResponse;
use kittycad_modeling_cmds::websocket::OkWebSocketResponseData;

use super::*;
use crate::ExecutorSettings;
use crate::engine_connection::EngineManager;
use crate::errors::KclError;
use crate::execution::ExecOutcome;
use crate::execution::ExecState;
use crate::execution::ExecutorContext;
use crate::frontend::FrontendState;
use crate::frontend::api::FileId;
use crate::frontend::api::ProjectId;
use crate::frontend::api::Version;
use crate::frontend::sketch::SketchApi;

#[tokio::test]
#[ignore = "requires a local Engine with subtraction change reports"]
async fn local_engine_two_cuts_keep_exact_wall_faces_and_owners() {
    let endpoint = std::env::var("KCL_SUBTRACTION_PROBE_URL").expect("set KCL_SUBTRACTION_PROBE_URL");
    let endpoint = reqwest::Url::parse(&endpoint).unwrap();
    assert_eq!(endpoint.host_str(), Some("127.0.0.1"));
    for separate_bodies in [false, true] {
        let upgraded = reqwest::Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(endpoint.clone())
            .header("Connection", "Upgrade")
            .header("Upgrade", "websocket")
            .header("Sec-WebSocket-Version", "13")
            .header(
                "Sec-WebSocket-Key",
                tokio_tungstenite::tungstenite::handshake::client::generate_key(),
            )
            .send()
            .await
            .unwrap()
            .upgrade()
            .await
            .unwrap();
        let mut engine = EngineManager::new_websocket_transport(upgraded, None).await;
        engine.request_subtraction_reports_for_probe(separate_bodies);
        let mut ctx = ExecutorContext::new_with_engine(
            Arc::new(engine),
            ExecutorSettings {
                geometry_only: true,
                ..Default::default()
            },
        );
        ctx.configure_engine_render = false;
        tokio::time::timeout(Duration::from_secs(30), check_wall(&ctx, separate_bodies))
            .await
            .expect("timed out checking the two-cut fixture");
        if !separate_bodies {
            tokio::time::timeout(Duration::from_secs(30), check_sketch_on_picked_face(&ctx))
                .await
                .expect("timed out checking Sketch on Face");
        }
        ctx.engine.close().await;
    }
}

async fn check_wall(ctx: &ExecutorContext, separate_bodies: bool) {
    let two_cuts = include_str!("two_cut.kcl");
    let (one_cut, _) = two_cuts.split_once("export finished").unwrap();
    let (initial, initial_state) = execute(ctx, one_cut).await;
    check_outputs(ctx, &initial, &initial_state, "firstCut", 1, &[8.0, 32.0]).await;

    let (extended, state) = execute(ctx, two_cuts).await;
    let first_cut = extended.test_program_memory["firstCut"].as_solid().unwrap();
    assert_eq!(
        first_cut.id,
        initial.test_program_memory["firstCut"].as_solid().unwrap().id
    );
    assert!(state.body_face_sources(first_cut).is_none());
    check_outputs(
        ctx,
        &extended,
        &state,
        "finished",
        1 + usize::from(separate_bodies),
        &[2.5, 13.0, 32.0],
    )
    .await;

    let (undone, undone_state) = execute(ctx, one_cut).await;
    for solid in extended.test_program_memory["finished"].clone().into_array() {
        assert!(undone_state.body_face_sources(solid.as_solid().unwrap()).is_none());
    }
    check_outputs(ctx, &undone, &undone_state, "firstCut", 1, &[8.0, 32.0]).await;
}

async fn check_sketch_on_picked_face(ctx: &ExecutorContext) {
    let fixture = include_str!("two_cut.kcl");
    let (base, _) = fixture.split_once("toolSketch").unwrap();
    let (one_cut, _) = fixture.split_once("// The second tool").unwrap();
    let hollow = format!("{base}\nresult = hollow(base, thickness = 1mm)");
    for (code, body, front_wall_x, expected_reference) in [
        (base, "base", None, "faceOf(base, face = END)"),
        (base, "base", Some(20.0), "faceOf(base, face = baseRegion.tags.side0)"),
        (one_cut, "firstCut", Some(8.0), "faceId(firstCut, index = "),
        (hollow.as_str(), "result", None, "faceId(result, index = "),
    ] {
        let mut frontend = FrontendState::new();
        let program = crate::Program::parse_no_errs(code).unwrap();
        let kcl_frontend = frontend.hack_set_program(ctx, program).await.unwrap();
        let crate::frontend::SetProgramOutcome::Success { scene_graph, .. } = kcl_frontend else {
            panic!("fixture did not execute");
        };
        let (outcome, _) = execute(ctx, code).await;
        let solid = outcome.test_program_memory[body].as_solid().unwrap();
        let mut pick = None;
        for index in 0..16 {
            let response = send(
                ctx,
                mcmd::Solid3dGetFaceUuid::builder()
                    .object_id(solid.id)
                    .face_index(index)
                    .build()
                    .into(),
            )
            .await;
            let face = match response {
                Ok(OkModelingCmdResponse::Solid3dGetFaceUuid(face)) => face.face_id,
                Err(error) if error.to_string().contains("No such face exists at the requested index") => break,
                other => panic!("expected face ID, got {other:?}"),
            };
            let matches_pick = match front_wall_x {
                Some(x) => {
                    let OkModelingCmdResponse::FaceGetCenter(center) =
                        send(ctx, mcmd::FaceGetCenter::builder().object_id(face).build().into())
                            .await
                            .unwrap()
                    else {
                        panic!("expected face center");
                    };
                    (center.pos.x.0 - x).abs() < 1e-6
                        && center.pos.y.0.abs() < 1e-6
                        && (center.pos.z.0 - 5.0).abs() < 1e-6
                }
                None => body == "result" || Some(face) == solid.end_cap_id,
            };
            if matches_pick {
                pick = Some((index as usize, face));
                break;
            }
        }
        let (index, face_id) = pick.expect("expected selected face in Engine");
        let fallback_object = scene_graph.objects.iter().find_map(|object| {
            (object.artifact_id == face_id.into()
                && matches!(object.kind, kcl_api::ObjectKind::Wall(_) | kcl_api::ObjectKind::Cap(_)))
            .then_some(object.id)
        });
        if body == "base" {
            assert!(
                fallback_object.is_some(),
                "expected an existing wall or cap scene object"
            );
        }
        let (source, scene, sketch_id) = frontend
            .new_sketch(
                ctx,
                ProjectId(0),
                FileId(0),
                Version(0),
                kcl_api::SketchCtor {
                    on: kcl_api::Plane::PrimitiveFace(kcl_api::PrimitiveFacePlane {
                        solid_id: solid.id,
                        index,
                        face_id: Some(face_id),
                        fallback_object,
                    }),
                },
            )
            .await
            .unwrap_or_else(|error| panic!("{error:?}"));
        assert!(source.text.contains(expected_reference), "{}", source.text);
        let Some(kcl_api::ObjectKind::Sketch(sketch)) =
            scene.new_graph.objects.get(sketch_id.0).map(|object| &object.kind)
        else {
            panic!("expected generated sketch");
        };
        assert_eq!(scene.new_graph.objects[sketch.plane.0].artifact_id, face_id.into());
    }
}

async fn execute(ctx: &ExecutorContext, code: &str) -> (ExecOutcome, ExecState) {
    let program = crate::Program::parse_no_errs(code).unwrap();
    let outcome = ctx
        .run_with_caching(program)
        .await
        .unwrap_or_else(|err| panic!("{err:?}"));
    let state = ctx.cache.read_old_ast().await.unwrap().reconstitute_exec_state(ctx);
    (outcome, state)
}

async fn check_outputs(
    ctx: &ExecutorContext,
    outcome: &ExecOutcome,
    state: &ExecState,
    variable: &str,
    owner_count: usize,
    x_centers: &[f64],
) {
    let memory = &outcome.test_program_memory;
    let base = memory["base"].as_solid().unwrap();
    assert!(state.body_face_sources(base).is_none());
    let front = memory["baseSketch"].as_object().unwrap()["side0"].as_segment().unwrap();
    let outputs = memory[variable].clone().into_array();
    assert_eq!(outputs.len(), owner_count);
    let mut expected_owners = HashSet::new();
    let mut matched_centers = HashSet::new();
    for output in &outputs {
        let solid = output.as_solid().unwrap();
        let store = state
            .body_face_sources(solid)
            .unwrap_or_else(|| panic!("missing topology sources for body {} in {variable}", solid.id));
        let source = *store
            .faces_by_source
            .keys()
            .find(|source| {
                matches!(source.role, ExtrusionFaceRole::Wall { segment, .. } if segment == front.id)
                    && source.occurrence == base.artifact_id
            })
            .expect("base front wall");
        let actual: HashSet<_> = store.faces(source).unwrap().iter().copied().collect();

        let mut expected = HashSet::new();
        for index in 0..=16 {
            let response = send(
                ctx,
                mcmd::Solid3dGetFaceUuid::builder()
                    .object_id(solid.id)
                    .face_index(index)
                    .build()
                    .into(),
            )
            .await;
            let face = match response {
                Ok(OkModelingCmdResponse::Solid3dGetFaceUuid(face)) => face.face_id,
                Err(err) if err.to_string().contains("No such face exists at the requested index") => break,
                unexpected => panic!("unexpected face index result: {unexpected:?}"),
            };
            let OkModelingCmdResponse::FaceGetCenter(center) =
                send(ctx, mcmd::FaceGetCenter::builder().object_id(face).build().into())
                    .await
                    .unwrap()
            else {
                panic!("expected face center response");
            };
            if center.pos.y.0.abs() < 1e-6 && (center.pos.z.0 - 5.0).abs() < 1e-6 {
                let center = x_centers
                    .iter()
                    .position(|x| (center.pos.x.0 - x).abs() < 1e-6)
                    .unwrap_or_else(|| panic!("unexpected wall face center {:?}", center.pos));
                assert!(matched_centers.insert(center));
                expected.insert(face);
            }
        }
        assert!(!expected.is_empty());
        expected_owners.insert(solid.id);
        assert_eq!(actual, expected, "front wall descendants for body {}", solid.id);
    }
    assert_eq!(expected_owners.len(), outputs.len());
    assert_eq!(
        matched_centers.len(),
        x_centers.len(),
        "every surviving wall piece must be selected"
    );
}

async fn send(ctx: &ExecutorContext, cmd: ModelingCmd) -> Result<OkModelingCmdResponse, KclError> {
    let result = ctx
        .engine
        .send_modeling_cmd(&ctx.engine_batch, Uuid::new_v4(), SourceRange::default(), &cmd)
        .await?;
    let OkWebSocketResponseData::Modeling {
        modeling_response,
        change_report,
    } = result
    else {
        panic!("expected modeling response, got {result:?}");
    };
    assert!(change_report.is_none(), "geometry queries must not opt in");
    Ok(modeling_response)
}
