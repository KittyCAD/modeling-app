//! Rust determines which operations appear, their order and how they are grouped.
//! React controls presentation and expansion.

use std::cell::OnceCell;
use std::collections::BTreeMap;
use std::collections::HashMap;
use std::collections::HashSet;

use kcl_api::ArtifactId;
use kcl_api::Group;
use kcl_api::NodePath;
use kcl_api::ObjectId;
use kcl_api::OpKclValue;
use kcl_api::Operation;
use serde::Serialize;

use crate::ModuleId;
use crate::SourceRange;
pub use crate::execution::OperationsByModule;

const MIN_VARIABLE_GROUP: usize = 5;

/// A slice of a parameter group between visible function definitions.
#[derive(Serialize)]
pub struct ParameterRun {
    start: usize,
    offset: usize,
    count: usize,
    grouped: bool,
}

/// Match Object.values on numeric module keys, preserving each module's operation order.
fn operations_in_module_order(history: &OperationsByModule) -> impl Iterator<Item = (OperationRef, &Operation)> {
    let mut modules: Vec<_> = history.map.iter().collect();
    modules.sort_unstable_by_key(|&(&id, _)| id);
    modules.into_iter().flat_map(|(&module_id, operations)| {
        operations
            .iter()
            .enumerate()
            .map(move |(index, operation)| (OperationRef { module_id, index }, operation))
    })
}

/// Index hides immediately and build the remaining indexes on demand.
pub struct FeatureTreeReader {
    history: OperationsByModule,
    numeric_declarations: OnceCell<Vec<OperationRef>>,
    tree: OnceCell<FeatureTree>,
    hides: HashMap<ArtifactId, OperationRef>,
    source_ranges: OnceCell<OperationRangeIndex>,
}

impl FeatureTreeReader {
    pub fn new(history: OperationsByModule) -> Self {
        // Index the finalized history once: remote execution and cache replay
        // can supply operations without going through push_op.
        let mut hides = HashMap::new();
        for (position, operation) in operations_in_module_order(&history) {
            crate::execution::visit_hide_ids(operation, |id| {
                hides.entry(id).or_insert(position);
            });
        }
        Self {
            history,
            numeric_declarations: OnceCell::new(),
            tree: OnceCell::new(),
            hides,
            source_ranges: OnceCell::new(),
        }
    }

    /// Count all recorded operations across modules before filtering or grouping.
    pub fn operation_count(&self) -> usize {
        self.history.count()
    }

    #[cfg(feature = "integration-test-history")]
    pub fn raw_history_for_tests(&self) -> &OperationsByModule {
        &self.history
    }

    pub fn numeric_variables(&self) -> Vec<NumericVariable<'_>> {
        self.numeric_declarations
            .get_or_init(|| {
                operations_in_module_order(&self.history)
                    .filter_map(|(position, operation)| match operation {
                        Operation::VariableDeclaration {
                            value: OpKclValue::Number { .. },
                            ..
                        } => Some(position),
                        _ => None,
                    })
                    .collect()
            })
            .iter()
            .filter_map(|position| match position.resolve(&self.history)? {
                Operation::VariableDeclaration { name, node_path, .. } => Some(NumericVariable { name, node_path }),
                _ => None,
            })
            .collect()
    }

    fn tree(&self) -> &FeatureTree {
        self.tree
            .get_or_init(|| FeatureTree::build(&self.history, ModuleId::default()))
    }

    fn rows(&self, ids: &[FeatureTreeNodeId]) -> Vec<FeatureTreeRow<'_>> {
        let tree = self.tree();
        ids.iter().filter_map(|&id| tree.row(&self.history, id)).collect()
    }

    pub fn roots(&self) -> Vec<FeatureTreeRow<'_>> {
        self.rows(&self.tree().roots)
    }

    pub fn children(&self, id: FeatureTreeNodeId) -> Vec<FeatureTreeRow<'_>> {
        self.child_rows(id, 0, None)
    }

    pub fn child_rows(&self, id: FeatureTreeNodeId, offset: usize, count: Option<usize>) -> Vec<FeatureTreeRow<'_>> {
        match self.tree().nodes.get(id.0).map(|node| &node.kind) {
            Some(
                FeatureTreeNodeType::VariableGroup { children }
                | FeatureTreeNodeType::ModuleInstance { children, .. }
                | FeatureTreeNodeType::SketchBlock { children, .. },
            ) => {
                let children = children.get(offset..).unwrap_or_default();
                self.rows(&children[..count.unwrap_or(children.len()).min(children.len())])
            }
            _ => Vec::new(),
        }
    }

    /// Only return boundaries. The caller fetches values for expanded runs or standalone rows.
    pub fn parameter_runs(&self, id: FeatureTreeNodeId, definitions: &[u32]) -> Vec<ParameterRun> {
        let Some(FeatureTreeNodeType::VariableGroup { children }) = self.tree().nodes.get(id.0).map(|node| &node.kind)
        else {
            return Vec::new();
        };
        let mut runs: Vec<ParameterRun> = Vec::new();
        let mut definitions = definitions.iter().peekable();
        for (offset, &child) in children.iter().enumerate() {
            let Some(Operation::VariableDeclaration { source_range, .. }) = self.operation(child) else {
                continue;
            };
            let start = source_range.start();
            let mut split = false;
            while definitions.next_if(|&&position| (position as usize) < start).is_some() {
                split = true;
            }
            if !split && let Some(run) = runs.last_mut() {
                run.count += 1;
                run.grouped = run.count >= MIN_VARIABLE_GROUP;
            } else {
                runs.push(ParameterRun {
                    start,
                    offset,
                    count: 1,
                    grouped: false,
                });
            }
        }
        runs
    }

    pub fn operation(&self, id: FeatureTreeNodeId) -> Option<&Operation> {
        self.tree().nodes.get(id.0)?.operation(&self.history)
    }

    /// First operation in raw history whose source or stdlib entry range contains `range`.
    /// The range's module need not be the module that recorded the operation.
    pub fn operation_for_source_range(&self, range: SourceRange) -> Option<&Operation> {
        self.source_ranges
            .get_or_init(|| OperationRangeIndex::build(&self.history))
            .find(range)?
            .resolve(&self.history)
    }

    pub fn is_hidden(&self, id: ArtifactId) -> bool {
        self.hides.contains_key(&id)
    }

    /// First matching call in raw history, including hidden groups and imports.
    pub fn hide_operation(&self, id: ArtifactId) -> Option<&Operation> {
        self.hides.get(&id)?.resolve(&self.history)
    }
}

