use std::panic::AssertUnwindSafe;
use std::time::Duration;
use std::time::Instant;

use futures::FutureExt;
use kcl_lib::ExecState;
use kcl_lib::ExecutorContext;
use kcl_lib::KclError;
use kcl_lib::KclValueView;
use kcl_lib::KclVersion;
use kcl_lib::Program;
use kittycad_modeling_cmds::ModelingCmd;
use kittycad_modeling_cmds::each_cmd as cmd;
use kittycad_modeling_cmds::ok_response::OkModelingCmdResponse;
use kittycad_modeling_cmds::shared::EntityType;
use kittycad_modeling_cmds::units::UnitArea;
use kittycad_modeling_cmds::units::UnitDensity;
use kittycad_modeling_cmds::units::UnitLength;
use kittycad_modeling_cmds::units::UnitMass;
use kittycad_modeling_cmds::units::UnitVolume;
use kittycad_modeling_cmds::websocket::OkWebSocketResponseData;
use tokio::time::timeout;
use uuid::Uuid;

use crate::geometry::Measurements;
use crate::properties::Attempt;
use crate::properties::Issue;
use crate::render::Source;

const HANGUP: &str = "engine hangup";
const QUERY_LIMIT: Duration = Duration::from_secs(15);

fn execution_error(e: KclError) -> Issue {
    match e {
        KclError::EngineHangup { .. } => Issue::new(HANGUP, format!("{e:?}")),
        _ => Issue::new(format!("KCL {}", e.error_type()), format!("{e:?}")),
    }
}

async fn run(ctx: &ExecutorContext, source: &Source) -> Result<Uuid, Issue> {
    let program = Program::parse_no_errs(&source.code).map_err(execution_error)?;
    let mut state = ExecState::new(ctx);
    let (env, _) = ctx
        .run(&program, &mut state)
        .await
        .map_err(|e| execution_error(e.error))?;
    let outcome = state.into_exec_outcome(env, ctx).await.map_err(execution_error)?;
    let diagnostics: Vec<_> = outcome.errors().collect();
    if !diagnostics.is_empty() {
        return Err(Issue::new("error diagnostics", format!("{diagnostics:?}")));
    }
    match outcome.variables.get(source.binding) {
        Some(KclValueView::Solid { value }) => Ok(value.id),
        _ => Err(Issue::new(
            "solid binding",
            format!("expected a solid named {}", source.binding),
        )),
    }
}

async fn query(ctx: &ExecutorContext, command: ModelingCmd) -> Result<OkModelingCmdResponse, Issue> {
    let response = ctx
        .engine
        .send_modeling_cmd(&ctx.engine_batch, Uuid::new_v4(), Default::default(), &command)
        .await
        .map_err(|e| Issue::new("measurement query", format!("{e:?}")))?;
    match response {
        OkWebSocketResponseData::Modeling { modeling_response } => Ok(modeling_response),
        _ => Err(Issue::new("measurement response", "expected modeling response")),
    }
}

async fn measure(ctx: &ExecutorContext, id: Uuid) -> Result<Measurements, Issue> {
    let ids = cmd::SceneGetEntityIds::builder()
        .filter(vec![EntityType::Solid3D])
        .skip(0)
        .take(1000)
        .build();
    let OkModelingCmdResponse::SceneGetEntityIds(scene) = query(ctx, ids.into()).await? else {
        return Err(Issue::new("scene IDs", "missing scene response"));
    };
    let ids: Vec<_> = scene.entity_ids.into_iter().flatten().collect();
    if ids != [id] {
        return Err(Issue::new("sole scene solid", format!("expected [{id}], got {ids:?}")));
    }
    let command = cmd::PhysicalProperties::builder()
        .entity_ids(vec![id])
        .material_density(1000.0)
        .material_density_unit(UnitDensity::KilogramsPerCubicMeter)
        .material_mass(1.0)
        .material_mass_unit(UnitMass::Grams)
        .mass_output_unit(UnitMass::Grams)
        .density_output_unit(UnitDensity::KilogramsPerCubicMeter)
        .volume_output_unit(UnitVolume::CubicMillimeters)
        .center_of_mass_output_unit(UnitLength::Millimeters)
        .surface_area_output_unit(UnitArea::SquareMillimeters)
        .bounding_box_output_unit(UnitLength::Millimeters)
        .build();
    let OkModelingCmdResponse::PhysicalProperties(properties) = query(ctx, command.into()).await? else {
        return Err(Issue::new("physical properties", "missing properties"));
    };
    let c = properties.bounding_box.center;
    let d = properties.bounding_box.dimensions;
    Ok(Measurements {
        volume: properties.volume.volume,
        surface_area: properties.surface_area.surface_area,
        center: [c.x, c.y, c.z],
        dimensions: [d.x, d.y, d.z],
    })
}

async fn timed<T>(
    limit: Duration,
    task: impl Future<Output = Result<T, Issue>>,
    property: &str,
) -> (Duration, Result<T, Issue>) {
    let start = Instant::now();
    // Let the caller close the session and save the source on interpreter panics.
    let result = timeout(limit, AssertUnwindSafe(task).catch_unwind()).await;
    let elapsed = start.elapsed();
    let result = match result {
        Ok(Err(payload)) => {
            let message = payload
                .downcast_ref::<String>()
                .map(String::as_str)
                .or_else(|| payload.downcast_ref::<&str>().copied())
                .unwrap_or("unknown panic");
            Err(Issue::new("panic", message))
        }
        Ok(Ok(result)) if elapsed < limit => result,
        _ => Err(Issue::new(property, format!("limit {limit:?}, elapsed {elapsed:?}"))),
    };
    (elapsed, result)
}

