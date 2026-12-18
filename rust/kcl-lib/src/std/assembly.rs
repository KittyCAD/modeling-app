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

#[cfg(test)]
mod tests;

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
