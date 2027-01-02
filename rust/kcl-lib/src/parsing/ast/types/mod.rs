//! Data types for the AST.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::collections::HashMap;
use std::fmt;
use std::ops::Deref;
use std::ops::DerefMut;
use std::ops::RangeInclusive;
use std::rc::Rc;
use std::sync::Arc;

use anyhow::Result;
use kcl_api::NumericSuffix;
pub use kcl_api::ast::ItemVisibility;
use kcl_syntax::syntax_kind::SyntaxKind;
use kittycad_modeling_cmds::KclVersion;
use parse_display::Display;
use parse_display::FromStr;
pub use path::NodePath;
pub use path::NodePathExt;
pub(crate) use path::NodePathFormat;
pub use path::Step;
pub(crate) use path::fill_node_paths;
pub(crate) use path::fill_node_paths_in_format;
use serde::Deserialize;
use serde::Serialize;
use tower_lsp::lsp_types::Color;
use tower_lsp::lsp_types::ColorInformation;
use tower_lsp::lsp_types::ColorPresentation;
use tower_lsp::lsp_types::CompletionItem;
use tower_lsp::lsp_types::CompletionItemKind;
use tower_lsp::lsp_types::DocumentSymbol;
use tower_lsp::lsp_types::FoldingRange;
use tower_lsp::lsp_types::FoldingRangeKind;
use tower_lsp::lsp_types::SymbolKind;

use crate::ModuleId;
use crate::SourceRange;
use crate::TypedPath;
use crate::errors::KclError;
use crate::execution::KclValue;
use crate::execution::Metadata;
use crate::execution::TagIdentifier;
use crate::execution::annotations::VersionConstraint;
use crate::execution::annotations::WarningLevel;
use crate::execution::annotations::{self};
use crate::execution::types::ArrayLen;
use crate::lsp_types::ToLspRange;
use crate::parsing::PIPE_OPERATOR;
use crate::parsing::ast::digest::Digest;
pub use crate::parsing::ast::types::condition::ElseIf;
pub use crate::parsing::ast::types::condition::IfExpression;
pub use crate::parsing::ast::types::literal_value::LiteralValue;
pub use crate::parsing::ast::types::none::KclNone;

mod condition;
mod literal_value;
mod none;
mod path;

#[derive(Debug)]
pub enum Definition<'a> {
    Variable(&'a VariableDeclarator),
    Import(NodeRef<'a, ImportStatement>),
    Type(NodeRef<'a, TypeDeclaration>),
}

#[derive(Debug, Default, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct Node<T> {
    #[serde(flatten)]
    pub inner: T,
    pub start: usize,
    pub end: usize,
    pub module_id: ModuleId,
    #[serde(skip)]
    pub node_path: Option<NodePath>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub outer_attrs: NodeList<Annotation>,
    // Some comments are kept here, some are kept in NonCodeMeta, and some are ignored. See how each
    // node is parsed to check for certain. In any case, only comments which are strongly associated
    // with an item are kept here.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pre_comments: Vec<String>,
    pub comment_start: usize,
}

impl<T> Node<T> {
    pub fn new(inner: T, start: usize, end: usize, module_id: ModuleId) -> Self {
        Self {
            inner,
            start,
            end,
            module_id,
            node_path: None,
            outer_attrs: Vec::new(),
            pre_comments: Vec::new(),
            comment_start: start,
        }
    }

    #[cfg(test)]
    pub fn with_node_path(inner: T, start: usize, end: usize, module_id: ModuleId, node_path: NodePath) -> Self {
        Self {
            inner,
            start,
            end,
            module_id,
            node_path: Some(node_path),
            outer_attrs: Vec::new(),
            pre_comments: Vec::new(),
            comment_start: start,
        }
    }

    pub fn no_src(inner: T) -> Self {
        Self {
            inner,
            start: 0,
            end: 0,
            node_path: None,
            module_id: ModuleId::default(),
            outer_attrs: Vec::new(),
            pre_comments: Vec::new(),
            comment_start: 0,
        }
    }

    pub fn boxed(start: usize, end: usize, module_id: ModuleId, inner: T) -> BoxNode<T> {
        BoxNode::new(Node {
            inner,
            start,
            end,
            module_id,
            node_path: None,
            outer_attrs: Vec::new(),
            pre_comments: Vec::new(),
            comment_start: start,
        })
    }

    #[cfg(test)]
    pub fn boxed_with_node_path(
        start: usize,
        end: usize,
        module_id: ModuleId,
        node_path: NodePath,
        inner: T,
    ) -> BoxNode<T> {
        BoxNode::new(Node {
            inner,
            start,
            end,
            module_id,
            node_path: Some(node_path),
            outer_attrs: Vec::new(),
            pre_comments: Vec::new(),
            comment_start: start,
        })
    }

    fn reset_source(&mut self) {
        self.start = 0;
        self.end = 0;
        self.module_id = ModuleId::default();
        self.comment_start = 0;
    }

    pub fn as_source_range(&self) -> SourceRange {
        SourceRange::new(self.start, self.end, self.module_id)
    }

    pub fn as_source_ranges(&self) -> Vec<SourceRange> {
        vec![self.as_source_range()]
    }

    pub fn metadata(&self) -> Metadata {
        Metadata {
            source_range: SourceRange::new(self.start, self.end, self.module_id),
        }
    }

    pub fn contains(&self, pos: usize) -> bool {
        self.start <= pos && pos <= self.end
    }

    pub(crate) fn contains_range(&self, range: &SourceRange) -> bool {
        self.as_source_range().contains_range(range)
    }

    pub fn map<U>(self, f: impl Fn(T) -> U) -> Node<U> {
        Node {
            inner: f(self.inner),
            start: self.start,
            end: self.end,
            module_id: self.module_id,
            node_path: self.node_path,
            outer_attrs: self.outer_attrs,
            pre_comments: self.pre_comments,
            comment_start: self.comment_start,
        }
    }

    pub fn set_comments(&mut self, comments: Vec<String>, start: usize) {
        self.pre_comments = comments;
        self.comment_start = start;
    }

    pub fn map_ref<'a, U: 'a>(&'a self, f: impl Fn(&'a T) -> U) -> Node<U> {
        Node {
            inner: f(&self.inner),
            start: self.start,
            end: self.end,
            module_id: self.module_id,
            node_path: self.node_path.clone(),
            outer_attrs: self.outer_attrs.clone(),
            pre_comments: self.pre_comments.clone(),
            comment_start: self.start,
        }
    }
}

impl<T> Deref for Node<T> {
    type Target = T;

    fn deref(&self) -> &Self::Target {
        &self.inner
    }
}

impl<T> DerefMut for Node<T> {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.inner
    }
}

impl<T: fmt::Display> fmt::Display for Node<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.inner.fmt(f)
    }
}

impl<T> From<Node<T>> for SourceRange {
    fn from(v: Node<T>) -> Self {
        Self::new(v.start, v.end, v.module_id)
    }
}

impl<T> From<&Node<T>> for SourceRange {
    fn from(v: &Node<T>) -> Self {
        Self::new(v.start, v.end, v.module_id)
    }
}

impl<T> From<&BoxNode<T>> for SourceRange {
    fn from(v: &BoxNode<T>) -> Self {
        Self::new(v.start, v.end, v.module_id)
    }
}

/// Counts how many times [`BoxNode`]'s copy-on-write `DerefMut` had to
/// deep-clone a node because its `Arc` was shared at mutation time. Parse,
/// execute, and digest workloads are expected to keep this at 0 (they only
/// mutate exclusively owned trees); editing workloads that mutate a shared
/// tree may see bounded nonzero counts.
#[cfg(debug_assertions)]
#[doc(hidden)]
pub static BOX_NODE_COW_CLONES: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// An AST node shared behind an [`Arc`], so owned handles to subtrees (e.g. a
/// function body held by a closure value) are cheap to clone and carry no
/// lifetimes.
///
/// This is a newtype rather than a bare `Arc<Node<T>>` so that:
///
/// - `DerefMut` keeps every existing in-place mutation site (digests, node
///   paths, code-mod edits) compiling, via copy-on-write ([`Arc::make_mut`]).
///   Mutating an exclusively owned tree (refcount 1, the common case) stays
///   in place with no copying.
/// - The serde and ts-rs impls stay transparent: `BoxNode<T>` serializes
///   exactly like `Node<T>` did when this was `Box<Node<T>>`. (The workspace
///   does not enable serde's `rc` feature, so `Arc<Node<T>>` has no serde
///   impls of its own.)
///
/// Caveat: if a node's `Arc` is shared at mutation time (e.g. a function AST
/// kept alive by a `FunctionSource` clone from a previous run), `DerefMut`
/// silently deep-clones that node. [`BOX_NODE_COW_CLONES`] counts those
/// clones in debug builds.
pub struct BoxNode<T>(Arc<Node<T>>);

impl<T> BoxNode<T> {
    pub fn new(node: Node<T>) -> Self {
        Self(Arc::new(node))
    }

    /// A cheap owned handle to the shared node.
    pub fn arc(&self) -> Arc<Node<T>> {
        self.0.clone()
    }
}

impl<T: Clone> BoxNode<T> {
    /// Take the node out, cloning only if the `Arc` is shared (it usually is
    /// not). The successor of moving out of the old `Box<Node<T>>`.
    pub fn into_node(self) -> Node<T> {
        Arc::unwrap_or_clone(self.0)
    }
}

impl<T> AsRef<Node<T>> for BoxNode<T> {
    fn as_ref(&self) -> &Node<T> {
        &self.0
    }
}

impl<T: Clone> AsMut<Node<T>> for BoxNode<T> {
    /// Copy-on-write, like `DerefMut`.
    fn as_mut(&mut self) -> &mut Node<T> {
        self
    }
}

impl<T> Clone for BoxNode<T> {
    fn clone(&self) -> Self {
        // Cheap: clones the Arc, not the node.
        Self(self.0.clone())
    }
}

impl<T: fmt::Debug> fmt::Debug for BoxNode<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Delegate so output matches the old Box<Node<T>>.
        self.0.fmt(f)
    }
}

impl<T: fmt::Display> fmt::Display for BoxNode<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(f)
    }
}

impl<T: PartialEq> PartialEq for BoxNode<T> {
    fn eq(&self, other: &Self) -> bool {
        // Arc compares by pointee, same as Box did.
        self.0 == other.0
    }
}

impl<T> Deref for BoxNode<T> {
    type Target = Node<T>;

    fn deref(&self) -> &Node<T> {
        &self.0
    }
}

impl<T: Clone> DerefMut for BoxNode<T> {
    fn deref_mut(&mut self) -> &mut Node<T> {
        #[cfg(debug_assertions)]
        if Arc::strong_count(&self.0) > 1 || Arc::weak_count(&self.0) > 0 {
            // Arc::make_mut below will deep-clone this node.
            BOX_NODE_COW_CLONES.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        }
        Arc::make_mut(&mut self.0)
    }
}

// Serialize as the inner Node<T>, not the Arc, keeping the serialized form
// (JSON, MessagePack, ts-rs) byte-identical to the old Box<Node<T>>.
impl<T> Serialize for BoxNode<T>
where
    Node<T>: Serialize,
{
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.0.as_ref().serialize(serializer)
    }
}

impl<'de, T> Deserialize<'de> for BoxNode<T>
where
    Node<T>: Deserialize<'de>,
{
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        Node::<T>::deserialize(deserializer).map(BoxNode::new)
    }
}

// Transparent ts-rs impl, mirroring ts-rs's own wrapper impls (e.g. TS for
// Box<T>), so the generated TypeScript is unchanged from Box<Node<T>>.
impl<T> ts_rs::TS for BoxNode<T>
where
    Node<T>: ts_rs::TS,
{
    type WithoutGenerics = Self;
    type OptionInnerType = Self;

    fn name(cfg: &ts_rs::Config) -> String {
        <Node<T> as ts_rs::TS>::name(cfg)
    }
    fn inline(cfg: &ts_rs::Config) -> String {
        <Node<T> as ts_rs::TS>::inline(cfg)
    }
    fn inline_flattened(cfg: &ts_rs::Config) -> String {
        <Node<T> as ts_rs::TS>::inline_flattened(cfg)
    }
    fn visit_dependencies(v: &mut impl ts_rs::TypeVisitor)
    where
        Self: 'static,
    {
        <Node<T> as ts_rs::TS>::visit_dependencies(v);
    }
    fn visit_generics(v: &mut impl ts_rs::TypeVisitor)
    where
        Self: 'static,
    {
        <Node<T> as ts_rs::TS>::visit_generics(v);
        v.visit::<Node<T>>();
    }
    fn decl(_: &ts_rs::Config) -> String {
        panic!("wrapper type cannot be declared")
    }
    fn decl_concrete(_: &ts_rs::Config) -> String {
        panic!("wrapper type cannot be declared")
    }
}

pub type NodeList<T> = Vec<Node<T>>;
pub type NodeRef<'a, T> = &'a Node<T>;
pub type NodeRefMut<'a, T> = &'a mut Node<T>;

/// A way to abstract over blocks of code.
pub trait CodeBlock {
    fn body(&self) -> &Vec<BodyItem>;
    fn body_mut(&mut self) -> &mut Vec<BodyItem>;
    fn non_code_meta_mut(&mut self) -> &mut NonCodeMeta;
    fn to_source_range(&self) -> SourceRange;
}

/// A KCL program top level, or function body.
#[derive(Debug, Default, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type", rename_all = "camelCase")]
pub struct Program {
    pub body: Vec<BodyItem>,
    #[serde(default, skip_serializing_if = "NonCodeMeta::is_empty")]
    pub non_code_meta: NonCodeMeta,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shebang: Option<Node<Shebang>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inner_attrs: NodeList<Annotation>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl From<Node<Block>> for Node<Program> {
    fn from(block: Node<Block>) -> Self {
        Node::new(
            Program {
                body: block.inner.items,
                non_code_meta: block.inner.non_code_meta,
                shebang: None,
                inner_attrs: block.inner.inner_attrs,
                digest: None,
            },
            block.start,
            block.end,
            block.module_id,
        )
    }
}

impl CodeBlock for Node<Program> {
    fn body(&self) -> &Vec<BodyItem> {
        &self.body
    }

    fn body_mut(&mut self) -> &mut Vec<BodyItem> {
        &mut self.body
    }

    fn non_code_meta_mut(&mut self) -> &mut NonCodeMeta {
        &mut self.non_code_meta
    }

    fn to_source_range(&self) -> SourceRange {
        SourceRange::new(self.start, self.end, self.module_id)
    }
}

fn kcl_version_expr(kcl_version: KclVersion) -> Result<Expr, KclError> {
    let (value, raw) = match kcl_version {
        crate::KclVersion::V1 => (
            LiteralValue::Number {
                value: 1.0,
                suffix: NumericSuffix::None,
            },
            "1.0".to_owned(),
        ),
        crate::KclVersion::V2 => (
            LiteralValue::Number {
                value: 2.0,
                suffix: NumericSuffix::None,
            },
            "2.0".to_owned(),
        ),
        crate::KclVersion::V3Preview | crate::KclVersion::V4Preview => (
            // These have their own handling because they're string literals,
            // not numeric literals.
            LiteralValue::String(kcl_version.as_str().to_owned()),
            format!("\"{}\"", kcl_version.as_str()),
        ),
        crate::KclVersion::V3 => (
            LiteralValue::Number {
                value: 3.0,
                suffix: NumericSuffix::None,
            },
            "3.0".to_owned(),
        ),
    };

    Ok(Expr::Literal(BoxNode::new(Node::no_src(Literal {
        value,
        raw,
        digest: None,
    }))))
}

impl Node<Program> {
    /// Walk the ast and get all the variables and tags as completion items.
    pub fn completion_items<'a>(&'a self, position: usize) -> Result<Vec<CompletionItem>> {
        let completions = Rc::new(RefCell::new(vec![]));
        crate::walk::walk(self, |node: crate::walk::Node<'a>| {
            let mut findings = completions.borrow_mut();
            match node {
                crate::walk::Node::TagDeclarator(tag) => {
                    findings.push(tag.into());
                }
                crate::walk::Node::VariableDeclaration(variable) => {
                    findings.extend::<Vec<CompletionItem>>((&variable.inner).into());
                }
                crate::walk::Node::ImportStatement(i) => {
                    findings.extend::<Vec<CompletionItem>>((&i.inner).into());
                }
                _ => {}
            }
            Ok::<bool, anyhow::Error>(true)
        })?;
        let mut completions = completions.take();

        if self.body.is_empty() || position <= self.body[0].start() {
            // The cursor is before any items in the body, we can suggest the settings annotation as a completion.
            completions.push(CompletionItem {
                label: "@settings".to_owned(),
                kind: Some(CompletionItemKind::STRUCT),
                detail: Some("Settings attribute".to_owned()),
                insert_text: Some(crate::execution::annotations::settings_completion_text()),
                insert_text_format: Some(tower_lsp::lsp_types::InsertTextFormat::SNIPPET),
                ..CompletionItem::default()
            });
        }
        Ok(completions)
    }

    /// Returns all the lsp symbols in the program.
    pub fn get_lsp_symbols<'a>(&'a self, code: &str) -> Result<Vec<DocumentSymbol>> {
        let symbols = RefCell::new(vec![]);
        crate::walk::walk(self, |node: crate::walk::Node<'a>| {
            let mut findings = symbols.borrow_mut();
            match node {
                crate::walk::Node::TagDeclarator(tag) => {
                    findings.extend::<Vec<DocumentSymbol>>(tag.get_lsp_symbols(code));
                }
                crate::walk::Node::VariableDeclaration(variable) => {
                    findings.extend::<Vec<DocumentSymbol>>(variable.get_lsp_symbols(code));
                }
                _ => {}
            }
            Ok::<bool, anyhow::Error>(true)
        })?;
        Ok(symbols.into_inner())
    }

    /// Check the provided Program for any lint findings.
    pub fn lint<'a, RuleT>(&'a self, rule: RuleT) -> Result<Vec<crate::lint::Discovered>>
    where
        RuleT: crate::lint::Rule<'a>,
    {
        let findings = RefCell::new(vec![]);
        crate::walk::walk(self, |node: crate::walk::Node<'a>| {
            findings.borrow_mut().extend(rule.check(node, self)?);
            Ok::<bool, anyhow::Error>(true)
        })?;
        Ok(findings.into_inner())
    }

    pub fn lint_all(&self) -> Result<Vec<crate::lint::Discovered>> {
        let rules = vec![
            crate::lint::checks::lint_variables,
            crate::lint::checks::lint_object_properties,
            crate::lint::checks::lint_should_be_default_plane,
            crate::lint::checks::lint_should_be_offset_plane,
            crate::lint::checks::lint_profiles_should_not_be_chained,
            crate::lint::checks::lint_deprecated_edge_stdlib_in_fillet_chamfer,
            crate::lint::checks::lint_legacy_angle,
        ];

        let mut findings = vec![];
        for rule in rules {
            findings.append(&mut self.lint(rule)?);
        }
        Ok(findings)
    }

    /// Get the annotations for the meta settings from the kcl file.
    pub fn meta_settings(&self) -> Result<Option<crate::execution::MetaSettings>, KclError> {
        let mut meta_settings = None;
        for annotation in &self.inner_attrs {
            if annotation.name() == Some(annotations::SETTINGS) {
                meta_settings
                    .get_or_insert_with(crate::execution::MetaSettings::default)
                    .update_from_annotation(annotation)?;
            }
        }

        Ok(meta_settings)
    }

    pub fn change_default_units(
        &self,
        length_units: Option<kittycad_modeling_cmds::units::UnitLength>,
    ) -> Result<Self, KclError> {
        let mut new_program = self.clone();
        let mut found = false;
        for node in &mut new_program.inner_attrs {
            if node.name() == Some(annotations::SETTINGS) {
                if let Some(len) = length_units {
                    node.inner.add_or_update(
                        annotations::SETTINGS_UNIT_LENGTH,
                        Expr::Name(BoxNode::new(Name::new(len.to_string()))),
                    );
                }
                // Previous source range no longer makes sense, but we want to
                // preserve other things like comments.
                node.reset_source();
                found = true;
                break;
            }
        }

        if !found {
            let mut settings = Annotation::new(annotations::SETTINGS);
            if let Some(len) = length_units {
                settings.inner.add_or_update(
                    annotations::SETTINGS_UNIT_LENGTH,
                    Expr::Name(BoxNode::new(Name::new(len.to_string()))),
                );
            }

            new_program.inner_attrs.push(settings);
        }

        Ok(new_program)
    }

    /// Return a new program with the KCL version changed.
    pub fn change_kcl_version(&self, kcl_version: Option<KclVersion>) -> Result<Self, KclError> {
        let mut new_program = self.clone();
        new_program.set_kcl_version(kcl_version)?;

        Ok(new_program)
    }

    /// Set the KCL version in place.
    pub(crate) fn set_kcl_version(&mut self, kcl_version: Option<KclVersion>) -> Result<(), KclError> {
        let mut found = false;
        // We don't currently support removing the kclVersion.
        let kcl_version = kcl_version.unwrap_or_default();
        for node in self.inner_attrs.iter_mut().rev() {
            if node.name() == Some(annotations::SETTINGS) {
                node.inner
                    .add_or_update(annotations::SETTINGS_VERSION, kcl_version_expr(kcl_version)?);
                // Previous source range no longer makes sense, but we want to
                // preserve other things like comments.
                node.reset_source();
                found = true;
                break;
            }
        }

        if !found {
            let mut settings = Annotation::new(annotations::SETTINGS);
            settings
                .inner
                .add_or_update(annotations::SETTINGS_VERSION, kcl_version_expr(kcl_version)?);

            self.inner_attrs.push(settings);
        }

        Ok(())
    }

    /// Return a new program with the experimental features warning level
    /// changed.
    pub fn change_experimental_features(&self, warning_level: Option<WarningLevel>) -> Result<Self, KclError> {
        let mut new_program = self.clone();
        new_program.set_experimental_features(warning_level);

        Ok(new_program)
    }

    /// Set the experimental features warning level in place.
    pub(crate) fn set_experimental_features(&mut self, warning_level: Option<WarningLevel>) {
        let mut found = false;
        for node in &mut self.inner_attrs {
            if node.name() == Some(annotations::SETTINGS) {
                // TODO: Should we remove it if warning_level is None?
                if let Some(level) = warning_level {
                    node.inner.add_or_update(
                        annotations::SETTINGS_EXPERIMENTAL_FEATURES,
                        Expr::Name(BoxNode::new(Name::new(level.as_str()))),
                    );
                }
                // Previous source range no longer makes sense, but we want to
                // preserve other things like comments.
                node.reset_source();
                found = true;
                break;
            }
        }

        if !found {
            let mut settings = Annotation::new(annotations::SETTINGS);
            if let Some(level) = warning_level {
                settings.inner.add_or_update(
                    annotations::SETTINGS_EXPERIMENTAL_FEATURES,
                    Expr::Name(BoxNode::new(Name::new(level.as_str()))),
                );
            }

            self.inner_attrs.push(settings);
        }
    }

    /// Returns true if the given KCL is empty or only contains settings that
    /// would be auto-generated.
    pub fn is_empty_or_only_settings(&self) -> bool {
        if !self.body.is_empty() {
            return false;
        }

        if self.non_code_meta.start_nodes.iter().any(|node| node.is_comment()) {
            return false;
        }

        for item in &self.inner_attrs {
            if item.name() != Some(annotations::SETTINGS) {
                return false;
            }
        }

        true
    }

    /// Find all the color strings in the program.
    /// For example `appearance(color = "#ff0000")`
    /// This is to fulfill the `documentColor` request in LSP.
    pub fn document_color<'a>(&'a self, code: &str) -> Result<Vec<ColorInformation>> {
        let colors = Rc::new(RefCell::new(vec![]));

        let add_color = |literal: &Node<Literal>| {
            // Check if the string is a color.
            if let Some(c) = literal.value.is_color() {
                let source_range = literal.as_source_range();
                // We subtract 1 from either side because of the "'s in the literal.
                let fixed_source_range = SourceRange::new(
                    source_range.start() + 1,
                    source_range.end() - 1,
                    source_range.module_id(),
                );
                let color = ColorInformation {
                    range: fixed_source_range.to_lsp_range(code),
                    color: tower_lsp::lsp_types::Color {
                        red: c.r,
                        green: c.g,
                        blue: c.b,
                        alpha: c.a,
                    },
                };
                if colors.borrow().contains(&color) {
                    return;
                }
                colors.borrow_mut().push(color);
            }
        };

        // The position must be within the variable declaration.
        crate::walk::walk(self, |node: crate::walk::Node<'a>| {
            match node {
                crate::walk::Node::CallExpressionKw(call)
                    if call.inner.callee.inner.name.inner.name == "appearance" =>
                {
                    for arg in &call.arguments {
                        if let Some(l) = &arg.label
                            && l.inner.name == "color"
                        {
                            // Get the value of the argument.
                            if let Expr::Literal(literal) = &arg.arg {
                                add_color(literal);
                            }
                        }
                    }
                }
                crate::walk::Node::Literal(literal) => {
                    // Check if the literal is a color.
                    add_color(literal);
                }
                _ => {
                    // Do nothing.
                }
            }
            Ok::<bool, anyhow::Error>(true)
        })?;

        let colors = colors.take();
        Ok(colors)
    }

    /// This is to fulfill the `colorPresentation` request in LSP.
    pub fn color_presentation<'a>(
        &'a self,
        color: &Color,
        pos_start: usize,
        pos_end: usize,
    ) -> Result<Option<ColorPresentation>> {
        let found = Rc::new(RefCell::new(false));
        // Find the literal with the same start and end.
        crate::walk::walk(self, |node: crate::walk::Node<'a>| {
            match node {
                crate::walk::Node::Literal(literal)
                    // Account for the quotes in the literal.
                    if (literal.start + 1) == pos_start
                        && (literal.end - 1) == pos_end
                        && literal.value.is_color().is_some()
                    => {
                        found.replace(true);
                        return Ok(true);
                    }
                _ => {
                    // Do nothing.
                }
            }
            Ok::<bool, anyhow::Error>(true)
        })?;

        let found = found.take();
        if !found {
            return Ok(None);
        }

        let new_color = csscolorparser::Color::new(color.red, color.green, color.blue, color.alpha);
        Ok(Some(ColorPresentation {
            // The label will be what they replace the color with.
            label: new_color.to_css_hex().to_string(),
            text_edit: None,
            additional_text_edits: None,
        }))
    }
}