#[derive(Default)]
struct OperationRangeIndex {
    by_module: BTreeMap<ModuleId, Vec<OperationRange>>,
}

impl OperationRangeIndex {
    fn build(history: &OperationsByModule) -> Self {
        let mut result = Self::default();
        for (&module_id, operations) in &history.map {
            for (index, operation) in operations.iter().enumerate() {
                let position = OperationRef { module_id, index };
                let (source, entry) = match operation {
                    Operation::StdLibCall {
                        source_range,
                        stdlib_entry_source_range,
                        ..
                    } => (*source_range, *stdlib_entry_source_range),
                    Operation::VariableDeclaration { source_range, .. }
                    | Operation::GroupBegin { source_range, .. }
                    | Operation::ModuleInstance { source_range, .. } => (*source_range, None),
                    Operation::GroupEnd => continue,
                };
                for range in std::iter::once(source).chain(entry) {
                    result
                        .by_module
                        .entry(range.module_id())
                        .or_default()
                        .push(OperationRange {
                            start: range.start(),
                            end: range.end(),
                            position,
                            max_end: range.end(),
                        });
                }
            }
        }
        for ranges in result.by_module.values_mut() {
            // Identical ranges (e.g. repeated calls) can only return the earliest operation.
            ranges
                .sort_unstable_by_key(|entry| (entry.start, entry.end, entry.position.module_id, entry.position.index));
            ranges.dedup_by_key(|entry| (entry.start, entry.end));
            OperationRange::index_max_end(ranges);
        }
        result
    }

    fn find(&self, range: SourceRange) -> Option<OperationRef> {
        OperationRange::find(self.by_module.get(&range.module_id())?, range.start(), range.end())
    }
}

/// A module's entries are a balanced interval tree stored in start order:
/// each slice's midpoint stores the maximum end in that subtree.
struct OperationRange {
    start: usize,
    end: usize,
    position: OperationRef,
    max_end: usize,
}

impl OperationRange {
    fn index_max_end(ranges: &mut [Self]) -> usize {
        let (left, rest) = ranges.split_at_mut(ranges.len() / 2);
        let Some((entry, right)) = rest.split_first_mut() else {
            return 0;
        };
        entry.max_end = entry.end.max(Self::index_max_end(left)).max(Self::index_max_end(right));
        entry.max_end
    }

    fn find(ranges: &[Self], start: usize, end: usize) -> Option<OperationRef> {
        let (left, rest) = ranges.split_at(ranges.len() / 2);
        let (entry, right) = rest.split_first()?;
        if entry.max_end < end {
            return None;
        }
        let left_match = Self::find(left, start, end);
        if entry.start > start {
            return left_match;
        }
        // Pick the earliest operation in JS history order, not the earliest range.
        left_match
            .into_iter()
            .chain((entry.end >= end).then_some(entry.position))
            .chain(Self::find(right, start, end))
            .min_by_key(|position| (position.module_id, position.index))
    }
}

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

