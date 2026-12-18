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
use crate::execution::KclValue;
use crate::frontend::FrontendState;
use crate::frontend::api::FileId;
use crate::frontend::api::ProjectId;
use crate::frontend::api::Version;
use crate::frontend::sketch::SketchApi;

#[path = "live_sweeps.rs"]
mod live_sweeps;

#[tokio::test]
#[ignore = "requires a local Engine with subtraction change reports"]
async fn local_engine_two_cuts_keep_exact_wall_faces_and_owners() {
    for separate_bodies in [false, true] {
        let ctx = connect_probe_engine(separate_bodies).await;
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

#[tokio::test]
#[ignore = "requires a local Engine with closed-face preprocessing reports"]
async fn local_engine_cross_drill_keeps_exact_wall_faces_and_owners() {
    for separate_bodies in [false, true] {
        let ctx = connect_probe_engine(separate_bodies).await;
        tokio::time::timeout(Duration::from_secs(30), check_cross_drilled_cylinder(&ctx))
            .await
            .expect("timed out checking the cross-drilled cylinder");
        ctx.engine.close().await;
    }
}

#[tokio::test]
#[ignore = "requires a local Engine with explicit edge selection"]
async fn local_engine_resolves_exact_edge_and_physical_rim_without_cutting() {
    for (rebuild, rotate) in [(false, false), (true, false), (true, true)] {
        let ctx = connect_probe_engine(false).await;
        let fixture = if rebuild {
            CROSS_DRILL.replace("baseSketch =", "unrelated = 42\nbaseSketch =")
        } else {
            CROSS_DRILL.to_owned()
        };
        let (body, axis, witness) = if rotate {
            (
                "rotate(cut[0], yaw = 90deg, global = true)[0]",
                "[0, 1, 0]",
                "[-2mm, 14.8660687473mm, 18.4641016151mm]",
            )
        } else {
            ("cut[0]", "[1, 0, 0]", "[14.8660687473mm, 2mm, 18.4641016151mm]")
        };
        let base = format!(
            "{fixture}
cut = subtract([base], tools = [tool])
body = {body}
outside = wallsOf(body, from = baseRegion, segment = baseSketch.perimeter)
bore = wallsOf(body, from = toolRegion, segment = toolSketch.perimeter)
"
        );
        let program = format!(
            "{base}
rim = edgesOf(body, sideFaces = [outside, bore], rimAlong = {axis}, index = 1, expectCount = 4)
fragment = edgesOf(body, sideFaces = [outside, bore], near = {witness}, expectCount = 1)
"
        );
        let (outcome, _) = execute(&ctx, &program).await;
        let edge_ids = |name: &str| {
            outcome.test_program_memory[name]
                .as_slice()
                .unwrap()
                .iter()
                .map(|value| {
                    let KclValue::Uuid { value, .. } = value else {
                        panic!("expected an edge UUID")
                    };
                    *value
                })
                .collect::<Vec<_>>()
        };
        let rim = edge_ids("rim");
        let fragment = edge_ids("fragment")[0];
        assert_eq!(rim.len(), 4);
        assert!(rim.contains(&fragment));
        let mut expected_fragment = Vec::new();
        let owner = outcome.test_program_memory["body"].as_solid().unwrap().id;
        for id in rim {
            let OkModelingCmdResponse::EntityGetParentId(parent) =
                send(&ctx, mcmd::EntityGetParentId::builder().entity_id(id).build().into())
                    .await
                    .unwrap()
            else {
                panic!("expected an edge owner")
            };
            assert_eq!(parent.entity_id, owner);
            let OkModelingCmdResponse::CurveGetEndPoints(ends) =
                send(&ctx, mcmd::CurveGetEndPoints::builder().curve_id(id).build().into())
                    .await
                    .unwrap()
            else {
                panic!("expected edge endpoints")
            };
            let local = [ends.start, ends.end].map(|point| {
                if rotate {
                    [point.y.0, -point.x.0, point.z.0]
                } else {
                    [point.x.0, point.y.0, point.z.0]
                }
            });
            assert!(
                local.iter().all(|[x, _, _]| *x > 14.0),
                "rim moved to the wrong physical side: {local:?}"
            );
            // The witness is on the upper +Y quarter of the positive-X rim.
            if local.iter().all(|[_, y, z]| *y >= -1e-6 && *z >= 15.0 - 1e-6) {
                expected_fragment.push(id);
            }
        }
        assert_eq!(expected_fragment, [fragment]);
        let overlap = crate::Program::parse_no_errs(&format!(
            "{base}
bad = edgesOf(body, sideFaces = [outside, bore], rimAlong = [0, 0, 1], index = 1)
"
        ))
        .unwrap();
        let error = ctx.run_with_caching(overlap).await.unwrap_err();
        assert!(error.to_string().contains("Rim projection ranges overlap"), "{error:?}");
        ctx.engine.close().await;
    }
}

async fn connect_probe_engine(separate_bodies: bool) -> ExecutorContext {
    let endpoint = std::env::var("KCL_SUBTRACTION_PROBE_URL").expect("set KCL_SUBTRACTION_PROBE_URL");
    let endpoint = reqwest::Url::parse(&endpoint).unwrap();
    assert_eq!(endpoint.host_str(), Some("127.0.0.1"));
    let upgraded = reqwest::Client::builder()
        .no_proxy()
        .build()
        .unwrap()
        .get(endpoint)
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
    ctx
}

#[tokio::test]
#[ignore = "requires a local Engine with intersection change reports"]
async fn local_engine_intersect_resolves_faces_from_both_inputs() {
    const FIXTURE: &str = include_str!("intersect_blocks.kcl");

    for left_x in [20, 22] {
        let program = FIXTURE.replace("otherLeftX = 20mm", &format!("otherLeftX = {left_x}mm"));
        let ctx = connect_probe_engine(false).await;
        let (outcome, state) = tokio::time::timeout(Duration::from_secs(30), execute(&ctx, &program))
            .await
            .expect("timed out checking the intersection");
        let memory = &outcome.test_program_memory;
        let common = memory["common"].as_solid().unwrap();
        assert!(state.body_face_sources(common).is_some());
        for input in ["base", "other"] {
            let input = memory[input].as_solid().unwrap();
            assert_ne!(common.id, input.id);
            assert!(state.body_face_sources(input).is_none());
        }

        let left_x = f64::from(left_x);
        let near = |a: f64, b: f64| (a - b).abs() < 1e-6;
        assert!(memory["baseLeftRemoved"].as_slice().unwrap().is_empty());
        let mut faces = Vec::new();
        for (name, expected) in [("top", 10.0), ("left", left_x)] {
            let [KclValue::Face { value: face }] = memory[name].as_slice().unwrap() else {
                panic!("expected exactly one {name} face");
            };
            assert_eq!(face.parent_solid.solid_id, common.id);
            faces.push(face.id);
            let OkModelingCmdResponse::FaceGetCenter(center) =
                send(&ctx, mcmd::FaceGetCenter::builder().object_id(face.id).build().into())
                    .await
                    .unwrap()
            else {
                panic!("expected a face center");
            };
            assert!(near(
                if name == "top" { center.pos.z.0 } else { center.pos.x.0 },
                expected
            ));
        }

        let OkModelingCmdResponse::Solid3dGetCommonEdge(edge) = send(
            &ctx,
            mcmd::Solid3dGetCommonEdge::builder()
                .object_id(common.id)
                .face_ids(faces.try_into().unwrap())
                .build()
                .into(),
        )
        .await
        .unwrap() else {
            panic!("expected a common-edge response");
        };
        let edge_id = edge.edge.expect("intersection edge shared by the two faces");
        let OkModelingCmdResponse::CurveGetEndPoints(ends) = send(
            &ctx,
            mcmd::CurveGetEndPoints::builder().curve_id(edge_id).build().into(),
        )
        .await
        .unwrap() else {
            panic!("expected edge endpoints");
        };
        assert!(
            [ends.start, ends.end]
                .iter()
                .all(|p| near(p.x.0, left_x) && near(p.z.0, 10.0))
        );
        assert!(near(ends.start.y.0.min(ends.end.y.0), 5.0));
        assert!(near(ends.start.y.0.max(ends.end.y.0), 30.0));
        ctx.engine.close().await;
    }
}

async fn check_wall(ctx: &ExecutorContext, separate_bodies: bool) {
    let two_cuts = include_str!("two_cut.kcl").replace(
        "defaultLengthUnit = mm)",
        "defaultLengthUnit = mm, experimentalFeatures = allow)",
    );
    let (one_cut, _) = two_cuts.split_once("export finished").unwrap();
    let (initial, initial_state) = execute(ctx, one_cut).await;
    check_outputs(ctx, &initial, &initial_state, "firstCut", 1, &[8.0, 32.0]).await;

    let mut extended_code =
        format!("{two_cuts}\nwall0 = wallsOf(finished[0], from = baseRegion, segment = baseSketch.side0)");
    if separate_bodies {
        extended_code.push_str("\nwall1 = wallsOf(finished[1], from = baseRegion, segment = baseSketch.side0)");
    }
    let (extended, state) = execute(ctx, &extended_code).await;
    let result_bodies = extended.test_program_memory["finished"].clone().into_array();
    let mut wall_count = 0;
    for (index, body) in result_bodies.iter().enumerate() {
        let solid = body.as_solid().unwrap();
        let walls = extended.test_program_memory[&format!("wall{index}")]
            .as_slice()
            .unwrap();
        wall_count += walls.len();
        for wall in walls {
            let KclValue::Face { value } = wall else {
                panic!("expected a wall face");
            };
            assert_eq!(value.parent_solid.solid_id, solid.id);
        }
    }
    assert_eq!(wall_count, 3);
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

const CROSS_DRILL: &str = r#"@settings(kclVersion = 3.0, defaultLengthUnit = mm, experimentalFeatures = allow)
baseSketch = sketch(on = XY) {
  perimeter = circle(start = [15mm, 0mm], center = [0mm, 0mm])
}
baseRegion = region(point = [0mm, 0mm], sketch = baseSketch)
base = extrude(baseRegion, length = 30mm)
toolSketch = sketch(on = YZ) {
  perimeter = circle(start = [4mm, 15mm], center = [0mm, 15mm])
}
toolRegion = region(point = [0mm, 15mm], sketch = toolSketch)
tool = extrude(toolRegion, length = 40mm, tag = $drill)
  |> translate(x = -20mm)
"#;

async fn check_cross_drilled_cylinder(ctx: &ExecutorContext) {
    let before = CROSS_DRILL;
    let (initial, initial_state) = execute(ctx, before).await;
    let wall = |name: &str| {
        let solid = initial.test_program_memory[name].as_solid().unwrap();
        let sources = initial_state.body_face_sources(solid).unwrap();
        let mut walls = sources
            .iter()
            .map(|(source, _)| source)
            .filter(|source| matches!(source.role, ExtrusionFaceRole::Wall { .. }));
        let wall = *walls.next().expect("one input cylinder wall");
        assert!(walls.next().is_none());
        wall
    };
    let [base_wall, tool_wall] = [wall("base"), wall("tool")];
    let tool = initial.test_program_memory["tool"].as_solid().unwrap();
    let tool_sources = initial_state.body_face_sources(tool).unwrap();
    let tool_caps: Vec<_> = tool_sources
        .iter()
        .map(|(source, _)| source)
        .copied()
        .filter(|source| matches!(source.role, ExtrusionFaceRole::StartCap | ExtrusionFaceRole::EndCap))
        .collect();
    assert_eq!(tool_caps.len(), 2);

    let (cut, state) = execute(
        ctx,
        &format!(
            "{before}result = subtract([base], tools = [tool])\nremoved = capsOf(result[0], from = result[0].tags.drill, side = END)"
        ),
    )
    .await;
    assert!(cut.test_program_memory["removed"].as_slice().unwrap().is_empty());
    let outputs = cut.test_program_memory["result"].clone().into_array();
    assert_eq!(outputs.len(), 1, "the drill leaves one connected body");
    let result = outputs[0].as_solid().unwrap();
    let sources = state.body_face_sources(result).expect("cross-drill report was applied");
    for cap in tool_caps {
        assert_eq!(sources.faces(cap), Some([].as_slice()), "the drill cap is gone");
    }

    let mut expected_walls: [HashSet<_>; 2] = Default::default();
    // Geometry independently identifies each wall by its distance from the two cylinder axes.
    let mut planar_faces = 0;
    for index in 0..16 {
        let response = send(
            ctx,
            mcmd::Solid3dGetFaceUuid::builder()
                .object_id(result.id)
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
        let OkModelingCmdResponse::EntityGetParentId(parent) =
            send(ctx, mcmd::EntityGetParentId::builder().entity_id(face).build().into())
                .await
                .unwrap()
        else {
            panic!("expected face owner");
        };
        assert_eq!(parent.entity_id, result.id);
        let OkModelingCmdResponse::FaceIsPlanar(planar) =
            send(ctx, mcmd::FaceIsPlanar::builder().object_id(face).build().into())
                .await
                .unwrap()
        else {
            panic!("expected face planarity");
        };
        if planar.x_axis.is_some() {
            planar_faces += 1;
            continue;
        }
        let OkModelingCmdResponse::FaceGetPosition(point) = send(
            ctx,
            mcmd::FaceGetPosition::builder()
                .object_id(face)
                .uv(kittycad_modeling_cmds::shared::Point2d { x: 0.31, y: 0.42 })
                .build()
                .into(),
        )
        .await
        .unwrap() else {
            panic!("expected a point on the cylinder wall");
        };
        let pos = point.pos;
        let on_base = (pos.x.0.hypot(pos.y.0) - 15.0).abs() < 1e-5;
        let on_tool = (pos.y.0.hypot(pos.z.0 - 15.0) - 4.0).abs() < 1e-5;
        assert_ne!(on_base, on_tool, "cannot identify the cylinder at {pos:?}");
        expected_walls[usize::from(on_tool)].insert(face);
    }
    assert_eq!(planar_faces, 2, "only the base caps are planar");
    for (source, expected) in [base_wall, tool_wall].into_iter().zip(expected_walls) {
        assert_eq!(expected.len(), 2, "both preprocessed wall pieces survive");
        assert_eq!(
            sources.faces(source).unwrap().iter().copied().collect::<HashSet<_>>(),
            expected,
        );
        for face in expected {
            assert_eq!(sources.sources(face), &[source]);
        }
    }
}

async fn check_sketch_on_picked_face(ctx: &ExecutorContext) {
    let fixture = include_str!("two_cut.kcl");
    let (base, _) = fixture.split_once("toolSketch").unwrap();
    let (one_cut, _) = fixture.split_once("// The second tool").unwrap();
    let hollow = format!("{base}\nresult = hollow(base, thickness = 1mm)");
    let face_deleted = format!("{base}\nresult = deleteFace(base, faceIndices = [0])");
    for (code, body, front_wall_x, expected_reference) in [
        (base, "base", None, "faceOf(base, face = END)"),
        (base, "base", Some(20.0), "faceOf(base, face = baseRegion.tags.side0)"),
        (one_cut, "firstCut", Some(8.0), "faceId(firstCut, index = "),
        (hollow.as_str(), "result", None, "faceId(result, index = "),
        (face_deleted.as_str(), "result", None, "faceId(result, index = "),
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
            .iter()
            .map(|(source, _)| source)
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
#[path = "live_copies.rs"]
mod live_copies;

#[path = "live_shell.rs"]
mod live_shell;

#[path = "live_treatments.rs"]
mod live_treatments;

#[path = "live_join.rs"]
mod live_join;
