//! The KCL-sample tests.
//!
//! Every directory directly under `public/kcl-samples/` is a sample, with its
//! entry point in `main.kcl`; `screenshots/` and hidden directories are not
//! samples. The harness in the `kcl-lib-sim-tests` package lists the samples with
//! [`sample_dirs`] and runs [`parse`], [`unparse`], and [`execute`] for each of
//! them. The expected outputs live in `kcl-lib/tests/kcl_samples/<sample>/`,
//! except for formatting: [`unparse`] compares each formatted file with the
//! sample's own source file.
//!
//! The unit tests in this module regenerate the samples' `manifest.json` and
//! `README.md`. They run after the engine tests (see `.config/nextest.toml`).

use std::panic::AssertUnwindSafe;
use std::panic::catch_unwind;
use std::path::Path;
use std::path::PathBuf;

use super::Test;
use super::TestConfig;

#[cfg(test)]
mod manifest;

/// The entry-point file inside each sample directory.
const SAMPLE_ENTRY_POINT: &str = "main.kcl";
/// The directory under `public/kcl-samples/` that holds the samples' preview
/// images. It is not a sample.
const SCREENSHOTS_DIR: &str = "screenshots";

lazy_static::lazy_static! {
    /// The directory containing the KCL samples source.
    static ref INPUTS_DIR: PathBuf = Path::new("../../public/kcl-samples").to_path_buf();
    /// The directory containing the expected output.  We keep them isolated in
    /// their own directory, separate from other simulation tests, so that we
    /// know whether we've checked them all.
    static ref OUTPUTS_DIR: PathBuf = Path::new("tests/kcl_samples").to_path_buf();
}

/// Returns the names of all KCL samples in sorted order: every directory
/// directly under `public/kcl-samples/` except `screenshots/` and hidden
/// directories. A directory without `main.kcl` is included, so that its tests
/// fail instead of the directory being left out without notice.
pub fn sample_dirs() -> Vec<String> {
    let entries = std::fs::read_dir(INPUTS_DIR.as_path())
        .unwrap_or_else(|e| panic!("Failed to read the KCL-sample directory {}: {e}", INPUTS_DIR.display()));
    let mut names = entries
        .map(|entry| entry.unwrap_or_else(|e| panic!("Failed to read an entry of {}: {e}", INPUTS_DIR.display())))
        .filter(|entry| entry.path().is_dir())
        .map(|entry| {
            entry
                .file_name()
                .into_string()
                .unwrap_or_else(|name| panic!("KCL-sample directory name {name:?} is not valid UTF-8"))
        })
        .filter(|name| !name.starts_with('.') && name != SCREENSHOTS_DIR)
        .collect::<Vec<_>>();
    names.sort();
    names
}

/// Parses the `main.kcl` of the named sample and compares the AST with the
/// sample's `ast.snap`. Panics if they differ.
pub fn parse(sample_name: &str) {
    super::parse_test(&sample_test(sample_name));
}

/// Formats every KCL file of the named sample and compares each result with
/// the file itself. Panics if any of them differ. With `EXPECTORATE=overwrite`
/// it writes the formatted text back to the sample's files.
pub async fn unparse(sample_name: &str) {
    unparse_test(&sample_test(sample_name)).await;
}

/// This is different from the rest of the simulation tests because we want to write
/// back out to the original file.
async fn unparse_test(test: &Test) {
    let kcl_files = crate::unparser::walk_dir(&test.input_dir).await.unwrap();
    let futures = kcl_files
        .into_iter()
        .filter(|file| file.extension().is_some_and(|ext| ext == "kcl")) // We only care about kcl
        // files here.
        .map(|file| {
            tokio::spawn(async move {
                let contents = tokio::fs::read_to_string(&file).await.unwrap();
                eprintln!("{}", file.display());
                let program = crate::Program::parse_no_errs(&contents).unwrap();
                let recast = program.recast_with_options(&Default::default());

                catch_unwind(AssertUnwindSafe(|| {
                    expectorate::assert_contents(&file, &recast.to_string());
                }))
            })
        })
        .collect::<Vec<_>>();

    // Join all futures and await their completion.
    for future in futures {
        future.await.unwrap().unwrap();
    }
}

