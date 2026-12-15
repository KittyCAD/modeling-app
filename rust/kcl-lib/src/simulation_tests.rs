//! The simulation-test runner.
//!
//! A simulation test is a directory under `kcl-lib/tests/` that contains an
//! `input.kcl` file. The harness in the `kcl-lib-sim-tests` package lists the test
//! directories with [`test_dirs`] and runs [`parse`], [`unparse`], and
//! [`execute`] for each of them. Each function compares its results with the
//! snapshot files in the test directory.
//!
//! The [`kcl_samples`] module runs the same three steps for the KCL samples
//! under `public/kcl-samples/`.

use std::any::Any;
use std::panic::AssertUnwindSafe;
use std::panic::catch_unwind;
use std::path::Path;
use std::path::PathBuf;
use std::str::FromStr;

use indexmap::IndexMap;
use kittycad_modeling_cmds::KclVersion;
use kittycad_modeling_cmds::ModelingCmd;
use kittycad_modeling_cmds::each_cmd as mcmd;
use kittycad_modeling_cmds::ok_response::OkModelingCmdResponse;
use kittycad_modeling_cmds::units::UnitArea;
use kittycad_modeling_cmds::units::UnitDensity;
use kittycad_modeling_cmds::units::UnitLength;
use kittycad_modeling_cmds::units::UnitMass;
use kittycad_modeling_cmds::websocket::OkWebSocketResponseData;
use kittycad_modeling_cmds::websocket::WebSocketResponse;
use serde::Deserialize;
use serde::Serialize;
use uuid::Uuid;

use crate::ExecOutcome;
use crate::ExecState;
use crate::ExecutorContext;
use crate::ModuleId;
use crate::errors::KclError;
use crate::errors::Tag;
use crate::execution::AbstractSegment;
use crate::execution::ArtifactGraph;
use crate::execution::ArtifactGraphMermaidExt;
use crate::execution::CameraView;
use crate::execution::EnvironmentRef;
use crate::execution::KclValue;
use crate::execution::KclValueView;
use crate::execution::ModuleArtifactState;
use crate::execution::NamedViewValue;
use crate::execution::SketchConstraint;
use crate::modules::ModulePath;
use crate::modules::ModuleRepr;
use crate::test_server::TestGraphicsParams;
use crate::tooling::render_artifacts::RENDERED_MODEL_NAME;
use crate::util::RetryConfig;
use crate::util::execute_with_retries;
use crate::walk::Node;
use crate::walk::walk;

pub mod kcl_samples;
#[cfg(test)]
mod region_liveness_engine_contract;

/// Preserve the concrete runtime types used by opaque debug-only API values in
/// program-memory snapshots. Insta distinguishes structs from maps when sorting
/// fields; serializing these values through `serde_json::Value` would turn every
/// nested struct into a map and reorder its fields alphabetically.
#[derive(Serialize)]
#[serde(untagged)]
enum ProgramMemoryValueSnapshot {
    Runtime(RuntimeProgramMemoryValueSnapshot),
    View(KclValueView),
}

#[derive(Serialize)]
#[serde(tag = "type")]
enum RuntimeProgramMemoryValueSnapshot {
    SketchConstraint {
        value: Box<SketchConstraint>,
    },
    CameraView {
        value: Box<CameraView>,
    },
    NamedView {
        value: Box<NamedViewValue>,
    },
    Segment {
        value: Box<AbstractSegment>,
    },
    Tuple {
        value: Vec<ProgramMemoryValueSnapshot>,
    },
    HomArray {
        value: Vec<ProgramMemoryValueSnapshot>,
    },
    Object {
        value: Box<IndexMap<String, ProgramMemoryValueSnapshot>>,
        constrainable: bool,
    },
}

impl From<KclValue> for ProgramMemoryValueSnapshot {
    fn from(value: KclValue) -> Self {
        let runtime = match value {
            KclValue::SketchConstraint { value } => RuntimeProgramMemoryValueSnapshot::SketchConstraint { value },
            KclValue::CameraView { value } => RuntimeProgramMemoryValueSnapshot::CameraView { value },
            KclValue::NamedView { value } => RuntimeProgramMemoryValueSnapshot::NamedView { value },
            KclValue::Segment { value } => RuntimeProgramMemoryValueSnapshot::Segment { value },
            KclValue::Tuple { value, .. } => RuntimeProgramMemoryValueSnapshot::Tuple {
                value: value.into_iter().map(Self::from).collect(),
            },
            KclValue::HomArray { value, .. } => RuntimeProgramMemoryValueSnapshot::HomArray {
                value: value.into_iter().map(Self::from).collect(),
            },
            KclValue::Object {
                value, constrainable, ..
            } => RuntimeProgramMemoryValueSnapshot::Object {
                value: Box::new(
                    value
                        .into_iter()
                        .map(|(name, value)| (name, Self::from(value)))
                        .collect(),
                ),
                constrainable,
            },
            value => return Self::View(KclValueView::from(value)),
        };
        Self::Runtime(runtime)
    }
}

