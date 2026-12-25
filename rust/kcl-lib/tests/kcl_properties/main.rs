#[cfg(feature = "engine")]
mod engine;
mod geometry;
mod harness;
mod model;
mod properties;
mod render;

use proptest::strategy::Strategy;
use proptest::strategy::ValueTree;
use proptest::test_runner::Config;
use proptest::test_runner::RngAlgorithm;
use proptest::test_runner::RngSeed;
use proptest::test_runner::TestRunner;

fn runner(seed: u64) -> TestRunner {
    TestRunner::new(Config {
        rng_seed: RngSeed::Fixed(seed),
        rng_algorithm: RngAlgorithm::ChaCha,
        failure_persistence: None,
        ..Config::default()
    })
}

#[test]
fn seeded_programs_parse_and_cover_the_model() {
    use std::collections::HashSet;

    use model::*;
    let strategy = cases();
    let mut first = runner(42);
    let mut replay = runner(42);
    let mut profiles = HashSet::new();
    let mut cuts = HashSet::new();
    let mut units = HashSet::new();
    let mut holes = HashSet::new();
    let mut counts = HashSet::new();
    let mut variations = HashSet::new();
    let mut combined = false;
    for _ in 0..100 {
        let case = strategy.new_tree(&mut first).unwrap().current();
        assert_eq!(case, strategy.new_tree(&mut replay).unwrap().current());
        let m = &case.model;
        profiles.insert(std::mem::discriminant(&m.profile));
        units.insert(std::mem::discriminant(&m.units));
        if let Some(cut) = m.mutation {
            cuts.insert(std::mem::discriminant(&cut));
        }
        counts.insert(m.holes.len());
        for hole in &m.holes {
            holes.insert(std::mem::discriminant(hole));
        }
        variations.insert(case.variations.len());
        for v in &case.variations {
            if let Variation::ChangeUnits { units } = v {
                assert_ne!(*units, m.units);
                combined |= case.variations.len() > 1;
            }
        }
        let mut unique = HashSet::new();
        for source in render::sources(&case) {
            assert!(unique.insert(source.code.clone()));
            assert!(source.code.contains(&format!("{} = ", source.binding)));
            kcl_lib::Program::parse_no_errs(&source.code).unwrap_or_else(|e| panic!("{e:?}\n{}", source.code));
        }
    }
    assert_eq!(
        (
            profiles.len(),
            units.len(),
            holes.len(),
            counts.len(),
            cuts.len(),
            variations.len()
        ),
        (4, 3, 2, 3, 3, 4)
    );
    assert!(combined);
}

#[cfg(feature = "engine")]
#[test]
#[ignore = "requires ZOO_API_TOKEN and a real engine"]
fn live_geometry() -> Result<(), String> {
    use std::collections::HashMap;
    use std::path::Path;
    use std::time::Duration;

    use harness::Settings;

    if std::env::var("ZOO_API_TOKEN").unwrap_or_default().is_empty() {
        return Err("Engine setup requires ZOO_API_TOKEN".into());
    }
    let settings = Settings {
        seed: std::env::var("PROPTEST_RNG_SEED").map_or_else(
            |_| Ok(uuid::Uuid::new_v4().as_u128() as u64),
            |v| v.parse().map_err(|_| "invalid PROPTEST_RNG_SEED"),
        )?,
        cases: std::env::var("PROPTEST_CASES")
            .unwrap_or_else(|_| "10".into())
            .parse()
            .map_err(|_| "invalid PROPTEST_CASES")?,
        timeout_secs: std::env::var("KCL_PROP_TIMEOUT_SECS")
            .unwrap_or_else(|_| "10".into())
            .parse()
            .map_err(|_| "invalid KCL_PROP_TIMEOUT_SECS")?,
    };
    if settings.cases == 0 || settings.timeout_secs == 0 {
        return Err("Case count and timeout must be positive".into());
    }
    eprintln!("Replay with {}", settings.replay());
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("target/kcl-property-failures");
    let rt = tokio::runtime::Runtime::new().unwrap();
    // Shrinking an appearance or cut often leaves the baseline unchanged.
    let mut observed = HashMap::<String, Vec<properties::Attempt>>::new();
    let failure = harness::search(&settings, &root, |case| {
        let programs = render::sources(case);
        let expected = geometry::calculate(&case.model);
        let result = properties::evaluate(&programs, &expected, |source| {
            if let Some(attempts) = observed.get(&source.code) {
                return Ok(attempts.clone());
            }
            let attempts = rt.block_on(engine::execute(source, Duration::from_secs(settings.timeout_secs)))?;
            observed.insert(source.code.clone(), attempts.clone());
            Ok(attempts)
        })?;
        Ok(result.err())
    })?;
    if let Some(dir) = failure {
        return Err(format!("KCL property failed. See {}", dir.display()));
    }
    Ok(())
}