impl OperationRef {
    fn resolve<'a>(&self, history: &'a OperationsByModule) -> Option<&'a Operation> {
        history.get(&self.module_id)?.get(self.index)
    }
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NumericVariable<'a> {
    pub name: &'a str,
    pub node_path: &'a NodePath,
}

/// Top-level operations in one module, before grouping variables or expanding imports.
/// Keep offsets into the original history even when most of it is inside function calls.
pub fn visible_operations(module_id: ModuleId, operations: &[Operation]) -> impl Iterator<Item = OperationRef> + '_ {
    visible_rows(module_id, operations.iter()).map(|(operation, _)| operation)
}

/// Keep the matching end of each complete sketch so its rows can be read by
/// position, even when multiple executions have identical source ranges.
fn visible_rows<'a>(
    module_id: ModuleId,
    operations: impl Iterator<Item = &'a Operation>,
) -> impl Iterator<Item = (OperationRef, Option<usize>)> {
    let mut history = operations.enumerate();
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
    /// Project one row against the history used to build this tree.
    pub fn row<'a>(&'a self, history: &'a OperationsByModule, id: FeatureTreeNodeId) -> Option<FeatureTreeRow<'a>> {
        let node = self.nodes.get(id.0)?;
        let metadata = match node.kind {
            FeatureTreeNodeType::VariableGroup { .. } => None,
            _ => Some(FeatureTreeMetadata::from_operation(node.operation(history)?)?),
        };
        Some(FeatureTreeRow { node, metadata })
    }

    /// Expand visible imports depth first, then recover imports hidden by grouping
    /// or recorded in modules that weren't reachable from the selected root.
    pub fn build(history: &OperationsByModule, root: ModuleId) -> Self {
        let mut builder = Builder::default();
        builder.tree.roots = builder.expand(history, root, None);

        for (operation, op) in operations_in_module_order(history) {
            let Operation::ModuleInstance {
                module_id: target,
                source_range,
                ..
            } = op
            else {
                continue;
            };
            if builder.expanded.contains(target) || !builder.displayed.insert((*target, *source_range)) {
                continue;
            }
            // Like the selected root, a recovered root does not itself claim its target.
            let children = builder.expand(history, *target, Some(source_range.module_id()));
            let id = builder
                .tree
                .push(FeatureTreeNodeType::ModuleInstance { operation, children });
            builder.tree.roots.push(id);
        }
        builder.tree
    }

    /// Build one module's rows, leaving module instances as ordinary operations.
    pub fn for_module(module_id: ModuleId, operations: &[Operation]) -> Self {
        let mut builder = Builder::default();
        builder.tree.roots = builder.append_module(module_id, operations.iter(), |index| &operations[index]);
        builder.tree
    }

    fn push(&mut self, kind: FeatureTreeNodeType) -> FeatureTreeNodeId {
        let id = FeatureTreeNodeId(self.nodes.len());
        self.nodes.push(FeatureTreeNode { id, kind });
        id
    }
}

#[derive(Default)]
struct Builder {
    tree: FeatureTree,
    expanded: HashSet<ModuleId>,
    displayed: HashSet<(ModuleId, SourceRange)>,
    pending: Vec<(FeatureTreeNodeId, OperationRef, ModuleId)>,
}

impl FeatureTreeNode {
    fn operation<'a>(&self, history: &'a OperationsByModule) -> Option<&'a Operation> {
        let location = match self.kind {
            FeatureTreeNodeType::VariableGroup { .. } => return None,
            FeatureTreeNodeType::Operation { operation }
            | FeatureTreeNodeType::ModuleInstance { operation, .. }
            | FeatureTreeNodeType::ModuleReference { operation }
            | FeatureTreeNodeType::SketchBlock { begin: operation, .. } => operation,
        };
        location.resolve(history)
    }
}

impl Builder {
    fn expand(
        &mut self,
        history: &OperationsByModule,
        root: ModuleId,
        source: Option<ModuleId>,
    ) -> Vec<FeatureTreeNodeId> {
        if source == Some(root) {
            return Vec::new();
        }
        let append = |builder: &mut Self, module_id| {
            history.get(&module_id).map_or_else(Vec::new, |operations| {
                builder.append_module(module_id, operations.iter(), |index| &operations[index])
            })
        };
        let roots = append(self, root);
        while let Some((id, operation, target)) = self.pending.pop() {
            self.tree.nodes[id.0].kind = if self.expanded.insert(target) {
                // All other ancestors were claimed before descent. A first edge back
                // to the root or recovery source owns an empty branch, not a reference.
                let children = if target == root || Some(target) == source {
                    Vec::new()
                } else {
                    append(self, target)
                };
                FeatureTreeNodeType::ModuleInstance { operation, children }
            } else {
                FeatureTreeNodeType::ModuleReference { operation }
            };
        }
        roots
    }