/// A simulation test.
#[derive(Debug, Clone)]
struct Test {
    /// The name of the test.
    name: String,
    /// The KCL file that's the entry point, e.g. "main.kcl", in the `input_dir`.
    entry_point: PathBuf,
    /// Input KCL files are in this directory.
    input_dir: PathBuf,
    /// Expected snapshot output files are in this directory.
    output_dir: PathBuf,
    /// True to skip asserting the artifact graph and only write it. The default
    /// is false and to assert it.
    skip_assert_artifact_graph: bool,
    /// Whether a successful execution should snapshot physical properties.
    snapshot_physical_properties: bool,
    /// If set, assert that execution emits exactly this many deprecation warnings.
    expected_deprecation_warnings: Option<usize>,
    /// If set, redact the test's UUIDs.
    #[cfg_attr(feature = "snapshot-engine-responses", expect(dead_code))]
    redact_uuids: bool,
    /// KCL versions to execute against. Empty means use the file as written.
    kcl_versions: Vec<String>,
    test_graphics_params: TestGraphicsParams,
}

/// The directory that holds one subdirectory per simulation test, relative to
/// the `kcl-lib` package root. Test binaries run with the package root as their
/// working directory.
const TESTS_DIR: &str = "tests";
/// The entry-point file inside each simulation-test directory.
const ENTRY_POINT: &str = "input.kcl";
const REPO_ROOT: &str = "../..";
const KCL_SAMPLE_DEPRECATION_VERSION: &str = "2.0";
const MATERIAL_DENSITY_KG_PER_CUBIC_METER: f64 = 1000.0;
// Physical properties come from floating-point geometry calculations. Require
// agreement to one part per trillion, with a small absolute floor for values
// near zero. The snapshots use fixed units: mm, mm^2, g, and kg/m^3.
const PHYSICAL_PROPERTIES_ABSOLUTE_TOLERANCE: f64 = 1e-9;
const PHYSICAL_PROPERTIES_RELATIVE_TOLERANCE: f64 = 1e-12;

fn is_writing() -> bool {
    matches!(std::env::var("ZOO_SIM_UPDATE").as_deref(), Ok("always"))
}

#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
struct TestConfig {
    /// Replace UUIDs with the string "[uuid]", because otherwise the tests
    /// would constantly be changing the UUID. This is a stopgap measure
    /// until we make the engine more deterministic.
    #[serde(default = "default_redact_uuids")]
    redact_uuids: bool,
    #[serde(default)]
    kcl_versions: Vec<String>,
    #[serde(default)]
    test_graphics: TestGraphicsParams,
}

impl Default for TestConfig {
    fn default() -> Self {
        Self {
            redact_uuids: default_redact_uuids(),
            kcl_versions: Vec::new(),
            test_graphics: TestGraphicsParams::default(),
        }
    }
}

fn default_redact_uuids() -> bool {
    true
}

impl TestConfig {
    /// Read from the config file in the given directory, return None if the file doesn't exist.
    /// Panic if the file exists but was invalid, or some other IO error.
    fn from_file(test_dir: &Path) -> Option<Self> {
        let test_config_path = test_dir.join("config.toml");
        let config_str_res = std::fs::read_to_string(test_config_path);
        let config_str = match config_str_res {
            Ok(config_str) => config_str,
            Err(e) => {
                if e.kind() == std::io::ErrorKind::NotFound {
                    return None;
                }
                panic!("Could not read file: {e}")
            }
        };
        let config: TestConfig = toml::from_str(&config_str).unwrap();
        Some(config)
    }
}

/// Returns the names of all simulation tests in sorted order: every directory
/// directly under `tests/` that contains `input.kcl`.
pub fn test_dirs() -> Vec<String> {
    let entries = std::fs::read_dir(TESTS_DIR)
        .unwrap_or_else(|e| panic!("Failed to read the simulation-test directory `{TESTS_DIR}`: {e}"));
    let mut names = entries
        .map(|entry| entry.unwrap_or_else(|e| panic!("Failed to read an entry of `{TESTS_DIR}`: {e}")))
        .filter(|entry| entry.path().join(ENTRY_POINT).is_file())
        .map(|entry| {
            entry
                .file_name()
                .into_string()
                .unwrap_or_else(|name| panic!("Simulation-test directory name {name:?} is not valid UTF-8"))
        })
        .collect::<Vec<_>>();
    names.sort();
    names
}

impl Test {
    fn new(name: &str) -> Self {
        let test_dir = Path::new(TESTS_DIR).join(name);
        let test_config = TestConfig::from_file(&test_dir).unwrap_or_default();
        let TestConfig {
            redact_uuids,
            kcl_versions,
            test_graphics,
        } = test_config;
        let output_dir = if kcl_versions.is_empty() {
            test_dir.clone()
        } else {
            let output_dir = test_dir.join("output");
            std::fs::create_dir_all(&output_dir).unwrap();
            output_dir
        };
        Self {
            name: name.to_owned(),
            entry_point: test_dir.clone().join(ENTRY_POINT),
            input_dir: test_dir,
            output_dir,
            skip_assert_artifact_graph: false,
            snapshot_physical_properties: true,
            expected_deprecation_warnings: None,
            redact_uuids,
            kcl_versions,
            test_graphics_params: test_graphics,
        }
    }

    /// Read in the entry point file and return its contents as a string.
    pub fn read(&self) -> String {
        std::fs::read_to_string(&self.entry_point)
            .unwrap_or_else(|e| panic!("Failed to read file: {:?} due to {e}", self.entry_point))
    }
}

