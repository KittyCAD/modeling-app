//! Rust determines which operations appear, their order and how they are grouped.
//! React controls presentation and expansion.

use serde::Serialize;

use crate::ModuleId;

/// An ordered index over one execution's `execution::OperationsByModule`.
/// The reader keeps the original history alongside the tree, in its original order.
/// Only individual rows cross the language boundary.
#[derive(Debug)]
pub struct FeatureTree {
    pub roots: Vec<FeatureTreeNodeId>,
    pub nodes: Vec<FeatureTreeNode>,
}

/// Index in this tree's `nodes`. Repeated executions of the same source range
/// have distinct row IDs. IDs are not stable across trees.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FeatureTreeNodeId(pub usize);

/// A position in `operations.map[&module_id][index]` before filtering or grouping.
/// For a module instance, `module_id` identifies the containing operation list,
/// not the module being instantiated.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OperationRef {
    pub module_id: ModuleId,
    pub index: usize,
}

/// One row. Child IDs and operation locations stay in Rust for on-demand lookup.
#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FeatureTreeNode {
    pub id: FeatureTreeNodeId,
    #[serde(flatten)]
    pub kind: FeatureTreeNodeType,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub enum FeatureTreeNodeType {
    Operation {
        #[serde(skip)]
        operation: OperationRef,
    },
    /// Synthetic group with no operation of its own.
    VariableGroup {
        #[serde(rename = "childCount", serialize_with = "child_count")]
        #[ts(type = "number")]
        children: Vec<FeatureTreeNodeId>,
    },
    SketchBlock {
        #[serde(skip)]
        begin: OperationRef,
        #[serde(rename = "childCount", serialize_with = "child_count")]
        #[ts(type = "number")]
        children: Vec<FeatureTreeNodeId>,
    },
    /// The occurrence that owns the module's children, even if empty.
    ModuleInstance {
        #[serde(skip)]
        operation: OperationRef,
        #[serde(rename = "childCount", serialize_with = "child_count")]
        #[ts(type = "number")]
        children: Vec<FeatureTreeNodeId>,
    },
    /// A leaf referring to a module already expanded elsewhere in the tree.
    ModuleReference {
        #[serde(skip)]
        operation: OperationRef,
    },
}

fn child_count<S: serde::Serializer>(children: &[FeatureTreeNodeId], serializer: S) -> Result<S::Ok, S::Error> {
    children.len().serialize(serializer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn branch_serializes_without_operation_location_or_child_ids() {
        let row = FeatureTreeNode {
            id: FeatureTreeNodeId(0),
            kind: FeatureTreeNodeType::SketchBlock {
                begin: OperationRef {
                    module_id: ModuleId::default(),
                    index: 42,
                },
                children: vec![FeatureTreeNodeId(1), FeatureTreeNodeId(2)],
            },
        };

        assert_eq!(
            serde_json::to_value(row).unwrap(),
            serde_json::json!({ "id": 0, "type": "SketchBlock", "childCount": 2 })
        );
    }
}
