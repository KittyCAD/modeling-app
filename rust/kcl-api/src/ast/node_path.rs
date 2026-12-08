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
    // A sketch argument label such as `on` resolves to the whole argument list
    // in the current format. Its value resolves through `CallKwArg`.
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
    // The engine sends these tags to older `ExecKclProject` clients. Current
    // clients use the Serde aliases above to decode them as current path steps.
    // When removing these variants, keep the aliases until all supported
    // servers stop sending the old tags.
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
