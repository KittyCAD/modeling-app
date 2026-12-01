//! Checks the public KCL APIs used by KittyCAD/cli against a modeling-app
//! checkout. Run this from a disposable CLI checkout because Cargo.toml and
//! Cargo.lock are updated in place.

use std::collections::HashSet;
use std::env;
use std::error::Error;
use std::fs;
use std::path::Path;
use std::path::PathBuf;
use std::process::Command;
use std::process::ExitCode;
use std::process::Stdio;

use toml_edit::DocumentMut;
use toml_edit::InlineTable;
use toml_edit::Item;
use toml_edit::Table;
use toml_edit::Value;

// Add each direct KittyCAD/cli dependency on a modeling-app KCL crate here.
// An omitted patch can leave Cargo using a registry copy for the CLI and a
// local path copy through kcl-lib, even when the versions match.
//
// Patch kcl-api and kcl-error for kittycad-modeling-cmds as well, so it shares
// the same KCL types as the local kcl-lib.
const PATCHED_CRATES: [&str; 4] = ["kcl-api", "kcl-error", "kcl-lib", "kcl-test-server"];
const CHECK_TARGET: &str = "host-tuple";

type Result<T> = std::result::Result<T, Box<dyn Error>>;

fn main() -> ExitCode {
    match run() {
        Ok(code) => code,
        Err(error) => {
            eprintln!("error: {error}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<ExitCode> {
    let mut args = env::args_os().skip(1);
    let workspace = match (args.next(), args.next()) {
        (Some(path), None) => PathBuf::from(path),
        _ => return Err("Usage (from a disposable KittyCAD/cli checkout): cli-compatibility <kcl-workspace>".into()),
    };
    let workspace = workspace
        .canonicalize()
        .map_err(|error| format!("Could not resolve KCL workspace {}: {error}", workspace.display()))?;

    let mut patches = Table::new();
    let mut versions = Vec::with_capacity(PATCHED_CRATES.len());
    for name in PATCHED_CRATES {
        let path = workspace.join(name);
        let manifest = read_toml(&path.join("Cargo.toml"))?;
        let version = manifest
            .get("package")
            .and_then(|package| package.get("version"))
            .and_then(Item::as_str)
            .ok_or_else(|| format!("Missing package version in {}", path.join("Cargo.toml").display()))?;
        versions.push((name, version.to_owned()));

        let path = path
            .to_str()
            .ok_or_else(|| format!("Invalid UTF-8 in {}", path.display()))?;
        let mut patch = InlineTable::new();
        patch.insert("path", Value::from(path));
        patches.insert(name, toml_edit::value(patch));
    }

    let manifest_path = Path::new("Cargo.toml");
    let mut manifest = read_toml(manifest_path)?;
    align_cli_pins(&mut manifest, &versions)?;
    fs::write(manifest_path, manifest.to_string())?;

    let mut config = DocumentMut::new();
    let mut patch = Table::new();
    patch.insert("crates-io", Item::Table(patches));
    config.insert("patch", Item::Table(patch));
    fs::create_dir_all(".cargo")?;
    let config_path = ".cargo/kcl-patch.toml";
    fs::write(config_path, config.to_string())?;

    // Cargo metadata includes every workspace member, even outside the default
    // members.
    let status = Command::new("cargo")
        .args([
            "check",
            "--workspace",
            "--all-targets",
            "--all-features",
            "--target",
            CHECK_TARGET,
            "--config",
            config_path,
        ])
        .status()?;
    if !status.success() {
        let code = status.code().and_then(|code| u8::try_from(code).ok());
        return Ok(code.map_or(ExitCode::FAILURE, ExitCode::from));
    }

    verify_resolved_crates(&workspace, &cargo_metadata(config_path)?)?;
    Ok(ExitCode::SUCCESS)
}

fn read_toml(path: &Path) -> Result<DocumentMut> {
    let contents = fs::read_to_string(path).map_err(|error| format!("Could not read {}: {error}", path.display()))?;
    contents
        .parse()
        .map_err(|error| format!("Could not parse {}: {error}", path.display()).into())
}

fn align_cli_pins(manifest: &mut DocumentMut, versions: &[(&str, String)]) -> Result<()> {
    // Cargo patches still have to satisfy the dependency's version requirement.
    // The CLI pins exact versions, so a local version bump needs a matching
    // pin.
    // https://doc.rust-lang.org/cargo/reference/overriding-dependencies.html#the-patch-section
    let dependencies = manifest
        .get_mut("dependencies")
        .and_then(Item::as_table_like_mut)
        .ok_or("Missing dependencies table in CLI Cargo.toml")?;
    for (name, version) in versions {
        let Some(dependency) = dependencies.get_mut(name) else {
            continue;
        };
        let pin = if dependency.is_str() {
            Some(dependency)
        } else {
            dependency.get_mut("version")
        };
        let pin = pin
            .and_then(Item::as_value_mut)
            .filter(|value| value.is_str())
            .ok_or_else(|| format!("Missing version pin for {name} in CLI Cargo.toml"))?;

        let new_pin = format!("={version}");
        if pin.as_str() != Some(&new_pin) {
            let mut value = Value::from(new_pin);
            *value.decor_mut() = pin.decor().clone();
            *pin = value;
        }
    }
    Ok(())
}

fn cargo_metadata(config_path: &str) -> Result<serde_json::Value> {
    // Inspect the resolution from cargo check using the same target, patch, and
    // features.
    let output = Command::new("cargo")
        .args([
            "metadata",
            "--format-version",
            "1",
            "--all-features",
            "--filter-platform",
            CHECK_TARGET,
            "--locked",
            "--config",
            config_path,
        ])
        .stderr(Stdio::inherit())
        .output()?;
    if !output.status.success() {
        return Err(format!("cargo metadata failed with {}", output.status).into());
    }
    Ok(serde_json::from_slice(&output.stdout)?)
}

fn verify_resolved_crates(workspace: &Path, metadata: &serde_json::Value) -> Result<()> {
    let packages = metadata
        .get("packages")
        .and_then(serde_json::Value::as_array)
        .ok_or("Missing packages in Cargo metadata")?;
    let nodes = metadata
        .get("resolve")
        .and_then(|resolve| resolve.get("nodes"))
        .and_then(serde_json::Value::as_array)
        .ok_or("Missing resolved packages in Cargo metadata")?;
    let resolved_ids: HashSet<_> = nodes
        .iter()
        .map(|node| {
            node.get("id")
                .and_then(serde_json::Value::as_str)
                .ok_or("Missing resolved package ID in Cargo metadata")
        })
        .collect::<std::result::Result<_, _>>()?;

    // Cargo can succeed with an unused patch if another path or a registry
    // supplies the crate. Check every copy in the target's resolved graph.
    let mut found_kcl_lib = false;
    for package in packages {
        let name = package
            .get("name")
            .and_then(serde_json::Value::as_str)
            .ok_or("Missing package name in Cargo metadata")?;
        if !name.starts_with("kcl-") {
            continue;
        }
        let id = package
            .get("id")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| format!("Missing package ID for {name} in Cargo metadata"))?;
        if !resolved_ids.contains(id) {
            continue;
        }
        let expected = workspace.join(name).join("Cargo.toml");
        let actual = package
            .get("manifest_path")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| format!("Missing manifest path for {name} in Cargo metadata"))?;
        let has_local_manifest = expected.is_file();
        if !has_local_manifest || Path::new(actual).canonicalize()? != expected.canonicalize()? {
            let mut message = format!("Cargo resolved {name} from {actual}, expected {}", expected.display());
            if has_local_manifest && !PATCHED_CRATES.contains(&name) {
                message.push_str("\nIf the CLI now depends on this crate directly, add it to PATCHED_CRATES.");
            }
            return Err(message.into());
        }
        found_kcl_lib |= name == "kcl-lib";
    }
    if !found_kcl_lib {
        return Err("Cargo did not resolve local kcl-lib".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requires_kcl_lib_in_target_resolution() -> Result<()> {
        let workspace = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        let mut metadata = serde_json::json!({
            "packages": [{
                "id": "kcl-lib",
                "name": "kcl-lib",
                "manifest_path": workspace.join("kcl-lib/Cargo.toml"),
            }],
            "resolve": { "nodes": [] },
        });

        let error = verify_resolved_crates(&workspace, &metadata).unwrap_err();
        assert_eq!(error.to_string(), "Cargo did not resolve local kcl-lib");

        metadata["resolve"]["nodes"] = serde_json::json!([{ "id": "kcl-lib" }]);
        verify_resolved_crates(&workspace, &metadata)
    }
}
