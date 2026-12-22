//! Rust determines which operations appear, their order and how they are grouped.
//! React controls presentation and expansion.

use kcl_api::Group;
use kcl_api::Operation;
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

/// Top-level operations in one module, before grouping variables or expanding imports.
/// Keep offsets into the original history even when most of it is inside function calls.
pub fn visible_operations(module_id: ModuleId, operations: &[Operation]) -> impl Iterator<Item = OperationRef> + '_ {
    let mut depth = 0usize;
    operations.iter().enumerate().filter_map(move |(index, operation)| {
        let top_level = depth == 0;
        match operation {
            Operation::GroupBegin { group, .. } => {
                depth += 1;
                // A missing end can mean execution failed inside the call. Keep that row.
                if matches!(group, Group::FunctionCall { .. })
                    && matches!(operations.get(index + 1), Some(Operation::GroupEnd))
                {
                    return None;
                }
            }
            Operation::GroupEnd => {
                depth = depth.saturating_sub(1);
                return None;
            }
            Operation::StdLibCall { name, .. } if name == "hide" => return None,
            _ => {}
        }
        top_level.then_some(OperationRef { module_id, index })
    })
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

    fn function() -> Operation {
        Operation::GroupBegin {
            group: Group::FunctionCall {
                name: None,
                function_source_range: Default::default(),
                unlabeled_arg: None,
                labeled_args: Default::default(),
            },
            node_path: Default::default(),
            source_range: Default::default(),
        }
    }

    fn call(name: &str) -> Operation {
        Operation::StdLibCall {
            name: name.into(),
            unlabeled_arg: None,
            labeled_args: Default::default(),
            node_path: Default::default(),
            source_range: Default::default(),
            stdlib_entry_source_range: None,
            is_error: false,
        }
    }

    #[test]
    fn filtering_preserves_original_positions_across_nested_calls() {
        let operations = [
            function(),
            Operation::GroupEnd,
            call("hide"),
            function(),
            function(),
            call("extrude"),
            Operation::GroupEnd,
            call("fillet"),
            Operation::GroupEnd,
            call("extrude"),
        ];
        let module_id = ModuleId::default();
        let rows = visible_operations(module_id, &operations).collect::<Vec<_>>();
        assert_eq!(rows, [3, 9].map(|index| OperationRef { module_id, index }));
    }

    #[test]
    fn partial_execution_keeps_the_unfinished_call() {
        let operations = [call("extrude"), function()];
        let rows = visible_operations(ModuleId::default(), &operations);
        assert_eq!(rows.map(|row| row.index).collect::<Vec<_>>(), [0, 1]);
    }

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