impl Program {
    #[cfg(test)]
    pub fn empty() -> Node<Self> {
        Node::no_src(Program::default())
    }
    /// Is the last body item an expression?
    pub fn ends_with_expr(&self) -> bool {
        let Some(ref last) = self.body.last() else {
            return false;
        };
        matches!(last, BodyItem::ExpressionStatement(_))
    }

    /// Returns the body item that includes the given character position.
    pub fn get_body_item_for_position(&self, pos: usize) -> Option<&BodyItem> {
        for item in &self.body {
            let source_range: SourceRange = item.into();
            if source_range.contains(pos) {
                return Some(item);
            }
        }

        None
    }

    /// Returns the body item that includes the given character position.
    pub fn get_mut_body_item_for_position(&mut self, pos: usize) -> Option<&mut BodyItem> {
        for item in &mut self.body {
            let source_range: SourceRange = item.clone().into();
            if source_range.contains(pos) {
                return Some(item);
            }
        }

        None
    }

    /// Returns an Expr that includes the given character position.
    /// This is a bit more recursive than `get_body_item_for_position`.
    pub fn get_expr_for_position(&self, pos: usize) -> Option<&Expr> {
        let item = self.get_body_item_for_position(pos)?;

        // Recurse over the item.
        item.get_expr_for_position(pos)
    }

    /// Checks if the ast has any import statements.    
    pub fn has_import_statements(&self) -> bool {
        for item in &self.body {
            if let BodyItem::ImportStatement(_) = item {
                return true;
            }
        }
        false
    }

    pub fn in_comment(&self, pos: usize) -> bool {
        // Check if its in the body.
        if self.non_code_meta.in_comment(pos) {
            return true;
        }

        for item in &self.body {
            let r = item.comment_range();
            if pos >= r.0 && pos < r.1 {
                return true;
            }
            if pos < r.0 {
                break;
            }
        }
        for n in &self.inner_attrs {
            if pos >= n.comment_start && pos < n.start {
                return true;
            }
            if pos < n.comment_start {
                break;
            }
        }

        let item = self.get_body_item_for_position(pos);

        // Recurse over the item.
        let expr = match item {
            Some(BodyItem::ImportStatement(_)) => None,
            Some(BodyItem::ExpressionStatement(expression_statement)) => Some(&expression_statement.expression),
            Some(BodyItem::VariableDeclaration(variable_declaration)) => {
                variable_declaration.get_expr_for_position(pos)
            }
            Some(BodyItem::TypeDeclaration(_)) => None,
            Some(BodyItem::ReturnStatement(return_statement)) => Some(&return_statement.argument),
            None => return false,
        };

        // Check if the expr's non code meta contains the position.
        if let Some(expr) = expr
            && let Some(non_code_meta) = expr.get_non_code_meta()
            && non_code_meta.in_comment(pos)
        {
            return true;
        }

        false
    }

    // Return all the lsp folding ranges in the program.
    pub fn get_lsp_folding_ranges(&self) -> Vec<FoldingRange> {
        let mut ranges = vec![];
        // We only care about the top level things in the program.
        for item in &self.body {
            match item {
                BodyItem::ImportStatement(_) | BodyItem::TypeDeclaration(_) => continue,
                BodyItem::ExpressionStatement(expression_statement) => {
                    if let Some(folding_range) = expression_statement.expression.get_lsp_folding_range() {
                        ranges.push(folding_range)
                    }
                }
                BodyItem::VariableDeclaration(variable_declaration) => {
                    if let Some(folding_range) = variable_declaration.get_lsp_folding_range() {
                        ranges.push(folding_range)
                    }
                }
                BodyItem::ReturnStatement(_return_statement) => continue,
            }
        }

        ranges
    }

    /// Rename the variable declaration at the given position.
    ///
    /// Returns whether anything was actually renamed. Only top-level
    /// declarations, import aliases, and parameters of top-level functions are
    /// supported; a position inside a nested declaration (e.g. a local in a
    /// function body or an if-expression arm) returns false. Top-level variables
    /// also reject invalid names, duplicates and edits that change bindings.
    #[must_use = "if this returns false, nothing was renamed"]
    pub fn rename_symbol(&mut self, new_name: &str, pos: usize) -> bool {
        if let Some(BodyItem::VariableDeclaration(var)) = self.get_body_item_for_position(pos)
            && var.declaration.id.as_source_range().contains(pos)
        {
            if self.get_variable(new_name).is_some() {
                return false;
            }
            let mut check = Node::no_src(self.clone());
            let valid = match new_name {
                // These two names only became keywords in KCL 3.
                "enum" | "use" => matches!(crate::execution::declared_kcl_version(&check),
                    Ok(version) if version.map(|(v, _)| v).unwrap_or_default() < KclVersion::V3Preview),
                _ => matches!(kcl_syntax::lexer::lex(new_name).tokens(), [token] if token.kind() == SyntaxKind::Word),
            };
            // A reference captured by a parameter or local won't rename back.
            if !valid
                || !check.apply_rename(new_name, pos)
                || !check.apply_rename(&var.declaration.id.name, pos)
                || check.inner != *self
            {
                return false;
            }
        }
        self.apply_rename(new_name, pos)
    }

    fn apply_rename(&mut self, new_name: &str, pos: usize) -> bool {
        // The position must be within the variable declaration.
        let mut old_name = None;
        for item in &mut self.body {
            match item {
                BodyItem::ImportStatement(stmt) => {
                    if let Some(var_old_name) = stmt.rename_symbol(new_name, pos) {
                        if matches!(stmt.selector, ImportSelector::None { .. }) {
                            // A local named `box` can shadow a bare use but not the module prefix `box::`.
                            self.rename_identifiers(&format!("{var_old_name}::"), new_name, &[]);
                        }
                        old_name = Some(var_old_name);
                        break;
                    }
                }
                BodyItem::VariableDeclaration(variable_declaration) => {
                    if let Some(var_old_name) = variable_declaration.rename_symbol(new_name, pos) {
                        old_name = Some(var_old_name);
                        break;
                    }
                }
                _ => {}
            }
        }

        if let Some(old_name) = old_name {
            // Now rename all the identifiers in the rest of the program.
            self.rename_identifiers(&old_name, new_name, &[]);
            true
        } else {
            // Okay so this was not a top level variable declaration.
            // But it might be a variable declaration inside a function or function params.
            // So we need to check that.
            let Some(ref mut item) = self.get_mut_body_item_for_position(pos) else {
                return false;
            };

            // Recurse over the item.
            let mut value = match item {
                BodyItem::ImportStatement(_) => None, // TODO
                BodyItem::ExpressionStatement(expression_statement) => Some(&mut expression_statement.expression),
                BodyItem::VariableDeclaration(variable_declaration) => {
                    variable_declaration.get_mut_expr_for_position(pos)
                }
                BodyItem::TypeDeclaration(_) => None,
                BodyItem::ReturnStatement(return_statement) => Some(&mut return_statement.argument),
            };

            // Check if we have a function expression.
            if let Some(Expr::FunctionExpression(function_expression)) = &mut value {
                // Check if the params to the function expression contain the position.
                for param in &mut function_expression.params {
                    let param_source_range: SourceRange = (&param.identifier).into();
                    if param_source_range.contains(pos) {
                        let old_name = param.identifier.name.clone();
                        // Rename the param.
                        param.identifier.rename(&old_name, new_name);
                        // Now rename all the identifiers in the rest of the program.
                        function_expression.body.rename_identifiers(&old_name, new_name, &[]);
                        return true;
                    }
                }
            }

            false
        }
    }

    /// Rename all identifiers that have the old name to the new given name.
    /// See [`rename_identifiers_in_body`] for the scoping rules.
    fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        rename_identifiers_in_body(&mut self.body, old_name, new_name, excluded);
    }

    /// Replace a variable declaration with the given name with a new one.
    pub fn replace_variable(&mut self, name: &str, declarator: Node<VariableDeclarator>) {
        for item in &mut self.body {
            match item {
                BodyItem::ImportStatement(_) => {
                    continue;
                }
                BodyItem::ExpressionStatement(_) => {
                    continue;
                }
                BodyItem::VariableDeclaration(variable_declaration) => {
                    if variable_declaration.declaration.id.name == name {
                        variable_declaration.declaration = declarator;
                        return;
                    }
                }
                BodyItem::TypeDeclaration(_) => {
                    continue;
                }
                BodyItem::ReturnStatement(_) => continue,
            }
        }
    }

    /// Replace a value with the new value, use the source range for matching the exact value.
    pub fn replace_value(&mut self, source_range: SourceRange, new_value: Expr) {
        for item in &mut self.body {
            item.replace_value(source_range, new_value.clone());
        }
    }

    /// Get the variable declaration with the given name.
    pub fn get_variable(&self, name: &str) -> Option<Definition<'_>> {
        for item in &self.body {
            match item {
                BodyItem::ImportStatement(stmt) => {
                    if stmt.get_variable(name) {
                        return Some(Definition::Import(stmt));
                    }
                }
                BodyItem::ExpressionStatement(_expression_statement) => {
                    continue;
                }
                BodyItem::VariableDeclaration(variable_declaration) => {
                    if variable_declaration.declaration.id.name == name {
                        return Some(Definition::Variable(&variable_declaration.declaration));
                    }
                }
                BodyItem::TypeDeclaration(ty_declaration) => {
                    if ty_declaration.name.name == name {
                        return Some(Definition::Type(ty_declaration));
                    }
                }
                BodyItem::ReturnStatement(_return_statement) => continue,
            }
        }

        None
    }
}

/// A shebang.
/// This is a special type of comment that is at the top of the file.
/// It looks like this:
/// ```python,no_run
/// #!/usr/bin/env python
/// ```
#[derive(Debug, Default, Clone, PartialEq, Eq, Hash, Deserialize, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct Shebang {
    pub content: String,
}

impl Shebang {
    pub fn new(content: String) -> Self {
        Shebang { content }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub enum BodyItem {
    ImportStatement(BoxNode<ImportStatement>),
    ExpressionStatement(Node<ExpressionStatement>),
    VariableDeclaration(BoxNode<VariableDeclaration>),
    TypeDeclaration(BoxNode<TypeDeclaration>),
    ReturnStatement(Node<ReturnStatement>),
}

impl BodyItem {
    pub fn start(&self) -> usize {
        match self {
            BodyItem::ImportStatement(stmt) => stmt.start,
            BodyItem::ExpressionStatement(expression_statement) => expression_statement.start,
            BodyItem::VariableDeclaration(variable_declaration) => variable_declaration.start,
            BodyItem::TypeDeclaration(ty_declaration) => ty_declaration.start,
            BodyItem::ReturnStatement(return_statement) => return_statement.start,
        }
    }

    pub fn end(&self) -> usize {
        match self {
            BodyItem::ImportStatement(stmt) => stmt.end,
            BodyItem::ExpressionStatement(expression_statement) => expression_statement.end,
            BodyItem::VariableDeclaration(variable_declaration) => variable_declaration.end,
            BodyItem::TypeDeclaration(ty_declaration) => ty_declaration.end,
            BodyItem::ReturnStatement(return_statement) => return_statement.end,
        }
    }

    pub(crate) fn contains_range(&self, range: &SourceRange) -> bool {
        let item_range = SourceRange::from(self);
        item_range.contains_range(range)
    }

    pub(crate) fn set_attrs(&mut self, attr: NodeList<Annotation>) {
        match self {
            BodyItem::ImportStatement(node) => node.outer_attrs = attr,
            BodyItem::ExpressionStatement(node) => node.outer_attrs = attr,
            BodyItem::VariableDeclaration(node) => node.outer_attrs = attr,
            BodyItem::TypeDeclaration(ty_declaration) => ty_declaration.outer_attrs = attr,
            BodyItem::ReturnStatement(node) => node.outer_attrs = attr,
        }
    }

    pub(crate) fn get_attrs(&self) -> &[Node<Annotation>] {
        match self {
            BodyItem::ImportStatement(node) => &node.outer_attrs,
            BodyItem::ExpressionStatement(node) => &node.outer_attrs,
            BodyItem::VariableDeclaration(node) => &node.outer_attrs,
            BodyItem::TypeDeclaration(ty_declaration) => &ty_declaration.outer_attrs,
            BodyItem::ReturnStatement(node) => &node.outer_attrs,
        }
    }

    pub(crate) fn get_attrs_mut(&mut self) -> &mut [Node<Annotation>] {
        match self {
            BodyItem::ImportStatement(node) => &mut node.outer_attrs,
            BodyItem::ExpressionStatement(node) => &mut node.outer_attrs,
            BodyItem::VariableDeclaration(node) => &mut node.outer_attrs,
            BodyItem::TypeDeclaration(ty_declaration) => &mut ty_declaration.outer_attrs,
            BodyItem::ReturnStatement(node) => &mut node.outer_attrs,
        }
    }

    pub(crate) fn set_comments(&mut self, comments: Vec<String>, start: usize) {
        match self {
            BodyItem::ImportStatement(node) => node.set_comments(comments, start),
            BodyItem::ExpressionStatement(node) => node.set_comments(comments, start),
            BodyItem::VariableDeclaration(node) => node.set_comments(comments, start),
            BodyItem::TypeDeclaration(node) => node.set_comments(comments, start),
            BodyItem::ReturnStatement(node) => node.set_comments(comments, start),
        }
    }

    pub(crate) fn get_comments(&self) -> &[String] {
        match self {
            BodyItem::ImportStatement(node) => &node.pre_comments,
            BodyItem::ExpressionStatement(node) => &node.pre_comments,
            BodyItem::VariableDeclaration(node) => &node.pre_comments,
            BodyItem::TypeDeclaration(node) => &node.pre_comments,
            BodyItem::ReturnStatement(node) => &node.pre_comments,
        }
    }

    pub(crate) fn comment_range(&self) -> (usize, usize) {
        match self {
            BodyItem::ImportStatement(node) => (node.comment_start, node.start),
            BodyItem::ExpressionStatement(node) => (node.comment_start, node.start),
            BodyItem::VariableDeclaration(node) => (node.comment_start, node.start),
            BodyItem::TypeDeclaration(node) => (node.comment_start, node.start),
            BodyItem::ReturnStatement(node) => (node.comment_start, node.start),
        }
    }

    pub(crate) fn visibility(&self) -> ItemVisibility {
        match self {
            BodyItem::ImportStatement(node) => node.visibility,
            BodyItem::VariableDeclaration(node) => node.visibility,
            BodyItem::TypeDeclaration(node) => node.visibility,
            BodyItem::ExpressionStatement(_) | BodyItem::ReturnStatement(_) => ItemVisibility::Default,
        }
    }

    fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        match self {
            BodyItem::ImportStatement(stmt) => {
                stmt.rename_identifiers(old_name, new_name, excluded);
            }
            BodyItem::ExpressionStatement(expression_statement) => {
                expression_statement
                    .expression
                    .rename_identifiers(old_name, new_name, excluded);
            }
            BodyItem::VariableDeclaration(variable_declaration) => {
                variable_declaration.rename_identifiers(old_name, new_name, excluded);
            }
            BodyItem::TypeDeclaration(_) => {}
            BodyItem::ReturnStatement(return_statement) => {
                return_statement
                    .argument
                    .rename_identifiers(old_name, new_name, excluded);
            }
        }
    }

    fn replace_value(&mut self, source_range: SourceRange, new_value: Expr) {
        match self {
            BodyItem::ImportStatement(_) => {} // TODO
            BodyItem::ExpressionStatement(expression_statement) => {
                expression_statement.expression.replace_value(source_range, new_value)
            }
            BodyItem::VariableDeclaration(variable_declaration) => {
                variable_declaration.replace_value(source_range, new_value)
            }
            BodyItem::TypeDeclaration(_) => {}
            BodyItem::ReturnStatement(return_statement) => {
                return_statement.argument.replace_value(source_range, new_value)
            }
        }
    }

    fn get_expr_for_position(&self, pos: usize) -> Option<&Expr> {
        match self {
            BodyItem::ImportStatement(_) | BodyItem::TypeDeclaration(_) => None,
            BodyItem::ExpressionStatement(expression_statement) => Some(&expression_statement.expression),
            BodyItem::VariableDeclaration(variable_declaration) => variable_declaration.get_expr_for_position(pos),
            BodyItem::ReturnStatement(return_statement) => Some(&return_statement.argument),
        }
    }
}

impl From<BodyItem> for SourceRange {
    fn from(item: BodyItem) -> Self {
        Self::new(item.start(), item.end(), item.module_id())
    }
}

impl From<&BodyItem> for SourceRange {
    fn from(item: &BodyItem) -> Self {
        Self::new(item.start(), item.end(), item.module_id())
    }
}

/// Rename all identifiers in the body items that have the old name to the new given name.
/// `excluded` lists names that must not be renamed (e.g. function params that shadow outer
/// bindings). A name bound by a body item is excluded only for items that appear *after* the
/// item that binds it. So a use-before-declaration (referring to an outer binding) gets renamed;
/// uses after the binding are not. We use `body_item_defined_names` so all bindings are
/// covered (variable declarations, TagDeclarators, LabelledExpression labels, optional function
/// names, etc.).
fn rename_identifiers_in_body(items: &mut [BodyItem], old_name: &str, new_name: &str, excluded: &[&str]) {
    let mut excluded_owned: Vec<String> = excluded.iter().map(|s| s.to_string()).collect();
    for item in items {
        let names_in_this = body_item_defined_names(&*item);
        let shadowed_here = names_in_this.iter().any(|name| name == old_name);
        let excluded_for_this: Vec<&str> = match item {
            BodyItem::VariableDeclaration(_) => excluded_owned.iter().map(String::as_str).collect(),
            _ => {
                let mut v: Vec<&str> = excluded_owned.iter().map(String::as_str).collect();
                for n in &names_in_this {
                    v.push(n.as_str());
                }
                v
            }
        };
        item.rename_identifiers(old_name, new_name, &excluded_for_this);
        excluded_owned.extend(names_in_this);
        if shadowed_here {
            break;
        }
    }
}

/// Collect all names that are defined (bound) by this body item, in order. Used so that
/// rename excludes a name only for items after the one that binds it.
fn body_item_defined_names(item: &BodyItem) -> Vec<String> {
    let mut out = Vec::new();
    match item {
        BodyItem::ImportStatement(_) | BodyItem::TypeDeclaration(_) => {}
        BodyItem::ExpressionStatement(expr_stmt) => {
            collect_defined_names_expr(&expr_stmt.expression, &mut out);
        }
        BodyItem::VariableDeclaration(var_decl) => {
            collect_defined_names_expr(&var_decl.declaration.init, &mut out);
            out.push(var_decl.declaration.id.name.clone());
        }
        BodyItem::ReturnStatement(ret_stmt) => {
            collect_defined_names_expr(&ret_stmt.argument, &mut out);
        }
    }
    out
}

/// Collect all names defined (bound) in an expression: TagDeclarator, LabelledExpression label,
/// optional FunctionExpression name, etc. Mirrors frontend modify::find_defined_names_expr.
fn collect_defined_names_expr(expr: &Expr, out: &mut Vec<String>) {
    match expr {
        Expr::CallExpressionKw(call) => {
            for (_, arg) in call.iter_arguments() {
                collect_defined_names_expr(arg, out);
            }
        }
        Expr::PipeExpression(pipe) => {
            for e in &pipe.body {
                collect_defined_names_expr(e, out);
            }
        }
        Expr::LabelledExpression(labeled) => {
            collect_defined_names_expr(&labeled.expr, out);
            out.push(labeled.label.name.clone());
        }
        Expr::Literal(_) | Expr::Name(_) | Expr::PipeSubstitution(_) | Expr::SketchVar(_) | Expr::None(_) => {}
        Expr::TagDeclarator(tag_decl) => {
            out.push(tag_decl.name.clone());
        }
        Expr::BinaryExpression(bin_expr) => {
            collect_defined_names_binary_part(&bin_expr.left, out);
            collect_defined_names_binary_part(&bin_expr.right, out);
        }
        Expr::FunctionExpression(func) => {
            if let Some(name) = &func.name {
                out.push(name.name.clone());
            }
        }
        Expr::ArrayExpression(array) => {
            for element in &array.elements {
                collect_defined_names_expr(element, out);
            }
        }
        Expr::ArrayRangeExpression(range) => {
            collect_defined_names_expr(&range.start_element, out);
            collect_defined_names_expr(&range.end_element, out);
        }
        Expr::ObjectExpression(obj) => {
            for property in &obj.properties {
                collect_defined_names_expr(&property.value, out);
            }
        }
        Expr::MemberExpression(member) => {
            collect_defined_names_expr(&member.object, out);
            collect_defined_names_expr(&member.property, out);
        }
        Expr::UnaryExpression(unary_expr) => {
            collect_defined_names_binary_part(&unary_expr.argument, out);
        }
        Expr::IfExpression(if_expr) => {
            collect_defined_names_expr(&if_expr.cond, out);
            for else_if in &if_expr.else_ifs {
                collect_defined_names_expr(&else_if.cond, out);
            }
        }
        Expr::AscribedExpression(expr) => {
            collect_defined_names_expr(&expr.expr, out);
        }
    }
}

/// Collect all names defined in a BinaryPart. Mirrors frontend modify::find_defined_names_binary_part.
fn collect_defined_names_binary_part(part: &BinaryPart, out: &mut Vec<String>) {
    match part {
        BinaryPart::Literal(_) | BinaryPart::Name(_) | BinaryPart::SketchVar(_) => {}
        BinaryPart::BinaryExpression(binary_expr) => {
            collect_defined_names_binary_part(&binary_expr.left, out);
            collect_defined_names_binary_part(&binary_expr.right, out);
        }
        BinaryPart::CallExpressionKw(call) => {
            for (_, arg) in call.iter_arguments() {
                collect_defined_names_expr(arg, out);
            }
        }
        BinaryPart::UnaryExpression(unary_expr) => {
            collect_defined_names_binary_part(&unary_expr.argument, out);
        }
        BinaryPart::MemberExpression(member) => {
            collect_defined_names_expr(&member.object, out);
            collect_defined_names_expr(&member.property, out);
        }
        BinaryPart::ArrayExpression(array) => {
            for element in &array.elements {
                collect_defined_names_expr(element, out);
            }
        }
        BinaryPart::ArrayRangeExpression(range) => {
            collect_defined_names_expr(&range.start_element, out);
            collect_defined_names_expr(&range.end_element, out);
        }
        BinaryPart::ObjectExpression(obj) => {
            for property in &obj.properties {
                collect_defined_names_expr(&property.value, out);
            }
        }
        BinaryPart::IfExpression(if_expr) => {
            collect_defined_names_expr(&if_expr.cond, out);
            for else_if in &if_expr.else_ifs {
                collect_defined_names_expr(&else_if.cond, out);
            }
        }
        BinaryPart::AscribedExpression(expr) => {
            collect_defined_names_expr(&expr.expr, out);
        }
    }
}

/// An expression can be evaluated to yield a single KCL value.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
#[allow(clippy::large_enum_variant)]
pub enum Expr {
    Literal(BoxNode<Literal>),
    Name(BoxNode<Name>),
    TagDeclarator(BoxNode<TagDeclarator>),
    BinaryExpression(BoxNode<BinaryExpression>),
    FunctionExpression(BoxNode<FunctionExpression>),
    CallExpressionKw(BoxNode<CallExpressionKw>),
    PipeExpression(BoxNode<PipeExpression>),
    PipeSubstitution(BoxNode<PipeSubstitution>),
    ArrayExpression(BoxNode<ArrayExpression>),
    ArrayRangeExpression(BoxNode<ArrayRangeExpression>),
    ObjectExpression(BoxNode<ObjectExpression>),
    MemberExpression(BoxNode<MemberExpression>),
    UnaryExpression(BoxNode<UnaryExpression>),
    IfExpression(BoxNode<IfExpression>),
    LabelledExpression(BoxNode<LabelledExpression>),
    AscribedExpression(BoxNode<AscribedExpression>),
    SketchVar(BoxNode<SketchVar>),
    None(Node<KclNone>),
}

impl Expr {
    pub fn get_lsp_folding_range(&self) -> Option<FoldingRange> {
        let mut recasted = String::new();
        self.recast(
            &mut recasted,
            &FormatOptions::default(),
            0,
            crate::unparser::ExprContext::Other,
        );
        let mut lines = recasted.lines();
        let first_line = lines.next()?;
        lines.next()?; // Only fold multiline expressions.

        Some(FoldingRange {
            start_line: (self.start() + first_line.len()) as u32,
            start_character: None,
            end_line: self.end() as u32,
            end_character: None,
            kind: Some(FoldingRangeKind::Region),
            collapsed_text: Some(first_line.to_owned()),
        })
    }