    fn append_module<'a>(
        &mut self,
        module_id: ModuleId,
        operations: impl Iterator<Item = &'a Operation>,
        operation_at: impl Fn(usize) -> &'a Operation,
    ) -> Vec<FeatureTreeNodeId> {
        let tree = &mut self.tree;
        let mut roots = Vec::new();
        let pending_start = self.pending.len();
        let mut rows = visible_rows(module_id, operations).peekable();
        let is_variable = |row: OperationRef| matches!(operation_at(row.index), Operation::VariableDeclaration { .. });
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
                    roots.extend(ids);
                    continue;
                }
                FeatureTreeNodeType::VariableGroup {
                    children: ids.collect(),
                }
            } else if let Some(end) = sketch_end.filter(|&end| end > operation.index + 1) {
                // Sketch contents are flat, including nested calls and their bodies.
                let children = (operation.index + 1..end)
                    .filter(|&index| !matches!(operation_at(index), Operation::GroupEnd))
                    .map(|index| {
                        if let Operation::ModuleInstance {
                            module_id,
                            source_range,
                            ..
                        } = operation_at(index)
                        {
                            self.displayed.insert((*module_id, *source_range));
                        }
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
            if let Operation::ModuleInstance {
                module_id,
                source_range,
                ..
            } = operation_at(operation.index)
            {
                self.displayed.insert((*module_id, *source_range));
                self.pending.push((id, operation, *module_id));
            }
            roots.push(id);
        }
        // Pop this module's first import before its siblings or its parent's remaining imports.
        self.pending[pending_start..].reverse();
        roots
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

/// Tree structure and operation semantics are independent: an empty sketch or
/// an import inside a sketch can be an ordinary leaf. Only synthetic variable
/// groups have null metadata.
#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct FeatureTreeRow<'a> {
    pub node: &'a FeatureTreeNode,
    pub metadata: Option<FeatureTreeMetadata<'a>>,
}

/// Node paths let the active editor resolve assignment names and import aliases.
/// `nameSourceRange` identifies the name expression for a datum or named view.
/// Variable values are limited to the scalar parameters recorded by the executor.
#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type", rename_all_fields = "camelCase")]
pub enum FeatureTreeMetadata<'a> {
    StdLibCall {
        name: &'a str,
        source_range: SourceRange,
        node_path: &'a NodePath,
        is_error: bool,
        name_source_range: Option<SourceRange>,
        view_name: Option<&'a str>,
    },
    VariableDeclaration {
        name: &'a str,
        source_range: SourceRange,
        value: Option<&'a OpKclValue>,
    },
    FunctionCall {
        name: Option<&'a str>,
        source_range: SourceRange,
        node_path: &'a NodePath,
        function_source_range: SourceRange,
    },
    SketchBlock {
        sketch_id: ObjectId,
        source_range: SourceRange,
        node_path: &'a NodePath,
    },
    ModuleInstance {
        name: &'a str,
        module_id: ModuleId,
        glob: bool,
        source_range: SourceRange,
        node_path: &'a NodePath,
    },
}

impl<'a> FeatureTreeMetadata<'a> {
    fn from_operation(op: &'a Operation) -> Option<Self> {
        Some(match op {
            Operation::StdLibCall {
                name,
                source_range,
                node_path,
                is_error,
                unlabeled_arg,
                labeled_args,
                ..
            } => {
                let (name_source_range, view_name) = match name.as_str() {
                    "gdt::datum" => (labeled_args.get("name").map(|arg| arg.source_range()), None),
                    "view::named" => match unlabeled_arg {
                        Some(arg) if let OpKclValue::String { value } = arg.value() => {
                            (Some(arg.source_range()), Some(value.as_str()))
                        }
                        _ => (None, None),
                    },
                    _ => (None, None),
                };
                Self::StdLibCall {
                    name,
                    source_range: *source_range,
                    node_path,
                    is_error: *is_error,
                    name_source_range,
                    view_name,
                }
            }
            Operation::VariableDeclaration {
                name,
                source_range,
                value,
                ..
            } => Self::VariableDeclaration {
                name,
                source_range: *source_range,
                value: match value {
                    OpKclValue::Bool { .. }
                    | OpKclValue::Number { .. }
                    | OpKclValue::String { .. }
                    | OpKclValue::Enum { .. } => Some(value),
                    _ => None,
                },
            },
            Operation::GroupBegin {
                group,
                source_range,
                node_path,
            } => match group {
                Group::FunctionCall {
                    name,
                    function_source_range,
                    ..
                } => Self::FunctionCall {
                    name: name.as_deref(),
                    source_range: *source_range,
                    node_path,
                    function_source_range: *function_source_range,
                },
                Group::SketchBlock { sketch_id } => Self::SketchBlock {
                    sketch_id: *sketch_id,
                    source_range: *source_range,
                    node_path,
                },
            },
            Operation::ModuleInstance {
                name,
                module_id,
                glob,
                source_range,
                node_path,
            } => Self::ModuleInstance {
                name,
                module_id: *module_id,
                glob: *glob,
                source_range: *source_range,
                node_path,
            },
            Operation::GroupEnd => return None,
        })
    }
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