impl ExecState {
    /// Same as [`Self::into_exec_outcome`], but also returns the module state.
    async fn into_test_exec_outcome(
        self,
        main_ref: EnvironmentRef,
        ctx: &ExecutorContext,
        project_directory: &Path,
    ) -> (
        ExecOutcome,
        IndexMap<String, ProgramMemoryValueSnapshot>,
        IndexMap<String, ModuleArtifactState>,
        Option<IndexMap<Uuid, WebSocketResponse>>,
    ) {
        let program_memory = self
            .program_memory_for_tests(main_ref)
            .expect("simulation test execution outcome should collect variables")
            .into_iter()
            .map(|(name, value)| (name, ProgramMemoryValueSnapshot::from(value)))
            .collect();
        let module_state = self.to_module_state(project_directory);
        #[cfg(feature = "snapshot-engine-responses")]
        let (outcome, responses) = {
            let mut exec_state = self;
            let responses = Some(exec_state.take_root_module_responses());
            let outcome = exec_state
                .into_exec_outcome(main_ref, ctx)
                .await
                .expect("simulation test execution outcome should collect variables");
            (outcome, responses)
        };
        #[cfg(not(feature = "snapshot-engine-responses"))]
        let (outcome, responses) = {
            let responses = None;
            let outcome = self
                .into_exec_outcome(main_ref, ctx)
                .await
                .expect("simulation test execution outcome should collect variables");
            (outcome, responses)
        };
        (outcome, program_memory, module_state, responses)
    }

    /// The keys of the map are the module paths.  Can't use `ModulePath` since
    /// it needs to be converted to a string to be a JSON object key.  The paths
    /// need to be relative so that generating locally works in CI.
    fn to_module_state(&self, _project_directory: &Path) -> IndexMap<String, ModuleArtifactState> {
        let project_directory = std::path::Path::new(REPO_ROOT)
            .canonicalize()
            .unwrap_or_else(|_| panic!("Failed to canonicalize project directory: {REPO_ROOT}"));
        let mut module_state = IndexMap::new();
        for info in self.modules().values() {
            let relative_path = relative_module_path(&info.path, &project_directory).unwrap_or_else(|err| {
                panic!(
                    "Failed to get relative module path for {:?} in {:?}; caused by {err:?}",
                    info.path, project_directory
                )
            });
            match &info.repr {
                ModuleRepr::Root => {
                    module_state.insert(relative_path, self.root_module_artifact_state().clone());
                }
                ModuleRepr::Kcl(_, None) => {
                    module_state.insert(relative_path, Default::default());
                }
                ModuleRepr::Kcl(_, Some(outcome)) => {
                    module_state.insert(relative_path, outcome.artifacts.clone());
                }
                ModuleRepr::Foreign(_, Some((_, module_artifacts))) => {
                    module_state.insert(relative_path, module_artifacts.clone());
                }
                ModuleRepr::Foreign(_, None) | ModuleRepr::Dummy => {}
            }
        }
        module_state
    }
}

fn relative_module_path(module_path: &ModulePath, abs_project_directory: &Path) -> Result<String, std::io::Error> {
    match module_path {
        ModulePath::Main => Ok("main".to_owned()),
        ModulePath::Local { value: path, .. } => {
            let abs_path = path.canonicalize()?;
            abs_path
                .strip_prefix(abs_project_directory)
                .map(|p| p.to_string_lossy())
                .map_err(|_| std::io::Error::other(format!("Failed to strip prefix from module path {abs_path:?}")))
        }
        ModulePath::Std { value } => Ok(format!("std::{value}")),
    }
}

fn assert_snapshot<F, R>(test: &Test, operation: &str, f: F)
where
    F: FnOnce() -> R,
{
    let mut settings = insta::Settings::clone_current();
    // These make the snapshots more readable and match our dir structure.
    settings.set_omit_expression(true);
    settings.set_snapshot_path(Path::new("..").join(&test.output_dir));
    settings.set_prepend_module_to_snapshot(false);
    settings.set_description(format!("{operation} {}.kcl", test.name));
    // We don't do it on the flowchart
    if operation != "Artifact graph flowchart" {
        // Sorting maps makes them easier to diff.
        settings.set_sort_maps(true);
    }
    #[cfg(not(feature = "snapshot-engine-responses"))]
    {
        if test.redact_uuids {
            // Replace UUIDs with the string "[uuid]", because otherwise the tests
            // would constantly be changing the UUID. This is a stopgap measure
            // until we make the engine more deterministic.
            settings.add_filter(
                r"\b[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}\b",
                "[uuid]",
            );
            settings.add_filter(
                r"\bface_id_[[:xdigit:]]{8}_[[:xdigit:]]{4}_[[:xdigit:]]{4}_[[:xdigit:]]{4}_[[:xdigit:]]{12}\b",
                "face_id_[uuid]",
            );
        }
    }
    // Run `f` (the closure that was passed in) with these settings.
    settings.bind(f);
}

fn physical_property_values_match(expected: f64, actual: f64) -> bool {
    approx::relative_eq!(
        expected,
        actual,
        epsilon = PHYSICAL_PROPERTIES_ABSOLUTE_TOLERANCE,
        max_relative = PHYSICAL_PROPERTIES_RELATIVE_TOLERANCE
    )
}