    // Get the non code meta for the value.
    pub fn get_non_code_meta(&self) -> Option<&NonCodeMeta> {
        match self {
            Expr::BinaryExpression(_bin_exp) => None,
            Expr::ArrayExpression(_array_exp) => None,
            Expr::ArrayRangeExpression(_array_exp) => None,
            Expr::ObjectExpression(_obj_exp) => None,
            Expr::MemberExpression(_mem_exp) => None,
            Expr::Literal(_literal) => None,
            Expr::FunctionExpression(_func_exp) => None,
            Expr::CallExpressionKw(call) => call.sketch_block().map(|_| &call.non_code_meta),
            Expr::Name(_ident) => None,
            Expr::TagDeclarator(_tag) => None,
            Expr::PipeExpression(pipe_exp) => Some(&pipe_exp.non_code_meta),
            Expr::UnaryExpression(_unary_exp) => None,
            Expr::PipeSubstitution(_pipe_substitution) => None,
            Expr::IfExpression(_) => None,
            Expr::LabelledExpression(expr) => expr.expr.get_non_code_meta(),
            Expr::AscribedExpression(expr) => expr.expr.get_non_code_meta(),
            Expr::SketchVar(_) => None,
            Expr::None(_none) => None,
        }
    }

    pub fn replace_value(&mut self, source_range: SourceRange, new_value: Expr) {
        if source_range == self.clone().into() {
            *self = new_value;
            return;
        }

        match self {
            Expr::BinaryExpression(bin_exp) => bin_exp.replace_value(source_range, new_value),
            Expr::ArrayExpression(array_exp) => array_exp.replace_value(source_range, new_value),
            Expr::ArrayRangeExpression(array_range) => array_range.replace_value(source_range, new_value),
            Expr::ObjectExpression(obj_exp) => obj_exp.replace_value(source_range, new_value),
            Expr::MemberExpression(_) => {}
            Expr::Literal(_) => {}
            Expr::FunctionExpression(func_exp) => func_exp.replace_value(source_range, new_value),
            Expr::CallExpressionKw(call_exp) => call_exp.replace_value(source_range, new_value),
            Expr::Name(_) => {}
            Expr::TagDeclarator(_) => {}
            Expr::PipeExpression(pipe_exp) => pipe_exp.replace_value(source_range, new_value),
            Expr::UnaryExpression(unary_exp) => unary_exp.replace_value(source_range, new_value),
            Expr::IfExpression(_) => {}
            Expr::PipeSubstitution(_) => {}
            Expr::LabelledExpression(expr) => expr.expr.replace_value(source_range, new_value),
            Expr::AscribedExpression(expr) => expr.expr.replace_value(source_range, new_value),
            Expr::SketchVar(_) => {}
            Expr::None(_) => {}
        }
    }

    pub fn start(&self) -> usize {
        match self {
            Expr::Literal(literal) => literal.start,
            Expr::Name(identifier) => identifier.start,
            Expr::TagDeclarator(tag) => tag.start,
            Expr::BinaryExpression(binary_expression) => binary_expression.start,
            Expr::FunctionExpression(function_expression) => function_expression.start,
            Expr::CallExpressionKw(call_expression) => call_expression.start,
            Expr::PipeExpression(pipe_expression) => pipe_expression.start,
            Expr::PipeSubstitution(pipe_substitution) => pipe_substitution.start,
            Expr::ArrayExpression(array_expression) => array_expression.start,
            Expr::ArrayRangeExpression(array_range) => array_range.start,
            Expr::ObjectExpression(object_expression) => object_expression.start,
            Expr::MemberExpression(member_expression) => member_expression.start,
            Expr::UnaryExpression(unary_expression) => unary_expression.start,
            Expr::IfExpression(expr) => expr.start,
            Expr::LabelledExpression(expr) => expr.start,
            Expr::AscribedExpression(expr) => expr.start,
            Expr::SketchVar(expr) => expr.start,
            Expr::None(none) => none.start,
        }
    }

    pub fn end(&self) -> usize {
        match self {
            Expr::Literal(literal) => literal.end,
            Expr::Name(identifier) => identifier.end,
            Expr::TagDeclarator(tag) => tag.end,
            Expr::BinaryExpression(binary_expression) => binary_expression.end,
            Expr::FunctionExpression(function_expression) => function_expression.end,
            Expr::CallExpressionKw(call_expression) => call_expression.end,
            Expr::PipeExpression(pipe_expression) => pipe_expression.end,
            Expr::PipeSubstitution(pipe_substitution) => pipe_substitution.end,
            Expr::ArrayExpression(array_expression) => array_expression.end,
            Expr::ArrayRangeExpression(array_range) => array_range.end,
            Expr::ObjectExpression(object_expression) => object_expression.end,
            Expr::MemberExpression(member_expression) => member_expression.end,
            Expr::UnaryExpression(unary_expression) => unary_expression.end,
            Expr::IfExpression(expr) => expr.end,
            Expr::LabelledExpression(expr) => expr.end,
            Expr::AscribedExpression(expr) => expr.end,
            Expr::SketchVar(expr) => expr.end,
            Expr::None(none) => none.end,
        }
    }

    pub(crate) fn node_path(&self) -> Option<&NodePath> {
        match self {
            Expr::Literal(node) => node.node_path.as_ref(),
            Expr::Name(node) => node.node_path.as_ref(),
            Expr::TagDeclarator(node) => node.node_path.as_ref(),
            Expr::BinaryExpression(node) => node.node_path.as_ref(),
            Expr::FunctionExpression(node) => node.node_path.as_ref(),
            Expr::CallExpressionKw(node) => node.node_path.as_ref(),
            Expr::PipeExpression(node) => node.node_path.as_ref(),
            Expr::PipeSubstitution(node) => node.node_path.as_ref(),
            Expr::ArrayExpression(node) => node.node_path.as_ref(),
            Expr::ArrayRangeExpression(node) => node.node_path.as_ref(),
            Expr::ObjectExpression(node) => node.node_path.as_ref(),
            Expr::MemberExpression(node) => node.node_path.as_ref(),
            Expr::UnaryExpression(node) => node.node_path.as_ref(),
            Expr::IfExpression(node) => node.node_path.as_ref(),
            Expr::LabelledExpression(node) => node.node_path.as_ref(),
            Expr::AscribedExpression(node) => node.node_path.as_ref(),
            Expr::SketchVar(node) => node.node_path.as_ref(),
            Expr::None(node) => node.node_path.as_ref(),
        }
    }

    fn contains_range(&self, range: &SourceRange) -> bool {
        let expr_range = SourceRange::from(self);
        expr_range.contains_range(range)
    }

    /// Rename all identifiers that have the old name to the new given name.
    fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        match self {
            Expr::Literal(_literal) => {}
            Expr::Name(identifier) => {
                if !excluded.contains(&old_name) {
                    identifier.rename(old_name, new_name);
                }
            }
            Expr::TagDeclarator(_tag) => {
                // TagDeclarators introduce new bindings. Renaming other symbols should not
                // rewrite the tag's identifier, so we intentionally skip them here.
            }
            Expr::BinaryExpression(binary_expression) => {
                binary_expression.rename_identifiers(old_name, new_name, excluded);
            }
            Expr::FunctionExpression(function_expression) => {
                function_expression.rename_identifiers(old_name, new_name, excluded);
            }
            Expr::CallExpressionKw(call_expression) => {
                call_expression.rename_identifiers(old_name, new_name, excluded);
            }
            Expr::PipeExpression(pipe_expression) => {
                pipe_expression.rename_identifiers(old_name, new_name, excluded);
            }
            Expr::PipeSubstitution(_) => {}
            Expr::ArrayExpression(array_expression) => {
                array_expression.rename_identifiers(old_name, new_name, excluded);
            }
            Expr::ArrayRangeExpression(array_range) => {
                array_range.rename_identifiers(old_name, new_name, excluded);
            }
            Expr::ObjectExpression(object_expression) => {
                object_expression.rename_identifiers(old_name, new_name, excluded);
            }
            Expr::MemberExpression(member_expression) => {
                member_expression.rename_identifiers(old_name, new_name, excluded);
            }
            Expr::UnaryExpression(unary_expression) => {
                unary_expression.rename_identifiers(old_name, new_name, excluded);
            }
            Expr::IfExpression(expr) => expr.rename_identifiers(old_name, new_name, excluded),
            Expr::LabelledExpression(expr) => {
                expr.expr.rename_identifiers(old_name, new_name, excluded);
            }
            Expr::AscribedExpression(expr) => {
                expr.expr.rename_identifiers(old_name, new_name, excluded);
            }
            Expr::SketchVar(_) => {}
            Expr::None(_) => {}
        }
    }

    /// Get the constraint level for an expression.
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        match self {
            Expr::Literal(literal) => literal.get_constraint_level(),
            Expr::Name(identifier) => identifier.get_constraint_level(),
            Expr::TagDeclarator(tag) => tag.get_constraint_level(),
            Expr::BinaryExpression(binary_expression) => binary_expression.get_constraint_level(),

            Expr::FunctionExpression(function_identifier) => function_identifier.get_constraint_level(),
            Expr::CallExpressionKw(call_expression) => call_expression.get_constraint_level(),
            Expr::PipeExpression(pipe_expression) => pipe_expression.get_constraint_level(),
            Expr::PipeSubstitution(pipe_substitution) => ConstraintLevel::Ignore {
                source_ranges: vec![pipe_substitution.into()],
            },
            Expr::ArrayExpression(array_expression) => array_expression.get_constraint_level(),
            Expr::ArrayRangeExpression(array_range) => array_range.get_constraint_level(),
            Expr::ObjectExpression(object_expression) => object_expression.get_constraint_level(),
            Expr::MemberExpression(member_expression) => member_expression.get_constraint_level(),
            Expr::UnaryExpression(unary_expression) => unary_expression.get_constraint_level(),
            Expr::IfExpression(expr) => expr.get_constraint_level(),
            Expr::LabelledExpression(expr) => expr.expr.get_constraint_level(),
            Expr::AscribedExpression(expr) => expr.expr.get_constraint_level(),
            Expr::SketchVar(expr) => expr.get_constraint_level(),
            Expr::None(none) => none.get_constraint_level(),
        }
    }

    pub fn literal_bool(&self) -> Option<bool> {
        match self {
            Expr::Literal(lit) => match lit.value {
                LiteralValue::Bool(b) => Some(b),
                _ => None,
            },
            _ => None,
        }
    }

    pub fn literal_num(&self) -> Option<(f64, NumericSuffix)> {
        match self {
            Expr::Literal(lit) => match lit.value {
                LiteralValue::Number { value, suffix } => Some((value, suffix)),
                _ => None,
            },
            _ => None,
        }
    }

    pub fn literal_str(&self) -> Option<&str> {
        match self {
            Expr::Literal(lit) => match &lit.value {
                LiteralValue::String(s) => Some(s),
                _ => None,
            },
            _ => None,
        }
    }

    pub fn ident_name(&self) -> Option<&str> {
        match self {
            Expr::Name(name) => name.local_ident().map(|n| n.inner),
            _ => None,
        }
    }

    /// If we have a named function expression, return the name being declared.
    /// This is a purely lexical check to handle the fact that we copy the fn
    /// variable declaration name to the function expression name while parsing.
    pub fn fn_declaring_name(&self) -> Option<&str> {
        match self {
            Expr::Literal(_) => None,
            Expr::Name(_) => None,
            Expr::TagDeclarator(_) => None,
            Expr::BinaryExpression(_) => None,
            Expr::FunctionExpression(func) => func.name.as_ref().map(|name| name.name.as_str()),
            Expr::CallExpressionKw(_) => None,
            Expr::PipeExpression(_) => None,
            Expr::PipeSubstitution(_) => None,
            Expr::ArrayExpression(_) => None,
            Expr::ArrayRangeExpression(_) => None,
            Expr::ObjectExpression(_) => None,
            Expr::MemberExpression(_) => None,
            Expr::UnaryExpression(_) => None,
            Expr::IfExpression(_) => None,
            Expr::LabelledExpression(node) => node.expr.fn_declaring_name(),
            Expr::AscribedExpression(node) => node.expr.fn_declaring_name(),
            Expr::SketchVar(_) => None,
            Expr::None(_) => None,
        }
    }
}

impl From<Expr> for SourceRange {
    fn from(value: Expr) -> Self {
        Self::new(value.start(), value.end(), value.module_id())
    }
}

impl From<&Expr> for SourceRange {
    fn from(value: &Expr) -> Self {
        Self::new(value.start(), value.end(), value.module_id())
    }
}

impl From<&BinaryPart> for Expr {
    fn from(value: &BinaryPart) -> Self {
        match value {
            BinaryPart::Literal(literal) => Expr::Literal(literal.clone()),
            BinaryPart::Name(name) => Expr::Name(name.clone()),
            BinaryPart::BinaryExpression(binary_expression) => Expr::BinaryExpression(binary_expression.clone()),
            BinaryPart::CallExpressionKw(call_expression) => Expr::CallExpressionKw(call_expression.clone()),
            BinaryPart::UnaryExpression(unary_expression) => Expr::UnaryExpression(unary_expression.clone()),
            BinaryPart::MemberExpression(member_expression) => Expr::MemberExpression(member_expression.clone()),
            BinaryPart::ArrayExpression(e) => Expr::ArrayExpression(e.clone()),
            BinaryPart::ArrayRangeExpression(e) => Expr::ArrayRangeExpression(e.clone()),
            BinaryPart::ObjectExpression(e) => Expr::ObjectExpression(e.clone()),
            BinaryPart::IfExpression(e) => Expr::IfExpression(e.clone()),
            BinaryPart::AscribedExpression(e) => Expr::AscribedExpression(e.clone()),
            BinaryPart::SketchVar(e) => Expr::SketchVar(e.clone()),
        }
    }
}

impl TryFrom<Expr> for BinaryPart {
    type Error = String;