    fn import(source: usize, target: usize) -> Operation {
        Operation::ModuleInstance {
            name: "part".into(),
            module_id: ModuleId::from_usize(target),
            glob: false,
            node_path: Default::default(),
            source_range: [0, 10, source].into(),
        }
    }

    fn history(modules: impl IntoIterator<Item = (usize, Vec<Operation>)>) -> OperationsByModule {
        let mut history = OperationsByModule::default();
        for (id, operations) in modules {
            history.insert(ModuleId::from_usize(id), operations);
        }
        history
    }

    fn build(modules: impl IntoIterator<Item = (usize, Vec<Operation>)>) -> FeatureTree {
        let tree = FeatureTree::build(&history(modules), ModuleId::default());
        for (index, node) in tree.nodes.iter().enumerate() {
            assert_eq!(node.id, FeatureTreeNodeId(index));
        }
        tree
    }

    #[test]
    fn operation_for_source_range_matches_both_ranges_in_legacy_order() {
        let make_call = |name: &str, source, entry| Operation::StdLibCall {
            name: name.into(),
            unlabeled_arg: None,
            labeled_args: Default::default(),
            node_path: Default::default(),
            source_range: source,
            stdlib_entry_source_range: entry,
            is_error: false,
        };
        let root = make_call("root", [10, 80, 0].into(), None);
        let annotation = make_call("gdt::note", [10, 80, 3].into(), Some([14, 75, 2].into()));
        let later = make_call("later", [15, 75, 2].into(), None);
        let reader = FeatureTreeReader::new(history([
            (10, vec![later.clone()]),
            (2, vec![Operation::GroupEnd, annotation.clone(), later]),
            (0, vec![root.clone()]),
        ]));
        assert!(reader.source_ranges.get().is_none());
        assert_eq!(reader.operation_for_source_range([15, 75, 0].into()), Some(&root));
        assert!(reader.source_ranges.get().is_some());
        // The first containing operation wins, even over a later exact match.
        assert_eq!(reader.operation_for_source_range([15, 75, 2].into()), Some(&annotation));
        assert_eq!(reader.operation_for_source_range([10, 80, 3].into()), Some(&annotation));
        assert_eq!(reader.operation_for_source_range([15, 75, 1].into()), None);
        assert_eq!(reader.operation_for_source_range([13, 75, 2].into()), None);
        assert!(reader.tree.get().is_none());
    }

    #[test]
    fn indexed_range_lookup_matches_linear_containment_for_overlapping_ranges() {
        let ranges: Vec<SourceRange> = (0..50)
            .map(|i| {
                let start = (i * 11) % 17;
                [start, start + (i * 7) % 13, 0].into()
            })
            .collect();
        let operations = ranges
            .iter()
            .map(|&source_range| Operation::VariableDeclaration {
                name: "test".into(),
                value: OpKclValue::Bool { value: true },
                visibility: Default::default(),
                node_path: Default::default(),
                source_range,
            })
            .collect();
        let index = OperationRangeIndex::build(&history([(0, operations)]));
        for start in 0..30 {
            for end in start..30 {
                let target = [start, end, 0].into();
                let expected = ranges.iter().position(|range| range.contains_range(&target));
                assert_eq!(
                    index.find(target).map(|position| position.index),
                    expected,
                    "{target:?}"
                );
            }
        }
    }

    #[test]
    fn count_includes_hidden_calls_and_group_boundaries_without_building_tree() {
        let reader = FeatureTreeReader::new(history([
            (0, vec![call("hide")]),
            (1, vec![function(), Operation::GroupEnd]),
        ]));
        assert_eq!(reader.operation_count(), 3);
        assert!(reader.numeric_declarations.get().is_none());
        assert!(reader.tree.get().is_none());
        assert!(reader.hides.is_empty());
        assert_eq!(FeatureTreeReader::new(history([])).operation_count(), 0);
    }

