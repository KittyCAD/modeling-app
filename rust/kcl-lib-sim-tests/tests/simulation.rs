//! Test harness for the KCL simulation tests and the KCL-sample tests.
//!
//! The harness lists the test directories when it starts, so adding a test
//! needs no Rust code. It registers three tests, one per [`Phase`], for every
//! directory of two suites:
//!
//! - [`Suite::Simulation`]: every directory directly under `kcl-lib/tests/`
//!   that contains an `input.kcl` file. Its tests are named
//!   `simulation_tests::<name>::parse`, `simulation_tests::<name>::unparse`, and
//!   `simulation_tests::<name>::kcl_test_execute`, where `<name>` is the
//!   directory name with every `-` replaced by `_`.
//! - [`Suite::Sample`]: every KCL sample under `public/kcl-samples/`. Its tests
//!   are named `simulation_tests::kcl_samples::parse_<name>`,
//!   `simulation_tests::kcl_samples::unparse_<name>`, and
//!   `simulation_tests::kcl_samples::kcl_test_execute_<name>`, where `<name>` is
//!   the result of [`sample_name_segment`].
//!
//! The harness runs with the kcl-lib package root as its working directory,
//! the same working directory as kcl-lib's own test binaries.
//!
//! Tests that do not run with the default behavior, because they are ignored
//! or do not apply to their directory, are declared once, in the
//! `sim_test_exceptions!` invocation below.

use std::collections::BTreeSet;
use std::path::Path;
use std::process::ExitCode;

use convert_case::Case;
use convert_case::Casing;
use kcl_lib::simulation_tests;
use kcl_lib::simulation_tests::kcl_samples;
use libtest_mimic::Arguments;
use libtest_mimic::Trial;

/// The groups of test directories that the harness registers tests for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Suite {
    /// The simulation tests: directories under `kcl-lib/tests/` that contain
    /// `input.kcl`.
    Simulation,
    /// The KCL samples: directories under `public/kcl-samples/`.
    Sample,
}

impl Suite {
    const ALL: [Self; 2] = [Self::Simulation, Self::Sample];

    /// Returns the names of the suite's test directories in sorted order.
    fn dirs(self) -> Vec<String> {
        match self {
            Self::Simulation => simulation_tests::test_dirs(),
            Self::Sample => kcl_samples::sample_dirs(),
        }
    }

    /// Returns the name of the test that runs `phase` for directory `dir`.
    fn test_name(self, dir: &str, phase: Phase) -> String {
        let suffix = phase.test_name_suffix();
        match self {
            Self::Simulation => format!("simulation_tests::{}::{suffix}", dir.replace('-', "_")),
            Self::Sample => format!("simulation_tests::kcl_samples::{suffix}_{}", sample_name_segment(dir)),
        }
    }

    /// Runs `phase` for directory `dir`. Panics if the test fails.
    fn run(self, dir: &str, phase: Phase) {
        match (self, phase) {
            (Self::Simulation, Phase::Parse) => simulation_tests::parse(dir),
            (Self::Simulation, Phase::Unparse) => runtime().block_on(simulation_tests::unparse(dir)),
            (Self::Simulation, Phase::Execute) => runtime().block_on(simulation_tests::execute(dir)),
            (Self::Sample, Phase::Parse) => kcl_samples::parse(dir),
            (Self::Sample, Phase::Unparse) => runtime().block_on(kcl_samples::unparse(dir)),
            (Self::Sample, Phase::Execute) => runtime().block_on(kcl_samples::execute(dir)),
        }
    }
}

/// The three tests that the harness registers for each test directory.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    /// Parses the entry-point file and compares the AST with its snapshot.
    Parse,
    /// Formats the KCL files and compares the results with their expected text.
    Unparse,
    /// Executes the program against the engine and compares the outputs with
    /// their snapshots.
    Execute,
}

impl Phase {
    const ALL: [Self; 3] = [Self::Parse, Self::Unparse, Self::Execute];