/// Executes the named sample against the engine and compares the outputs with
/// the sample's snapshots. Panics if any of them differ.
pub async fn execute(sample_name: &str) {
    super::execute_test(&sample_test(sample_name)).await;
}

#[test]
fn test_after_engine_ensure_kcl_samples_manifest_etc() {
    let tests = manifest::kcl_samples_inputs();
    let expected_outputs = manifest::kcl_samples_outputs();

    // Ensure that inputs aren't missing.
    let input_names = ahash::AHashSet::from_iter(tests.iter().map(|t| t.name.clone()));
    let missing = expected_outputs
        .into_iter()
        .filter(|name| !input_names.contains(name))
        .collect::<Vec<_>>();
    assert!(
        missing.is_empty(),
        "Expected input kcl-samples for the following. If these are no longer tests, delete the expected output directories for them in {}: {missing:?}",
        OUTPUTS_DIR.to_string_lossy()
    );

    // CPU regression renders must never replace shaded public previews.
    let public_screenshot_dir = INPUTS_DIR.join(SCREENSHOTS_DIR);
    for test in &tests {
        let preview = public_screenshot_dir.join(format!("{}.png", test.name));
        assert!(
            preview.is_file(),
            "Missing public preview; run `just generate-sample-preview {}`",
            test.name
        );
    }

    // Update the README.md with the new screenshots.
    let mut new_content = String::new();
    for test in tests {
        // Format:
        new_content.push_str(&format!(
            r#"#### [{}]({}/main.kcl) ([screenshot](screenshots/{}.png))
[![{}](screenshots/{}.png)]({}/main.kcl)
"#,
            test.name, test.name, test.name, test.name, test.name, test.name,
        ));
    }
    manifest::update_readme(&INPUTS_DIR, &new_content).unwrap();
}

#[test]
fn test_after_engine_generate_manifest() {
    // Generate the manifest.json
    manifest::generate_kcl_manifest(&INPUTS_DIR).unwrap();

    let manifest_path = INPUTS_DIR.join(manifest::MANIFEST_FILE);
    // Check that the JSON written was valid.
    let _manifest: Vec<manifest::KclMetadata> =
        serde_json::from_str(&std::fs::read_to_string(&manifest_path).unwrap()).unwrap();
}

#[test]
fn parse_sample_categories_preserves_commas_in_names() {
    assert_eq!(
        manifest::parse_sample_categories("Toys, Games, & Recreation; 3D Printable"),
        vec!["Toys, Games, & Recreation", "3D Printable"]
    );
}

/// Builds the test of the named sample. Panics if the sample directory has no
/// `main.kcl`.
fn sample_test(sample_name: &str) -> Test {
    let entry_point = INPUTS_DIR.join(sample_name).join(SAMPLE_ENTRY_POINT);
    assert!(
        entry_point.is_file(),
        "No {SAMPLE_ENTRY_POINT} found in {}",
        INPUTS_DIR.join(sample_name).display()
    );
    test(sample_name, entry_point)
}

fn test(test_name: &str, entry_point: std::path::PathBuf) -> Test {
    let parent = std::fs::canonicalize(entry_point.parent().unwrap()).unwrap();
    let inputs_dir = std::fs::canonicalize(INPUTS_DIR.as_path()).unwrap();
    let relative_path = parent.strip_prefix(inputs_dir).unwrap();
    let output_dir = std::fs::canonicalize(OUTPUTS_DIR.as_path()).unwrap();
    let test_config = TestConfig::from_file(&output_dir.join(test_name)).unwrap_or_default();
    let TestConfig {
        redact_uuids,
        test_graphics,
        kcl_versions,
    } = test_config;
    let mut relative_output_dir = output_dir.join(relative_path);
    if !kcl_versions.is_empty() {
        relative_output_dir = relative_output_dir.join("output");
    }

    // Ensure the output directory exists.
    if !relative_output_dir.exists() {
        std::fs::create_dir_all(&relative_output_dir).unwrap();
    }
    Test {
        redact_uuids,
        name: test_name.to_owned(),
        entry_point,
        input_dir: parent.to_path_buf(),
        output_dir: relative_output_dir,
        skip_assert_artifact_graph: false,
        snapshot_physical_properties: true,
        expected_deprecation_warnings: Some(0),
        kcl_versions,
        test_graphics_params: test_graphics,
    }
}