    fn numeric(name: &str, body_index: usize) -> Operation {
        Operation::VariableDeclaration {
            name: name.into(),
            value: OpKclValue::Number {
                value: 1.0,
                ty: Default::default(),
            },
            visibility: Default::default(),
            node_path: declaration_path(body_index),
            source_range: Default::default(),
        }
    }

    fn declaration_path(index: usize) -> NodePath {
        NodePath {
            steps: vec![
                kcl_api::Step::ProgramBodyItem { index },
                kcl_api::Step::VariableDeclarationDeclaration,
                kcl_api::Step::VariableDeclarationInit,
            ],
        }
    }

    #[test]
    fn numeric_index_is_lazy_and_only_reads_matches_in_legacy_order() {
        let mut root = vec![variable(); 10_000];
        root.extend([numeric("second", 4), call("hide"), numeric("first", 7)]);
        let reader = FeatureTreeReader::new(history([
            (10, vec![numeric("same", 2)]),
            (2, vec![function(), numeric("same", 1), Operation::GroupEnd]),
            (0, root),
        ]));
        assert!(reader.numeric_declarations.get().is_none());
        let paths = [4, 7, 1, 2].map(declaration_path);
        let expected = ["second", "first", "same", "same"]
            .into_iter()
            .zip(&paths)
            .map(|(name, node_path)| NumericVariable { name, node_path })
            .collect::<Vec<_>>();
        assert_eq!(reader.numeric_variables(), expected);
        assert_eq!(
            reader.numeric_declarations.get().unwrap().as_slice(),
            [(0, 10_000), (0, 10_002), (2, 1), (10, 0)].map(|(module, index)| OperationRef {
                module_id: ModuleId::from_usize(module),
                index,
            })
        );
        assert_eq!(reader.numeric_variables(), expected);
        assert!(reader.tree.get().is_none());
        assert!(reader.hides.is_empty());
    }

    #[test]
    fn numeric_index_uses_replaced_module_history() {
        let empty = FeatureTreeReader::new(history([]));
        assert!(empty.numeric_variables().is_empty());
        assert!(empty.numeric_declarations.get().unwrap().is_empty());

        let mut modules = history([(2, vec![variable(), numeric("old", 1)])]);
        let old = FeatureTreeReader::new(modules.clone());
        modules.insert(ModuleId::from_usize(2), vec![numeric("new", 0), variable()]);
        let new = FeatureTreeReader::new(modules);
        assert_eq!(old.numeric_variables()[0].name, "old");
        assert_eq!(new.numeric_variables()[0].name, "new");
        assert_eq!(old.numeric_declarations.get().unwrap()[0].index, 1);
        assert_eq!(new.numeric_declarations.get().unwrap()[0].index, 0);
    }

    #[test]
    fn hide_index_is_eager_and_keeps_the_first_grouped_call_in_numeric_module_order() {
        let id = ArtifactId::placeholder();
        let other_id = uuid::Uuid::from_u128(1).into();
        let missing_id = uuid::Uuid::from_u128(2).into();
        let hide = |offset, is_error| {
            let mut op = call("hide");
            if let Operation::StdLibCall {
                unlabeled_arg,
                source_range,
                is_error: op_is_error,
                ..
            } = &mut op
            {
                *op_is_error = is_error;
                *source_range = [offset, offset + 1, 0].into();
                *unlabeled_arg = Some(kcl_api::OpArg::new(
                    OpKclValue::Array {
                        value: vec![
                            OpKclValue::Helix {
                                value: Box::new(kcl_api::OpHelix::new(id)),
                            },
                            OpKclValue::Plane { artifact_id: other_id },
                        ],
                    },
                    *source_range,
                ));
            }
            op
        };
        let reader = FeatureTreeReader::new(history([
            (2, vec![hide(2, false)]),
            (1, vec![function(), hide(1, true), Operation::GroupEnd, hide(3, false)]),
        ]));
        assert_eq!(reader.hides.len(), 2);
        for _ in 0..2 {
            assert!(reader.is_hidden(id));
            assert!(reader.is_hidden(other_id));
            assert!(!reader.is_hidden(missing_id));
            assert_eq!(reader.hide_operation(id), Some(&hide(1, true)));
            assert_eq!(reader.hide_operation(other_id), Some(&hide(1, true)));
            assert_eq!(reader.hide_operation(missing_id), None);
        }
        assert!(reader.numeric_declarations.get().is_none());
        assert!(reader.tree.get().is_none());
        assert!(reader.source_ranges.get().is_none());
    }