fn physical_properties_mismatch(
    expected: &serde_json::Value,
    actual: &serde_json::Value,
    path: &str,
) -> Option<String> {
    match (expected, actual) {
        (serde_json::Value::Number(expected), serde_json::Value::Number(actual)) => {
            let (Some(expected), Some(actual)) = (expected.as_f64(), actual.as_f64()) else {
                return (expected != actual).then(|| format!("{path}: expected {expected}, got {actual}"));
            };
            (!physical_property_values_match(expected, actual)).then(|| {
                format!(
                    "{path}: expected {expected}, got {actual} (absolute tolerance {}, relative tolerance {})",
                    PHYSICAL_PROPERTIES_ABSOLUTE_TOLERANCE, PHYSICAL_PROPERTIES_RELATIVE_TOLERANCE
                )
            })
        }
        (serde_json::Value::Object(expected), serde_json::Value::Object(actual)) => {
            for (key, expected_value) in expected {
                let child_path = format!("{path}.{key}");
                let Some(actual_value) = actual.get(key) else {
                    return Some(format!("{child_path}: missing from actual physical properties"));
                };
                if let Some(mismatch) = physical_properties_mismatch(expected_value, actual_value, &child_path) {
                    return Some(mismatch);
                }
            }
            actual
                .keys()
                .find(|key| !expected.contains_key(*key))
                .map(|key| format!("{path}.{key}: unexpected physical property"))
        }
        (serde_json::Value::Array(expected), serde_json::Value::Array(actual)) => {
            if expected.len() != actual.len() {
                return Some(format!(
                    "{path}: expected an array of length {}, got {}",
                    expected.len(),
                    actual.len()
                ));
            }
            expected
                .iter()
                .zip(actual)
                .enumerate()
                .find_map(|(index, (expected, actual))| {
                    physical_properties_mismatch(expected, actual, &format!("{path}[{index}]"))
                })
        }
        _ => (expected != actual).then(|| format!("{path}: expected {expected}, got {actual}")),
    }
}

fn assert_physical_properties_snapshot(test: &Test, actual: serde_json::Value) {
    if !is_writing()
        && let Ok(snapshot) = insta::Snapshot::from_file(&test.output_dir.join("physical_properties.snap"))
        && let Some(text) = snapshot.as_text()
        && let Ok(expected) = serde_json::from_str(&text.to_string())
        && physical_properties_mismatch(&expected, &actual, "physical_properties").is_none()
    {
        // Keep the original text after accepting numeric noise. Parsing and
        // serializing it again can change a float's last digit. Still invoke
        // Insta so it tracks the snapshot and applies its normal update policy.
        assert_snapshot(test, "Physical properties", || {
            insta::assert_snapshot!("physical_properties", text.to_string())
        });
        return;
    }

    // Missing, unreadable, or materially different snapshots use Insta's normal
    // failure reporting and update policy, including .snap.new review files.
    assert_snapshot(test, "Physical properties", || {
        insta::assert_json_snapshot!("physical_properties", actual);
    });
}

#[test]
fn physical_property_values_allow_numeric_noise_but_reject_wrong_results() {
    let expected = serde_json::json!({
        "surface_area": {
            "unit": "mm2",
            "value": 138_485.213_581_107_76,
        },
    });
    let observed_numeric_noise = serde_json::json!({
        "surface_area": {
            "unit": "mm2",
            "value": 138_485.213_581_107_73,
        },
    });
    let materially_wrong_surface_area = serde_json::json!({
        "surface_area": {
            "unit": "mm2",
            "value": 138_486.213_581_107_76,
        },
    });

    assert_eq!(
        physical_properties_mismatch(&expected, &observed_numeric_noise, "physical_properties"),
        None
    );
    assert!(physical_properties_mismatch(&expected, &materially_wrong_surface_area, "physical_properties").is_some());
}

#[test]
fn physical_properties_snapshot_preserves_insta_workflow() {
    const CHILD_MODE: &str = "KCL_PHYSICAL_PROPERTIES_SNAPSHOT_TEST_MODE";
    let Ok(mode) = std::env::var(CHILD_MODE) else {
        // Insta caches its environment configuration. Use subprocesses to test
        // each policy without changing the environment of parallel tests.
        for mode in ["new", "always", "no", "force"] {
            let output = std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "simulation_tests::physical_properties_snapshot_preserves_insta_workflow",
                    "--nocapture",
                ])
                .env(CHILD_MODE, mode)
                .env("INSTA_UPDATE", if mode == "force" { "always" } else { mode })
                .env("ZOO_SIM_UPDATE", if mode == "force" { "always" } else { "" })
                .env("INSTA_FORCE_PASS", "0")
                .env_remove("INSTA_SNAPSHOT_REFERENCES_FILE")
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{mode}:\n{}\n{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
        }
        return;
    };

    for (stored, value, within_tolerance) in [
        (None, 2.0, false),
        (Some(1.0), 2.0, false),
        (Some(1.0), 1.0 + 5e-13, true),
    ] {
        let directory = tempfile::tempdir().unwrap();
        let mut test = Test::new("physical_properties_snapshot_workflow");
        test.output_dir = directory.path().to_owned();
        let snapshot_path = test.output_dir.join("physical_properties.snap");
        let properties = |value| serde_json::json!({"surface_area": {"unit": "mm2", "value": value}});
        let original = stored.map(|value| {
            format!(
                "---\nsource: simulation_tests.rs\n---\n{}\n",
                serde_json::to_string_pretty(&properties(value)).unwrap()
            )
        });
        if let Some(original) = &original {
            std::fs::write(&snapshot_path, original).unwrap();
        }

        let actual = properties(value);
        let result = catch_unwind(|| assert_physical_properties_snapshot(&test, actual.clone()));
        let updates = matches!(mode.as_str(), "always" | "force");
        assert_eq!(result.is_ok(), within_tolerance || updates);
        assert_eq!(
            test.output_dir.join("physical_properties.snap.new").exists(),
            mode == "new" && !within_tolerance
        );
        if updates {
            let snapshot = insta::Snapshot::from_file(&snapshot_path).unwrap();
            let updated: serde_json::Value = serde_json::from_str(&snapshot.as_text().unwrap().to_string()).unwrap();
            let expected = if within_tolerance && mode != "force" {
                properties(stored.unwrap())
            } else {
                actual
            };
            assert_eq!(updated, expected);
        } else {
            assert_eq!(std::fs::read_to_string(&snapshot_path).ok(), original);
        }
    }
}

