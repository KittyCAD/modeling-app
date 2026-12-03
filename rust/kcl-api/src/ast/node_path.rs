use schemars::JsonSchema;
use serde::Deserialize;
use serde::Serialize;

/// A traversal path through the AST to a node.
///
/// Similar to the idea of a `NodeId`, a `NodePath` uniquely identifies a node,
/// assuming you know the root node.
///
/// The implementation doesn't cover all parts of the tree. It currently only
/// works on parts of the tree that the frontend uses.
#[derive(Debug, Default, Clone, Serialize, Deserialize, JsonSchema, PartialEq, Eq, Hash, ts_rs::TS)]
#[ts(export_to = "NodePath.ts")]
pub struct NodePath {
    pub steps: Vec<Step>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, Eq, Hash, ts_rs::TS)]
#[ts(export_to = "NodePath.ts")]
#[serde(tag = "type")]
pub enum Step {
    ProgramBodyItem {
        index: usize,
    },
    CallCallee,
    CallArg {
        index: usize,
    },
    CallKwCallee,
    CallKwUnlabeledArg,
    // In the current AST, selecting a sketch argument label such as `on`
    // selects the whole argument list. Selecting its value uses `CallKwArg`.
    #[serde(alias = "SketchBlockArgs")]
    CallKwArgs,
    CallKwArg {
        index: usize,
    },
    #[serde(alias = "SketchBlockBody")]
    CallKwBlock,
    #[serde(alias = "SketchBlockBodyItem")]
    BlockItem {
        index: usize,
    },
    // The engine writes these tags for older ExecKclProject clients. On read,
    // the aliases above map the same tags to the steps current clients traverse.
    // Keep the aliases as long as supported servers can send historical paths,
    // even after the engine retires these output variants.
    #[serde(skip_deserializing)]
    #[ts(skip)]
    SketchBlockArgs,
    #[serde(skip_deserializing)]
    #[ts(skip)]
    SketchBlockBody,
    #[serde(skip_deserializing)]
    #[ts(skip)]
    SketchBlockBodyItem {
        index: usize,
    },
    BinaryLeft,
    BinaryRight,
    UnaryArg,
    PipeBodyItem {
        index: usize,
    },
    ArrayElement {
        index: usize,
    },
    ArrayRangeStart,
    ArrayRangeEnd,
    ObjectProperty {
        index: usize,
    },
    ObjectPropertyKey,
    ObjectPropertyValue,
    ExpressionStatementExpr,
    VariableDeclarationDeclaration,
    VariableDeclarationInit,
    FunctionExpressionName,
    FunctionExpressionParam {
        index: usize,
    },
    FunctionExpressionBody,
    FunctionExpressionBodyItem {
        index: usize,
    },
    ReturnStatementArg,
    MemberExpressionObject,
    MemberExpressionProperty,
    IfExpressionCondition,
    IfExpressionThen,
    IfExpressionElseIf {
        index: usize,
    },
    IfExpressionElseIfCond,
    IfExpressionElseIfBody,
    IfExpressionElse,
    ImportStatementItem {
        index: usize,
    },
    ImportStatementItemName,
    ImportStatementItemAlias,
    LabeledExpressionExpr,
    LabeledExpressionLabel,
    AscribedExpressionExpr,
    SketchVar,
}