    #[test]
    fn reader_resolves_one_level_and_borrows_only_from_its_execution() {
        let first = FeatureTreeReader::new(history([
            (0, vec![import(0, 1), call("tail")]),
            (1, vec![sketch(), call("line"), Operation::GroupEnd]),
        ]));
        let roots = first.roots();
        assert_eq!(roots.len(), 2);
        let module = roots[0].node.id;
        let second = FeatureTreeReader::new(history([(0, vec![call("other")])]));
        assert_eq!(second.roots()[0].node.id, module);
        assert!(matches!(second.operation(module), Some(Operation::StdLibCall { name, .. }) if name == "other"));
        assert!(matches!(
            first.operation(module),
            Some(Operation::ModuleInstance { .. })
        ));
        assert!(
            matches!(first.operation(roots[1].node.id), Some(Operation::StdLibCall { name, .. }) if name == "tail")
        );
        let children = first.children(module);
        assert_eq!(children.len(), 1);
        let sketch = children[0].node.id;
        assert!(matches!(first.operation(sketch), Some(Operation::GroupBegin { .. })));
        let line = first.children(sketch)[0].node.id;
        assert!(matches!(first.operation(line), Some(Operation::StdLibCall { name, .. }) if name == "line"));
        assert!(first.children(line).is_empty());
        assert!(second.children(sketch).is_empty());
        assert!(second.operation(sketch).is_none());
    }

    #[test]
    fn row_resolves_imports_in_the_containing_history_without_serializing_children() {
        let history = history([
            (0, vec![call("hide"), import(0, 2), import(0, 2)]),
            (2, vec![variable()]),
        ]);
        let tree = FeatureTree::build(&history, ModuleId::default());
        let row = |id| serde_json::to_value(tree.row(&history, id).unwrap()).unwrap();
        let owner = row(tree.roots[0]);
        assert_eq!(
            owner,
            serde_json::json!({
                "node": {"id": 0, "type": "ModuleInstance", "childCount": 1},
                "metadata": {"type": "ModuleInstance", "name": "part", "moduleId": 2,
                    "glob": false, "sourceRange": [0, 10, 0], "nodePath": {"steps": []}}
            })
        );
        let reference = row(tree.roots[1]);
        assert_eq!(reference["node"]["type"], "ModuleReference");
        assert_eq!(reference["metadata"], owner["metadata"]);
        assert!(tree.row(&history, FeatureTreeNodeId(tree.nodes.len())).is_none());
        assert!(tree.row(&OperationsByModule::default(), tree.roots[0]).is_none());
    }

    #[test]
    fn synthetic_groups_have_no_metadata_and_children_keep_scalar_values() {
        let history = history([(0, vec![variable(); 5])]);
        let tree = FeatureTree::build(&history, ModuleId::default());
        let group = tree.row(&history, tree.roots[0]).unwrap();
        assert!(group.metadata.is_none());
        let FeatureTreeNodeType::VariableGroup { children } = &group.node.kind else {
            panic!()
        };
        let child = tree.row(&history, children[0]).unwrap();
        assert_eq!(
            serde_json::to_value(child.metadata).unwrap(),
            serde_json::json!({
                "type": "VariableDeclaration", "name": "x", "sourceRange": [0, 0, 0],
                "value": {"type": "Bool", "value": true}
            })
        );
    }

    #[test]
    fn empty_and_grouped_sketches_share_semantics_and_preserve_nested_calls() {
        let history = history([(
            0,
            vec![
                sketch(),
                Operation::GroupEnd,
                sketch(),
                function(),
                Operation::GroupEnd,
                Operation::GroupEnd,
            ],
        )]);
        let tree = FeatureTree::build(&history, ModuleId::default());
        for id in tree.roots.iter().copied() {
            assert!(matches!(
                tree.row(&history, id).unwrap().metadata,
                Some(FeatureTreeMetadata::SketchBlock {
                    sketch_id: ObjectId(1),
                    ..
                })
            ));
        }
        let FeatureTreeNodeType::SketchBlock { children, .. } = &tree.nodes[tree.roots[1].0].kind else {
            panic!()
        };
        let nested = tree.row(&history, children[0]).unwrap();
        assert_eq!(
            serde_json::to_value(nested.metadata).unwrap(),
            serde_json::json!({
                "type": "FunctionCall", "name": null, "functionSourceRange": [0, 0, 0],
                "sourceRange": [0, 0, 0], "nodePath": {"steps": []}
            })
        );
    }