#[test]
fn physical_properties_snapshot_preserves_stored_decimal_text() {
    let directory = tempfile::tempdir().unwrap();
    let mut test = Test::new("holes_cube");
    test.output_dir = directory.path().to_owned();
    let snapshot_path = test.output_dir.join("physical_properties.snap");
    let original = include_str!("../tests/holes_cube/output/kcl-1.0/physical_properties.snap");
    std::fs::write(&snapshot_path, original).unwrap();
    let snapshot = insta::Snapshot::from_file(&snapshot_path).unwrap();
    let actual = serde_json::from_str(&snapshot.as_text().unwrap().to_string()).unwrap();

    // Parsing this snapshot and serializing its numbers again changes the last
    // digit of bounding_box.center.z despite an exact numeric comparison.
    assert_physical_properties_snapshot(&test, actual);

    assert_eq!(std::fs::read_to_string(&snapshot_path).unwrap(), original);
    assert!(!test.output_dir.join("physical_properties.snap.new").exists());
}

/// Parses the `input.kcl` of the named simulation test, compares the AST with
/// the test's `ast.snap`, and checks the comment positions recorded in the AST.
/// Panics if either check fails.
pub fn parse(test_name: &str) {
    parse_test(&Test::new(test_name));
}

fn parse_test(test: &Test) {
    let input = test.read();
    let parse_res = Result::<_, KclError>::Ok(crate::parsing::parse_str(&input, ModuleId::default()).unwrap());
    assert_snapshot(test, "Result of parsing", || {
        insta::assert_json_snapshot!("ast", parse_res, {
            ".**.start" => 0,
            ".**.end" => 0,
            ".**.commentStart" => 0,
        });
    });
    if let Ok(program) = parse_res {
        let input = input.as_bytes();
        walk(&program, |node| {
            match node {
                Node::Program(node) => assert!(node.non_code_meta.comment_start_is_accurate(input)),
                Node::PipeExpression(node) => assert!(node.non_code_meta.comment_start_is_accurate(input)),
                Node::Block(node) => assert!(node.non_code_meta.comment_start_is_accurate(input)),
                Node::CallExpressionKw(node) => assert!(node.non_code_meta.comment_start_is_accurate(input)),
                Node::ArrayExpression(node) => assert!(node.non_code_meta.comment_start_is_accurate(input)),
                Node::ObjectExpression(node) => assert!(node.non_code_meta.comment_start_is_accurate(input)),
                _ => {}
            }
            Ok::<_, anyhow::Error>(true)
        })
        .unwrap();
    }
}

/// Formats every KCL file of the named simulation test and compares each
/// result with its `unparsed` snapshot. Panics if any of them differ.
pub async fn unparse(test_name: &str) {
    unparse_test(&Test::new(test_name)).await;
}

async fn unparse_test(test: &Test) {
    // Parse into an AST
    let input = test.read();
    let ast = crate::parsing::parse_str(&input, ModuleId::default()).unwrap();

    // Check recasting.
    let actual = ast.recast_top(&Default::default(), 0);
    let input_result = catch_unwind(AssertUnwindSafe(|| {
        assert_snapshot(test, "Result of unparsing", || {
            insta::assert_snapshot!("unparsed", actual);
        })
    }));

    // Unversioned imports inherit the entry point's block grammar.
    let entry_version = crate::execution::computed_kcl_version(&ast);
    let kcl_files = crate::unparser::walk_dir(&test.input_dir).await.unwrap();
    // Filter out the entry point file.
    let kcl_files = kcl_files.into_iter().filter(|f| f != &test.entry_point);
    let futures = kcl_files
        .into_iter()
        .filter(|file| file.extension().is_some_and(|ext| ext == "kcl")) // We only care about kcl
        // files here.
        .map(|file| {
            let snap_path = Path::new("..").join(&test.output_dir);
            tokio::spawn(async move {
                let contents = tokio::fs::read_to_string(&file).await.unwrap();
                let (_, module, _) = crate::parsing::parse_module_syntax(
                    &contents,
                    ModuleId::default(),
                    Default::default(),
                    crate::parsing::VersionedSyntaxPolicy::LocalModule(entry_version),
                )
                .unwrap();
                let recast = module.recast_top(&Default::default(), 0);

                catch_unwind(AssertUnwindSafe(|| {
                    let mut settings = insta::Settings::clone_current();
                    settings.set_omit_expression(true);
                    settings.set_snapshot_path(snap_path);
                    settings.set_prepend_module_to_snapshot(false);
                    settings.set_snapshot_suffix(file.file_name().unwrap().to_str().unwrap());
                    settings.set_description(format!("Result of unparsing {}", file.display()));
                    // Run `f` (the closure that was passed in) with these settings.
                    settings.bind(|| {
                        insta::assert_snapshot!("unparsed", recast);
                    })
                }))
            })
        })
        .collect::<Vec<_>>();

    // Join all futures and await their completion.
    for future in futures {
        future.await.unwrap().unwrap();
    }
    input_result.unwrap();
}