    fn try_from(expr: Expr) -> Result<Self, Self::Error> {
        match expr {
            Expr::Literal(n) => Ok(BinaryPart::Literal(n)),
            Expr::Name(n) => Ok(BinaryPart::Name(n)),
            Expr::BinaryExpression(n) => Ok(BinaryPart::BinaryExpression(n)),
            Expr::CallExpressionKw(n) => Ok(BinaryPart::CallExpressionKw(n)),
            Expr::UnaryExpression(n) => Ok(BinaryPart::UnaryExpression(n)),
            Expr::MemberExpression(n) => Ok(BinaryPart::MemberExpression(n)),
            Expr::ArrayExpression(n) => Ok(BinaryPart::ArrayExpression(n)),
            Expr::ArrayRangeExpression(n) => Ok(BinaryPart::ArrayRangeExpression(n)),
            Expr::ObjectExpression(n) => Ok(BinaryPart::ObjectExpression(n)),
            Expr::IfExpression(n) => Ok(BinaryPart::IfExpression(n)),
            Expr::AscribedExpression(n) => Ok(BinaryPart::AscribedExpression(n)),
            Expr::SketchVar(n) => Ok(BinaryPart::SketchVar(n)),
            other => Err(format!("Expression type cannot be converted to BinaryPart: {other:?}")),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct LabelledExpression {
    pub expr: Expr,
    pub label: Node<Identifier>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl LabelledExpression {
    pub(crate) fn new(expr: Expr, label: Node<Identifier>) -> Node<LabelledExpression> {
        let start = expr.start();
        let end = label.end;
        let module_id = expr.module_id();
        Node::new(
            LabelledExpression {
                expr,
                label,
                digest: None,
            },
            start,
            end,
            module_id,
        )
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct AscribedExpression {
    pub expr: Expr,
    pub ty: Node<Type>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl AscribedExpression {
    pub(crate) fn new(expr: Expr, ty: Node<Type>) -> Node<AscribedExpression> {
        let start = expr.start();
        let end = ty.end;
        let module_id = expr.module_id();
        Node::new(AscribedExpression { expr, ty, digest: None }, start, end, module_id)
    }
}

#[derive(Debug, Default, Clone, Copy, Deserialize, Serialize, PartialEq, Eq, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum StaticBlockContext {
    #[default]
    ByCalleeName,
    General,
    Sketch,
}

impl StaticBlockContext {
    fn is_default(&self) -> bool {
        *self == Self::default()
    }
}

#[derive(Debug, Default, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct Block {
    /// Sketch preview stops execution after evaluating the block under edit.
    #[serde(skip)]
    pub is_being_edited: bool,
    // Editor classification when lexical resolution differs from the bare spelling.
    #[serde(
        default,
        rename = "staticContext",
        skip_serializing_if = "StaticBlockContext::is_default"
    )]
    pub static_context: StaticBlockContext,
    pub items: Vec<BodyItem>,
    #[serde(default, skip_serializing_if = "NonCodeMeta::is_empty")]
    pub non_code_meta: NonCodeMeta,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inner_attrs: NodeList<Annotation>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl From<Program> for Block {
    fn from(program: Program) -> Self {
        Block {
            items: program.body,
            is_being_edited: false,
            static_context: StaticBlockContext::default(),
            non_code_meta: program.non_code_meta,
            inner_attrs: program.inner_attrs,
            digest: None,
        }
    }
}

impl CodeBlock for Node<Block> {
    fn body(&self) -> &Vec<BodyItem> {
        &self.items
    }

    fn body_mut(&mut self) -> &mut Vec<BodyItem> {
        &mut self.items
    }

    fn non_code_meta_mut(&mut self) -> &mut NonCodeMeta {
        &mut self.non_code_meta
    }

    fn to_source_range(&self) -> SourceRange {
        SourceRange::new(self.start, self.end, self.module_id)
    }
}

impl Block {
    fn replace_value(&mut self, source_range: SourceRange, new_value: Expr) {
        for item in &mut self.items {
            item.replace_value(source_range, new_value.clone());
        }
    }

    fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        rename_identifiers_in_body(&mut self.items, old_name, new_name, excluded);
    }

    /// Returns the body item that includes the given character position.
    fn get_body_item_for_position(&self, pos: usize) -> Option<&BodyItem> {
        for item in &self.items {
            let source_range = SourceRange::from(item);
            if source_range.contains(pos) {
                return Some(item);
            }
        }

        None
    }

    /// Returns an Expr that includes the given character position.
    pub fn get_expr_for_position(&self, pos: usize) -> Option<&Expr> {
        let item = self.get_body_item_for_position(pos)?;

        item.get_expr_for_position(pos)
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct SketchVar {
    pub initial: Option<BoxNode<NumericLiteral>>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl Node<SketchVar> {
    /// Get the constraint level for this variable.
    /// Variables are always not constrained.
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        ConstraintLevel::None {
            source_ranges: vec![self.into()],
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub enum BinaryPart {
    Literal(BoxNode<Literal>),
    Name(BoxNode<Name>),
    BinaryExpression(BoxNode<BinaryExpression>),
    CallExpressionKw(BoxNode<CallExpressionKw>),
    UnaryExpression(BoxNode<UnaryExpression>),
    MemberExpression(BoxNode<MemberExpression>),
    ArrayExpression(BoxNode<ArrayExpression>),
    ArrayRangeExpression(BoxNode<ArrayRangeExpression>),
    ObjectExpression(BoxNode<ObjectExpression>),
    IfExpression(BoxNode<IfExpression>),
    AscribedExpression(BoxNode<AscribedExpression>),
    SketchVar(BoxNode<SketchVar>),
}

impl From<BinaryPart> for SourceRange {
    fn from(value: BinaryPart) -> Self {
        Self::new(value.start(), value.end(), value.module_id())
    }
}

impl From<&BinaryPart> for SourceRange {
    fn from(value: &BinaryPart) -> Self {
        Self::new(value.start(), value.end(), value.module_id())
    }
}

impl BinaryPart {
    /// Get the constraint level.
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        match self {
            BinaryPart::Literal(literal) => literal.get_constraint_level(),
            BinaryPart::Name(identifier) => identifier.get_constraint_level(),
            BinaryPart::BinaryExpression(binary_expression) => binary_expression.get_constraint_level(),
            BinaryPart::CallExpressionKw(call_expression) => call_expression.get_constraint_level(),
            BinaryPart::UnaryExpression(unary_expression) => unary_expression.get_constraint_level(),
            BinaryPart::MemberExpression(member_expression) => member_expression.get_constraint_level(),
            BinaryPart::ArrayExpression(e) => e.get_constraint_level(),
            BinaryPart::ArrayRangeExpression(e) => e.get_constraint_level(),
            BinaryPart::ObjectExpression(e) => e.get_constraint_level(),
            BinaryPart::IfExpression(e) => e.get_constraint_level(),
            BinaryPart::AscribedExpression(e) => e.expr.get_constraint_level(),
            BinaryPart::SketchVar(e) => e.get_constraint_level(),
        }
    }

    pub fn replace_value(&mut self, source_range: SourceRange, new_value: Expr) {
        match self {
            BinaryPart::Literal(_) => {}
            BinaryPart::Name(_) => {}
            BinaryPart::BinaryExpression(binary_expression) => binary_expression.replace_value(source_range, new_value),
            BinaryPart::CallExpressionKw(call_expression) => call_expression.replace_value(source_range, new_value),
            BinaryPart::UnaryExpression(unary_expression) => unary_expression.replace_value(source_range, new_value),
            BinaryPart::MemberExpression(_) => {}
            BinaryPart::ArrayExpression(e) => e.replace_value(source_range, new_value),
            BinaryPart::ArrayRangeExpression(e) => e.replace_value(source_range, new_value),
            BinaryPart::ObjectExpression(e) => e.replace_value(source_range, new_value),
            BinaryPart::IfExpression(e) => e.replace_value(source_range, new_value),
            BinaryPart::AscribedExpression(e) => e.expr.replace_value(source_range, new_value),
            BinaryPart::SketchVar(_) => {}
        }
    }

    pub fn start(&self) -> usize {
        match self {
            BinaryPart::Literal(literal) => literal.start,
            BinaryPart::Name(identifier) => identifier.start,
            BinaryPart::BinaryExpression(binary_expression) => binary_expression.start,
            BinaryPart::CallExpressionKw(call_expression) => call_expression.start,
            BinaryPart::UnaryExpression(unary_expression) => unary_expression.start,
            BinaryPart::MemberExpression(member_expression) => member_expression.start,
            BinaryPart::ArrayExpression(e) => e.start,
            BinaryPart::ArrayRangeExpression(e) => e.start,
            BinaryPart::ObjectExpression(e) => e.start,
            BinaryPart::IfExpression(e) => e.start,
            BinaryPart::AscribedExpression(e) => e.start,
            BinaryPart::SketchVar(e) => e.start,
        }
    }

    pub fn end(&self) -> usize {
        match self {
            BinaryPart::Literal(literal) => literal.end,
            BinaryPart::Name(identifier) => identifier.end,
            BinaryPart::BinaryExpression(binary_expression) => binary_expression.end,
            BinaryPart::CallExpressionKw(call_expression) => call_expression.end,
            BinaryPart::UnaryExpression(unary_expression) => unary_expression.end,
            BinaryPart::MemberExpression(member_expression) => member_expression.end,
            BinaryPart::ArrayExpression(e) => e.end,
            BinaryPart::ArrayRangeExpression(e) => e.end,
            BinaryPart::ObjectExpression(e) => e.end,
            BinaryPart::IfExpression(e) => e.end,
            BinaryPart::AscribedExpression(e) => e.end,
            BinaryPart::SketchVar(e) => e.end,
        }
    }

    /// Rename all identifiers that have the old name to the new given name.
    fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        match self {
            BinaryPart::Literal(_literal) => {}
            BinaryPart::Name(identifier) => {
                if !excluded.contains(&old_name) {
                    identifier.rename(old_name, new_name);
                }
            }
            BinaryPart::BinaryExpression(binary_expression) => {
                binary_expression.rename_identifiers(old_name, new_name, excluded);
            }
            BinaryPart::CallExpressionKw(call_expression) => {
                call_expression.rename_identifiers(old_name, new_name, excluded);
            }
            BinaryPart::UnaryExpression(unary_expression) => {
                unary_expression.rename_identifiers(old_name, new_name, excluded);
            }
            BinaryPart::MemberExpression(member_expression) => {
                member_expression.rename_identifiers(old_name, new_name, excluded);
            }
            BinaryPart::ArrayExpression(e) => {
                e.rename_identifiers(old_name, new_name, excluded);
            }
            BinaryPart::ArrayRangeExpression(e) => {
                e.rename_identifiers(old_name, new_name, excluded);
            }
            BinaryPart::ObjectExpression(e) => {
                e.rename_identifiers(old_name, new_name, excluded);
            }
            BinaryPart::IfExpression(if_expression) => {
                if_expression.rename_identifiers(old_name, new_name, excluded);
            }
            BinaryPart::AscribedExpression(e) => {
                e.expr.rename_identifiers(old_name, new_name, excluded);
            }
            BinaryPart::SketchVar(_) => {}
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct NonCodeNode {
    pub value: NonCodeValue,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl NonCodeNode {
    #[cfg(test)]
    pub fn value(&self) -> String {
        match &self.value {
            NonCodeValue::InlineComment { value, style: _ } => value.clone(),
            NonCodeValue::BlockComment { value, style: _ } => value.clone(),
            NonCodeValue::NewLine => "\n\n".to_string(),
        }
    }

    fn is_comment(&self) -> bool {
        match self.value {
            NonCodeValue::InlineComment { .. } => true,
            NonCodeValue::BlockComment { .. } => true,
            NonCodeValue::NewLine => false,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub enum CommentStyle {
    /// Like // foo
    Line,
    /// Like /* foo */
    Block,
}

impl CommentStyle {
    pub fn render_comment(&self, comment: &str) -> String {
        match self {
            CommentStyle::Line => {
                let comment = comment.trim();
                let mut result = "//".to_owned();
                if !comment.is_empty() && !comment.starts_with('/') {
                    result.push(' ');
                }
                result.push_str(comment);
                result
            }
            CommentStyle::Block => format!("/* {comment} */"),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type", rename_all = "camelCase")]
#[allow(clippy::large_enum_variant)]
pub enum NonCodeValue {
    /// An inline comment.
    /// Here are examples:
    /// `1 + 1 // This is an inline comment`.
    /// `1 + 1 /* Here's another */`.
    InlineComment {
        value: String,
        style: CommentStyle,
    },
    /// A block comment.
    /// An example of this is the following:
    /// ```no_run
    /// /* This is a
    /// block comment */
    /// 1 + 1
    /// ```
    /// Now this is important. The block comment is attached to the next line.
    /// This is always the case.
    BlockComment {
        value: String,
        style: CommentStyle,
    },
    // A new line like `\n\n` NOT a new line like `\n`.
    // i.e. an empty line, not just the ending of a non-empty line.
    // This is also not a comment.
    NewLine,
}

#[derive(Debug, Default, Clone, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct NonCodeMeta {
    pub non_code_nodes: BTreeMap<usize, NodeList<NonCodeNode>>,
    pub start_nodes: NodeList<NonCodeNode>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl NonCodeMeta {
    /// Does this contain anything?
    pub fn is_empty(&self) -> bool {
        self.non_code_nodes.is_empty() && self.start_nodes.is_empty()
    }

    /// How many non-code values does this have?
    pub fn non_code_nodes_len(&self) -> usize {
        self.non_code_nodes.values().map(|x| x.len()).sum()
    }

    pub fn insert(&mut self, i: usize, new: Node<NonCodeNode>) {
        self.non_code_nodes.entry(i).or_default().push(new);
    }

    pub fn in_comment(&self, pos: usize) -> bool {
        if self
            .start_nodes
            .iter()
            .filter(|node| node.is_comment())
            .any(|node| node.contains(pos))
        {
            return true;
        }

        self.non_code_nodes.iter().any(|(_, nodes)| {
            nodes
                .iter()
                .filter(|node| node.is_comment())
                .any(|node| node.contains(pos))
        })
    }

    /// The source range of a comment node should start at a '/', because both
    /// styles of comments (// line comments and /* block comments */) start
    /// with a /.
    /// If a comment does NOT start with a /, that likely indicates an off-by-one
    /// error, or some other kindof inaccurate source range. This is bad, because the
    /// LSP won't offer suggestions if it thinks the user is in a comment.
    /// So inaccurate comment start/ends could cause disabling autocompletion.
    pub fn comment_start_is_accurate(&self, str: &[u8]) -> bool {
        for nodes in self.non_code_nodes.values() {
            for node in nodes {
                match node.inner.value {
                    NonCodeValue::InlineComment { .. } => {
                        if str[node.start] != b'/' {
                            eprintln!("{:?}", node);
                            return false;
                        }
                    }
                    NonCodeValue::BlockComment { .. } => {
                        if str[node.start] != b'/' {
                            eprintln!("{:?}", node);
                            return false;
                        }
                    }
                    NonCodeValue::NewLine => {}
                }
            }
        }
        true
    }

    /// Split non-code metadata at the given body index. Returns the
    /// `NonCodeMeta` for `body[..split]` and mutates `self` in place to
    /// become the metadata for `body[split..]`.
    ///
    /// The key convention is that `non_code_nodes[k]` holds comments
    /// *after* `body[k]` (equivalently, *before* `body[k+1]`).
    ///
    /// Keys `0..split-1` go to the left side (they sit between/after
    /// elements that were all drained). Keys `split..` stay on the
    /// right side, re-keyed by subtracting `split`.
    pub fn split_at(&mut self, split: usize) -> NonCodeMeta {
        // Comments before body[0] belong to the left (extracted) side.
        let left_start = std::mem::take(&mut self.start_nodes);

        // Partition non_code_nodes by key.
        let mut left_nodes = BTreeMap::new();
        let mut right_nodes = BTreeMap::new();

        for (k, v) in std::mem::take(&mut self.non_code_nodes) {
            if k < split {
                // After an element that moved to the left side.
                left_nodes.insert(k, v);
            } else {
                // After an element that stays on the right side, re-keyed.
                right_nodes.insert(k - split, v);
            }
        }

        self.start_nodes = Default::default();
        self.non_code_nodes = right_nodes;
        self.digest = None;

        NonCodeMeta {
            non_code_nodes: left_nodes,
            start_nodes: left_start,
            digest: None,
        }
    }

    /// Get the non-code meta immediately before the ith node in the AST that self is attached to.
    ///
    /// Returns an empty slice if there is no non-code metadata associated with the node.
    pub fn get(&self, i: usize) -> &[Node<NonCodeNode>] {
        if i == 0 {
            &self.start_nodes
        } else if let Some(meta) = self.non_code_nodes.get(&(i - 1)) {
            meta
        } else {
            &[]
        }
    }
}

// implement Deserialize manually because we to force the keys of non_code_nodes to be usize
// and by default the ts type { [statementIndex: number]: NonCodeNode } serializes to a string i.e. "0", "1", etc.
impl<'de> Deserialize<'de> for NonCodeMeta {
    fn deserialize<D>(deserializer: D) -> Result<NonCodeMeta, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct NonCodeMetaHelper {
            non_code_nodes: HashMap<String, NodeList<NonCodeNode>>,
            start_nodes: NodeList<NonCodeNode>,
        }

        let helper = NonCodeMetaHelper::deserialize(deserializer)?;
        let non_code_nodes = helper
            .non_code_nodes
            .into_iter()
            .map(|(key, value)| Ok((key.parse().map_err(serde::de::Error::custom)?, value)))
            .collect::<Result<BTreeMap<_, _>, _>>()?;
        Ok(NonCodeMeta {
            non_code_nodes,
            start_nodes: helper.start_nodes,
            digest: None,
        })
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct Annotation {
    pub name: Option<Node<Identifier>>,
    pub properties: Option<Vec<Node<ObjectProperty>>>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl Annotation {
    // Creates a named annotation with an empty (but present) property list, `@name()`.
    pub fn new(name: &str) -> Node<Self> {
        Node::no_src(Annotation {
            name: Some(Identifier::new(name)),
            properties: Some(vec![]),
            digest: None,
        })
    }

    pub fn is_inner(&self) -> bool {
        self.name.is_some()
    }

    pub fn name(&self) -> Option<&str> {
        self.name.as_ref().map(|n| &*n.name)
    }

    pub(crate) fn add_or_update(&mut self, label: &str, value: Expr) {
        match &mut self.properties {
            Some(props) => match props.iter_mut().find(|p| p.key.name == label) {
                Some(p) => {
                    p.value = value;
                    p.digest = None;
                }
                None => props.push(ObjectProperty::new(Identifier::new(label), value)),
            },
            None => self.properties = Some(vec![ObjectProperty::new(Identifier::new(label), value)]),
        }
    }

    /// Get a property by name. This is O(n) in the number of properties.
    pub(crate) fn property(&self, name: &str) -> Option<&Node<ObjectProperty>> {
        match &self.properties {
            Some(props) => props.iter().find(|p| p.key.name == name),
            None => None,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct ImportItem {
    /// Name of the item to import.
    pub name: Node<Identifier>,
    /// Rename the item using an identifier after `as`.
    pub alias: Option<Node<Identifier>>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl Node<ImportItem> {
    pub fn rename_symbol(&mut self, new_name: &str, pos: usize) -> Option<String> {
        match &mut self.alias {
            Some(alias) => {
                let alias_source_range = SourceRange::from(&*alias);
                if !alias_source_range.contains(pos) {
                    return None;
                }
                let old_name = std::mem::replace(&mut alias.name, new_name.to_owned());
                Some(old_name)
            }
            None => {
                let use_source_range = SourceRange::from(&*self);
                if use_source_range.contains(pos) {
                    self.alias = Some(Identifier::new(new_name));
                }
                // Return implicit name.
                Some(self.name.name.to_owned())
            }
        }
    }
}

impl ImportItem {
    pub fn identifier(&self) -> &str {
        match &self.alias {
            Some(alias) => &alias.name,
            None => &self.name.name,
        }
    }

    pub fn rename_identifiers(&mut self, old_name: &str, new_name: &str, _excluded: &[&str]) {
        if let Some(alias) = &mut self.alias {
            alias.rename(old_name, new_name);
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
#[allow(clippy::large_enum_variant)]
pub enum ImportSelector {
    /// A comma-separated list of names and possible aliases to import (may be a single item, but never zero).
    /// E.g., `import bar as baz from "foo.kcl"`
    List { items: NodeList<ImportItem> },
    /// Import all public items from a module.
    /// E.g., `import * from "foo.kcl"`
    Glob(Node<()>),
    /// Import the module itself (the param is an optional alias).
    /// E.g., `import "foo.kcl" as bar`
    None { alias: Option<Node<Identifier>> },
}

impl ImportSelector {
    pub fn rename_symbol(&mut self, new_name: &str, pos: usize) -> Option<String> {
        match self {
            ImportSelector::List { items } => {
                for item in items {
                    let source_range = SourceRange::from(&*item);
                    if source_range.contains(pos) {
                        let old_name = item.rename_symbol(new_name, pos);
                        if old_name.is_some() {
                            return old_name;
                        }
                    }
                }
                None
            }
            ImportSelector::Glob(_) => None,
            ImportSelector::None { alias: None } => None,
            ImportSelector::None { alias: Some(alias) } => {
                let alias_source_range = SourceRange::from(&*alias);
                if !alias_source_range.contains(pos) {
                    return None;
                }
                let old_name = std::mem::replace(&mut alias.name, new_name.to_owned());
                Some(old_name)
            }
        }
    }

    pub fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        match self {
            ImportSelector::List { items } => {
                for item in items {
                    item.rename_identifiers(old_name, new_name, excluded);
                }
            }
            ImportSelector::Glob(_) => {}
            ImportSelector::None { alias: None } => {}
            ImportSelector::None { alias: Some(alias) } => alias.rename(old_name, new_name),
        }
    }

    pub fn exposes_imported_name(&self) -> bool {
        matches!(self, ImportSelector::None { alias: None })
    }

    pub fn imports_items(&self) -> bool {
        !matches!(self, ImportSelector::None { .. })
    }
}

#[derive(Clone, Eq, PartialEq, Debug, Deserialize, Serialize, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub enum ImportPath {
    Kcl { filename: TypedPath },
    Foreign { path: TypedPath },
    Std { path: Vec<String> },
}

impl fmt::Display for ImportPath {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ImportPath::Kcl { filename: s } | ImportPath::Foreign { path: s } => write!(f, "{s}"),
            ImportPath::Std { path } => write!(f, "{}", path.join("::")),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct ImportStatement {
    pub selector: ImportSelector,
    pub path: ImportPath,
    #[serde(default, skip_serializing_if = "ItemVisibility::is_default")]
    pub visibility: ItemVisibility,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl Node<ImportStatement> {
    pub fn get_variable(&self, name: &str) -> bool {
        match &self.selector {
            ImportSelector::List { items } => {
                for import_item in items {
                    if import_item.identifier() == name {
                        return true;
                    }
                }
                false
            }
            ImportSelector::Glob(_) => false,
            ImportSelector::None { .. } => name == self.module_name().unwrap(),
        }
    }

    pub fn get_constraint_level(&self) -> ConstraintLevel {
        ConstraintLevel::Full {
            source_ranges: vec![self.into()],
        }
    }

    pub fn rename_symbol(&mut self, new_name: &str, pos: usize) -> Option<String> {
        self.selector.rename_symbol(new_name, pos)
    }
}

impl ImportStatement {
    pub fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        self.selector.rename_identifiers(old_name, new_name, excluded);
    }

    /// Get the name of the module object for this import.
    /// Validated during parsing and guaranteed to return `Some` if the statement imports
    /// the module itself (i.e., self.selector is ImportSelector::None).
    pub fn module_name(&self) -> Option<String> {
        if let ImportSelector::None { alias: Some(alias) } = &self.selector {
            return Some(alias.name.clone());
        }

        match &self.path {
            ImportPath::Kcl { filename: s } | ImportPath::Foreign { path: s } => Self::non_std_module_name(s),
            ImportPath::Std { path } => path.last().cloned(),
        }
    }

    /// Given the path to a non-std module, extract the module name if possible.
    pub(crate) fn non_std_module_name(path: &TypedPath) -> Option<String> {
        let name = path.to_string_lossy();
        if name.ends_with("/main.kcl") || name.ends_with("\\main.kcl") {
            let name = &name[..name.len() - 9];
            let start = name.rfind(['/', '\\']).map(|s| s + 1).unwrap_or(0);
            return Some(name[start..].to_owned());
        }

        let name = path.file_name()?;
        if name.contains('\\') || name.contains('/') {
            return None;
        }

        // Remove the extension if it exists.
        let extension = path.extension();
        Some(if let Some(extension) = extension {
            name.trim_end_matches(extension).trim_end_matches('.').to_string()
        } else {
            name
        })
    }
}

impl From<&ImportStatement> for Vec<CompletionItem> {
    fn from(import: &ImportStatement) -> Self {
        match &import.selector {
            ImportSelector::List { items } => {
                items
                    .iter()
                    .map(|i| {
                        let as_str = match &i.alias {
                            Some(s) => format!(" as {}", s.name),
                            None => String::new(),
                        };
                        CompletionItem {
                            label: i.identifier().to_owned(),
                            // TODO we can only find this after opening the module
                            kind: None,
                            detail: Some(format!("{}{as_str} from '{}'", i.name.name, import.path)),
                            ..CompletionItem::default()
                        }
                    })
                    .collect()
            }
            // TODO can't do completion for glob imports without static name resolution
            ImportSelector::Glob(_) => vec![],
            ImportSelector::None { .. } => {
                let Some(label) = import.module_name() else {
                    return vec![];
                };
                vec![CompletionItem {
                    label,
                    kind: Some(CompletionItemKind::MODULE),
                    detail: Some(format!("from '{}'", import.path)),
                    ..CompletionItem::default()
                }]
            }
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct ExpressionStatement {
    pub expression: Expr,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase", tag = "type")]
pub struct CallExpressionKw {
    pub callee: Node<Name>,
    pub unlabeled: Option<Expr>,
    pub arguments: Vec<LabeledArg>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,

    #[serde(default, skip_serializing_if = "NonCodeMeta::is_empty")]
    pub non_code_meta: NonCodeMeta,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub block: Option<BoxNode<Block>>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct LabeledArg {
    pub label: Option<Node<Identifier>>,
    pub arg: Expr,
}

impl From<Node<CallExpressionKw>> for Expr {
    fn from(call_expression: Node<CallExpressionKw>) -> Self {
        Expr::CallExpressionKw(BoxNode::new(call_expression))
    }
}

impl Node<CallExpressionKw> {
    /// Return the constraint level for this call expression.
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        if self.arguments.is_empty() || self.sketch_block().is_some() {
            return ConstraintLevel::Ignore {
                source_ranges: vec![self.into()],
            };
        }

        // Iterate over the arguments and get the constraint level for each one.
        let mut constraint_levels = ConstraintLevels::new();
        for arg in &self.arguments {
            constraint_levels.push(arg.arg.get_constraint_level());
        }

        constraint_levels.get_constraint_level(self.into())
    }
}

impl CallExpressionKw {
    pub const SKETCH_NAME: &str = "sketch";

    pub fn has_sketch_callee(&self) -> bool {
        !self.callee.abs_path && self.callee.path.is_empty() && self.callee.name.name == Self::SKETCH_NAME
    }

    fn is_direct_sketch(&self) -> bool {
        match self
            .block
            .as_ref()
            .map(|block| block.static_context)
            .unwrap_or_default()
        {
            StaticBlockContext::ByCalleeName => self.has_sketch_callee(),
            StaticBlockContext::General => false,
            StaticBlockContext::Sketch => true,
        }
    }

    pub fn sketch_block(&self) -> Option<&Node<Block>> {
        if self.is_direct_sketch() {
            self.block.as_deref()
        } else {
            None
        }
    }

    pub fn sketch_block_mut(&mut self) -> Option<&mut Node<Block>> {
        if self.is_direct_sketch() {
            self.block.as_deref_mut()
        } else {
            None
        }
    }

    pub fn new(name: &str, unlabeled: Option<Expr>, arguments: Vec<LabeledArg>) -> Node<Self> {
        Node::no_src(Self {
            callee: Name::new(name),
            unlabeled,
            arguments,
            digest: None,
            non_code_meta: Default::default(),
            block: None,
        })
    }

    /// Iterate over the arguments inside the call's parentheses in source order.
    pub fn iter_arguments(&self) -> impl Iterator<Item = (Option<&Node<Identifier>>, &Expr)> {
        self.unlabeled
            .iter()
            .map(|e| (None, e))
            .chain(self.arguments.iter().map(|arg| (arg.label.as_ref(), &arg.arg)))
    }

    /// Yield mutable references to the labels and expressions returned by [`Self::iter_arguments`].
    pub fn iter_arguments_mut(&mut self) -> impl Iterator<Item = (Option<&mut Node<Identifier>>, &mut Expr)> {
        self.unlabeled
            .iter_mut()
            .map(|e| (None, e))
            .chain(self.arguments.iter_mut().map(|arg| (arg.label.as_mut(), &mut arg.arg)))
    }

    pub fn num_arguments(&self) -> usize {
        self.arguments.len() + if self.unlabeled.is_some() { 1 } else { 0 }
    }

    pub fn replace_value(&mut self, source_range: SourceRange, new_value: Expr) {
        if let Some(unlabeled) = &mut self.unlabeled {
            unlabeled.replace_value(source_range, new_value.clone());
        }

        for arg in &mut self.arguments {
            arg.arg.replace_value(source_range, new_value.clone());
        }
        if let Some(block) = &mut self.block {
            block.replace_value(source_range, new_value);
        }
    }

    /// Rename all identifiers that have the old name to the new given name.
    fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        if self.sketch_block().is_none() && !excluded.contains(&old_name) {
            self.callee.rename(old_name, new_name);
        }

        if let Some(unlabeled) = &mut self.unlabeled {
            unlabeled.rename_identifiers(old_name, new_name, excluded);
        }

        for arg in &mut self.arguments {
            arg.arg.rename_identifiers(old_name, new_name, excluded);
        }
        if let Some(block) = &mut self.block {
            block.rename_identifiers(old_name, new_name, excluded);
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct TypeDeclaration {
    pub name: Node<Identifier>,
    pub args: Option<NodeList<Identifier>>,
    #[serde(default, skip_serializing_if = "ItemVisibility::is_default")]
    pub visibility: ItemVisibility,
    pub definition: TypeDeclarationDefinition,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl TypeDeclaration {
    pub(crate) fn name(&self) -> &str {
        &self.name.name
    }
}

/// What a type declaration declares its name to be.
///
/// A discriminated definition rather than optional fields so that impossible
/// combinations (e.g. a declaration that is both an alias and an enum) cannot
/// be represented. A future nominal product (struct) definition would be added
/// as another variant here.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub enum TypeDeclarationDefinition {
    /// A declaration with no definition, e.g. `type Sketch`. Used for types
    /// implemented in Rust and primitives, whose declarations exist for
    /// documentation.
    Bare,
    /// An alias of another type, e.g. `type Temperature = number(_)`.
    Alias { ty: BoxNode<Type> },
    /// A nominal sum type with nullary variants, e.g. `type Color { | Red | Green | Blue }`.
    Enum(Box<EnumDeclaration>),
}

/// The body of an enum type declaration: its variants, e.g. `{ | Red | Green | Blue }`.
#[derive(Debug, Default, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct EnumDeclaration {
    pub variants: NodeList<EnumVariant>,
    /// Comments and blank lines inside the enum body which are not strongly
    /// associated with a variant, keyed by variant index like
    /// `Program::non_code_meta`.
    pub non_code_meta: NonCodeMeta,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

/// A single nullary enum variant, e.g. `| Red`.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct EnumVariant {
    pub name: Node<Identifier>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct VariableDeclaration {
    pub declaration: Node<VariableDeclarator>,
    #[serde(default, skip_serializing_if = "ItemVisibility::is_default")]
    pub visibility: ItemVisibility,
    pub kind: VariableKind, // Change to enum if there are specific values

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl From<&VariableDeclaration> for Vec<CompletionItem> {
    fn from(declaration: &VariableDeclaration) -> Self {
        vec![CompletionItem {
            label: declaration.declaration.id.name.to_string(),
            kind: Some(match declaration.kind {
                VariableKind::Const => CompletionItemKind::CONSTANT,
                VariableKind::Fn => CompletionItemKind::FUNCTION,
            }),
            detail: Some(declaration.kind.to_string()),
            ..CompletionItem::default()
        }]
    }
}

impl Node<VariableDeclaration> {
    pub fn get_lsp_folding_range(&self) -> Option<FoldingRange> {
        let mut recasted = String::new();
        self.recast(&mut recasted, &FormatOptions::default(), 0);
        let mut lines = recasted.lines();
        let first_line = lines.next()?;
        lines.next()?; // Only fold multiline declarations.

        Some(FoldingRange {
            start_line: (self.start + first_line.len()) as u32,
            start_character: None,
            end_line: self.end as u32,
            end_character: None,
            kind: Some(FoldingRangeKind::Region),
            collapsed_text: Some(first_line.to_owned()),
        })
    }

    /// Rename the variable declaration at the given position.
    /// This returns the old name of the variable, if it found one.
    pub fn rename_symbol(&mut self, new_name: &str, pos: usize) -> Option<String> {
        // The position must be within the variable declaration.
        let source_range: SourceRange = self.clone().into();
        if !source_range.contains(pos) {
            return None;
        }

        let declaration_source_range: SourceRange = self.declaration.id.clone().into();
        if declaration_source_range.contains(pos) {
            let old_name = self.declaration.id.name.clone();
            self.declaration.id.name = new_name.to_string();
            // An `fn name() {}` declaration also stores its name on the function expression
            // (see the parser's `declaration`). Keep it in sync so the declaration doesn't
            // look like it still binds the old name.
            if let Expr::FunctionExpression(func) = &mut self.declaration.init
                && let Some(fn_name) = &mut func.name
                && fn_name.name == old_name
            {
                fn_name.name = new_name.to_string();
            }
            return Some(old_name);
        }

        None
    }
}

impl VariableDeclaration {
    pub fn new(declaration: Node<VariableDeclarator>, visibility: ItemVisibility, kind: VariableKind) -> Self {
        Self {
            declaration,
            visibility,
            kind,
            digest: None,
        }
    }

    pub(crate) fn name(&self) -> &str {
        &self.declaration.id.name
    }

    pub fn replace_value(&mut self, source_range: SourceRange, new_value: Expr) {
        self.declaration.init.replace_value(source_range, new_value);
    }

    /// Returns an Expr that includes the given character position.
    pub fn get_expr_for_position(&self, pos: usize) -> Option<&Expr> {
        let source_range: SourceRange = self.declaration.clone().into();
        if source_range.contains(pos) {
            return Some(&self.declaration.init);
        }

        None
    }

    /// Returns an Expr that includes the given character position.
    pub fn get_mut_expr_for_position(&mut self, pos: usize) -> Option<&mut Expr> {
        let source_range: SourceRange = self.declaration.clone().into();
        if source_range.contains(pos) {
            return Some(&mut self.declaration.init);
        }

        None
    }

    pub fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        // This is also called on the declaration being renamed itself; its init must be walked
        // too so that a renamed function's recursive calls are updated.
        self.declaration.init.rename_identifiers(old_name, new_name, excluded);
    }

    pub fn get_lsp_symbols(&self, code: &str) -> Vec<DocumentSymbol> {
        let source_range: SourceRange = self.declaration.clone().into();
        let inner_source_range: SourceRange = self.declaration.id.clone().into();

        let mut symbol_kind = match self.kind {
            VariableKind::Fn => SymbolKind::FUNCTION,
            VariableKind::Const => SymbolKind::CONSTANT,
        };

        let children = match &self.declaration.init {
            Expr::FunctionExpression(function_expression) => {
                symbol_kind = SymbolKind::FUNCTION;
                let mut children = vec![];
                for param in &function_expression.params {
                    let param_source_range: SourceRange = (&param.identifier).into();
                    #[allow(deprecated)]
                    children.push(DocumentSymbol {
                        name: param.identifier.name.clone(),
                        detail: None,
                        kind: SymbolKind::CONSTANT,
                        range: param_source_range.to_lsp_range(code),
                        selection_range: param_source_range.to_lsp_range(code),
                        children: None,
                        tags: None,
                        deprecated: None,
                    });
                }
                children
            }
            Expr::ObjectExpression(object_expression) => {
                symbol_kind = SymbolKind::OBJECT;
                let mut children = vec![];
                for property in &object_expression.properties {
                    children.extend(property.get_lsp_symbols(code));
                }
                children
            }
            Expr::ArrayExpression(_) => {
                symbol_kind = SymbolKind::ARRAY;
                vec![]
            }
            _ => vec![],
        };

        vec![
            #[allow(deprecated)]
            DocumentSymbol {
                name: self.declaration.id.name.clone(),
                detail: Some(self.kind.to_string()),
                kind: symbol_kind,
                range: source_range.to_lsp_range(code),
                selection_range: inner_source_range.to_lsp_range(code),
                children: Some(children),
                tags: None,
                deprecated: None,
            },
        ]
    }
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, ts_rs::TS, FromStr, Display)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
#[display(style = "snake_case")]
pub enum VariableKind {
    /// Declare a named constant.
    Const,
    /// Declare a function.
    Fn,
}

impl VariableKind {
    pub fn to_completion_items() -> Vec<CompletionItem> {
        fn completion_item(keyword: &str, description: &str) -> CompletionItem {
            CompletionItem {
                label: keyword.to_owned(),
                label_details: None,
                kind: Some(CompletionItemKind::KEYWORD),
                detail: Some(description.to_owned()),
                documentation: Some(tower_lsp::lsp_types::Documentation::MarkupContent(
                    tower_lsp::lsp_types::MarkupContent {
                        kind: tower_lsp::lsp_types::MarkupKind::Markdown,
                        value: description.to_owned(),
                    },
                )),
                deprecated: Some(false),
                preselect: None,
                sort_text: None,
                filter_text: None,
                insert_text: None,
                insert_text_format: None,
                insert_text_mode: None,
                text_edit: None,
                additional_text_edits: None,
                command: None,
                commit_characters: None,
                data: None,
                tags: None,
            }
        }

        vec![completion_item("fn", "Declare a function.")]
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct VariableDeclarator {
    /// The identifier of the variable.
    pub id: Node<Identifier>,
    /// The value of the variable.
    pub init: Expr,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl VariableDeclarator {
    pub fn new(name: &str, init: Expr) -> Node<Self> {
        Node::no_src(Self {
            id: Identifier::new(name),
            init,
            digest: None,
        })
    }

    pub fn get_constraint_level(&self) -> ConstraintLevel {
        self.init.get_constraint_level()
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct NumericLiteral {
    pub value: f64,
    pub suffix: NumericSuffix,
    pub raw: String,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl Node<NumericLiteral> {
    /// Get the constraint level for this literal.
    /// Literals are always not constrained.
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        ConstraintLevel::None {
            source_ranges: vec![self.into()],
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct Literal {
    pub value: LiteralValue,
    pub raw: String,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl Node<Literal> {
    /// Get the constraint level for this literal.
    /// Literals are always not constrained.
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        ConstraintLevel::None {
            source_ranges: vec![self.into()],
        }
    }
}

impl Literal {
    pub fn new(value: LiteralValue) -> Node<Self> {
        Node::no_src(Self {
            raw: value.to_string(),
            value,
            digest: None,
        })
    }
}

impl From<NumericLiteral> for Literal {
    fn from(n: NumericLiteral) -> Self {
        Literal {
            value: LiteralValue::Number {
                value: n.value,
                suffix: n.suffix,
            },
            raw: n.raw,
            digest: n.digest,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS, Eq)]
#[ts(export)]
#[serde(tag = "type")]
pub struct Identifier {
    pub name: String,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl Node<Identifier> {
    /// Get the constraint level for this identifier.
    /// Identifier are always fully constrained.
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        ConstraintLevel::Full {
            source_ranges: vec![self.into()],
        }
    }
}

impl Identifier {
    pub fn new<S: Into<String>>(name: S) -> Node<Self> {
        Node::no_src(Self {
            name: name.into(),
            digest: None,
        })
    }

    pub fn is_nameable(&self) -> bool {
        !self.name.starts_with('_')
    }

    /// Rename all identifiers that have the old name to the new given name.
    fn rename(&mut self, old_name: &str, new_name: &str) {
        if self.name == old_name {
            self.name = new_name.to_string();
        }
    }
}

pub(crate) const ABSOLUTE_PATHS_NOT_SUPPORTED: &str =
    "Absolute paths (names beginning with `::`) are not yet supported";

/// A qualified name, e.g., `foo`, `bar::foo`, or `::bar::foo`.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct Name {
    pub name: Node<Identifier>,
    // The qualifying parts of the name.
    pub path: NodeList<Identifier>,
    // The path starts with `::`.
    pub abs_path: bool,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl Node<Name> {
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        match &*self.name.name {
            "XY" | "XZ" | "YZ" => ConstraintLevel::None {
                source_ranges: vec![self.into()],
            },
            _ => ConstraintLevel::Full {
                source_ranges: vec![self.into()],
            },
        }
    }
}

impl Name {
    pub fn new<S: Into<String>>(name: S) -> Node<Self> {
        Node::no_src(Name {
            name: Node::no_src(Identifier {
                name: name.into(),
                digest: None,
            }),
            path: Vec::new(),
            abs_path: false,
            digest: None,
        })
    }

    pub fn local_ident(&self) -> Option<Node<&str>> {
        if self.path.is_empty() && !self.abs_path {
            Some(self.name.map_ref(|n| &*n.name))
        } else {
            None
        }
    }

    /// Rename all identifiers that have the old name to the new given name.
    fn rename(&mut self, old_name: &str, new_name: &str) {
        if let Some(n) = self.local_ident()
            && n.inner == old_name
        {
            self.name.name = new_name.to_owned();
        } else if !self.abs_path
            && let Some(module) = old_name.strip_suffix("::")
            && let Some(root) = self.path.first_mut()
        {
            root.rename(module, new_name);
        }
    }
}

impl Name {
    /// Write the full name to the given string.
    pub fn write_to<W: std::fmt::Write>(&self, buf: &mut W) -> std::fmt::Result {
        if self.abs_path {
            buf.write_str("::")?;
        };
        for p in &self.path {
            buf.write_str(&p.name)?;
            buf.write_str("::")?;
        }
        buf.write_str(&self.name.name)
    }
}

impl fmt::Display for Name {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.write_to(f)
    }
}

impl From<Node<Identifier>> for Node<Name> {
    fn from(value: Node<Identifier>) -> Self {
        let start = value.start;
        let end = value.end;
        let mod_id = value.module_id;

        Node::new(
            Name {
                name: value,
                path: Vec::new(),
                abs_path: false,
                digest: None,
            },
            start,
            end,
            mod_id,
        )
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS, Eq)]
#[ts(export)]
#[serde(tag = "type")]
pub struct TagDeclarator {
    #[serde(rename = "value")]
    pub name: String,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

pub type TagNode = Node<TagDeclarator>;

impl std::fmt::Display for TagNode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.inner.name.fmt(f)
    }
}

impl From<&BoxNode<TagDeclarator>> for KclValue {
    fn from(tag: &BoxNode<TagDeclarator>) -> Self {
        KclValue::TagDeclarator(tag.clone())
    }
}

impl From<&Node<TagDeclarator>> for KclValue {
    fn from(tag: &Node<TagDeclarator>) -> Self {
        KclValue::TagDeclarator(BoxNode::new(tag.clone()))
    }
}

impl From<&Node<TagDeclarator>> for TagIdentifier {
    fn from(tag: &Node<TagDeclarator>) -> Self {
        TagIdentifier {
            value: tag.name.clone(),
            info: Vec::new(),
            meta: vec![Metadata {
                source_range: tag.into(),
            }],
        }
    }
}

impl From<&Node<TagDeclarator>> for CompletionItem {
    fn from(tag: &Node<TagDeclarator>) -> Self {
        CompletionItem {
            label: tag.name.to_string(),
            label_details: None,
            kind: Some(CompletionItemKind::REFERENCE),
            detail: Some("tag (A reference to an entity you previously named)".to_string()),
            documentation: None,
            deprecated: None,
            preselect: None,
            sort_text: None,
            filter_text: None,
            insert_text: None,
            insert_text_format: None,
            insert_text_mode: None,
            text_edit: None,
            additional_text_edits: None,
            command: None,
            commit_characters: None,
            data: None,
            tags: None,
        }
    }
}

impl Node<TagDeclarator> {
    /// Get the constraint level for this identifier.
    /// TagDeclarator are always fully constrained.
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        ConstraintLevel::Full {
            source_ranges: vec![self.into()],
        }
    }

    pub fn get_lsp_symbols(&self, code: &str) -> Vec<DocumentSymbol> {
        let source_range: SourceRange = self.into();

        vec![
            #[allow(deprecated)]
            DocumentSymbol {
                name: self.name.to_string(),
                detail: None,
                kind: SymbolKind::CONSTANT,
                range: source_range.to_lsp_range(code),
                selection_range: source_range.to_lsp_range(code),
                children: None,
                tags: None,
                deprecated: None,
            },
        ]
    }
}

impl TagDeclarator {
    pub fn new(name: &str) -> Node<Self> {
        Node::no_src(Self {
            name: name.to_string(),
            digest: None,
        })
    }
}

#[derive(Debug, Default, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct PipeSubstitution {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl PipeSubstitution {
    pub fn new() -> Node<Self> {
        Node::no_src(Self { digest: None })
    }
}

impl From<Node<PipeSubstitution>> for Expr {
    fn from(pipe_substitution: Node<PipeSubstitution>) -> Self {
        Expr::PipeSubstitution(BoxNode::new(pipe_substitution))
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase", tag = "type")]
pub struct ArrayExpression {
    pub elements: Vec<Expr>,
    #[serde(default, skip_serializing_if = "NonCodeMeta::is_empty")]
    pub non_code_meta: NonCodeMeta,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl From<Node<ArrayExpression>> for Expr {
    fn from(array_expression: Node<ArrayExpression>) -> Self {
        Expr::ArrayExpression(BoxNode::new(array_expression))
    }
}

impl Node<ArrayExpression> {
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        if self.elements.is_empty() {
            return ConstraintLevel::Ignore {
                source_ranges: vec![self.into()],
            };
        }

        let mut constraint_levels = ConstraintLevels::new();
        for element in &self.elements {
            constraint_levels.push(element.get_constraint_level());
        }

        constraint_levels.get_constraint_level(self.into())
    }
}

impl ArrayExpression {
    pub fn new(elements: Vec<Expr>) -> Node<Self> {
        Node::no_src(Self {
            elements,
            non_code_meta: Default::default(),
            digest: None,
        })
    }

    pub fn replace_value(&mut self, source_range: SourceRange, new_value: Expr) {
        for element in &mut self.elements {
            element.replace_value(source_range, new_value.clone());
        }
    }

    /// Rename all identifiers that have the old name to the new given name.
    fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        for element in &mut self.elements {
            element.rename_identifiers(old_name, new_name, excluded);
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase", tag = "type")]
pub struct ArrayRangeExpression {
    pub start_element: Expr,
    pub end_element: Expr,
    /// Is the `end_element` included in the range?
    pub end_inclusive: bool,
    // TODO (maybe) comments on range components?
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl From<Node<ArrayRangeExpression>> for Expr {
    fn from(array_expression: Node<ArrayRangeExpression>) -> Self {
        Expr::ArrayRangeExpression(BoxNode::new(array_expression))
    }
}

impl Node<ArrayRangeExpression> {
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        let mut constraint_levels = ConstraintLevels::new();
        constraint_levels.push(self.start_element.get_constraint_level());
        constraint_levels.push(self.end_element.get_constraint_level());

        constraint_levels.get_constraint_level(self.into())
    }
}

impl ArrayRangeExpression {
    pub fn new(start_element: Expr, end_element: Expr) -> Node<Self> {
        Node::no_src(Self {
            start_element,
            end_element,
            end_inclusive: true,
            digest: None,
        })
    }

    pub fn replace_value(&mut self, source_range: SourceRange, new_value: Expr) {
        self.start_element.replace_value(source_range, new_value.clone());
        self.end_element.replace_value(source_range, new_value);
    }

    /// Rename all identifiers that have the old name to the new given name.
    fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        self.start_element.rename_identifiers(old_name, new_name, excluded);
        self.end_element.rename_identifiers(old_name, new_name, excluded);
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase", tag = "type")]
pub struct ObjectExpression {
    pub properties: NodeList<ObjectProperty>,
    #[serde(default, skip_serializing_if = "NonCodeMeta::is_empty")]
    pub non_code_meta: NonCodeMeta,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl Node<ObjectExpression> {
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        if self.properties.is_empty() {
            return ConstraintLevel::Ignore {
                source_ranges: vec![self.into()],
            };
        }

        let mut constraint_levels = ConstraintLevels::new();
        for property in &self.properties {
            constraint_levels.push(property.value.get_constraint_level());
        }

        constraint_levels.get_constraint_level(self.into())
    }
}

impl ObjectExpression {
    pub fn new(properties: NodeList<ObjectProperty>) -> Node<Self> {
        Node::no_src(Self {
            properties,
            non_code_meta: Default::default(),
            digest: None,
        })
    }

    pub fn replace_value(&mut self, source_range: SourceRange, new_value: Expr) {
        for property in &mut self.properties {
            property.value.replace_value(source_range, new_value.clone());
        }
    }

    /// Rename all identifiers that have the old name to the new given name.
    fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        for property in &mut self.properties {
            property.value.rename_identifiers(old_name, new_name, excluded);
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct ObjectProperty {
    pub key: Node<Identifier>,
    pub value: Expr,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl Node<ObjectProperty> {
    pub fn get_lsp_symbols(&self, code: &str) -> Vec<DocumentSymbol> {
        let source_range: SourceRange = self.clone().into();
        let inner_source_range: SourceRange = self.key.clone().into();
        vec![
            #[allow(deprecated)]
            DocumentSymbol {
                name: self.key.name.to_string(),
                detail: None,
                kind: SymbolKind::PROPERTY,
                range: source_range.to_lsp_range(code),
                selection_range: inner_source_range.to_lsp_range(code),
                children: None,
                tags: None,
                deprecated: None,
            },
        ]
    }
}

impl ObjectProperty {
    pub fn new(key: Node<Identifier>, value: Expr) -> Node<Self> {
        Node::no_src(Self {
            key,
            value,
            digest: None,
        })
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct MemberExpression {
    pub object: Expr,
    pub property: Expr,
    /// True if `obj[prop]`, false if obj.prop
    pub computed: bool,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl Node<MemberExpression> {
    /// Get the constraint level for a member expression.
    /// This is always fully constrained.
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        ConstraintLevel::Full {
            source_ranges: vec![self.into()],
        }
    }
}

impl MemberExpression {
    /// Rename all identifiers that have the old name to the new given name.
    fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        self.object.rename_identifiers(old_name, new_name, excluded);
        // A non-computed property like the `bar` in `foo.bar` is a field or tag
        // access, not a reference to a variable named `bar`, so it is not
        // renamed.
        if self.computed {
            self.property.rename_identifiers(old_name, new_name, excluded);
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct BinaryExpression {
    pub operator: BinaryOperator,
    pub left: BinaryPart,
    pub right: BinaryPart,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl Node<BinaryExpression> {
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        let left_constraint_level = self.left.get_constraint_level();
        let right_constraint_level = self.right.get_constraint_level();

        let mut constraint_levels = ConstraintLevels::new();
        constraint_levels.push(left_constraint_level);
        constraint_levels.push(right_constraint_level);
        constraint_levels.get_constraint_level(self.into())
    }
}

impl BinaryExpression {
    pub fn new(operator: BinaryOperator, left: BinaryPart, right: BinaryPart) -> Node<Self> {
        Node::no_src(Self {
            operator,
            left,
            right,
            digest: None,
        })
    }

    pub fn replace_value(&mut self, source_range: SourceRange, new_value: Expr) {
        self.left.replace_value(source_range, new_value.clone());
        self.right.replace_value(source_range, new_value);
    }

    pub fn precedence(&self) -> u8 {
        self.operator.precedence()
    }

    /// Rename all identifiers that have the old name to the new given name.
    fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        self.left.rename_identifiers(old_name, new_name, excluded);
        self.right.rename_identifiers(old_name, new_name, excluded);
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS, FromStr, Display)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
#[display(style = "snake_case")]
pub enum BinaryOperator {
    /// Add two numbers.
    #[serde(rename = "+")]
    #[display("+")]
    Add,
    /// Subtract two numbers.
    #[serde(rename = "-")]
    #[display("-")]
    Sub,
    /// Multiply two numbers.
    #[serde(rename = "*")]
    #[display("*")]
    Mul,
    /// Divide two numbers.
    #[serde(rename = "/")]
    #[display("/")]
    Div,
    /// Modulo two numbers.
    #[serde(rename = "%")]
    #[display("%")]
    Mod,
    /// Raise a number to a power.
    #[serde(rename = "^")]
    #[display("^")]
    Pow,
    /// Are two numbers or strings equal?
    #[serde(rename = "==")]
    #[display("==")]
    Eq,
    /// Are two numbers or strings not equal?
    #[serde(rename = "!=")]
    #[display("!=")]
    Neq,
    /// Is left greater than right
    #[serde(rename = ">")]
    #[display(">")]
    Gt,
    /// Is left greater than or equal to right
    #[serde(rename = ">=")]
    #[display(">=")]
    Gte,
    /// Is left less than right
    #[serde(rename = "<")]
    #[display("<")]
    Lt,
    /// Is left less than or equal to right
    #[serde(rename = "<=")]
    #[display("<=")]
    Lte,
    /// Are both left and right true?
    #[serde(rename = "&")]
    #[display("&")]
    And,
    /// Is either left or right true?
    #[serde(rename = "|")]
    #[display("|")]
    Or,
}

/// Mathematical associativity.
/// Should a . b . c be read as (a . b) . c, or a . (b . c)
/// See <https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Operator_precedence#precedence_and_associativity> for more.
#[derive(PartialEq, Eq, Debug, Clone, Copy)]
pub enum Associativity {
    /// Read a . b . c as (a . b) . c
    Left,
    /// Read a . b . c as a . (b . c)
    Right,
}

impl Associativity {
    pub fn is_left(&self) -> bool {
        matches!(self, Self::Left)
    }
}

impl BinaryOperator {
    pub fn digestable_id(&self) -> [u8; 3] {
        match self {
            BinaryOperator::Add => *b"add",
            BinaryOperator::Sub => *b"sub",
            BinaryOperator::Mul => *b"mul",
            BinaryOperator::Div => *b"div",
            BinaryOperator::Mod => *b"mod",
            BinaryOperator::Pow => *b"pow",
            BinaryOperator::Eq => *b"eqq",
            BinaryOperator::Neq => *b"neq",
            BinaryOperator::Gt => *b"gtr",
            BinaryOperator::Gte => *b"gte",
            BinaryOperator::Lt => *b"ltr",
            BinaryOperator::Lte => *b"lte",
            BinaryOperator::And => *b"and",
            BinaryOperator::Or => *b"lor",
        }
    }

    /// Follow JS definitions of each operator.
    /// Taken from <https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Operator_precedence#table>
    pub fn precedence(&self) -> u8 {
        match &self {
            BinaryOperator::Add | BinaryOperator::Sub => 11,
            BinaryOperator::Mul | BinaryOperator::Div | BinaryOperator::Mod => 12,
            BinaryOperator::Pow => 13,
            Self::Gt | Self::Gte | Self::Lt | Self::Lte => 9,
            Self::Eq | Self::Neq => 8,
            Self::And => 7,
            Self::Or => 6,
        }
    }

    /// The operator associativity of the operator (as in the parsing sense, not the mathematical sense of associativity).
    ///
    /// Follow JS definitions of each operator.
    /// Taken from <https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Operator_precedence#table>
    pub fn associativity(&self) -> Associativity {
        match self {
            Self::Add | Self::Sub | Self::Mul | Self::Div | Self::Mod => Associativity::Left,
            Self::Pow => Associativity::Right,
            Self::Gt | Self::Gte | Self::Lt | Self::Lte | Self::Eq | Self::Neq => Associativity::Left, // I don't know if this is correct
            Self::And | Self::Or => Associativity::Left,
        }
    }

    /// Whether an operator is mathematically associative. If it is, then the operator associativity (given by the
    /// `associativity` method) is mostly irrelevant.
    pub fn associative(&self) -> bool {
        matches!(self, Self::Add | Self::Mul | Self::And | Self::Or)
    }
}
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct UnaryExpression {
    pub operator: UnaryOperator,
    pub argument: BinaryPart,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl UnaryExpression {
    pub fn new(operator: UnaryOperator, argument: BinaryPart) -> Node<Self> {
        Node::no_src(Self {
            operator,
            argument,
            digest: None,
        })
    }

    pub fn replace_value(&mut self, source_range: SourceRange, new_value: Expr) {
        self.argument.replace_value(source_range, new_value);
    }

    pub fn get_constraint_level(&self) -> ConstraintLevel {
        self.argument.get_constraint_level()
    }

    /// Rename all identifiers that have the old name to the new given name.
    fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        self.argument.rename_identifiers(old_name, new_name, excluded);
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS, FromStr, Display)]
#[ts(export)]
#[serde(rename_all = "snake_case")]
#[display(style = "snake_case")]
pub enum UnaryOperator {
    /// Negate a number.
    #[serde(rename = "-")]
    #[display("-")]
    Neg,
    /// Negate a boolean.
    #[serde(rename = "!")]
    #[display("!")]
    Not,
    /// Identity for numbers.
    #[serde(rename = "+")]
    #[display("+")]
    Plus,
}

impl UnaryOperator {
    pub fn digestable_id(&self) -> [u8; 3] {
        match self {
            UnaryOperator::Neg => *b"neg",
            UnaryOperator::Not => *b"not",
            UnaryOperator::Plus => *b"pls",
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase", tag = "type")]
pub struct PipeExpression {
    // TODO: Only the first body expression can be any Value.
    // The rest will be CallExpression, and the AST type should reflect this.
    pub body: Vec<Expr>,
    #[serde(default, skip_serializing_if = "NonCodeMeta::is_empty")]
    pub non_code_meta: NonCodeMeta,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl From<Node<PipeExpression>> for Expr {
    fn from(pipe_expression: Node<PipeExpression>) -> Self {
        Expr::PipeExpression(BoxNode::new(pipe_expression))
    }
}

impl Node<PipeExpression> {
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        if self.body.is_empty() {
            return ConstraintLevel::Ignore {
                source_ranges: vec![self.into()],
            };
        }

        // Iterate over all body expressions.
        let mut constraint_levels = ConstraintLevels::new();
        for expression in &self.body {
            constraint_levels.push(expression.get_constraint_level());
        }

        constraint_levels.get_constraint_level(self.into())
    }
}

impl PipeExpression {
    pub fn new(body: Vec<Expr>) -> Node<Self> {
        Node::no_src(Self {
            body,
            non_code_meta: Default::default(),
            digest: None,
        })
    }

    pub fn replace_value(&mut self, source_range: SourceRange, new_value: Expr) {
        for value in &mut self.body {
            value.replace_value(source_range, new_value.clone());
        }
    }

    /// Rename all identifiers that have the old name to the new given name.
    fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        for statement in &mut self.body {
            statement.rename_identifiers(old_name, new_name, excluded);
        }
    }
}

#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "p_type")]
pub enum PrimitiveType {
    /// The super type of all other types.
    Any,
    /// `never`, the uninhabited subtype of all other types.
    Never,
    /// `none`, the type of none values.
    None,
    /// A string type.
    String,
    /// A number type.
    Number(NumericSuffix),
    /// A boolean type.
    #[serde(rename = "bool")]
    Boolean,
    /// A tag declaration.
    TagDecl,
    /// Imported from other CAD system.
    ImportedGeometry,
    /// `fn`, type of functions.
    Function(FunctionType),
}

impl PrimitiveType {
    pub fn primitive_from_str(s: &str, suffix: Option<NumericSuffix>) -> Option<Self> {
        match (s, suffix) {
            ("any", None) => Some(PrimitiveType::Any),
            ("never", None) => Some(PrimitiveType::Never),
            ("none", None) => Some(PrimitiveType::None),
            ("string", None) => Some(PrimitiveType::String),
            ("bool", None) => Some(PrimitiveType::Boolean),
            ("TagDecl", None) => Some(PrimitiveType::TagDecl),
            ("number", None) => Some(PrimitiveType::Number(NumericSuffix::None)),
            ("number", Some(s)) => Some(PrimitiveType::Number(s)),
            ("ImportedGeometry", None) => Some(PrimitiveType::ImportedGeometry),
            _ => None,
        }
    }

    fn display_multiple(&self) -> String {
        match self {
            PrimitiveType::Any => "values".to_owned(),
            PrimitiveType::Never => "values of type `never`".to_owned(),
            PrimitiveType::None => "none".to_owned(),
            PrimitiveType::Number(_) => "numbers".to_owned(),
            PrimitiveType::String => "strings".to_owned(),
            PrimitiveType::Boolean => "bools".to_owned(),
            PrimitiveType::ImportedGeometry => "imported geometries".to_owned(),
            PrimitiveType::Function(_) => "functions".to_owned(),
            PrimitiveType::TagDecl => "tag declarations".to_owned(),
        }
    }
}

impl fmt::Display for PrimitiveType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PrimitiveType::Any => write!(f, "any"),
            PrimitiveType::Never => write!(f, "never"),
            PrimitiveType::None => write!(f, "none"),
            PrimitiveType::Number(suffix) => {
                write!(f, "number")?;
                if *suffix != NumericSuffix::None {
                    write!(f, "({suffix})")?;
                }
                Ok(())
            }
            PrimitiveType::String => write!(f, "string"),
            PrimitiveType::Boolean => write!(f, "bool"),
            PrimitiveType::TagDecl => write!(f, "TagDecl"),
            PrimitiveType::ImportedGeometry => write!(f, "ImportedGeometry"),
            PrimitiveType::Function(t) => {
                write!(f, "fn")?;
                if t.unnamed_arg.is_some() || !t.named_args.is_empty() || t.return_type.is_some() {
                    write!(f, "(")?;
                    if let Some(u) = &t.unnamed_arg {
                        write!(f, "{u}")?;
                        if !t.named_args.is_empty() {
                            write!(f, ", ")?;
                        }
                    }
                    for (i, (a, t)) in t.named_args.iter().enumerate() {
                        if i != 0 {
                            write!(f, ", ")?;
                        }
                        write!(f, "{}: {t}", a.name)?;
                    }
                    write!(f, ")")?;
                    if let Some(r) = &t.return_type {
                        write!(f, ": {r}")?;
                    }
                }
                Ok(())
            }
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
pub struct FunctionType {
    pub unnamed_arg: Option<BoxNode<Type>>,
    pub named_args: Vec<(Node<Identifier>, Node<Type>)>,
    pub return_type: Option<BoxNode<Type>>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl FunctionType {
    pub fn empty_fn_type() -> Self {
        FunctionType {
            unnamed_arg: None,
            named_args: Vec::new(),
            return_type: None,
            digest: None,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
#[allow(clippy::large_enum_variant)]
pub enum Type {
    /// A primitive type.
    Primitive(PrimitiveType),
    /// An unresolved type name, possibly qualified by a module path.
    Named {
        name: Node<Name>,
    },
    // An array of a primitive type.
    Array {
        ty: Box<Type>,
        len: ArrayLen,
    },
    // Union/enum types
    Union {
        tys: NodeList<Type>,
    },
    // An object type.
    Object {
        properties: Vec<(Node<Identifier>, Node<Type>)>,
    },
}

impl Type {
    pub fn human_friendly_type(&self) -> String {
        match self {
            Type::Primitive(ty) => format!("a value with type `{ty}`"),
            Type::Named { name } => {
                let name_string = name.to_string();
                format!("a value with type `{name_string}`")
            }
            Type::Array {
                ty,
                len: ArrayLen::None | ArrayLen::Minimum(0),
            } => {
                format!("an array of {}", ty.display_multiple())
            }
            Type::Array {
                ty,
                len: ArrayLen::Minimum(1),
            } => format!("one or more {}", ty.display_multiple()),
            Type::Array {
                ty,
                len: ArrayLen::Minimum(n),
            } => {
                format!("an array of {n} or more {}", ty.display_multiple())
            }
            Type::Array {
                ty,
                len: ArrayLen::Known(n),
            } => format!("an array of {n} {}", ty.display_multiple()),
            Type::Union { tys } => tys
                .iter()
                .map(|t| t.human_friendly_type())
                .collect::<Vec<_>>()
                .join(" or "),
            Type::Object { .. } => format!("an object with fields `{self}`"),
        }
    }

    fn display_multiple(&self) -> String {
        match self {
            Type::Primitive(ty) => ty.display_multiple(),
            Type::Named { name } => {
                let name_string = name.to_string();
                format!("`{name_string}`s")
            }
            Type::Array { .. } => "arrays".to_owned(),
            Type::Union { tys } => tys
                .iter()
                .map(|t| t.display_multiple())
                .collect::<Vec<_>>()
                .join(" or "),
            Type::Object { .. } => format!("objects with fields `{self}`"),
        }
    }
}

impl fmt::Display for Type {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Type::Primitive(primitive_type) => primitive_type.fmt(f),
            Type::Named { name } => name.write_to(f),
            Type::Array { ty, len } => {
                write!(f, "[{ty}")?;
                match len {
                    ArrayLen::None => {}
                    ArrayLen::Minimum(n) => write!(f, "; {n}+")?,
                    ArrayLen::Known(n) => write!(f, "; {n}")?,
                }
                write!(f, "]")
            }
            Type::Union { tys } => {
                write!(
                    f,
                    "{}",
                    tys.iter().map(|t| t.to_string()).collect::<Vec<_>>().join(" | ")
                )
            }
            Type::Object { properties } => {
                write!(f, "{{")?;
                let mut first = true;
                for p in properties {
                    if first {
                        first = false;
                    } else {
                        write!(f, ",")?;
                    }
                    write!(f, " {}:", p.0.name)?;
                    write!(f, " {}", p.1)?;
                }
                write!(f, " }}")
            }
        }
    }
}

/// Default value for a parameter of a KCL function.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
#[allow(clippy::large_enum_variant)]
pub enum DefaultParamVal {
    KclNone(KclNone),
    Literal(Node<Literal>),
}

impl DefaultParamVal {
    /// KCL none.
    pub(crate) fn none() -> Self {
        Self::KclNone(KclNone::default())
    }

    pub(crate) fn source_range(&self) -> SourceRange {
        match self {
            DefaultParamVal::Literal(l) => l.as_source_range(),
            DefaultParamVal::KclNone(_) => SourceRange::default(),
        }
    }
}

/// Parameter of a KCL function.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct Parameter {
    /// Whether it's experimental.
    #[serde(default, skip_serializing_if = "is_false")]
    pub experimental: bool,
    /// If set, this parameter was added in the given KCL version (e.g., "3.0").
    /// Before that version, passing the parameter is an error, exactly as if
    /// the function did not declare it, and the function body sees the
    /// parameter's default value. The parser requires an added parameter to be
    /// optional. A pre-release version such as "3.0-preview" counts as the
    /// release it precedes. May be combined with `deprecated`,
    /// `deprecated_since` (which must not be earlier than `added_in`), or
    /// `removed_in` (which must be later than `added_in`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub added_in: Option<VersionConstraint>,
    /// If true, this parameter is deprecated regardless of the KCL version. Use
    /// `deprecated_since` instead to deprecate the parameter only at or after a
    /// particular version. At most one of the two may be set.
    #[serde(default, skip_serializing_if = "is_false")]
    pub deprecated: bool,
    /// If set, this parameter is deprecated as of the given KCL version (e.g.,
    /// "2.0"). The parser validates that this is a dotted integer version;
    /// downstream code reparses it into a `VersionConstraint`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deprecated_since: Option<VersionConstraint>,
    /// If set, this parameter is removed in the given KCL version (e.g.,
    /// "3.0"). On that version or later, passing the parameter is an error,
    /// exactly as if the function did not declare it, and the function body
    /// sees the parameter's default value. The parser requires a removed
    /// parameter to be optional. A pre-release version such as "3.0-preview"
    /// counts as the release it precedes. May be combined with `deprecated` or
    /// `deprecated_since`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub removed_in: Option<VersionConstraint>,
    /// The parameter's label or name.
    pub identifier: Node<Identifier>,
    /// The type of the parameter.
    /// This is optional if the user defines a type.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub param_type: Option<Node<Type>>,
    /// Is the parameter optional?
    /// If so, what is its default value?
    /// If this is None, then the parameter is required.
    /// Defaults to None.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_value: Option<DefaultParamVal>,
    /// Functions may declare at most one parameter without label, prefixed by '@', and it must be the first parameter.
    #[serde(default = "return_true", skip_serializing_if = "is_true")]
    pub labeled: bool,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

impl Parameter {
    /// Is the parameter optional?
    pub fn optional(&self) -> bool {
        self.default_value.is_some()
    }

    pub(crate) fn contains_range(&self, range: &SourceRange) -> bool {
        let sr = SourceRange::from(self);
        sr.contains_range(range)
    }
}

impl From<&Parameter> for SourceRange {
    fn from(p: &Parameter) -> Self {
        let sr = Self::from(&p.identifier);
        // If it's unlabelled, the span should start 1 char earlier than the identifier,
        // to include the '@' symbol.
        if !p.labeled {
            return Self::new(sr.start() - 1, sr.end(), sr.module_id());
        }
        sr
    }
}

fn is_false(b: &bool) -> bool {
    !*b
}

fn is_true(b: &bool) -> bool {
    *b
}

fn return_true() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct FunctionExpression {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<Node<Identifier>>,
    pub params: Vec<Parameter>,
    pub body: Node<Program>,
    #[serde(skip)]
    pub return_type: Option<Node<Type>>,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

#[derive(Debug, PartialEq, Clone)]
pub struct RequiredParamAfterOptionalParam(pub Box<Parameter>);

impl std::fmt::Display for RequiredParamAfterOptionalParam {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "KCL functions must declare any optional parameters after all the required parameters. But your required parameter {} is _after_ an optional parameter. You must move it to before the optional parameters instead.",
            self.0.identifier.name
        )
    }
}

impl Node<FunctionExpression> {
    /// Function expressions don't really apply.
    pub fn get_constraint_level(&self) -> ConstraintLevel {
        ConstraintLevel::Ignore {
            source_ranges: vec![self.into()],
        }
    }

    pub fn name_str(&self) -> Option<&str> {
        self.name.as_ref().map(|id| id.name.as_str())
    }
}

impl FunctionExpression {
    pub fn required_and_optional_params(
        &self,
    ) -> Result<(&[Parameter], &[Parameter]), RequiredParamAfterOptionalParam> {
        let Self {
            name: _,
            params,
            body: _,
            digest: _,
            return_type: _,
        } = self;
        let mut found_optional = false;
        for param in params {
            if param.optional() {
                found_optional = true;
            } else if found_optional {
                return Err(RequiredParamAfterOptionalParam(Box::new(param.clone())));
            }
        }
        let boundary = self.params.partition_point(|param| !param.optional());
        // SAFETY: split_at panics if the boundary is greater than the length.
        Ok(self.params.split_at(boundary))
    }

    /// Required parameters must be declared before optional parameters.
    /// This gets all the required parameters.
    pub fn required_params(&self) -> &[Parameter] {
        let end_of_required_params = self
            .params
            .iter()
            .position(|param| param.optional())
            // If there's no optional params, then all the params are required params.
            .unwrap_or(self.params.len());
        &self.params[..end_of_required_params]
    }

    /// Minimum and maximum number of arguments this function can take.
    pub fn number_of_args(&self) -> RangeInclusive<usize> {
        self.required_params().len()..=self.params.len()
    }

    pub fn replace_value(&mut self, source_range: SourceRange, new_value: Expr) {
        self.body.replace_value(source_range, new_value);
    }

    /// Rename all identifiers that have the old name to the new given name (e.g. in nested function bodies).
    /// Parameter names are excluded for the whole body; local variable names are excluded only for
    /// references that appear after their declaration (so use-before-local-declaration is still renamed).
    /// The function's own name is also excluded: inside the body it refers to this function
    /// (recursion), not to an outer binding being renamed.
    fn rename_identifiers(&mut self, old_name: &str, new_name: &str, excluded: &[&str]) {
        let param_names: Vec<&str> = self.params.iter().map(|p| p.identifier.name.as_str()).collect();
        let mut excluded_for_body: Vec<&str> = excluded.iter().copied().chain(param_names.iter().copied()).collect();
        if self.name.as_ref().is_some_and(|name| name.name == old_name) {
            excluded_for_body.push(old_name);
        }
        self.body.rename_identifiers(old_name, new_name, &excluded_for_body);
    }

    pub fn signature(&self) -> String {
        let mut signature = String::new();

        if self.params.is_empty() {
            signature.push_str("()");
        } else if self.params.len() == 1 {
            signature.push('(');
            self.params[0].recast(&mut signature, &FormatOptions::default(), 0);
            signature.push(')');
        } else {
            signature.push('(');
            for a in &self.params {
                signature.push_str("\n  ");
                a.recast(&mut signature, &FormatOptions::default(), 0);
                signature.push(',');
            }
            signature.push('\n');
            signature.push(')');
        }

        if let Some(ty) = &self.return_type {
            signature.push_str(&format!(": {ty}"));
        }

        signature
    }

    #[cfg(test)]
    pub fn dummy() -> BoxNode<Self> {
        BoxNode::new(Node::new(
            FunctionExpression {
                name: None,
                params: Vec::new(),
                body: Node::new(Program::default(), 0, 0, ModuleId::default()),
                return_type: None,
                digest: None,
            },
            0,
            0,
            ModuleId::default(),
        ))
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(tag = "type")]
pub struct ReturnStatement {
    pub argument: Expr,

    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub digest: Option<Digest>,
}

/// Format options.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct FormatOptions {
    /// Size of a tab in spaces.
    pub tab_size: usize,
    /// Prefer tabs over spaces.
    pub use_tabs: bool,
    /// How to handle the final newline in the file.
    /// If true, ensure file ends with a newline.
    /// If false, ensure file does not end with a newline.
    pub insert_final_newline: bool,
}

impl Default for FormatOptions {
    fn default() -> Self {
        Self::new()
    }
}

impl FormatOptions {
    /// Define the default format options.
    /// We use 2 spaces for indentation.
    pub fn new() -> Self {
        Self {
            tab_size: 2,
            use_tabs: false,
            insert_final_newline: true,
        }
    }

    /// Get the indentation string for the given level.
    pub fn get_indentation(&self, level: usize) -> String {
        if self.use_tabs {
            "\t".repeat(level)
        } else {
            " ".repeat(level * self.tab_size)
        }
    }

    /// Get the indentation string for the given level.
    pub fn write_indentation(&self, buf: &mut String, times: usize) {
        let ind = if self.use_tabs { '\t' } else { ' ' };
        let n = if self.use_tabs { 1 } else { self.tab_size };
        for _ in 0..(times * n) {
            buf.push(ind);
        }
    }

    /// Get the indentation string for the given level.
    /// But offset the pipe operator (and a space) by one level.
    pub fn get_indentation_offset_pipe(&self, level: usize) -> String {
        if self.use_tabs {
            "\t".repeat(level + 1)
        } else {
            " ".repeat(level * self.tab_size + PIPE_OPERATOR.len() + 1)
        }
    }
}

/// The constraint level.
#[derive(Debug, Clone, Deserialize, Serialize, ts_rs::TS, Display)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
#[display(style = "snake_case")]
pub enum ConstraintLevel {
    /// Ignore constraints.
    /// This is useful for stuff like pipe substitutions where we don't want it to
    /// factor into the overall constraint level.
    /// Like empty arrays or objects, etc.
    #[display("ignore")]
    Ignore { source_ranges: Vec<SourceRange> },
    /// No constraints.
    #[display("none")]
    None { source_ranges: Vec<SourceRange> },
    /// Partially constrained.
    #[display("partial")]
    Partial {
        source_ranges: Vec<SourceRange>,
        levels: ConstraintLevels,
    },
    /// Fully constrained.
    #[display("full")]
    Full { source_ranges: Vec<SourceRange> },
}

impl From<ConstraintLevel> for Vec<SourceRange> {
    fn from(constraint_level: ConstraintLevel) -> Self {
        match constraint_level {
            ConstraintLevel::Ignore { source_ranges } => source_ranges,
            ConstraintLevel::None { source_ranges } => source_ranges,
            ConstraintLevel::Partial {
                source_ranges,
                levels: _,
            } => source_ranges,
            ConstraintLevel::Full { source_ranges } => source_ranges,
        }
    }
}

impl PartialEq for ConstraintLevel {
    fn eq(&self, other: &Self) -> bool {
        // Just check the variant.
        std::mem::discriminant(self) == std::mem::discriminant(other)
    }
}

impl ConstraintLevel {
    pub fn update_source_ranges(&self, source_range: SourceRange) -> Self {
        match self {
            ConstraintLevel::Ignore { source_ranges: _ } => ConstraintLevel::Ignore {
                source_ranges: vec![source_range],
            },
            ConstraintLevel::None { source_ranges: _ } => ConstraintLevel::None {
                source_ranges: vec![source_range],
            },
            ConstraintLevel::Partial {
                source_ranges: _,
                levels,
            } => ConstraintLevel::Partial {
                source_ranges: vec![source_range],
                levels: levels.clone(),
            },
            ConstraintLevel::Full { source_ranges: _ } => ConstraintLevel::Full {
                source_ranges: vec![source_range],
            },
        }
    }
}

/// A vector of constraint levels.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, ts_rs::TS)]
#[ts(export)]
pub struct ConstraintLevels(pub Vec<ConstraintLevel>);

impl Default for ConstraintLevels {
    fn default() -> Self {
        Self::new()
    }
}

impl ConstraintLevels {
    pub fn new() -> Self {
        Self(vec![])
    }

    pub fn push(&mut self, constraint_level: ConstraintLevel) {
        self.0.push(constraint_level);
    }

    /// Get the overall constraint level.
    pub fn get_constraint_level(&self, source_range: SourceRange) -> ConstraintLevel {
        if self.0.is_empty() {
            return ConstraintLevel::Ignore {
                source_ranges: vec![source_range],
            };
        }

        // Check if all the constraint levels are the same.
        if self
            .0
            .iter()
            .all(|level| *level == self.0[0] || matches!(level, ConstraintLevel::Ignore { .. }))
        {
            self.0[0].clone()
        } else {
            ConstraintLevel::Partial {
                source_ranges: vec![source_range],
                levels: self.clone(),
            }
        }
    }

    pub fn get_all_partial_or_full_source_ranges(&self) -> Vec<SourceRange> {
        let mut source_ranges = Vec::new();
        // Add to our source ranges anything that is not none or ignore.
        for level in &self.0 {
            match level {
                ConstraintLevel::None { source_ranges: _ } => {}
                ConstraintLevel::Ignore { source_ranges: _ } => {}
                ConstraintLevel::Partial {
                    source_ranges: _,
                    levels,
                } => {
                    source_ranges.extend(levels.get_all_partial_or_full_source_ranges());
                }
                ConstraintLevel::Full {
                    source_ranges: full_source_ranges,
                } => {
                    source_ranges.extend(full_source_ranges);
                }
            }
        }

        source_ranges
    }
}

#[cfg(test)]
mod tests {
    use kcl_api::UnitLength;
    use kittycad_modeling_cmds::units::UnitLength as KcmcUnitLength;
    use pretty_assertions::assert_eq;

    use super::*;

    #[track_caller]
    fn parse(code: &str) -> Node<Program> {
        crate::parsing::top_level_parse(code).unwrap()
    }

    #[test]
    fn static_block_context_round_trips() {
        for (context, serialized) in [
            (StaticBlockContext::ByCalleeName, None),
            (StaticBlockContext::General, Some("general")),
            (StaticBlockContext::Sketch, Some("sketch")),
        ] {
            let block = Block {
                static_context: context,
                ..Block::default()
            };
            let json = serde_json::to_value(block).unwrap();
            assert_eq!(json.get("staticContext").and_then(|value| value.as_str()), serialized);
            assert_eq!(serde_json::from_value::<Block>(json).unwrap().static_context, context);
        }
    }

    #[test]
    fn test_empty_or_only_settings() {
        // Empty is empty.
        assert!(parse("").is_empty_or_only_settings());

        // Whitespace is empty.
        assert!(parse(" ").is_empty_or_only_settings());

        // Settings are empty.
        assert!(parse(r#"@settings(defaultLengthUnit = mm)"#).is_empty_or_only_settings());

        // Only comments is not empty.
        assert!(!parse("// comment").is_empty_or_only_settings());

        // Any statement is not empty.
        assert!(!parse("5").is_empty_or_only_settings());

        // Any statement is not empty, even with settings.
        let code = r#"@settings(defaultLengthUnit = mm)
5"#;
        assert!(!parse(code).is_empty_or_only_settings());

        // Non-settings attributes are not empty.
        assert!(!parse("@foo").is_empty_or_only_settings());
    }

    // We have this as a test so we can ensure it never panics with an unwrap in the server.
    #[test]
    fn test_variable_kind_to_completion() {
        let completions = VariableKind::to_completion_items();
        assert!(!completions.is_empty());
    }

    #[test]
    fn test_get_lsp_folding_ranges() {
        let code = r#"part001 = startSketchOn(XY)
  |> startProfile(at = [0.0000000000, 5.0000000000])
    |> line([0.4900857016, -0.0240763666])

startSketchOn(XY)
  |> startProfile(at = [0.0000000000, 5.0000000000])
    |> line([0.4900857016, -0.0240763666])

part002 = "part002"
things = [part001, 0.0]
blah = 1
foo = false
baz = {a = 1, b = "thing"}

fn ghi(@x) {
  return x
}

ghi("things")
"#;
        let program = crate::parsing::top_level_parse(code).unwrap();
        let folding_ranges = program.get_lsp_folding_ranges();
        assert_eq!(folding_ranges.len(), 3);
        assert_eq!(folding_ranges[0].start_line, 27);
        assert_eq!(folding_ranges[0].end_line, 123);
        assert_eq!(
            folding_ranges[0].collapsed_text,
            Some("part001 = startSketchOn(XY)".to_string())
        );
        assert_eq!(folding_ranges[1].start_line, 142);
        assert_eq!(folding_ranges[1].end_line, 238);
        assert_eq!(folding_ranges[1].collapsed_text, Some("startSketchOn(XY)".to_string()));
        assert_eq!(folding_ranges[2].start_line, 345);
        assert_eq!(folding_ranges[2].end_line, 358);
        assert_eq!(folding_ranges[2].collapsed_text, Some("fn ghi(@x) {".to_string()));
    }

    #[test]
    fn test_get_lsp_symbols() {
        let code = r#"part001 = startSketchOn(XY)
  |> startProfile(at = [0.0000000000, 5.0000000000])
    |> line([0.4900857016, -0.0240763666])

part002 = "part002"
things = [part001, 0.0]
blah = 1
foo = false
baz = {a = 1, b = "thing"}

fn ghi(x) {
  return x
}
"#;
        let program = crate::parsing::top_level_parse(code).unwrap();
        let symbols = program.get_lsp_symbols(code).unwrap();
        assert_eq!(symbols.len(), 7);
    }

    #[test]
    fn test_ast_in_comment() {
        let some_program_string = r#"r = 20 / pow(pi(), exp = 1 / 3)
h = 30

// st

cylinder = startSketchOn(-XZ)
  |> startProfile(at = [50, 0])
  |> arc(
       angle_end = 360,
       angle_start = 0,
       radius = r
     )
  |> extrude(h)
"#;
        let program = crate::parsing::top_level_parse(some_program_string).unwrap();

        assert!(program.in_comment(43));
    }

    #[test]
    fn test_ast_in_comment_pipe() {
        let some_program_string = r#"r = 20 / pow(pi(), exp = 1 / 3)
h = 30

// st
cylinder = startSketchOn(-XZ)
  |> startProfile(at = [50, 0])
  // comment
  |> arc(
       angle_end= 360,
       angle_start= 0,
       radius= r
     )
  |> extrude(h)
"#;
        let program = crate::parsing::top_level_parse(some_program_string).unwrap();

        assert!(program.in_comment(117));
    }

    #[test]
    fn test_ast_in_comment_inline() {
        let some_program_string = r#"part001 = startSketchOn(XY)
  |> startProfile(at = [0,0])
  |> xLine(length = 5) // lin
"#;
        let program = crate::parsing::top_level_parse(some_program_string).unwrap();

        assert!(program.in_comment(85));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_parse_type_args_on_functions() {
        let some_program_string = r#"fn thing(arg0: number(mm), arg1: string, tag?: string) {
    return arg0
}"#;
        let program = crate::parsing::top_level_parse(some_program_string).unwrap();

        // Check the program output for the types of the parameters.
        let function = program.body.first().unwrap();
        let BodyItem::VariableDeclaration(var_decl) = function else {
            panic!("expected a variable declaration")
        };
        let Expr::FunctionExpression(ref func_expr) = var_decl.declaration.init else {
            panic!("expected a function expression")
        };
        let params = &func_expr.params;
        assert_eq!(params.len(), 3);
        assert_eq!(
            params[0].param_type.as_ref().unwrap().inner,
            Type::Primitive(PrimitiveType::Number(NumericSuffix::Mm))
        );
        assert_eq!(
            params[1].param_type.as_ref().unwrap().inner,
            Type::Primitive(PrimitiveType::String)
        );
        assert_eq!(
            params[2].param_type.as_ref().unwrap().inner,
            Type::Primitive(PrimitiveType::String)
        );
    }

    #[test]
    fn test_parse_never_type() {
        let program = parse(
            "@settings(kclVersion = \"3.0-preview\")\n\
             fn stop(@impossible: never): never { return impossible }\n\
             type impossible = never\n\
             type neverReturns = fn(): never\n\
             type valueOrNever = string | never",
        );
        let BodyItem::VariableDeclaration(var_decl) = program.body.first().unwrap() else {
            panic!("expected a variable declaration")
        };
        let Expr::FunctionExpression(function) = &var_decl.declaration.init else {
            panic!("expected a function expression")
        };

        assert_eq!(
            function.params[0].param_type.as_ref().unwrap().inner,
            Type::Primitive(PrimitiveType::Never)
        );
        assert_eq!(
            function.return_type.as_ref().unwrap().inner,
            Type::Primitive(PrimitiveType::Never)
        );

        let BodyItem::TypeDeclaration(impossible) = &program.body[1] else {
            panic!("expected a type declaration")
        };
        let TypeDeclarationDefinition::Alias { ty: impossible } = &impossible.definition else {
            panic!("expected a type alias")
        };
        assert_eq!(impossible.inner, Type::Primitive(PrimitiveType::Never));

        let BodyItem::TypeDeclaration(never_returns) = &program.body[2] else {
            panic!("expected a type declaration")
        };
        let TypeDeclarationDefinition::Alias { ty: never_returns } = &never_returns.definition else {
            panic!("expected a type alias")
        };
        let Type::Primitive(PrimitiveType::Function(never_returns)) = &never_returns.inner else {
            panic!("expected a function type")
        };
        assert_eq!(
            never_returns.return_type.as_ref().unwrap().inner,
            Type::Primitive(PrimitiveType::Never)
        );

        let BodyItem::TypeDeclaration(value_or_never) = &program.body[3] else {
            panic!("expected a type declaration")
        };
        let TypeDeclarationDefinition::Alias { ty: value_or_never } = &value_or_never.definition else {
            panic!("expected a type alias")
        };
        let Type::Union { tys } = &value_or_never.inner else {
            panic!("expected a union type")
        };
        assert_eq!(tys[0].inner, Type::Primitive(PrimitiveType::String));
        assert_eq!(tys[1].inner, Type::Primitive(PrimitiveType::Never));

        assert_eq!(
            serde_json::to_value(PrimitiveType::Never).unwrap(),
            serde_json::json!({ "p_type": "Never" })
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_parse_type_args_array_on_functions() {
        let some_program_string = r#"fn thing(arg0: [number], arg1: [string], tag?: string) {
    return arg0
}"#;
        let program = crate::parsing::top_level_parse(some_program_string).unwrap();

        // Check the program output for the types of the parameters.
        let function = program.body.first().unwrap();
        let BodyItem::VariableDeclaration(var_decl) = function else {
            panic!("expected a variable declaration")
        };
        let Expr::FunctionExpression(ref func_expr) = var_decl.declaration.init else {
            panic!("expected a function expression")
        };
        let params = &func_expr.params;
        assert_eq!(params.len(), 3);
        assert_eq!(
            params[0].param_type.as_ref().unwrap().inner,
            Type::Array {
                ty: Box::new(Type::Primitive(PrimitiveType::Number(NumericSuffix::None))),
                len: ArrayLen::None
            }
        );
        assert_eq!(
            params[1].param_type.as_ref().unwrap().inner,
            Type::Array {
                ty: Box::new(Type::Primitive(PrimitiveType::String)),
                len: ArrayLen::None
            }
        );
        assert_eq!(
            params[2].param_type.as_ref().unwrap().inner,
            Type::Primitive(PrimitiveType::String)
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_parse_type_args_object_on_functions() {
        let some_program_string = r#"fn thing(arg0: [number], arg1: {thing: number, things: [string], more: string}, tag?: string) {
    return arg0
}"#;
        let module_id = ModuleId::default();
        let program = crate::parsing::parse_str(some_program_string, module_id).unwrap();

        // Check the program output for the types of the parameters.
        let function = program.body.first().unwrap();
        let BodyItem::VariableDeclaration(var_decl) = function else {
            panic!("expected a variable declaration")
        };
        let Expr::FunctionExpression(ref func_expr) = var_decl.declaration.init else {
            panic!("expected a function expression")
        };
        let params = &func_expr.params;
        assert_eq!(params.len(), 3);
        assert_eq!(
            params[0].param_type.as_ref().unwrap().inner,
            Type::Array {
                ty: Box::new(Type::Primitive(PrimitiveType::Number(NumericSuffix::None))),
                len: ArrayLen::None
            }
        );
        assert_eq!(
            params[1].param_type.as_ref().unwrap().inner,
            Type::Object {
                properties: vec![
                    (
                        Node::new(
                            Identifier {
                                name: "thing".to_owned(),
                                digest: None,
                            },
                            32,
                            37,
                            module_id,
                        ),
                        Node::new(
                            Type::Primitive(PrimitiveType::Number(NumericSuffix::None)),
                            39,
                            45,
                            module_id
                        ),
                    ),
                    (
                        Node::new(
                            Identifier {
                                name: "things".to_owned(),
                                digest: None,
                            },
                            47,
                            53,
                            module_id,
                        ),
                        Node::new(
                            Type::Array {
                                ty: Box::new(Type::Primitive(PrimitiveType::String)),
                                len: ArrayLen::None
                            },
                            55,
                            63,
                            module_id
                        )
                    ),
                    (
                        Node::new(
                            Identifier {
                                name: "more".to_owned(),
                                digest: None
                            },
                            65,
                            69,
                            module_id,
                        ),
                        Node::new(Type::Primitive(PrimitiveType::String), 71, 77, module_id),
                    )
                ]
            }
        );
        assert_eq!(
            params[2].param_type.as_ref().unwrap().inner,
            Type::Primitive(PrimitiveType::String)
        );
    }

    #[test]
    fn required_params() {
        for (i, (test_name, expected, function_expr)) in [
            (
                "no params",
                (0..=0),
                Node::no_src(FunctionExpression {
                    name: None,
                    params: vec![],
                    body: Program::empty(),
                    return_type: None,
                    digest: None,
                }),
            ),
            (
                "all required params",
                (1..=1),
                Node::no_src(FunctionExpression {
                    name: None,
                    params: vec![Parameter {
                        experimental: Default::default(),
                        added_in: None,
                        deprecated: false,
                        deprecated_since: None,
                        removed_in: None,
                        identifier: Node::no_src(Identifier {
                            name: "foo".to_owned(),
                            digest: None,
                        }),
                        param_type: None,
                        default_value: None,
                        labeled: true,
                        digest: None,
                    }],
                    body: Program::empty(),
                    return_type: None,
                    digest: None,
                }),
            ),
            (
                "all optional params",
                (0..=1),
                Node::no_src(FunctionExpression {
                    name: None,
                    params: vec![Parameter {
                        experimental: Default::default(),
                        added_in: None,
                        deprecated: false,
                        deprecated_since: None,
                        removed_in: None,
                        identifier: Node::no_src(Identifier {
                            name: "foo".to_owned(),
                            digest: None,
                        }),
                        param_type: None,
                        default_value: Some(DefaultParamVal::none()),
                        labeled: true,
                        digest: None,
                    }],
                    body: Program::empty(),
                    return_type: None,
                    digest: None,
                }),
            ),
            (
                "mixed params",
                (1..=2),
                Node::no_src(FunctionExpression {
                    name: None,
                    params: vec![
                        Parameter {
                            experimental: Default::default(),
                            added_in: None,
                            deprecated: false,
                            deprecated_since: None,
                            removed_in: None,
                            identifier: Node::no_src(Identifier {
                                name: "foo".to_owned(),
                                digest: None,
                            }),
                            param_type: None,
                            default_value: None,
                            labeled: true,
                            digest: None,
                        },
                        Parameter {
                            experimental: Default::default(),
                            added_in: None,
                            deprecated: false,
                            deprecated_since: None,
                            removed_in: None,
                            identifier: Node::no_src(Identifier {
                                name: "bar".to_owned(),
                                digest: None,
                            }),
                            param_type: None,
                            default_value: Some(DefaultParamVal::none()),
                            labeled: true,
                            digest: None,
                        },
                    ],
                    body: Program::empty(),
                    return_type: None,
                    digest: None,
                }),
            ),
        ]
        .into_iter()
        .enumerate()
        {
            let actual = function_expr.number_of_args();
            assert_eq!(expected, actual, "failed test #{i} '{test_name}'");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_parse_object_bool() {
        let some_program_string = r#"some_func({thing = true, other_thing = false})"#;
        let program = crate::parsing::top_level_parse(some_program_string).unwrap();

        // We want to get the bool and verify it is a bool.

        let BodyItem::ExpressionStatement(Node {
            inner:
                ExpressionStatement {
                    expression,
                    digest: None,
                    ..
                },
            ..
        }) = program.body.first().unwrap()
        else {
            panic!("expected a function!");
        };

        let oe = match expression {
            Expr::CallExpressionKw(ce) => {
                assert!(ce.unlabeled.is_some());

                let Expr::ObjectExpression(oe) = ce.unlabeled.as_ref().unwrap() else {
                    panic!("expected a object!");
                };
                oe
            }

            other => panic!("expected a CallKw, found {other:?}"),
        };

        assert_eq!(oe.properties.len(), 2);

        let Expr::Literal(ref l) = oe.properties.first().unwrap().value else {
            panic!("expected a literal!");
        };

        assert_eq!(l.raw, "true");

        let Expr::Literal(ref l) = oe.properties.get(1).unwrap().value else {
            panic!("expected a literal!");
        };

        assert_eq!(l.raw, "false");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_parse_get_meta_settings_multiple_annotations() {
        let program = crate::parsing::top_level_parse(
            r#"@settings(defaultLengthUnit = in)
@settings(kclVersion = "3.0-preview")
"#,
        )
        .unwrap();
        let settings = program.meta_settings().unwrap().unwrap();
        assert_eq!(settings.default_length_units, UnitLength::Inches);
        assert_eq!(settings.kcl_version, crate::KclVersion::V3Preview);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_parse_get_meta_settings_inch() {
        let some_program_string = r#"@settings(defaultLengthUnit = inch)

startSketchOn(XY)"#;
        let program = crate::parsing::top_level_parse(some_program_string).unwrap();
        let result = program.meta_settings().unwrap();
        assert!(result.is_some());
        let meta_settings = result.unwrap();

        assert_eq!(meta_settings.default_length_units, UnitLength::Inches);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_parse_get_meta_settings_inch_to_mm() {
        let some_program_string = r#"@settings(defaultLengthUnit = inch)

startSketchOn(XY)"#;
        let program = crate::parsing::top_level_parse(some_program_string).unwrap();
        let result = program.meta_settings().unwrap();
        assert!(result.is_some());
        let meta_settings = result.unwrap();

        assert_eq!(meta_settings.default_length_units, UnitLength::Inches);

        // Edit the ast.
        let new_program = program.change_default_units(Some(KcmcUnitLength::Millimeters)).unwrap();

        let result = new_program.meta_settings().unwrap();
        assert!(result.is_some());
        let meta_settings = result.unwrap();

        assert_eq!(meta_settings.default_length_units, UnitLength::Millimeters);

        let formatted = new_program.recast_top(&Default::default(), 0);

        assert_eq!(
            formatted,
            r#"@settings(defaultLengthUnit = mm)

startSketchOn(XY)
"#
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_parse_get_meta_settings_nothing_to_mm() {
        let some_program_string = r#"startSketchOn(XY)"#;
        let program = crate::parsing::top_level_parse(some_program_string).unwrap();
        let result = program.meta_settings().unwrap();
        assert!(result.is_none());

        // Edit the ast.
        let new_program = program.change_default_units(Some(KcmcUnitLength::Millimeters)).unwrap();

        let result = new_program.meta_settings().unwrap();
        assert!(result.is_some());
        let meta_settings = result.unwrap();

        assert_eq!(meta_settings.default_length_units, UnitLength::Millimeters);

        let formatted = new_program.recast_top(&Default::default(), 0);

        assert_eq!(
            formatted,
            r#"@settings(defaultLengthUnit = mm)

startSketchOn(XY)
"#
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_parse_get_meta_settings_nothing_to_kcl_version() {
        let some_program_string = r#"startSketchOn(XY)"#;
        let program = crate::parsing::top_level_parse(some_program_string).unwrap();
        let result = program.meta_settings().unwrap();
        assert!(result.is_none());

        // Edit the ast.
        let new_program = program.change_kcl_version(Some(KclVersion::V2)).unwrap();

        let result = new_program.meta_settings().unwrap();
        assert!(result.is_some());
        let meta_settings = result.unwrap();

        assert_eq!(meta_settings.kcl_version, crate::KclVersion::V2);

        let formatted = new_program.recast_top(&Default::default(), 0);

        assert_eq!(
            formatted,
            r#"@settings(kclVersion = 2.0)

startSketchOn(XY)
"#
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_parse_get_meta_settings_updates_kcl_version() {
        let some_program_string = r#"@settings(defaultLengthUnit = in, kclVersion = 1.0)

startSketchOn(XY)"#;
        let program = crate::parsing::top_level_parse(some_program_string).unwrap();

        // Edit the ast.
        let new_program = program.change_kcl_version(Some(KclVersion::V2)).unwrap();

        let result = new_program.meta_settings().unwrap();
        assert!(result.is_some());
        let meta_settings = result.unwrap();

        assert_eq!(meta_settings.default_length_units, UnitLength::Inches);
        assert_eq!(meta_settings.kcl_version, crate::KclVersion::V2);

        let formatted = new_program.recast_top(&Default::default(), 0);

        assert_eq!(
            formatted,
            r#"@settings(defaultLengthUnit = in, kclVersion = 2.0)

startSketchOn(XY)
"#
        );
    }

    #[test]
    fn test_set_kcl_version_none_resets_existing_version_to_default() {
        let mut program = parse(
            r#"@settings(defaultLengthUnit = in, kclVersion = "3.0-preview")

x = 1
"#,
        );

        program.set_kcl_version(None).unwrap();

        let meta_settings = program.meta_settings().unwrap().unwrap();
        assert_eq!(meta_settings.kcl_version, KclVersion::default());
        assert_eq!(meta_settings.default_length_units, UnitLength::Inches);
        assert_eq!(
            program.recast_top(&Default::default(), 0),
            r#"@settings(defaultLengthUnit = in, kclVersion = 1.0)

x = 1
"#
        );
    }

    #[test]
    fn test_set_kcl_version_none_adds_default_version() {
        let mut program = parse("x = 1");
        assert!(program.meta_settings().unwrap().is_none());

        program.set_kcl_version(None).unwrap();

        let meta_settings = program.meta_settings().unwrap().unwrap();
        assert_eq!(meta_settings.kcl_version, KclVersion::default());
        assert_eq!(
            program.recast_top(&Default::default(), 0),
            r#"@settings(kclVersion = 1.0)

x = 1
"#
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_parse_get_meta_settings_rejects_unsupported_kcl_version() {
        let program = crate::parsing::top_level_parse(
            r#"@settings(kclVersion = 99.123)

startSketchOn(XY)"#,
        )
        .unwrap();

        let err = program.meta_settings().unwrap_err();

        assert!(err.get_message().contains("Unrecognized version"));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_parse_get_meta_settings_accepts_preview_kcl_version_string() {
        let program =
            crate::parsing::top_level_parse(r#"@settings(kclVersion = "3.0-preview", defaultLengthUnit = mm)"#)
                .unwrap();

        let meta_settings = program.meta_settings().unwrap().unwrap();

        assert_eq!(meta_settings.kcl_version, crate::KclVersion::V3Preview);
        assert_eq!(meta_settings.default_length_units, UnitLength::Millimeters);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_change_kcl_version_writes_preview_as_string() {
        let program = crate::parsing::top_level_parse("startSketchOn(XY)").unwrap();

        let new_program = program.change_kcl_version(Some(KclVersion::V3Preview)).unwrap();

        assert_eq!(
            new_program.recast_top(&Default::default(), 0),
            r#"@settings(kclVersion = "3.0-preview")

startSketchOn(XY)
"#
        );
    }

    #[test]
    fn test_change_kcl_version_writes_stable_version_as_number() {
        for (source, expected) in [
            ("x = 1\n", "@settings(kclVersion = 3.0)\n\nx = 1\n"),
            (
                "@settings(defaultLengthUnit = in)\nx = 1\n",
                "@settings(defaultLengthUnit = in, kclVersion = 3.0)\n\nx = 1\n",
            ),
            (
                "@settings(defaultLengthUnit = in, kclVersion = \"3.0-preview\")\nx = 1\n",
                "@settings(defaultLengthUnit = in, kclVersion = 3.0)\n\nx = 1\n",
            ),
        ] {
            let program = crate::Program::parse_no_errs(source).unwrap();
            let changed = program.change_kcl_version(Some(KclVersion::V3)).unwrap();

            assert_eq!(changed.kcl_version, KclVersion::V3);
            assert_eq!(changed.language_version().unwrap(), KclVersion::V3);
            assert_eq!(changed.recast(), expected, "{source}");

            let reparsed = crate::Program::parse_no_errs(&changed.recast()).unwrap();
            assert_eq!(reparsed.language_version().unwrap(), KclVersion::V3);
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_parse_get_meta_settings_experimental_features_deny_to_allow() {
        let some_program_string = r#"@settings(experimentalFeatures = deny)

startSketchOn(XY)"#;
        let program = crate::parsing::top_level_parse(some_program_string).unwrap();
        let result = program.meta_settings().unwrap();
        assert!(result.is_some());
        let meta_settings = result.unwrap();

        assert_eq!(meta_settings.experimental_features, WarningLevel::Deny);

        // Edit the ast.
        let new_program = program.change_experimental_features(Some(WarningLevel::Allow)).unwrap();

        let result = new_program.meta_settings().unwrap();
        assert!(result.is_some());
        let meta_settings = result.unwrap();

        assert_eq!(meta_settings.experimental_features, WarningLevel::Allow);

        let formatted = new_program.recast_top(&Default::default(), 0);

        assert_eq!(
            formatted,
            r#"@settings(experimentalFeatures = allow)

startSketchOn(XY)
"#
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_parse_get_meta_settings_experimental_features_nothing_to_warn() {
        let some_program_string = r#"startSketchOn(XY)"#;
        let program = crate::parsing::top_level_parse(some_program_string).unwrap();
        let result = program.meta_settings().unwrap();
        assert!(result.is_none());

        // Edit the ast.
        let new_program = program.change_experimental_features(Some(WarningLevel::Warn)).unwrap();

        let result = new_program.meta_settings().unwrap();
        assert!(result.is_some());
        let meta_settings = result.unwrap();

        assert_eq!(meta_settings.experimental_features, WarningLevel::Warn);

        let formatted = new_program.recast_top(&Default::default(), 0);

        assert_eq!(
            formatted,
            r#"@settings(experimentalFeatures = warn)

startSketchOn(XY)
"#
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn test_change_meta_settings_preserves_comments() {
        let code = r#"// Title

// Set Units
@settings(defaultLengthUnit = in)

// Between

// Above Code
5
"#;
        let program = crate::parsing::top_level_parse(code).unwrap();

        let new_program = program.change_default_units(Some(KcmcUnitLength::Centimeters)).unwrap();

        let result = new_program.meta_settings().unwrap();
        assert!(result.is_some());
        let meta_settings = result.unwrap();

        assert_eq!(meta_settings.default_length_units, UnitLength::Centimeters);

        let formatted = new_program.recast_top(&Default::default(), 0);

        assert_eq!(
            formatted,
            r#"// Title

// Set Units
@settings(defaultLengthUnit = cm)

// Between

// Above Code
5
"#
        );
    }

    #[test]
    fn test_rename_preserves_the_original_bindings() {
        for (body, target) in [
            ("pinSize = 3", "pinSize"),
            ("fn f(pinSize) { return pin_size + pinSize }", "pinSize"),
            ("fn f() {\n  pinSize = 3\n  return pin_size + pinSize\n}", "pinSize"),
            ("x = pin_size", "if"),
            ("x = pin_size", "enum"),
            ("x = pin_size", "use"),
        ] {
            let code = format!("@settings(kclVersion = 3.0)\npin_size = 4\n{body}");
            let mut program = parse(&code);
            let before = program.clone();
            assert!(
                !program.rename_symbol(target, code.find("pin_size").unwrap()),
                "{code} -> {target}"
            );
            assert_eq!(program, before);
        }
    }

    #[test]
    fn test_rename_allows_an_unrelated_parameter_and_legacy_names() {
        let code = "pin_size = 4\nfn f(pinSize) { return pinSize + 1 }\nx = pin_size";
        for target in ["pinSize", "use", "enum"] {
            let mut program = parse(code);
            assert!(program.rename_symbol(target, 0));
            assert_eq!(
                program.recast_top(&Default::default(), 0),
                parse(&code.replace("pin_size", target)).recast_top(&Default::default(), 0)
            );
        }
    }

    #[test]
    fn test_rename_named_import_adds_alias_and_updates_uses() {
        let code = r#"import height as panelHeight, width from "panel.kcl"
area = width * panelHeight
halfWidth = width / 2
"#;
        let mut program = parse(code);
        let pos = code.find("width").unwrap() + 1;

        assert!(program.rename_symbol("span", pos));
        assert_eq!(
            program.recast_top(&Default::default(), 0),
            r#"import height as panelHeight, width as span from "panel.kcl"
area = span * panelHeight
halfWidth = span / 2
"#
        );
    }

    #[test]
    fn test_rename_module_alias_updates_qualified_uses() {
        let code = r#"import "panel.kcl" as box
import "other.kcl" as other
import height from "panel.kcl"
width = 2
value = box::width
area = box::width * width
fn resize(scale) {
  return box::scale(scale)
}
fn local(box) {
  return box::width + box
}
unchanged = other::box + height + std::box
"#;
        let mut program = parse(code);
        let pos = code.find("box").unwrap() + 1;

        assert!(program.rename_symbol("panelData", pos));
        assert_eq!(
            program.recast_top(&Default::default(), 0),
            r#"import "panel.kcl" as panelData
import "other.kcl" as other
import height from "panel.kcl"
width = 2
value = panelData::width
area = panelData::width * width
fn resize(scale) {
  return panelData::scale(scale)
}
fn local(box) {
  return panelData::width + box
}
unchanged = other::box + height + std::box
"#
        );
    }

    #[test]
    fn test_rename_renames_computed_member_index_but_not_dot_property() {
        // In `arr[key]` the index is a reference to the variable `key`, so it is renamed. In
        // `obj.key` the property is a field access unrelated to the variable, so it is not,
        // and neither is the `key` in the object literal.
        let code = r#"key = 1
arr = [10, 20, 30]
obj = { key = 2, other = 3 }
byIndex = arr[key]
byField = obj.key + key
"#;
        let mut program = parse(code);
        let pos = code.find("key").unwrap() + 1;

        assert!(program.rename_symbol("idx", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(
            formatted,
            r#"idx = 1
arr = [10, 20, 30]
obj = { key = 2, other = 3 }
byIndex = arr[idx]
byField = obj.key + idx
"#
        );
    }

    #[test]
    fn test_rename_in_math_in_std_function() {
        let code = r#"rise = 4.5
run = 8
angle = atan(rise / run)"#;
        let mut program = crate::parsing::top_level_parse(code).unwrap();

        // We want to rename `run` to `run2`.
        let run = program.body.get(1).unwrap().clone();
        let BodyItem::VariableDeclaration(var_decl) = &run else {
            panic!("expected a variable declaration")
        };
        let Expr::Literal(lit) = &var_decl.declaration.init else {
            panic!("expected a literal");
        };
        assert_eq!(lit.raw, "8");

        // Rename it.
        assert!(program.rename_symbol("yoyo", var_decl.as_source_range().start() + 1));

        // Recast the program to a string.
        let formatted = program.recast_top(&Default::default(), 0);

        assert_eq!(
            formatted,
            r#"rise = 4.5
yoyo = 8
angle = atan(rise / yoyo)
"#
        );
    }

    #[test]
    fn test_rename_handles_tag_bindings() {
        let code = r#"BEST = 2

fn foo() {
  sketch001 = startSketchOn(XY)
  profile001 = startProfile(sketch001, at = [0, 0])
    |> xLine(length = BEST)
    |> yLine(length = BEST, tag = $BEST)
    |> line(endAbsolute = [profileStartX(%), profileStartY(%)])
    |> close()
  return profile001
}

foo()
"#;
        let mut program = parse(code);
        let BodyItem::VariableDeclaration(first_decl) = program.body.first().unwrap() else {
            panic!("expected variable declaration")
        };
        let pos = first_decl.declaration.id.start + 1;

        assert!(program.rename_symbol("BETTER", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(
            formatted,
            r#"BETTER = 2

fn foo() {
  sketch001 = startSketchOn(XY)
  profile001 = startProfile(sketch001, at = [0, 0])
    |> xLine(length = BETTER)
    |> yLine(length = BETTER, tag = $BEST)
    |> line(endAbsolute = [profileStartX(%), profileStartY(%)])
    |> close()
  return profile001
}

foo()
"#
        );
    }

    #[test]
    fn test_rename_stops_after_shadowing() {
        let code = r#"foo = 1

fn demo(a) {
  before = foo
  foo = a
  after = foo
}
"#;
        let mut program = parse(code);
        let BodyItem::VariableDeclaration(first_decl) = program.body.first().unwrap() else {
            panic!("expected variable declaration")
        };
        let pos = first_decl.declaration.id.start + 1;

        assert!(program.rename_symbol("foo_initial", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(
            formatted,
            r#"foo_initial = 1

fn demo(a) {
  before = foo_initial
  foo = a
  after = foo
}
"#
        );
    }

    #[test]
    fn test_rename_top_level_skips_sketch_block_binding_with_same_name() {
        // The sketch block declares its own `line1`, so renaming the top-level `line1` must not
        // touch references to the block-local binding.
        let code = r#"s = sketch(on = XY) {
  line1 = line(start = [var 0, var 0], end = [var 10, var 0])
  coincident([line1.end, line1.start])
}

line1 = 99
result = line1
"#;
        let mut program = parse(code);
        let pos = code.find("line1 = 99").unwrap() + 1;

        assert!(program.rename_symbol("width", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(
            formatted,
            r#"s = sketch(on = XY) {
  line1 = line(start = [var 0, var 0], end = [var 10, var 0])
  coincident([line1.end, line1.start])
}

width = 99
result = width
"#
        );
    }

    #[test]
    fn test_rename_stops_after_shadowing_in_sketch_block() {
        let code = r#"foo = 1

s = sketch(on = XY) {
  before = foo
  foo = line(start = [var 0, var 0], end = [var 10, var 0])
  after = foo
}
"#;
        let mut program = parse(code);
        let BodyItem::VariableDeclaration(first_decl) = program.body.first().unwrap() else {
            panic!("expected variable declaration")
        };
        let pos = first_decl.declaration.id.start + 1;

        assert!(program.rename_symbol("foo_initial", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(
            formatted,
            r#"foo_initial = 1

s = sketch(on = XY) {
  before = foo_initial
  foo = line(start = [var 0, var 0], end = [var 10, var 0])
  after = foo
}
"#
        );
    }

    #[test]
    fn test_rename_of_declaration_inside_sketch_block_is_a_no_op() {
        // Renaming a variable declared inside a sketch block is intentionally not supported;
        // the rename must be a no-op. Supporting it would mean also updating references to
        // tags, both of the sketch itself and of its regions.
        //
        // The same-named top-level `line1` pins that the attempt doesn't rename the outer
        // binding instead.
        let code = r#"s = sketch(on = XY) {
  line1 = line(start = [var 0, var 0], end = [var 10, var 0])
  coincident([line1.end, line1.start])
}

line1 = 99
result = line1
"#;
        let mut program = parse(code);
        let pos = code.find("line1 = line").unwrap() + 1;

        assert!(!program.rename_symbol("renamed", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(formatted, code);
    }

    #[test]
    fn test_rename_of_reference_inside_sketch_block_is_a_no_op() {
        // Like test_rename_of_declaration_inside_sketch_block_is_a_no_op, but with the cursor
        // on a reference to the block-local variable instead of its declaration.
        let code = r#"s = sketch(on = XY) {
  line1 = line(start = [var 0, var 0], end = [var 10, var 0])
  coincident([line1.end, line1.start])
}

line1 = 99
result = line1
"#;
        let mut program = parse(code);
        let pos = code.find("line1.end").unwrap() + 1;

        assert!(!program.rename_symbol("renamed", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(formatted, code);
    }

    #[test]
    fn test_rename_of_declaration_inside_if_arm_is_a_no_op() {
        // Renaming a variable declared inside an if-expression arm is not supported yet; the
        // rename must report that nothing changed instead of silently doing nothing.
        let code = r#"x = if true {
  localValue = 1
  localValue
} else {
  0
}
"#;
        let mut program = parse(code);
        let pos = code.find("localValue").unwrap() + 1;

        assert!(!program.rename_symbol("renamed", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(formatted, code);
    }

    #[test]
    fn test_rename_of_declaration_inside_fn_body_is_a_no_op() {
        // Renaming a variable declared inside a function body is not supported yet; the rename
        // must report that nothing changed instead of silently doing nothing.
        let code = r#"fn foo() {
  localValue = 1
  return localValue
}
y = foo()
"#;
        let mut program = parse(code);
        let pos = code.find("localValue").unwrap() + 1;

        assert!(!program.rename_symbol("renamed", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(formatted, code);
    }

    #[test]
    fn test_rename_fn_declaration_keeps_expression_name_in_sync() {
        // An `fn name() {}` declaration stores the name on both the declarator and the function
        // expression (see the parser's `declaration`). Renaming the declaration must update both;
        // otherwise the declaration looks like it still binds the old name, which would stop the
        // rename before reaching later call sites.
        let code = r#"fn helper() {
  return 1
}
a = helper()
b = helper()
"#;
        let mut program = parse(code);
        let pos = code.find("helper").unwrap() + 1;

        assert!(program.rename_symbol("assist", pos));

        let BodyItem::VariableDeclaration(decl) = program.body.first().unwrap() else {
            panic!("expected variable declaration")
        };
        let Expr::FunctionExpression(func) = &decl.declaration.init else {
            panic!("expected function expression")
        };
        assert_eq!(func.name.as_ref().unwrap().name, "assist");

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(
            formatted,
            r#"fn assist() {
  return 1
}
a = assist()
b = assist()
"#
        );
    }

    #[test]
    fn test_rename_declaration_keeps_differing_fn_expression_name() {
        // In `myFunc = fn recursiveName() {}` the declarator and the function expression's name
        // are separate bindings. Renaming the declaration must not touch the function
        // expression's name.
        let code = r#"myFunc = fn recursiveName() {
  return 1
}
result = myFunc()
"#;
        let mut program = parse(code);
        let pos = code.find("myFunc").unwrap() + 1;

        assert!(program.rename_symbol("yourFunc", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(
            formatted,
            r#"yourFunc = fn recursiveName() {
  return 1
}
result = yourFunc()
"#
        );
    }

    #[test]
    fn test_rename_fn_renames_recursive_calls() {
        let code = r#"fn accum(n) {
  return accum(n)
}
total = accum(3)
"#;
        let mut program = parse(code);
        let BodyItem::VariableDeclaration(first_decl) = program.body.first().unwrap() else {
            panic!("expected variable declaration")
        };
        let pos = first_decl.declaration.id.start + 1;

        assert!(program.rename_symbol("addUp", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(
            formatted,
            r#"fn addUp(n) {
  return addUp(n)
}
total = addUp(3)
"#
        );
    }

    #[test]
    fn test_rename_does_not_touch_shadowing_nested_fn() {
        let code = r#"foo = 1

fn helper() {
  fn foo() {
    return foo()
  }
  return foo()
}
"#;
        let mut program = parse(code);
        let BodyItem::VariableDeclaration(first_decl) = program.body.first().unwrap() else {
            panic!("expected variable declaration")
        };
        let pos = first_decl.declaration.id.start + 1;

        assert!(program.rename_symbol("bar", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(
            formatted,
            r#"bar = 1

fn helper() {
  fn foo() {
    return foo()
  }
  return foo()
}
"#
        );
    }

    #[test]
    fn test_rename_does_not_touch_shadowing_nested_fn_but_updates_uses() {
        let code = r#"foo = 1

fn helper() {
  foo = fn myFunc() {
    return foo + myFunc()
  }
  return foo()
}
"#;
        let mut program = parse(code);
        let BodyItem::VariableDeclaration(first_decl) = program.body.first().unwrap() else {
            panic!("expected variable declaration")
        };
        let pos = first_decl.declaration.id.start + 1;

        assert!(program.rename_symbol("bar", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(
            formatted,
            r#"bar = 1

fn helper() {
  foo = fn myFunc() {
    return bar + myFunc()
  }
  return foo()
}
"#
        );
    }

    #[test]
    fn test_rename_inside_if_then_branch() {
        let code = r#"param1 = 1
if true {
  param1
} else if false {
  param1 + 1
} else {
  param1 + 2
}
"#;
        let mut program = parse(code);
        let pos = code.find("param1").unwrap() + 1;

        assert!(program.rename_symbol("height", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(
            formatted,
            r#"height = 1
if true {
  height
} else if false {
  height + 1
} else {
  height + 2
}
"#
        );
    }

    #[test]
    fn test_rename_outer_variable_skips_if_branch_shadow() {
        // Renaming an outer variable must not touch uses that a branch-local
        // shadowing declaration captures. This matches if-arm scoping under
        // KCL 3.0: the shadow declaration's own init still
        // refers to the outer binding (use before the local is bound), so it
        // is renamed; uses after the shadow within that branch are local and
        // stay; the other branch and code after the if use the outer binding
        // and are renamed.
        let code = r#"x = 1
y = if x > 0 {
  x = x + 10
  x + 1
} else {
  x
}
z = x
"#;
        let mut program = parse(code);
        let pos = code.find("x = 1").unwrap() + 1;

        assert!(program.rename_symbol("width", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(
            formatted,
            r#"width = 1
y = if width > 0 {
  x = width + 10
  x + 1
} else {
  width
}
z = width
"#
        );
    }

    #[test]
    fn test_rename_of_declaration_inside_if_branch_is_a_no_op() {
        // Renaming a variable declared inside an if branch is intentionally
        // not supported; the rename must be a no-op, like declarations inside
        // sketch blocks.
        //
        // The same-named top-level `local1` pins that the attempt doesn't
        // rename the outer binding instead.
        let code = r#"y = if true {
  local1 = 1
  local1 + 1
} else {
  0
}

local1 = 99
result = local1
"#;
        let mut program = parse(code);
        let pos = code.find("local1 = 1").unwrap() + 1;

        assert!(!program.rename_symbol("renamed", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(formatted, code);
    }

    #[test]
    fn test_rename_of_reference_inside_if_branch_is_a_no_op() {
        // Like test_rename_of_declaration_inside_if_branch_is_a_no_op, but
        // with the cursor on a reference to the branch-local variable instead
        // of its declaration.
        let code = r#"y = if true {
  local1 = 1
  local1 + 1
} else {
  0
}

local1 = 99
result = local1
"#;
        let mut program = parse(code);
        let pos = code.find("local1 + 1").unwrap() + 1;

        assert!(!program.rename_symbol("renamed", pos));

        let formatted = program.recast_top(&Default::default(), 0);
        assert_eq!(formatted, code);
    }

    /// Helper to create a comment NonCodeNode for tests.
    fn comment_node(text: &str) -> Node<NonCodeNode> {
        Node::no_src(NonCodeNode {
            value: NonCodeValue::InlineComment {
                value: text.to_string(),
                style: CommentStyle::Line,
            },
            digest: None,
        })
    }

    #[test]
    fn test_non_code_meta_split_at_empty() {
        let mut meta = NonCodeMeta::default();
        let left = meta.split_at(0);
        assert!(left.is_empty());
        assert!(meta.is_empty());
    }

    #[test]
    fn test_non_code_meta_split_at_start_nodes_go_left() {
        let mut meta = NonCodeMeta {
            start_nodes: vec![comment_node("before first")],
            non_code_nodes: BTreeMap::new(),
            digest: None,
        };
        let left = meta.split_at(1);
        // start_nodes should move to the left side.
        assert_eq!(left.start_nodes.len(), 1);
        assert_eq!(left.start_nodes[0].value(), "before first");
        // Right side should have no start_nodes.
        assert!(meta.start_nodes.is_empty());
    }

    #[test]
    fn test_non_code_meta_split_at_preserves_boundary_on_left() {
        // Simulate a pipe with 4 body elements and comments between them.
        // non_code_nodes: { 0: "after 0", 1: "after 1", 2: "after 2" }
        let mut meta = NonCodeMeta {
            start_nodes: vec![comment_node("start")],
            non_code_nodes: BTreeMap::from([
                (0, vec![comment_node("after 0")]),
                (1, vec![comment_node("after 1")]),
                (2, vec![comment_node("after 2")]),
            ]),
            digest: None,
        };

        // Split at index 2: left gets body[0..2], right gets body[2..].
        let left = meta.split_at(2);

        // Left side:
        // - start_nodes = original start_nodes
        assert_eq!(left.start_nodes.len(), 1);
        assert_eq!(left.start_nodes[0].value(), "start");
        // - non_code_nodes: keys 0 and 1 (after body[0] and after body[1])
        assert_eq!(left.non_code_nodes.len(), 2);
        assert_eq!(left.non_code_nodes[&0][0].value(), "after 0");
        assert_eq!(left.non_code_nodes[&1][0].value(), "after 1");

        // Right side:
        // - no start_nodes
        assert!(meta.start_nodes.is_empty());
        // - non_code_nodes: original key 2 re-keyed to 0
        assert_eq!(meta.non_code_nodes.len(), 1);
        assert_eq!(meta.non_code_nodes[&0][0].value(), "after 2");
    }

    #[test]
    fn test_non_code_meta_split_at_all_left() {
        let mut meta = NonCodeMeta {
            start_nodes: vec![comment_node("start")],
            non_code_nodes: BTreeMap::from([(0, vec![comment_node("after 0")]), (1, vec![comment_node("after 1")])]),
            digest: None,
        };

        // Split at 3 (all 3 body elements go left).
        let left = meta.split_at(3);

        assert_eq!(left.start_nodes.len(), 1);
        assert_eq!(left.non_code_nodes.len(), 2);
        assert!(meta.start_nodes.is_empty());
        assert!(meta.non_code_nodes.is_empty());
    }

    #[test]
    fn test_non_code_meta_split_at_one() {
        // Split at 1: only the first body element goes left.
        let mut meta = NonCodeMeta {
            start_nodes: vec![comment_node("start")],
            non_code_nodes: BTreeMap::from([(0, vec![comment_node("after 0")]), (1, vec![comment_node("after 1")])]),
            digest: None,
        };

        let left = meta.split_at(1);

        // Left: start_nodes + key 0 (after the single left element).
        assert_eq!(left.start_nodes.len(), 1);
        assert_eq!(left.start_nodes[0].value(), "start");
        assert_eq!(left.non_code_nodes.len(), 1);
        assert_eq!(left.non_code_nodes[&0][0].value(), "after 0");

        // Right: no start_nodes, key 1 re-keyed to 0.
        assert!(meta.start_nodes.is_empty());
        assert_eq!(meta.non_code_nodes.len(), 1);
        assert_eq!(meta.non_code_nodes[&0][0].value(), "after 1");
    }
    #[test]
    // The counter only exists with debug assertions; release test builds
    // must still compile.
    #[cfg(debug_assertions)]
    fn box_node_cow_clones_zero_for_parse_digest_node_paths() {
        // compute_digest and fill_node_paths mutate the AST in place through
        // BoxNode's copy-on-write DerefMut. On an exclusively owned tree
        // (fresh from the parser), make_mut must never deep-clone; a nonzero
        // delta here means some pass left an Arc shared before mutating.
        let code = r#"fn cube(@side, center) {
  x = if side > 1 { side * 2 } else { side + 1 }
  return startSketchOn(XY)
    |> startProfile(at = [center[0] - side, center[1] - side])
    |> line(end = [side * 2, 0], tag = $edge1)
    |> line(end = [0, x])
    |> close()
    |> extrude(length = side)
}
part = cube(10, [0, 0])
"#;
        let before = BOX_NODE_COW_CLONES.load(std::sync::atomic::Ordering::Relaxed);
        let (program, issues) = crate::Program::parse(code).unwrap();
        assert!(issues.is_empty(), "{issues:?}");
        let mut program = program.unwrap();
        program.compute_digest();
        let program = program.fill_node_paths();
        drop(program);
        let after = BOX_NODE_COW_CLONES.load(std::sync::atomic::Ordering::Relaxed);
        assert_eq!(after, before, "BoxNode COW deep-cloned on an exclusively owned AST");
    }
}