    /// Returns the part of the test name that identifies this phase.
    fn test_name_suffix(self) -> &'static str {
        match self {
            Self::Parse => "parse",
            Self::Unparse => "unparse",
            Self::Execute => "kcl_test_execute",
        }
    }
}

/// What the harness does with a test that `sim_test_exceptions!` names.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Behavior {
    /// Registers the test as ignored. It runs only when ignored tests are
    /// requested: `--ignored` or `--include-ignored` with `cargo test`,
    /// `--run-ignored` with `cargo nextest`.
    Ignore,
    /// Registers no test, because the phase does not apply to the directory.
    Skip,
}

/// One phase of one test directory that does not run with the default
/// behavior. The other phases of the directory run normally.
struct Exception {
    /// The suite that the directory belongs to.
    suite: Suite,
    /// The directory name, as [`Suite::dirs`] returns it.
    dir: &'static str,
    /// The phase that the exception applies to.
    phase: Phase,
    /// What the harness does with the test.
    behavior: Behavior,
    /// Why the test does not run with the default behavior. Printed when an
    /// ignored test is run explicitly.
    reason: &'static str,
}

/// Declares the tests that do not run with the default behavior.
///
/// Each entry has the form
/// `#[<behavior> = "<reason>"] <Suite> "<directory>" => <Phase>`, where
/// `<behavior>` is `ignore` or `skip` (see [`Behavior`]), and `<Suite>` and
/// `<Phase>` are variant names of [`Suite`] and [`Phase`]. The harness panics at
/// startup if an entry names a directory that is not in its suite, or if two
/// entries name the same suite, directory, and phase.
macro_rules! sim_test_exceptions {
    ($( #[$behavior:ident = $reason:literal] $suite:ident $dir:literal => $phase:ident ),* $(,)?) => {
        const EXCEPTIONS: &[Exception] = &[$(
            Exception {
                suite: Suite::$suite,
                dir: $dir,
                phase: Phase::$phase,
                behavior: sim_test_exceptions!(@behavior $behavior),
                reason: $reason,
            }
        ),*];
    };
    (@behavior ignore) => { Behavior::Ignore };
    (@behavior skip) => { Behavior::Skip };
    (@behavior $other:ident) => {
        compile_error!(concat!(
            "unknown sim_test_exceptions! behavior `",
            stringify!($other),
            "`; expected `ignore` or `skip`"
        ))
    };
}

sim_test_exceptions! {
    // The test checks the error reported for importing a file that does not
    // parse, so `parse-failure.kcl` must stay unparsable and cannot be
    // formatted.
    #[skip = "parse-failure.kcl is intentionally invalid KCL"]
    Simulation "import_file_parse_error" => Unparse,

    // The engine's EntityClone does not yet carry fillets/chamfers over to the
    // cloned body, even though the cut commands are sent before the clone
    // (verified 2026-07 after KittyCAD/engine#3380: execution succeeds, but the
    // clone renders without fillets, and its KCL-side surfaces, edge cuts, and
    // cap ids are empty). Ignored so that an engine deploy that fixes it does not
    // break CI. When enabling, regenerate the snapshots, and expect the clone
    // bookkeeping in `fix_tags_and_references` to need to carry over edge cuts
    // and fillet/chamfer surfaces.
    #[ignore = "engine EntityClone does not carry fillets/chamfers to the clone yet"]
    Simulation "clone_w_fillets" => Execute,

    // The current engine times out on the walkie-talkie's exact 143-tool
    // speaker grille. Ignored, but available to run explicitly, while
    // KittyCAD/engine#4948 is in progress, so that the other sample tests in CI
    // do not fail intermittently.
    #[ignore = "blocked by https://github.com/KittyCAD/engine/issues/4948"]
    Sample "walkie-talkie" => Execute,
}

fn main() -> ExitCode {
    // The runner reads test inputs and writes outputs through paths relative to
    // the kcl-lib package root. Cargo and nextest start this binary in the root
    // of its own package, kcl-lib-sim-tests, so change to the kcl-lib root first.
    let kcl_lib_root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../kcl-lib");
    std::env::set_current_dir(&kcl_lib_root).unwrap_or_else(|e| {
        panic!(
            "Failed to change to the kcl-lib directory {}: {e}",
            kcl_lib_root.display()
        )
    });
    // kcl-lib cannot depend on the unpublished `glb-render` crate, so the
    // harness provides the CPU renderer that local-render tests use.
    kcl_lib::test_server::set_glb_renderer(glb_render::render);
    let args = Arguments::from_args();
    let suites = Suite::ALL.map(|suite| (suite, suite.dirs()));
    check_exceptions(&suites);
    let trials = trials(&suites);
    libtest_mimic::run(&args, trials).exit_code()
}

/// Builds the trials of every directory in `suites`, which pairs each suite with
/// its directories: one trial per phase, except the phases that
/// `sim_test_exceptions!` skips.
fn trials(suites: &[(Suite, Vec<String>)]) -> Vec<Trial> {
    let mut names = BTreeSet::new();
    let mut trials = Vec::new();
    for (suite, dirs) in suites {
        let suite = *suite;
        for dir in dirs {
            for phase in Phase::ALL {
                let name = suite.test_name(dir, phase);
                assert!(
                    names.insert(name.clone()),
                    "Two test directories produce the test name `{name}`; rename one of them"
                );
                let exception = EXCEPTIONS
                    .iter()
                    .find(|exception| exception.suite == suite && exception.dir == dir && exception.phase == phase);
                let ignore_reason = match exception {
                    Some(Exception {
                        behavior: Behavior::Skip,
                        ..
                    }) => continue,
                    Some(Exception {
                        behavior: Behavior::Ignore,
                        reason,
                        ..
                    }) => Some(*reason),
                    None => None,
                };
                let dir = dir.clone();
                let trial = Trial::test(name, move || {
                    if let Some(reason) = ignore_reason {
                        eprintln!("Running a test that is ignored by default: {reason}");
                    }
                    suite.run(&dir, phase);
                    Ok(())
                });
                trials.push(trial.with_ignored_flag(ignore_reason.is_some()));
            }
        }
    }
    trials
}

/// Panics if an exception names a directory that is not in its suite's
/// directories in `suites`, or if two exceptions name the same suite,
/// directory, and phase.
fn check_exceptions(suites: &[(Suite, Vec<String>)]) {
    for (index, exception) in EXCEPTIONS.iter().enumerate() {
        let dirs = suites
            .iter()
            .find_map(|(suite, dirs)| (*suite == exception.suite).then_some(dirs))
            .expect("every suite is listed");
        assert!(
            dirs.iter().any(|dir| dir == exception.dir),
            "sim_test_exceptions! names {:?} \"{}\", which is not a directory of that suite",
            exception.suite,
            exception.dir
        );
        assert!(
            !EXCEPTIONS[..index]
                .iter()
                .any(|earlier| earlier.suite == exception.suite
                    && earlier.dir == exception.dir
                    && earlier.phase == exception.phase),
            "sim_test_exceptions! names {:?} \"{}\" => {:?} more than once",
            exception.suite,
            exception.dir,
            exception.phase
        );
    }
}

/// Returns the part of a sample's test names that identifies the sample
/// directory `dir`. Every character other than an ASCII letter, an ASCII digit,
/// or `_` becomes `_`, leading `_` characters are removed, and the result is
/// converted to snake case, which also separates letters from digits:
/// `m4-insert` becomes `m_4_insert`. The rule keeps the test names that the
/// samples had before this harness registered them.
fn sample_name_segment(dir: &str) -> String {
    dir.replace(|c: char| !c.is_ascii_alphanumeric() && c != '_', "_")
        .trim_start_matches('_')
        .to_case(Case::Snake)
}

/// Builds the same runtime that `#[tokio::test(flavor = "multi_thread")]` builds
/// for each test.
fn runtime() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("Failed to build the Tokio runtime")
}