/// Executes the named simulation test against the engine, once per KCL version
/// in its `config.toml`, and compares the outputs with the test's snapshots.
/// Panics if any of them differ.
pub async fn execute(test_name: &str) {
    execute_test(&Test::new(test_name)).await
}

async fn execute_test(test: &Test) {
    miette::set_hook(Box::new(|_| {
        Box::new(miette::MietteHandlerOpts::new().show_related_errors_as_nested().build())
    }))
    .unwrap();
    if test.kcl_versions.is_empty() {
        execute_once(test, None).await;
        return;
    }
    for version in &test.kcl_versions {
        let Ok(kcl_version) = KclVersion::from_str(version.as_str()) else {
            panic!("Couldn't parse KclVersion from config: {version}");
        };
        let mut run = test.clone();
        // Drop prerelease suffixes (e.g. "3.0-preview" -> "3.0") for on-disk paths.
        let dir_version = kcl_version
            .as_str()
            .strip_suffix("-preview")
            .unwrap_or(kcl_version.as_str());
        run.output_dir = test.output_dir.join(format!("kcl-{dir_version}"));
        std::fs::create_dir_all(&run.output_dir).unwrap();
        execute_once(&run, Some(kcl_version)).await;
    }
}

async fn physical_properties(ctx: &ExecutorContext) -> Option<serde_json::Value> {
    // The combined command exports/tessellates before querying bounds, so empty
    // scenes still return "Nothing to export" without closing the connection.
    let response = match ctx
        .engine
        .send_modeling_cmd(
            &ctx.engine_batch,
            Uuid::new_v4(),
            crate::SourceRange::default(),
            &ModelingCmd::from(
                mcmd::PhysicalProperties::builder()
                    .material_density(MATERIAL_DENSITY_KG_PER_CUBIC_METER)
                    .material_density_unit(UnitDensity::KilogramsPerCubicMeter)
                    // Density is not included in these snapshots.
                    .material_mass(1.0)
                    .material_mass_unit(UnitMass::Grams)
                    .mass_output_unit(UnitMass::Grams)
                    .density_output_unit(UnitDensity::KilogramsPerCubicMeter)
                    .volume_output_unit(kittycad_modeling_cmds::units::UnitVolume::CubicMillimeters)
                    .center_of_mass_output_unit(UnitLength::Millimeters)
                    .surface_area_output_unit(UnitArea::SquareMillimeters)
                    .bounding_box_output_unit(UnitLength::Millimeters)
                    .build(),
            ),
        )
        .await
    {
        Ok(response) => response,
        Err(err)
            if err.message() == "Nothing to export"
                // Surface bodies have area and bounds, but no volume from
                // which the engine can calculate mass.
                || err.message() == "internal error: unknown" =>
        {
            return None;
        }
        Err(err) => panic!("simulation test should measure the model physical properties: {err}"),
    };
    let OkWebSocketResponseData::Modeling {
        modeling_response: OkModelingCmdResponse::PhysicalProperties(properties),
    } = response
    else {
        panic!("Expected a physical properties response, got {response:?}");
    };
    let mass = properties.mass;
    let bounding_box = properties.bounding_box;
    let surface_area = properties.surface_area;

    Some(serde_json::json!({
        "bounding_box": {
            "center": bounding_box.center,
            "dimensions": bounding_box.dimensions,
            "unit": UnitLength::Millimeters,
        },
        "weight": {
            "value": mass.mass,
            "unit": mass.output_unit,
            "material_density": MATERIAL_DENSITY_KG_PER_CUBIC_METER,
            "material_density_unit": UnitDensity::KilogramsPerCubicMeter,
        },
        "surface_area": {
            "value": surface_area.surface_area,
            "unit": surface_area.output_unit,
        },
    }))
}

