use std::fs;
use std::path::Path;
use std::path::PathBuf;

use proptest::strategy::Strategy;
use proptest::strategy::ValueTree;
use serde::Serialize;
use uuid::Uuid;

use crate::geometry::calculate;
use crate::model::TestCase;
use crate::model::cases;
use crate::properties::Failure;
use crate::render::sources;
use crate::runner;

#[derive(Serialize)]
pub struct Settings {
    pub seed: u64,
    pub cases: u32,
    pub timeout_secs: u64,
}

impl Settings {
    pub fn replay(&self) -> String {
        format!(
            "PROPTEST_RNG_SEED={} PROPTEST_CASES={} KCL_PROP_TIMEOUT_SECS={} cargo test -p kcl-lib --test kcl_properties -- --ignored --nocapture",
            self.seed, self.cases, self.timeout_secs
        )
    }
}

fn save(root: &Path, settings: &Settings, index: u32, case: &TestCase, failure: &Failure) -> std::io::Result<PathBuf> {
    let dir = root.join(Uuid::new_v4().to_string());
    fs::create_dir_all(&dir)?;
    let programs = sources(case);
    let i = programs.iter().position(|s| s.stage == failure.stage).unwrap();
    fs::write(dir.join("main.kcl"), &programs[i].code)?;
    if i > 0 {
        fs::write(dir.join("baseline.kcl"), &programs[i - 1].code)?;
    }
    let report = serde_json::json!({
        "settings":settings, "case_number":index, "case":case, "expected":calculate(&case.model),
        "failure":failure, "replay":settings.replay(),
    });
    let mut json = serde_json::to_string_pretty(&report)?;
    if let Ok(token) = std::env::var("ZOO_API_TOKEN")
        && !token.is_empty()
    {
        json = json.replace(&token, "[redacted]");
    }
    fs::write(dir.join("report.json"), json)?;
    eprintln!(
        "{:?} {}: {}\nSaved {}\n{}\nzoo kcl snapshot {}/main.kcl {}/preview.png",
        failure.stage,
        failure.issue.property,
        failure.issue.detail,
        dir.display(),
        settings.replay(),
        dir.display(),
        dir.display()
    );
    Ok(dir)
}

pub fn search(
    settings: &Settings,
    root: &Path,
    mut test: impl FnMut(&TestCase) -> Result<Option<Failure>, String>,
) -> Result<Option<PathBuf>, String> {
    let strategy = cases();
    let mut rng = runner(settings.seed);
    for index in 1..=settings.cases {
        let mut tree = strategy.new_tree(&mut rng).map_err(|e| e.to_string())?;
        let mut best = tree.current();
        let Some(mut failure) = test(&best)? else { continue };
        eprintln!(
            "Case {index} failed {:?} {}. Shrinking...",
            failure.stage, failure.issue.property
        );
        // Drive proptest's tree directly so infrastructure errors can stop
        // shrinking without losing the last confirmed counterexample.
        let mut more = tree.simplify();
        while more {
            let candidate = tree.current();
            // Keep distinct reproducers for e.g. slot and triangle bounds.
            if std::mem::discriminant(&candidate.model.profile) != std::mem::discriminant(&best.model.profile) {
                more = tree.complicate();
                continue;
            }
            if candidate == best {
                more = tree.simplify();
                continue;
            }
            match test(&candidate) {
                Ok(Some(f)) if f.stage == failure.stage && f.issue.property == failure.issue.property => {
                    best = candidate;
                    failure = f;
                    more = tree.simplify();
                }
                Err(setup) => {
                    eprintln!("Shrinking interrupted: {setup}");
                    break;
                }
                _ => more = tree.complicate(),
            }
        }
        return save(root, settings, index, &best, &failure)
            .map(Some)
            .map_err(|e| e.to_string());
    }
    Ok(None)
}

#[test]
fn minimizes_only_the_original_property_and_writes_one_replay() {
    use crate::properties::Attempt;
    use crate::properties::Issue;
    use crate::properties::evaluate;
    use crate::render::Stage;

    let root = tempfile::tempdir().unwrap();
    let settings = Settings {
        seed: 42,
        cases: 10,
        timeout_secs: 10,
    };
    let mut checked = 0;
    let dir = search(&settings, root.path(), |case| {
        checked += 1;
        let expected = calculate(&case.model);
        let result = evaluate(&sources(case), &expected, |s| {
            let mut m = expected.plain;
            let result = if case.model.height < 10.0 {
                Err(Issue::new("execution timeout", "simulated"))
            } else {
                if s.stage == Stage::Varied {
                    m.center[0] += 1.0;
                }
                Ok(m)
            };
            Ok(vec![Attempt {
                elapsed: Default::default(),
                api_call_id: None,
                result,
            }])
        })?;
        Ok(result.err())
    })
    .unwrap()
    .unwrap();
    assert!(checked > 1);
    assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
    let report: serde_json::Value = serde_json::from_slice(&fs::read(dir.join("report.json")).unwrap()).unwrap();
    assert_eq!(report["case"]["model"]["height"], 10.0);
    assert_eq!(report["failure"]["issue"]["property"], "center x");
    assert_eq!(report["settings"]["seed"], 42);
    assert!(report["case"]["model"]["profile"].get("Triangle").is_some());
    let main = fs::read_to_string(dir.join("main.kcl")).unwrap();
    let baseline = fs::read_to_string(dir.join("baseline.kcl")).unwrap();
    assert_ne!(main, baseline);
    for source in [main, baseline] {
        kcl_lib::Program::parse_no_errs(&source).unwrap();
    }
}