async fn attempt(source: &Source, limit: Duration) -> Result<Attempt, String> {
    let ctx = timeout(
        Duration::from_secs(30),
        kcl_lib::test_server::new_context(true, None, true, KclVersion::V3),
    )
    .await
    .map_err(|_| "connection timed out".to_owned())?
    .map_err(|e| e.to_string())?;
    let (elapsed, execution) = timed(limit, run(&ctx, source), "execution timeout").await;
    let result = match execution {
        Ok(id) => timed(QUERY_LIMIT, measure(&ctx, id), "measurement timeout").await.1,
        Err(error) => Err(error),
    };
    let api_call_id = ctx.engine.get_session_data().await.map(|s| s.api_call_id);
    ctx.close().await;
    Ok(Attempt {
        elapsed,
        api_call_id,
        result,
    })
}

async fn retry(
    mut attempt: impl AsyncFnMut() -> Result<Attempt, String>,
    mut pause: impl AsyncFnMut(u32),
) -> Result<Vec<Attempt>, String> {
    let mut attempts = Vec::new();
    let mut setup_failures = 0;
    loop {
        let mut observation = match attempt().await {
            Ok(value) => value,
            Err(error) => {
                setup_failures += 1;
                if setup_failures >= 3 {
                    return Err(format!("engine setup failed three times: {error}"));
                }
                eprintln!("Retrying engine setup: {error}");
                pause(setup_failures - 1).await;
                continue;
            }
        };
        setup_failures = 0;
        let hangup = observation.result.as_ref().is_err_and(|e| e.property == HANGUP);
        if hangup && attempts.len() == 2 {
            observation.result.as_mut().unwrap_err().property = "suspected engine crash (three hangups)".into();
        }
        attempts.push(observation);
        if !hangup || attempts.len() == 3 {
            return Ok(attempts);
        }
        pause(attempts.len() as u32 - 1).await;
    }
}

pub async fn execute(source: &Source, limit: Duration) -> Result<Vec<Attempt>, String> {
    retry(
        async || attempt(source, limit).await,
        async |n| {
            let jitter = u64::from(Uuid::new_v4().as_bytes()[0]);
            tokio::time::sleep(Duration::from_millis((500 << n) + jitter)).await;
        },
    )
    .await
}

#[tokio::test]
async fn setup_and_hangup_have_independent_retry_budgets() {
    let mut pauses = vec![];
    let mut events = ["setup", "setup", HANGUP, "setup", HANGUP, "ok"].into_iter();
    let attempts = retry(async || simulated(events.next().unwrap()), async |n| pauses.push(n))
        .await
        .unwrap();
    assert_eq!(pauses, [0, 1, 0, 0, 1]);
    assert_eq!(attempts.len(), 3);
    attempts.last().unwrap().result.as_ref().unwrap();

    let mut setups = 0;
    let error = retry(
        async || {
            setups += 1;
            simulated("setup")
        },
        async |_| {},
    )
    .await
    .unwrap_err();
    assert_eq!(setups, 3);
    assert!(error.contains("setup"));
}

#[tokio::test]
async fn three_hangups_preserve_call_ids() {
    let mut calls = 0;
    let results = retry(
        async || {
            calls += 1;
            let mut attempt = simulated(HANGUP)?;
            attempt.api_call_id = Some(calls.to_string());
            Ok(attempt)
        },
        async |_| {},
    )
    .await
    .unwrap();
    assert_eq!(
        results
            .iter()
            .filter_map(|a| a.api_call_id.as_deref())
            .collect::<Vec<_>>(),
        ["1", "2", "3"]
    );
    assert!(
        results[2]
            .result
            .as_ref()
            .unwrap_err()
            .property
            .contains("suspected engine crash")
    );
}

#[tokio::test]
async fn ordinary_errors_and_timeouts_are_immediate() {
    for error in ["KCL engine internal", "KCL semantic", "sole scene solid"] {
        let results = retry(async || simulated(error), async |_| panic!("unexpected retry"))
            .await
            .unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].result.as_ref().unwrap_err().property, error);
    }
    for kind in ["execution timeout", "measurement timeout"] {
        let results = retry(
            async || {
                let (elapsed, result) = timed(Duration::from_millis(1), std::future::pending(), kind).await;
                Ok(Attempt {
                    elapsed,
                    api_call_id: None,
                    result,
                })
            },
            async |_| panic!("unexpected retry"),
        )
        .await
        .unwrap();
        assert_eq!(results[0].result.as_ref().unwrap_err().property, kind);
    }
    let (_, late) = timed(Duration::ZERO, async { Ok(()) }, "execution timeout").await;
    assert!(late.is_err());
}

fn simulated(event: &str) -> Result<Attempt, String> {
    let result = match event {
        "setup" => return Err("offline".to_owned()),
        "ok" => Ok(Measurements {
            volume: 1.0,
            surface_area: 6.0,
            center: [0.0; 3],
            dimensions: [1.0; 3],
        }),
        HANGUP => Err(execution_error(KclError::new_engine_hangup(
            kcl_error::KclErrorDetails::new("disconnected".into(), vec![]),
            None,
        ))),
        "KCL engine internal" => Err(execution_error(KclError::new_engine(kcl_error::KclErrorDetails::new(
            "internal error".into(),
            vec![],
        )))),
        error => Err(Issue::new(error, "simulated")),
    };
    Ok(Attempt {
        elapsed: Duration::ZERO,
        api_call_id: None,
        result,
    })
}