async fn execute_once(test: &Test, kcl_version: Option<KclVersion>) {
    let input = test.read();
    let mut ast = crate::Program::parse_no_errs(&input).unwrap();
    let program_to_lint = ast.clone();
    eprintln!("=========");
    eprintln!("Running test {}", test.name);
    if let Some(kcl_version) = kcl_version {
        eprintln!("\t kclVersion: {}", kcl_version.as_str());
        ast = ast.change_kcl_version(Some(kcl_version)).unwrap();
    }
    if test.input_dir != test.output_dir {
        eprintln!("\tInput dir: {}", test.input_dir.display());
        eprintln!("\tOutput dir: {}", test.output_dir.display());
    } else {
        eprintln!("\t Test dir: {}", test.output_dir.display());
    }
    eprintln!(
        "\t To accept changes to snapshots, run `just overwrite-sim-test {}`",
        test.name
    );
    eprintln!("=========");

    // Run the program.
    let exec_res = execute_with_retries(&RetryConfig::default(), || {
        crate::test_server::execute_sim_test_no_close(
            ast.clone(),
            Some(test.entry_point.clone()),
            test.expected_deprecation_warnings
                .map(|_| KCL_SAMPLE_DEPRECATION_VERSION),
            test.test_graphics_params.clone(),
        )
    })
    .await;
    match exec_res {
        Ok((exec_state, ctx, env_ref, graphics_result)) => {
            if let Some(expected_deprecation_warnings) = test.expected_deprecation_warnings {
                let deprecation_warnings = exec_state
                    .issues()
                    .iter()
                    .filter(|issue| issue.tag == Tag::Deprecated)
                    .collect::<Vec<_>>();
                assert_eq!(
                    deprecation_warnings.len(),
                    expected_deprecation_warnings,
                    "KCL sample `{}` expected {expected_deprecation_warnings} deprecation warnings, got: {deprecation_warnings:#?}",
                    test.name,
                );
            }

            // Depth survey: when KCL_DEPTH_HIGH_WATER_FILE is set, append the
            // machine executor's high-water call depth for this program, to
            // validate the runaway guard's default limit against real code.
            if let Ok(path) = std::env::var("KCL_DEPTH_HIGH_WATER_FILE") {
                use std::io::Write;
                if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
                    let _ = writeln!(f, "{}\t{}", exec_state.machine_depth_high_water(), test.name);
                }
            }
            let fail_path = test.output_dir.join("execution_error.snap");
            if std::fs::exists(&fail_path).unwrap() {
                panic!(
                    "This test case is expected to fail, but it passed. If this is intended, and the test should actually be passing now, please delete kcl-lib/{}",
                    fail_path.to_string_lossy()
                )
            }
            // rendering to png means the model was exported with mesh and readable brep data.
            if let Some(image) = graphics_result.image()
                && let Err(err) =
                    twenty_twenty::try_assert_image(test.output_dir.join(RENDERED_MODEL_NAME), &image, 0.99)
            {
                panic!(
                    "Image assertion failed; input KCL file: {}; error: \n{err}",
                    test.entry_point.display()
                )
            }

            let ok_snap = catch_unwind(AssertUnwindSafe(|| {
                assert_snapshot(test, "Execution success", || {
                    insta::assert_json_snapshot!("execution_success", ());
                })
            }));

            let mut lint_findings = program_to_lint.lint_all().expect("failed to lint program");
            lint_findings.extend(
                exec_state
                    .modules()
                    .values()
                    .filter_map(|module| {
                        // Don't lint the stdlib.
                        if matches!(module.path, ModulePath::Std { .. }) {
                            return None;
                        }
                        // Only lint KCL files.
                        match &module.repr {
                            ModuleRepr::Root | ModuleRepr::Foreign(..) | ModuleRepr::Dummy => None,
                            ModuleRepr::Kcl(node, _exec_result) => {
                                Some(node.lint_all().expect("failed to lint program"))
                            }
                        }
                    })
                    .flatten(),
            );

            // Filter out Z0005 (old sketch syntax) from test snapshots.
            lint_findings.retain(|finding| finding.finding.code != "Z0005");

            let (outcome, program_memory, module_state, responses) =
                exec_state.into_test_exec_outcome(env_ref, &ctx, &test.input_dir).await;
            let physical_properties = if test.snapshot_physical_properties {
                physical_properties(&ctx).await
            } else {
                None
            };
            ctx.close().await;

            let mut snapshot_results = common_snapshots(test, program_memory, responses);
            if let Some(physical_properties) = physical_properties {
                snapshot_results.push(catch_unwind(AssertUnwindSafe(|| {
                    assert_physical_properties_snapshot(test, physical_properties)
                })));
            } else {
                let physical_properties_snap_path = test.output_dir.join("physical_properties.snap");
                if is_writing() {
                    let _ = std::fs::remove_file(&physical_properties_snap_path);
                } else if physical_properties_snap_path.exists() {
                    panic!(
                        "This test case produced no physical model, but it previously did. If this is intended, delete kcl-lib/{}.",
                        physical_properties_snap_path.to_string_lossy()
                    );
                }
            }
            assert_artifact_snapshots(test, module_state, outcome.artifact_graph);

            let lint_snap_path = test.output_dir.join("lints.snap");
            if lint_findings.is_empty() {
                if is_writing() {
                    let _ = std::fs::remove_file(&lint_snap_path);
                } else if lint_snap_path.exists() {
                    eprintln!(
                        "This test case produced no lints, but it previously did. If this is intended, and the test should actually be lint-free now, please delete kcl-lib/{}.",
                        lint_snap_path.to_string_lossy()
                    );
                    panic!("Missing lints");
                }
            } else {
                assert_snapshot(test, "Lints", || {
                    insta::assert_json_snapshot!("lints", lint_findings);
                });
            }

            for result in snapshot_results {
                result.unwrap();
            }
            ok_snap.unwrap();
        }
        Err(e) => {
            let ok_path = test.output_dir.join("execution_success.snap");
            let previously_passed = std::fs::exists(&ok_path).unwrap();
            match e.error {
                crate::errors::ExecError::Kcl(error) => {
                    // Snapshot the KCL error with a fancy graphical report.
                    // This looks like a Cargo compile error, with arrows pointing
                    // to source code, underlines, etc.
                    let report = error.clone().into_miette_report_with_outputs(&input).unwrap();
                    let report = miette::Report::new(report);
                    if previously_passed {
                        eprintln!(
                            "This test case failed, but it previously passed. If this is intended, and the test should actually be failing now, please delete kcl-lib/{} and other associated passing artifacts",
                            ok_path.to_string_lossy()
                        );
                        panic!("{report:?}");
                    }
                    let report = format!("{report:?}");

                    let err_result = catch_unwind(AssertUnwindSafe(|| {
                        assert_snapshot(test, "Error from executing", || {
                            insta::assert_snapshot!("execution_error", report);
                        })
                    }));

                    let responses = {
                        #[cfg(feature = "snapshot-engine-responses")]
                        {
                            e.responses
                        }
                        #[cfg(not(feature = "snapshot-engine-responses"))]
                        None
                    };
                    let program_memory = error
                        .variables
                        .into_iter()
                        .map(|(name, value)| (name, ProgramMemoryValueSnapshot::View(value)))
                        .collect();
                    let snapshot_results = common_snapshots(test, program_memory, responses);

                    {
                        let module_state = e
                            .exec_state
                            .map(|e| e.to_module_state(&test.input_dir))
                            .unwrap_or_default();
                        assert_artifact_snapshots(test, module_state, error.artifact_graph);
                    }

                    for result in snapshot_results {
                        result.unwrap();
                    }
                    err_result.unwrap();
                }
                e => {
                    // These kinds of errors aren't expected to occur. We don't
                    // snapshot them because they indicate there's something wrong
                    // with the Rust test, not with the KCL code being tested.
                    panic!("{e}")
                }
            };
        }
    }
}

