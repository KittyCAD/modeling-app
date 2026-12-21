//! Runtime values and constructors for KCL assemblies.

use serde::Serialize;

use crate::SourceRange;
use crate::errors::KclError;
use crate::execution::ExecState;
use crate::execution::KclValue;
use crate::execution::Metadata;
use crate::execution::types::RuntimeType;
use crate::std::Args;
use crate::std::fillet::EdgeReference;

/// The geometry that determines an anchor's orientation.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AnchorOrientationSource {
    /// Use the edge direction at the point closest to the anchor location.
    EdgeDirection { edge: EdgeReference },
}

/// An orientation retains its source because the direction depends on the anchor location.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AnchorOrientation {
    source: AnchorOrientationSource,
    #[serde(skip)]
    meta: Vec<Metadata>,
}

impl AnchorOrientation {
    pub fn edge_direction(edge: EdgeReference, source_range: SourceRange) -> Self {
        Self {
            source: AnchorOrientationSource::EdgeDirection { edge },
            meta: vec![source_range.into()],
        }
    }

    pub fn source(&self) -> &AnchorOrientationSource {
        &self.source
    }

    pub fn meta(&self) -> &[Metadata] {
        &self.meta
    }
}

pub(crate) async fn edge_direction(exec_state: &mut ExecState, args: Args) -> Result<KclValue, KclError> {
    let edge = args.get_unlabeled_kw_arg("edge", &RuntimeType::edge(), exec_state)?;
    let value = AnchorOrientation::edge_direction(edge, args.source_range);
    Ok(KclValue::AnchorOrientation { value: Box::new(value) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::execution::TagIdentifier;

    #[tokio::test(flavor = "multi_thread")]
    async fn edge_direction_preserves_the_input_through_a_typed_function() {
        let code = r#"@settings(kclVersion = "4.0-preview")
fn acceptOrientation(@value: assembly::AnchorOrientation): assembly::AnchorOrientation {
  return value
}
profile = sketch(on = XY) {
  rim = circle(center = [0mm, 0mm], start = [10mm, 0mm])
}
base = region(segments = [profile.rim])
rimTag = base.tags.rim
fromTag = acceptOrientation(assembly::edgeDirection(rimTag))
disk = extrude(base, length = 3mm)
rimId = edgeId(disk, closestTo = [10mm, 0mm, 3mm])
fromId = acceptOrientation(assembly::edgeDirection(rimId))
"#;
        let outcome = crate::test_server::execute_with_exec_outcome(code, None)
            .await
            .unwrap_or_else(|error| panic!("{error}"));
        let memory = &outcome.test_program_memory;
        let KclValue::TagIdentifier(tag) = &memory["rimTag"] else {
            panic!("Expected a tagged edge");
        };
        let KclValue::Uuid { value: id, .. } = &memory["rimId"] else {
            panic!("Expected an edge ID");
        };
        for (name, edge) in [
            ("fromTag", EdgeReference::Tag(tag.clone())),
            ("fromId", EdgeReference::Uuid(*id)),
        ] {
            let KclValue::AnchorOrientation { value } = &memory[name] else {
                panic!("Expected {name} to be an anchor orientation");
            };
            assert_eq!(value.source(), &AnchorOrientationSource::EdgeDirection { edge });
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn edge_direction_requires_an_edge() {
        for (call, expected) in [
            ("assembly::edgeDirection()", "expects an unlabeled first parameter"),
            (r#"assembly::edgeDirection("rim")"#, "requires a value with type `Edge`"),
        ] {
            let code = format!("@settings(kclVersion = \"4.0-preview\")\nresult = {call}");
            let error = crate::test_server::execute(&code, None).await.unwrap_err();
            let message = error.as_kcl_error().unwrap_or_else(|| panic!("{error}")).message();
            assert!(message.contains(expected), "{call}\n{message}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn rejects_a_record_as_an_anchor_orientation() {
        let code = r#"@settings(kclVersion = "4.0-preview")
fn acceptOrientation(@value: assembly::AnchorOrientation) {
  return value
}
result = acceptOrientation({ kind = "edgeDirection", edge = "rim" })
"#;
        let error = crate::test_server::execute(code, None).await.unwrap_err();
        let message = error.as_kcl_error().unwrap_or_else(|| panic!("{error}")).message();
        assert!(
            message.contains("requires a value with type `assembly::AnchorOrientation`, but found an object"),
            "{message}"
        );
    }

    #[test]
    fn edge_direction_retains_the_edge_and_call_site() {
        let call_site = SourceRange::from([30, 50, 0]);
        let edges = [
            EdgeReference::Uuid(uuid::Uuid::from_u128(1)),
            EdgeReference::Tag(Box::new(TagIdentifier {
                value: "rim".to_owned(),
                info: Vec::new(),
                meta: vec![SourceRange::from([5, 9, 0]).into()],
            })),
        ];

        for edge in edges {
            let orientation = AnchorOrientation::edge_direction(edge.clone(), call_site);
            assert_eq!(orientation.source(), &AnchorOrientationSource::EdgeDirection { edge });
            assert_eq!(orientation.meta(), &[Metadata::from(call_site)]);
        }
    }
}
