//! Rust determines which operations appear, their order and how they are grouped.
//! React controls presentation and expansion.

use kcl_api::Group;
use kcl_api::Operation;
use serde::Serialize;

use crate::ModuleId;

/// An ordered index over one execution's `execution::OperationsByModule`.
/// The reader keeps the original history alongside the tree, in its original order.
/// Only individual rows cross the language boundary.
#[derive(Debug, Default)]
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
    visible_rows(module_id, operations).map(|(operation, _)| operation)
}

/// Keep the matching end of each complete sketch so its rows can be read by
/// position, even when multiple executions have identical source ranges.
fn visible_rows(
    module_id: ModuleId,
    operations: &[Operation],
) -> impl Iterator<Item = (OperationRef, Option<usize>)> + '_ {
    let mut history = operations.iter().enumerate();
    std::iter::from_fn(move || {
        loop {
            let (index, operation) = history.next()?;
            let row = OperationRef { module_id, index };
            match operation {
                Operation::GroupBegin { group, .. } => {
                    let mut depth = 1usize;
                    let end = history.find_map(|(i, op)| {
                        match op {
                            Operation::GroupBegin { .. } => depth += 1,
                            Operation::GroupEnd => depth -= 1,
                            _ => {}
                        }
                        (depth == 0).then_some(i)
                    });
                    match group {
                        Group::SketchBlock { .. } => return Some((row, end)),
                        // A missing end can mean execution failed inside the call. Keep that row.
                        Group::FunctionCall { .. } if end == Some(index + 1) => continue,
                        Group::FunctionCall { .. } => {}
                    }
                }
                Operation::GroupEnd => continue,
                Operation::StdLibCall { name, .. } if name == "hide" => continue,
                _ => {}
            }
            return Some((row, None));
        }
    })
}

impl FeatureTree {
    /// Build one module's rows, leaving module instances as ordinary operations.
    pub fn for_module(module_id: ModuleId, operations: &[Operation]) -> Self {
        const MIN_VARIABLE_GROUP: usize = 5;
        let mut tree = Self::default();
        let mut rows = visible_rows(module_id, operations).peekable();
        let is_variable = |row: OperationRef| matches!(operations[row.index], Operation::VariableDeclaration { .. });
        while let Some((operation, sketch_end)) = rows.next() {
            let kind = if is_variable(operation) {
                // Write leaves directly into the arena. Only allocate a child list for a full group.
                let start = tree.nodes.len();
                tree.push(FeatureTreeNodeType::Operation { operation });
                while let Some((operation, _)) = rows.next_if(|(row, _)| is_variable(*row)) {
                    tree.push(FeatureTreeNodeType::Operation { operation });
                }
                let ids = (start..tree.nodes.len()).map(FeatureTreeNodeId);
                if ids.len() < MIN_VARIABLE_GROUP {
                    tree.roots.extend(ids);
                    continue;
                }
                FeatureTreeNodeType::VariableGroup {
                    children: ids.collect(),
                }
            } else if let Some(end) = sketch_end.filter(|&end| end > operation.index + 1) {
                // Sketch contents are flat, including nested calls and their bodies.
                let children = (operation.index + 1..end)
                    .filter(|&index| !matches!(operations[index], Operation::GroupEnd))
                    .map(|index| {
                        tree.push(FeatureTreeNodeType::Operation {
                            operation: OperationRef { module_id, index },
                        })
                    })
                    .collect();
                FeatureTreeNodeType::SketchBlock {
                    begin: operation,
                    children,
                }
            } else {
                FeatureTreeNodeType::Operation { operation }
            };
            let id = tree.push(kind);
            tree.roots.push(id);
        }
        tree
    }

    fn push(&mut self, kind: FeatureTreeNodeType) -> FeatureTreeNodeId {
        let id = FeatureTreeNodeId(self.nodes.len());
        self.nodes.push(FeatureTreeNode { id, kind });
        id
    }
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

    fn variable() -> Operation {
        Operation::VariableDeclaration {
            name: "x".into(),
            value: kcl_api::OpKclValue::Bool { value: true },
            visibility: Default::default(),
            node_path: Default::default(),
            source_range: Default::default(),
        }
    }

    fn sketch() -> Operation {
        Operation::GroupBegin {
            group: Group::SketchBlock {
                sketch_id: kcl_api::ObjectId(1),
            },
            node_path: Default::default(),
            source_range: Default::default(),
        }
    }

    fn assert_leaves(tree: &FeatureTree, ids: &[FeatureTreeNodeId], module_id: ModuleId, indices: &[usize]) {
        assert_eq!(ids.len(), indices.len());
        for (&id, &index) in ids.iter().zip(indices) {
            let node = &tree.nodes[id.0];
            assert_eq!(node.id, id);
            let FeatureTreeNodeType::Operation { operation } = node.kind else {
                panic!("expected leaf, got {node:?}");
            };
            assert_eq!(operation, OperationRef { module_id, index });
        }
    }

    #[test]
    fn groups_five_or_more_visible_variables_including_the_final_run() {
        let mut operations = vec![variable(); 4];
        operations.extend([call("extrude"), variable(), call("hide")]);
        operations.extend(vec![variable(); 4]);
        operations.push(call("fillet"));
        operations.extend(vec![variable(); 6]);

        let module_id = ModuleId::from_usize(2);
        let tree = FeatureTree::for_module(module_id, &operations);
        assert_eq!(tree.roots.len(), 8);
        assert_leaves(&tree, &tree.roots[..5], module_id, &[0, 1, 2, 3, 4]);
        assert_leaves(&tree, &tree.roots[6..7], module_id, &[11]);
        for (root, indices) in [(5, &[5, 7, 8, 9, 10][..]), (7, &[12, 13, 14, 15, 16, 17][..])] {
            let FeatureTreeNodeType::VariableGroup { children } = &tree.nodes[tree.roots[root].0].kind else {
                panic!("expected variable group");
            };
            assert_leaves(&tree, children, module_id, indices);
        }
    }

    #[test]
    fn repeated_sketches_keep_their_own_flat_children() {
        let operations = [
            sketch(),
            function(),
            call("hide"),
            Operation::GroupEnd,
            variable(),
            Operation::GroupEnd,
            sketch(),
            call("line"),
            Operation::GroupEnd,
        ];
        let module_id = ModuleId::from_usize(3);
        let tree = FeatureTree::for_module(module_id, &operations);
        assert_eq!(tree.roots.len(), 2);
        for (root, index, indices) in [(0, 0, &[1, 2, 4][..]), (1, 6, &[7][..])] {
            let FeatureTreeNodeType::SketchBlock { begin, children } = &tree.nodes[tree.roots[root].0].kind else {
                panic!("expected sketch block");
            };
            assert_eq!(*begin, OperationRef { module_id, index });
            assert_leaves(&tree, children, module_id, indices);
        }
    }

    #[test]
    fn empty_and_unfinished_sketches_are_leaves() {
        let operations = [
            sketch(),
            Operation::GroupEnd,
            sketch(),
            function(),
            call("line"),
            Operation::GroupEnd,
        ];
        let module_id = ModuleId::default();
        let tree = FeatureTree::for_module(module_id, &operations);
        assert_leaves(&tree, &tree.roots, module_id, &[0, 2]);
        assert_eq!(tree.nodes.len(), 2);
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