/// Assert snapshots that should happen both when KCL execution succeeds and
/// when it results in an error. The caller needs to unwrap the returned results
/// to panic when there's a difference. We don't do it inside this function so
/// that other snapshots can be written to file first.
#[must_use]
fn common_snapshots(
    test: &Test,
    variables: IndexMap<String, ProgramMemoryValueSnapshot>,
    #[cfg_attr(not(feature = "snapshot-engine-responses"), expect(unused_variables))] responses: Option<
        IndexMap<Uuid, WebSocketResponse>,
    >,
) -> Vec<Result<(), Box<dyn Any + Send>>> {
    let mem_result = catch_unwind(AssertUnwindSafe(|| {
        assert_snapshot(test, "Variables in memory after executing", || {
            insta::assert_json_snapshot!("program_memory", variables, {
                 ".**.sourceRange" => Vec::new(),
            });
        })
    }));
    #[cfg(feature = "snapshot-engine-responses")]
    let responses_result_option = responses.map(|responses| {
        catch_unwind(AssertUnwindSafe(|| {
            assert_snapshot(test, "Root module engine responses", || {
                insta::assert_json_snapshot!("root_module_engine_responses", responses);
            })
        }))
    });
    let results = vec![mem_result];
    #[cfg(feature = "snapshot-engine-responses")]
    {
        if let Some(responses_result) = responses_result_option {
            let mut results = results;
            results.push(responses_result);
            return results;
        }
    }
    results
}

/// Assert snapshots for artifacts that should happen both when KCL execution
/// succeeds and when it results in an error.
fn assert_artifact_snapshots(
    test: &Test,
    module_state: IndexMap<String, ModuleArtifactState>,
    artifact_graph: ArtifactGraph,
) {
    let module_operations = module_state
        .iter()
        .map(|(path, s)| (path, &s.operations))
        // Remove empty modules, to save filespace,
        // and so that adding a new module without any operations
        // doesn't generate a massive diff.
        .filter(|(_path, s)| !s.is_empty())
        .collect::<IndexMap<_, _>>();
    let result1 = catch_unwind(AssertUnwindSafe(|| {
        assert_snapshot(test, "Operations executed", || {
            insta::assert_json_snapshot!("ops", module_operations, {
                ".**.sourceRange" => Vec::new(),
                ".**.functionSourceRange" => Vec::new(),
                ".**.moduleId" => 0,
            });
        })
    }));
    let module_commands = module_state
        .iter()
        .map(|(path, s)| (path, &s.commands))
        // Remove empty modules, to save filespace,
        // and so that adding a new module without any operations
        // doesn't generate a massive diff.
        .filter(|(_path, s)| !s.is_empty())
        .collect::<IndexMap<_, _>>();
    let result2 = catch_unwind(AssertUnwindSafe(|| {
        assert_snapshot(test, "Artifact commands", || {
            insta::assert_json_snapshot!("artifact_commands", module_commands, {
                ".**.range" => Vec::new(),
            });
        })
    }));
    let result3 = catch_unwind(AssertUnwindSafe(|| {
        // If the user is explicitly writing, we always want to run so that they
        // can save new expected output.  There's no way to reliably determine
        // if insta will write, as far as I can tell, so we use our own
        // environment variable.
        let is_writing = is_writing();
        if !test.skip_assert_artifact_graph || is_writing {
            assert_snapshot(test, "Artifact graph flowchart", || {
                let flowchart = artifact_graph
                    .to_mermaid_flowchart()
                    .unwrap_or_else(|e| format!("Failed to convert artifact graph to flowchart: {e}"));
                // Change the snapshot suffix so that it is rendered as a Markdown file
                // in GitHub.
                insta::assert_binary_snapshot!("artifact_graph_flowchart.md", flowchart.as_bytes().to_owned());
            })
        }
    }));

    result1.unwrap();
    result2.unwrap();
    result3.unwrap();
}