    #[test]
    fn only_project_name_expressions_and_calculated_view_names_from_arguments() {
        for (name, range, value) in [
            ("gdt::datum", Some([12, 14, 0]), None),
            ("view::named", Some([3, 9, 0]), Some("Side")),
            ("extrude", None, None),
        ] {
            let mut op = call(name);
            let Operation::StdLibCall {
                unlabeled_arg,
                labeled_args,
                ..
            } = &mut op
            else {
                panic!()
            };
            *unlabeled_arg = Some(kcl_api::OpArg::new(
                OpKclValue::String { value: "Side".into() },
                [3, 9, 0].into(),
            ));
            labeled_args.insert(
                "name".into(),
                kcl_api::OpArg::new(OpKclValue::String { value: "A".into() }, [12, 14, 0].into()),
            );
            assert_eq!(
                serde_json::to_value(FeatureTreeMetadata::from_operation(&op)).unwrap(),
                serde_json::json!({
                    "type": "StdLibCall", "name": name, "isError": false, "nodePath": {"steps": []},
                    "sourceRange": [0, 0, 0], "nameSourceRange": range, "viewName": value
                })
            );
        }
    }

    fn instance(tree: &FeatureTree, id: FeatureTreeNodeId, module: usize, index: usize) -> &[FeatureTreeNodeId] {
        let FeatureTreeNodeType::ModuleInstance { operation, children } = &tree.nodes[id.0].kind else {
            panic!("expected module instance");
        };
        assert_eq!(
            *operation,
            OperationRef {
                module_id: ModuleId::from_usize(module),
                index
            }
        );
        children
    }

    #[test]
    fn first_depth_first_import_owns_shared_parameters() {
        let tree = build([
            (0, vec![import(0, 2), import(0, 1), import(0, 3)]),
            (1, vec![variable(); 5]),
            (2, vec![call("hide"), import(2, 1), variable()]),
            (3, vec![import(3, 1)]),
            (4, vec![import(4, 1)]),
        ]);
        assert_eq!(tree.roots.len(), 3);
        let rotor = instance(&tree, tree.roots[0], 0, 0);
        assert_leaves(&tree, &rotor[1..], ModuleId::from_usize(2), &[2]);
        let params = instance(&tree, rotor[0], 2, 1);
        let FeatureTreeNodeType::VariableGroup { children } = &tree.nodes[params[0].0].kind else {
            panic!("expected grouped parameters");
        };
        assert_leaves(&tree, children, ModuleId::from_usize(1), &[0, 1, 2, 3, 4]);
        let tire = instance(&tree, tree.roots[2], 0, 2);
        for (id, module, index) in [(tree.roots[1], 0, 1), (tire[0], 3, 0)] {
            let FeatureTreeNodeType::ModuleReference { operation } = tree.nodes[id.0].kind else {
                panic!("expected parameter reference");
            };
            assert_eq!(
                operation,
                OperationRef {
                    module_id: ModuleId::from_usize(module),
                    index
                }
            );
        }
    }

    #[test]
    fn empty_missing_and_cyclic_imports_keep_the_first_branch() {
        let tree = build([
            (0, vec![import(0, 1), import(0, 2), import(0, 3), import(0, 3)]),
            (1, vec![import(1, 0), import(1, 1)]),
            (2, vec![]),
        ]);
        let nested = instance(&tree, tree.roots[0], 0, 0);
        assert!(instance(&tree, nested[0], 1, 0).is_empty());
        assert!(instance(&tree, tree.roots[1], 0, 1).is_empty());
        assert!(instance(&tree, tree.roots[2], 0, 2).is_empty());
        for id in [nested[1], tree.roots[3]] {
            assert!(matches!(
                tree.nodes[id.0].kind,
                FeatureTreeNodeType::ModuleReference { .. }
            ));
        }
        assert_eq!(tree.nodes.len(), 6);
    }

    #[test]
    fn recovery_uses_numeric_module_order_and_source_keys_but_keeps_history_offsets() {
        let tree = build([
            (10, vec![import(7, 3), import(10, 3), import(10, 4)]),
            (2, vec![function(), import(7, 3), Operation::GroupEnd]),
            (3, vec![import(3, 4), import(3, 7)]),
            (4, vec![variable()]),
            (7, vec![variable()]),
            (0, vec![sketch(), import(0, 8), Operation::GroupEnd]),
        ]);
        // The sketch import is already displayed. The duplicate at (10, 0)
        // shares a source key with (2, 1), while (10, 1) has a distinct key.
        assert_eq!(tree.roots.len(), 3);
        let recovered = instance(&tree, tree.roots[1], 2, 1);
        let children = instance(&tree, recovered[0], 3, 0);
        assert_leaves(&tree, children, ModuleId::from_usize(4), &[0]);
        assert!(instance(&tree, recovered[1], 3, 1).is_empty());
        let later = instance(&tree, tree.roots[2], 10, 1);
        assert_eq!(later.len(), 2);
        for id in later {
            assert!(matches!(
                tree.nodes[id.0].kind,
                FeatureTreeNodeType::ModuleReference { .. }
            ));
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
