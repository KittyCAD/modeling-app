//! Experimental names for results selected by surviving face provenance.

use super::Args;
use crate::errors::{KclError, KclErrorDetails};
use crate::execution::topology_sources::{BodyRevision, ExtrusionFaceSource};
use crate::execution::types::RuntimeType;
use crate::execution::{ExecState, KclValue, Solid};

fn error(args: &Args, message: impl Into<String>) -> KclError {
    KclError::new_semantic(KclErrorDetails::new(message.into(), vec![args.source_range]))
}

pub(super) async fn resolve_output_anchors(
    exec: &mut ExecState,
    args: &Args,
    inputs: &[Solid],
    names: &KclValue,
) -> Result<Vec<(String, ExtrusionFaceSource)>, KclError> {
    let Some(fields) = names.as_object() else {
        return Err(error(args, "Expected an object mapping output names to face tags."));
    };
    let mut result = Vec::with_capacity(fields.len());
    for (name, value) in fields {
        let KclValue::TagIdentifier(tag) = value else {
            return Err(error(args, format!("Expected a face tag for output `{name}`.")));
        };
        let face = args.get_adjacent_face_to_tag(exec, tag, false).await?;
        let mut sources = inputs
            .iter()
            .filter_map(|input| exec.body_face_sources(input))
            .flat_map(|lineage| lineage.sources(face));
        let source = match (sources.next(), sources.next()) {
            (Some(source), None) => *source,
            _ => {
                return Err(error(
                    args,
                    format!("Output `{name}` needs a face tag with one known input source."),
                ));
            }
        };
        result.push((name.clone(), source));
    }
    Ok(result)
}

pub(super) fn name_outputs(
    exec: &mut ExecState,
    args: &Args,
    outputs: &[Solid],
    names: Vec<(String, ExtrusionFaceSource)>,
) -> Result<(), KclError> {
    if names.is_empty() {
        return Ok(());
    }
    let Some(lineages) = outputs
        .iter()
        .map(|output| exec.body_face_sources(output).map(|source| (output, source)))
        .collect::<Option<Vec<_>>>()
    else {
        return Err(error(args, "Output names require face history for every result body."));
    };

    let bindings = names
        .into_iter()
        .map(|(name, source)| {
            let mut matches = lineages
                .iter()
                .filter(|(_, lineage)| lineage.faces(source).is_some_and(|faces| !faces.is_empty()));
            match (matches.next(), matches.next()) {
                (Some((output, _)), None) => Ok((*output, name)),
                _ => Err(error(
                    args,
                    format!("The face tag for output `{name}` must identify one result body."),
                )),
            }
        })
        .collect::<Result<Vec<_>, _>>()?;
    for (output, name) in bindings {
        exec.record_output_name(output, name);
    }
    Ok(())
}

pub(super) fn body_of(exec: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let bodies: Vec<Solid> = args.get_unlabeled_kw_arg("bodies", &RuntimeType::solids(), exec)?;
    let name: String = args.get_kw_arg("name", &RuntimeType::string(), exec)?;

    let mut matches = bodies.into_iter().filter(|body| exec.has_output_name(body, &name));
    let selected = matches
        .next()
        .ok_or_else(|| error(&args, format!("No body named `{name}` in these results.")))?;
    let selected_revision = BodyRevision::from(&selected);
    if matches.any(|other| BodyRevision::from(&other) != selected_revision) {
        return Err(error(
            &args,
            format!("More than one body is named `{name}` in these results."),
        ));
    }
    Ok(KclValue::Solid {
        value: Box::new(selected),
    })
}
