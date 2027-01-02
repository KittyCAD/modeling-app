// TODO optimise size of CompilationError
#![allow(clippy::result_large_err)]

use std::cell::RefCell;
use std::collections::BTreeMap;

use indexmap::IndexMap;
use kcl_api::NumericSuffix;
use winnow::combinator::alt;
use winnow::combinator::delimited;
use winnow::combinator::opt;
use winnow::combinator::peek;
use winnow::combinator::preceded;
use winnow::combinator::repeat;
use winnow::combinator::repeat_till;
use winnow::combinator::separated;
use winnow::combinator::separated_pair;
use winnow::combinator::terminated;
use winnow::dispatch;
use winnow::error::ErrMode;
use winnow::error::StrContext;
use winnow::error::StrContextValue;
use winnow::prelude::*;
use winnow::stream::Stream;
use winnow::token::any;
use winnow::token::none_of;
use winnow::token::one_of;
use winnow::token::take_till;

use super::DeprecationKind;
use super::VersionedSyntaxPolicy;
use super::ast::types::AscribedExpression;
use super::ast::types::ImportPath;
use super::ast::types::LabelledExpression;
use super::sketch_reserved_names::SKETCH_BLOCK_RESERVED_WORDS;
use super::token::RESERVED_WORDS;
use crate::IMPORT_FILE_EXTENSIONS;
use crate::MetaSettings;
use crate::SourceRange;
use crate::TypedPath;
use crate::errors::CompilationIssue;
use crate::errors::Severity;
use crate::errors::Tag;
use crate::execution::annotations::ADDED_IN;
use crate::execution::annotations::DEPRECATED;
use crate::execution::annotations::DEPRECATED_SINCE;
use crate::execution::annotations::EXPERIMENTAL;
use crate::execution::annotations::REMOVED_IN;
use crate::execution::annotations::VersionConstraint;
use crate::execution::annotations::{self};
use crate::execution::types::ArrayLen;
use crate::import_format::import_format_from_path;
use crate::parsing::PIPE_OPERATOR;
use crate::parsing::PIPE_SUBSTITUTION_OPERATOR;
use crate::parsing::ast::types::ABSOLUTE_PATHS_NOT_SUPPORTED;
use crate::parsing::ast::types::Annotation;
use crate::parsing::ast::types::ArrayExpression;
use crate::parsing::ast::types::ArrayRangeExpression;
use crate::parsing::ast::types::BinaryExpression;
use crate::parsing::ast::types::BinaryOperator;
use crate::parsing::ast::types::BinaryPart;
use crate::parsing::ast::types::Block;
use crate::parsing::ast::types::BodyItem;
use crate::parsing::ast::types::BoxNode;
use crate::parsing::ast::types::CallExpressionKw;
use crate::parsing::ast::types::CommentStyle;
use crate::parsing::ast::types::DefaultParamVal;
use crate::parsing::ast::types::ElseIf;
use crate::parsing::ast::types::EnumDeclaration;
use crate::parsing::ast::types::EnumVariant;
use crate::parsing::ast::types::Expr;
use crate::parsing::ast::types::ExpressionStatement;
use crate::parsing::ast::types::FunctionExpression;
use crate::parsing::ast::types::FunctionType;
use crate::parsing::ast::types::Identifier;
use crate::parsing::ast::types::IfExpression;
use crate::parsing::ast::types::ImportItem;
use crate::parsing::ast::types::ImportSelector;
use crate::parsing::ast::types::ImportStatement;
use crate::parsing::ast::types::ItemVisibility;
use crate::parsing::ast::types::LabeledArg;
use crate::parsing::ast::types::Literal;
use crate::parsing::ast::types::LiteralValue;
use crate::parsing::ast::types::MemberExpression;
use crate::parsing::ast::types::Name;
use crate::parsing::ast::types::Node;
use crate::parsing::ast::types::NodeList;
use crate::parsing::ast::types::NodePathFormat;
use crate::parsing::ast::types::NonCodeMeta;
use crate::parsing::ast::types::NonCodeNode;
use crate::parsing::ast::types::NonCodeValue;
use crate::parsing::ast::types::NumericLiteral;
use crate::parsing::ast::types::ObjectExpression;
use crate::parsing::ast::types::ObjectProperty;
use crate::parsing::ast::types::Parameter;
use crate::parsing::ast::types::PipeExpression;
use crate::parsing::ast::types::PipeSubstitution;
use crate::parsing::ast::types::PrimitiveType;
use crate::parsing::ast::types::Program;
use crate::parsing::ast::types::ReturnStatement;
use crate::parsing::ast::types::Shebang;
use crate::parsing::ast::types::SketchVar;
use crate::parsing::ast::types::TagDeclarator;
use crate::parsing::ast::types::Type;
use crate::parsing::ast::types::TypeDeclaration;
use crate::parsing::ast::types::TypeDeclarationDefinition;
use crate::parsing::ast::types::UnaryExpression;
use crate::parsing::ast::types::UnaryOperator;
use crate::parsing::ast::types::VariableDeclaration;
use crate::parsing::ast::types::VariableDeclarator;
use crate::parsing::ast::types::VariableKind;
use crate::parsing::ast::types::fill_node_paths_in_format;
use crate::parsing::math::BinaryExpressionToken;
use crate::parsing::token::Token;
use crate::parsing::token::TokenSlice;
use crate::parsing::token::TokenType;

thread_local! {
    /// The current `ParseContext`. `None` if parsing is not currently happening on this thread.
    static CTXT: RefCell<Option<ParseContext>> = const { RefCell::new(None) };
}

const MISSING_ELSE: &str = "This `if` block needs a matching `else` block";
const IF_ELSE_CANNOT_BE_EMPTY: &str = "`if` and `else` blocks cannot be empty";
const ELSE_STRUCTURE: &str = "This `else` should be followed by a {, then a block of code, then a }";
const ELSE_MUST_END_IN_EXPR: &str = "This `else` block needs to end in an expression, which will be the value if no preceding `if` condition was matched";
/// Syntactic paren/brace/bracket nesting limit for the token scan.
const MAX_NESTING_DEPTH: u16 = 512;
/// Nesting limit for recursive parser calls. This is lower than
/// `MAX_NESTING_DEPTH` because parser combinators can use much more stack
/// space.
const MAX_RECURSIVE_PARSER_DEPTH: u16 = 128;
const MAX_NESTING_DEPTH_MESSAGE: &str = "Exceeded the maximum nesting limit while parsing this file. Try defining intermediate variables instead of deeply nesting expressions.";
const ERR_INVALID_ASSIGNMENT_IN_SKETCH_BLOCK: &str =
    "The left-hand side of the = cannot have a value assigned to it. Maybe you meant to use ==?";

#[cfg(test)]
pub(crate) fn run_parser(i: TokenSlice) -> super::InnerParseResult {
    run_parser_with_never_ranges(i, NodePathFormat::Current, VersionedSyntaxPolicy::DeclaredVersion).0
}

pub(super) fn run_parser_with_never_ranges(
    i: TokenSlice,
    node_path_format: NodePathFormat,
    policy: VersionedSyntaxPolicy,
) -> (super::InnerParseResult, Vec<SourceRange>) {
    let _stats = crate::log::LogPerfStats::new("Parsing");
    ParseContext::init();

    #[cfg(feature = "e2e-fault-injection")]
    if crate::PANIC_ON_NEXT_PARSE.swap(false, std::sync::atomic::Ordering::Relaxed) {
        panic!("E2E fault injection: intentional Rust/Wasm panic during parse");
    }

    // Check token nesting before parsing to fail fast on pathological inputs
    // that could cause stack overflows.
    if let Some(err) = ParseContext::check_max_nesting(&i) {
        ParseContext::err(err);
        let ctxt = ParseContext::take();
        return ((None, ctxt.errors).into(), ctxt.never_type_ranges);
    }

    let grammar_version = match policy {
        // The bundled standard library can use generalized blocks under any KCL 4 entry point.
        VersionedSyntaxPolicy::BundledStdlib(version) if version >= crate::KclVersion::V4Preview => version,
        VersionedSyntaxPolicy::LocalModule(entry_version) | VersionedSyntaxPolicy::BundledStdlib(entry_version) => {
            block_grammar_version(&i, entry_version)
        }
        VersionedSyntaxPolicy::DeclaredVersion => block_grammar_version(&i, crate::KclVersion::default()),
    };
    let generalized_blocks = grammar_version >= crate::KclVersion::V4Preview;
    CTXT.with_borrow_mut(|ctx| {
        if let Some(ctx) = ctx {
            ctx.generalized_blocks = generalized_blocks;
        }
    });

    let ast = match program.parse(i) {
        Ok(ast) => Some(ast),
        Err(e) => {
            ParseContext::err(error_from_winnow_error(e));
            None
        }
    };
    let ast = {
        let mut ast = ast;
        if let Some(ast) = &mut ast {
            if generalized_blocks {
                super::sketch_calls::classify(ast);
            }
            // Fill in NodePath on every AST node before returning it.
            fill_node_paths_in_format(ast, node_path_format);
        }
        ast
    };
    let ctxt = ParseContext::take();
    ((ast, ctxt.errors).into(), ctxt.never_type_ranges)
}

/// A top-level version setting can follow code that needs the new grammar.
fn block_grammar_version(tokens: &TokenSlice<'_>, fallback: crate::KclVersion) -> crate::KclVersion {
    CTXT.with_borrow_mut(|ctx| {
        if let Some(ctx) = ctx {
            ctx.settings.kcl_version = fallback;
        }
    });
    let mut depth = 0usize;
    for (index, token) in tokens.iter().enumerate() {
        match token.value.as_str() {
            "(" | "{" | "[" => depth += 1,
            ")" | "}" | "]" => depth = depth.saturating_sub(1),
            "@" if depth == 0 && tokens.get(index + 1).is_some_and(|t| t.value == "settings") => {
                let mut rest = tokens.clone();
                rest.next_slice(index);
                let _ = annotation(&mut rest);
            }
            _ => {}
        }
    }
    // The full parse reports diagnostics and applies these settings again.
    let version = ParseContext::take().settings.kcl_version;
    ParseContext::init();
    version
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
enum CodeKind {
    #[default]
    Standard,
    Sketch,
    Block,
}

/// Context built up while parsing a program.
///
/// When returned from parsing contains the errors and warnings from the current parse.
#[derive(Debug, Clone, Default)]
struct ParseContext {
    pub errors: Vec<CompilationIssue>,
    settings: MetaSettings,
    code_kind: CodeKind,
    generalized_blocks: bool,
    // The first candidate block brace seen while parsing the current condition.
    condition_brace: Option<Option<SourceRange>>,
    // Record type positions so version validation can use the final settings.
    never_type_ranges: Vec<SourceRange>,
    // Tracks current recursive parser depth so we can reject pathological input
    // before it risks stack overflows.
    nesting_depth: u16,
}

#[derive(Debug)]
struct NestingGuard {
    should_decrement: bool,
}

impl Drop for NestingGuard {
    fn drop(&mut self) {
        if !self.should_decrement {
            return;
        }
        // Don't panic in a drop if we're already panicking.
        if ParseContext::exit_nesting().is_err() && !std::thread::panicking() {
            debug_assert!(
                false,
                "ParseContext should always be present when a NestingGuard is active"
            );
        }
    }
}

impl ParseContext {
    fn new() -> Self {
        ParseContext {
            errors: Vec::new(),
            settings: Default::default(),
            code_kind: Default::default(),
            generalized_blocks: false,
            condition_brace: None,
            never_type_ranges: Vec::new(),
            nesting_depth: 0,
        }
    }

    /// Set a new `ParseContext` in thread-local storage. Panics if one already exists.
    fn init() {
        assert!(CTXT.with_borrow(|ctxt| ctxt.is_none()));
        CTXT.with_borrow_mut(|ctxt| *ctxt = Some(ParseContext::new()));
    }

    /// Take the current `ParseContext` from thread-local storage, leaving `None`. Panics if a `ParseContext`
    /// is not present.
    fn take() -> ParseContext {
        CTXT.with_borrow_mut(|ctxt| ctxt.take()).unwrap()
    }

    fn enter_nesting(source_range: SourceRange) -> ModalResult<NestingGuard> {
        CTXT.with_borrow_mut(|ctxt| {
            // Some parser unit tests call individual parser functions directly
            // (without `run_parser`), so we skip depth accounting if no context exists.
            let Some(ctxt) = ctxt.as_mut() else {
                return Ok(NestingGuard {
                    should_decrement: false,
                });
            };

            // `nesting_depth` counts active recursive parser frames. This limit is
            // lower than MAX_NESTING_DEPTH because parser combinators can use much
            // more stack per frame than simple delimiter nesting.
            if ctxt.nesting_depth >= MAX_RECURSIVE_PARSER_DEPTH {
                return Err(ErrMode::Cut(
                    CompilationIssue::fatal(source_range, MAX_NESTING_DEPTH_MESSAGE).into(),
                ));
            }
            ctxt.nesting_depth += 1;
            Ok(NestingGuard { should_decrement: true })
        })
    }

    /// Normally, you should use a `NestingGuard`, so you shouldn't need to call
    /// this directly.
    ///
    /// Returns an error if there is no `ParseContext` in thread-local storage.
    fn exit_nesting() -> Result<(), ()> {
        CTXT.with_borrow_mut(|ctxt| {
            let Some(ctxt) = ctxt.as_mut() else {
                return Err(());
            };
            ctxt.nesting_depth = ctxt.nesting_depth.saturating_sub(1);
            Ok(())
        })
    }

    fn check_max_nesting(tokens: &TokenSlice<'_>) -> Option<CompilationIssue> {
        let mut depth = 0;
        for token in tokens.iter() {
            if token.token_type != TokenType::Brace {
                continue;
            }
            match token.value.as_str() {
                "(" | "[" | "{" => {
                    depth += 1;
                    if depth > MAX_NESTING_DEPTH {
                        return Some(CompilationIssue::fatal(
                            token.as_source_range(),
                            MAX_NESTING_DEPTH_MESSAGE,
                        ));
                    }
                }
                ")" | "]" | "}" => {
                    depth = depth.saturating_sub(1);
                }
                _ => {}
            }
        }
        None
    }

    fn handle_attribute(attr: &Node<Annotation>) {
        // TODO handle scoping of attributes - not currently much of an issue because if settings is
        // not top-level, then we'll get an error later.
        match attr.name() {
            Some(annotations::SETTINGS) => {
                CTXT.with_borrow_mut(|ctxt| {
                    let _ = ctxt.as_mut().unwrap().settings.update_from_annotation(attr);
                });
            }
            Some(annotations::WARNINGS) | Some(annotations::DIAGNOSTICS) => {
                // TODO https://github.com/KittyCAD/modeling-app/issues/8021
            }
            _ => {}
        }
    }

    /// Add an error to the current `ParseContext`, panics if there is none.
    fn err(err: CompilationIssue) {
        CTXT.with_borrow_mut(|ctxt| {
            // Avoid duplicating errors. This is possible since the parser can try one path, find
            // a warning, then backtrack and decide not to take that path and try another. This can
            // happen 'high up the stack', so it's impossible to fix where the errors are generated.
            // Ideally we would pass errors up the call stack rather than use a context object or
            // have some way to mark errors as speculative or committed, but I don't think Winnow
            // is flexible enough for that (or at least, not without significant changes to the
            // parser).
            let errors = &mut ctxt.as_mut().unwrap().errors;
            for e in errors.iter_mut().rev() {
                if e.source_range == err.source_range {
                    *e = err;
                    return;
                }
            }
            errors.push(err);
        });
    }

    /// Add a warning to the current `ParseContext`, panics if there is none.
    fn warn(mut e: CompilationIssue) {
        e.severity = Severity::Warning;
        Self::err(e);
    }

    fn experimental(feature: &str, source_range: SourceRange) {
        CTXT.with_borrow_mut(|ctxt| {
            let ctxt = ctxt.as_mut().unwrap();
            let Some(severity) = ctxt.settings.experimental_features.severity() else {
                return;
            };
            let error = CompilationIssue {
                source_range,
                message: format!("Use of {feature} is experimental and may change or be removed."),
                suggestion: None,
                severity,
                tag: crate::errors::Tag::None,
            };

            ctxt.errors.push(error);
        });
    }

    fn generalized_blocks() -> bool {
        CTXT.with_borrow(|ctx| ctx.as_ref().is_some_and(|c| c.generalized_blocks))
    }

    fn is_in_sketch_block() -> bool {
        CTXT.with_borrow(|ctxt| {
            let ctxt = ctxt.as_ref().expect("no parse context");
            ctxt.code_kind == CodeKind::Sketch
        })
    }

    fn can_attach_block(brace: SourceRange) -> bool {
        CTXT.with_borrow_mut(|ctx| {
            if let Some(first) = ctx.as_mut().and_then(|ctx| ctx.condition_brace.as_mut()) {
                first.get_or_insert(brace);
                false
            } else {
                true
            }
        })
    }

    fn with_code_kind<R>(kind: CodeKind, f: impl FnOnce() -> R) -> R {
        let previous_code_kind = CTXT.with_borrow_mut(|ctxt| {
            let ctxt = ctxt.as_mut().expect("no parse context");
            std::mem::replace(&mut ctxt.code_kind, kind)
        });
        let result = f();
        CTXT.with_borrow_mut(|ctxt| {
            let ctxt = ctxt.as_mut().expect("no parse context");
            ctxt.code_kind = previous_code_kind;
        });
        result
    }
}

/// Accumulate context while backtracking errors
/// Very similar to [`winnow::error::ContextError`] type,
/// but the 'cause' field is always a [`CompilationError`],
/// instead of a dynamic [`std::error::Error`] trait object.
#[derive(Debug, Clone)]
pub(crate) struct ContextError<C = StrContext> {
    pub context: Vec<C>,
    pub cause: Option<CompilationIssue>,
}

fn error_from_winnow_error(err: winnow::error::ParseError<TokenSlice<'_>, ContextError>) -> CompilationIssue {
    let Some(last_token) = err.input().last() else {
        return CompilationIssue::fatal(Default::default(), "file is empty");
    };

    let (input, offset, err) = (err.input(), err.offset(), err.clone().into_inner());

    if let Some(e) = err.cause {
        return e;
    }

    // See docs on `offset`.
    if offset >= input.len() {
        let context = err.context.first();
        return CompilationIssue::fatal(
            last_token.as_source_range(),
            match context {
                Some(what) => format!("Unexpected end of file. The compiler {what}"),
                None => "Unexpected end of file while still parsing".to_owned(),
            },
        );
    }

    let bad_token = input.token(offset);
    // TODO: Add the Winnow parser context to the error.
    // See https://github.com/KittyCAD/modeling-app/issues/784
    CompilationIssue::fatal(
        bad_token.as_source_range(),
        format!("Unexpected token: {}", bad_token.value),
    )
}

impl<C> From<CompilationIssue> for ContextError<C> {
    fn from(e: CompilationIssue) -> Self {
        Self {
            context: Default::default(),
            cause: Some(e),
        }
    }
}

impl<C> std::default::Default for ContextError<C> {
    fn default() -> Self {
        Self {
            context: Default::default(),
            cause: None,
        }
    }
}

impl<I, C> winnow::error::ParserError<I> for ContextError<C>
where
    I: Stream,
{
    /// Generally, `Self`
    ///
    /// Mostly used for [`ErrMode`]
    type Inner = Self;

    /// Creates an error from the input position
    fn from_input(_input: &I) -> Self {
        Self::default()
    }

    /// Unwrap the mode, returning the underlying error, if present
    fn into_inner(self) -> winnow::Result<Self::Inner, Self> {
        Ok(self)
    }
}

impl<C, I> winnow::error::AddContext<I, C> for ContextError<C>
where
    I: Stream,
{
    #[inline]
    fn add_context(mut self, _input: &I, _input_checkpoint: &<I as Stream>::Checkpoint, ctx: C) -> Self {
        self.context.push(ctx);
        self
    }
}

impl<C, I> winnow::error::FromExternalError<I, CompilationIssue> for ContextError<C> {
    /// Like [`ParserError::from_input`] but also include an external error.
    #[inline]
    fn from_external_error(_input: &I, e: CompilationIssue) -> Self {
        let mut err = Self::default();
        {
            err.cause = Some(e);
        }
        err
    }
}

type ModalResult<O, E = ContextError> = winnow::prelude::ModalResult<O, E>;

fn expected(what: &'static str) -> StrContext {
    StrContext::Expected(StrContextValue::Description(what))
}

fn program(i: &mut TokenSlice) -> ModalResult<Node<Program>> {
    let shebang = opt(shebang).parse_next(i)?;
    let mut out: Node<Program> = function_body.parse_next(i)?.into();
    if let Some(header) = &shebang {
        out.start = header.start;
    }
    out.shebang = shebang;

    // Match original parser behaviour, for now.
    // Once this is merged and stable, consider changing this as I think it's more accurate
    // without the -1.
    out.end -= 1;
    Ok(out)
}

fn pipe_surrounded_by_whitespace(i: &mut TokenSlice) -> ModalResult<()> {
    (
        repeat(0.., whitespace).map(|_: Vec<_>| ()),
        pipe_operator,
        repeat(0.., whitespace).map(|_: Vec<_>| ()),
    )
        .parse_next(i)?;
    Ok(())
}

/// Note this is O(n).
fn count_in(target: char, s: &str) -> usize {
    s.chars().filter(|&c| c == target).count()
}

/// Matches all cases of NonCodeValue.
fn non_code_node(i: &mut TokenSlice) -> ModalResult<Node<NonCodeNode>> {
    /// Matches one case of NonCodeValue, where an empty line may precede a comment.
    fn non_code_node_leading_whitespace(i: &mut TokenSlice) -> ModalResult<Node<NonCodeNode>> {
        let leading_whitespace = one_of(TokenType::Whitespace)
            .context(expected("whitespace, with a newline"))
            .parse_next(i)?;
        let has_empty_line = count_in('\n', &leading_whitespace.value) >= 2;
        if has_empty_line {
            return Ok(Node::new(
                NonCodeNode {
                    value: NonCodeValue::NewLine,
                    digest: None,
                },
                leading_whitespace.start,
                leading_whitespace.end,
                leading_whitespace.module_id,
            ));
        }
        non_code_node_no_leading_whitespace
            .verify_map(|node: Node<NonCodeNode>| match node.inner.value {
                NonCodeValue::BlockComment { .. } => Some(node),
                _ => None,
            })
            .context(expected("a comment or whitespace"))
            .parse_next(i)
    }

    alt((non_code_node_leading_whitespace, non_code_node_no_leading_whitespace)).parse_next(i)
}

/// Report each property whose key already appeared earlier in `properties`.
/// Attributes have no precedence rule, so a repeated key is a fatal error.
fn reject_repeated_keys(properties: &[Node<ObjectProperty>]) {
    let mut seen = std::collections::HashSet::new();
    for property in properties {
        if !seen.insert(property.key.name.as_str()) {
            report_repeated_key(property);
        }
    }
}

/// Report keys repeated across the annotations stacked on one item, such as
/// `@(added_in = "2.0")` above `@(added_in = "3.0")`. Repeats within a single
/// annotation are reported when it is parsed.
fn reject_repeated_attribute_keys(annotations: &[Node<Annotation>]) {
    let mut seen: std::collections::HashSet<&str> = std::collections::HashSet::new();
    for annotation in annotations {
        let Some(properties) = &annotation.properties else {
            continue;
        };
        let mut reported = std::collections::HashSet::new();
        for property in properties {
            let key = property.key.name.as_str();
            if seen.contains(key) && reported.insert(key) {
                report_repeated_key(property);
            }
        }
        seen.extend(properties.iter().map(|property| property.key.name.as_str()));
    }
}

fn report_repeated_key(property: &Node<ObjectProperty>) {
    ParseContext::err(CompilationIssue::fatal(
        property.as_source_range(),
        format!(
            "`{}` is specified more than once. Remove all but one.",
            property.key.name
        ),
    ));
}

fn outer_annotation(i: &mut TokenSlice) -> ModalResult<Node<Annotation>> {
    peek((at_sign, open_paren)).parse_next(i)?;
    annotation(i)
}

fn annotation(i: &mut TokenSlice) -> ModalResult<Node<Annotation>> {
    let at = at_sign.parse_next(i)?;
    let name = opt(nameable_identifier).parse_next(i)?;
    let mut end = name.as_ref().map(|n| n.end).unwrap_or(at.end);

    let properties = if peek(open_paren).parse_next(i).is_ok() {
        open_paren(i)?;
        ignore_whitespace(i);
        let properties: Vec<_> = separated(
            0..,
            separated_pair(
                terminated(nameable_identifier, opt(whitespace)),
                terminated(one_of((TokenType::Operator, "=")), opt(whitespace)),
                expression,
            )
            .map(|(key, value)| {
                let start = key.start;
                let end = value.end();
                let module_id = key.module_id;
                Node::new(
                    ObjectProperty {
                        key,
                        value,
                        digest: None,
                    },
                    start,
                    end,
                    module_id,
                )
            }),
            comma_sep,
        )
        .parse_next(i)?;
        ignore_trailing_comma(i);
        ignore_whitespace(i);
        end = close_paren(i)?.end;
        reject_repeated_keys(&properties);
        Some(properties)
    } else {
        None
    };

    if name.is_none() && properties.is_none() {
        return Err(ErrMode::Cut(
            CompilationIssue::fatal(at.as_source_range(), format!("Unexpected token: {}", at.value)).into(),
        ));
    }

    let value = Node::new(
        Annotation {
            name,
            properties,
            digest: None,
        },
        at.start,
        end,
        at.module_id,
    );

    ParseContext::handle_attribute(&value);

    Ok(value)
}

// Matches remaining three cases of NonCodeValue
fn non_code_node_no_leading_whitespace(i: &mut TokenSlice) -> ModalResult<Node<NonCodeNode>> {
    any.verify_map(|token: Token| {
        if token.is_code_token() {
            None
        } else {
            let value = match token.token_type {
                TokenType::Whitespace if token.value.contains("\n\n") || token.value.contains("\n\r\n") => {
                    NonCodeValue::NewLine
                }
                TokenType::LineComment => NonCodeValue::BlockComment {
                    value: token.value.trim_start_matches("//").trim().to_owned(),
                    style: CommentStyle::Line,
                },
                TokenType::BlockComment => NonCodeValue::BlockComment {
                    style: CommentStyle::Block,
                    value: token
                        .value
                        .trim_start_matches("/*")
                        .trim_end_matches("*/")
                        .trim()
                        .to_owned(),
                },
                _ => return None,
            };
            Some(Node::new(
                NonCodeNode { value, digest: None },
                token.start,
                token.end,
                token.module_id,
            ))
        }
    })
    .context(expected("Non-code token (comments or whitespace)"))
    .parse_next(i)
}

fn expression(i: &mut TokenSlice) -> ModalResult<Expr> {
    let _nesting_guard = ParseContext::enter_nesting(i.as_source_range())?;
    let head = expression_but_not_pipe.parse_next(i)?;
    let head_checkpoint = i.checkpoint();

    // Check for any non-code followed by `|>`
    let noncode: Result<Vec<_>, _> = terminated(
        repeat(0.., preceded(whitespace, non_code_node)),
        peek(pipe_surrounded_by_whitespace),
    )
    .parse_next(i);

    let Ok(noncode) = noncode else {
        // No `|>`, so return a single expression.
        i.reset(&head_checkpoint);
        return Ok(head);
    };
    // Continue to parse the rest of the pipeline and return a pipeline expression.

    let mut non_code_meta = NonCodeMeta::default();
    for nc in noncode {
        non_code_meta.insert(0, nc);
    }
    let mut values = vec![head];

    let value_surrounded_by_comments = (
        // Before the expression.
        repeat(0.., preceded(opt(whitespace), non_code_node)),
        // The expression
        preceded(
            opt(whitespace),
            alt((labelled_fn_call, if_expr.map(Expr::IfExpression))),
        ),
        // After the expression.
        repeat(0.., noncode_just_after_pipe_code),
    );
    let tail: Vec<(Vec<_>, _, Vec<_>)> = repeat(
        1..,
        preceded(pipe_surrounded_by_whitespace, value_surrounded_by_comments),
    )
    .context(expected(
        "a sequence of at least one |> (pipe) operator, followed by an expression",
    ))
    .parse_next(i)?;

    // Time to structure the return value.
    let mut code_count = 0;
    let mut max_noncode_end = 0;
    for (noncode_before, code, noncode_after) in tail {
        for nc in noncode_before {
            max_noncode_end = nc.end.max(max_noncode_end);
            non_code_meta.insert(code_count, nc);
        }
        values.push(code);
        code_count += 1;
        for nc_group in noncode_after {
            for nc in nc_group {
                max_noncode_end = nc.end.max(max_noncode_end);
                non_code_meta.insert(code_count, nc);
            }
        }
    }
    Ok(Expr::PipeExpression(Node::boxed(
        values.first().unwrap().start(),
        values.last().unwrap().end().max(max_noncode_end),
        values.first().unwrap().module_id(),
        PipeExpression {
            body: values,
            non_code_meta,
            digest: None,
        },
    )))
}

fn bool_value(i: &mut TokenSlice) -> ModalResult<Node<Literal>> {
    let (value, token) = any
        .try_map(|token: Token| match token.token_type {
            TokenType::Keyword if token.value == "true" => Ok((true, token)),
            TokenType::Keyword if token.value == "false" => Ok((false, token)),
            _ => Err(CompilationIssue::fatal(
                token.as_source_range(),
                "invalid boolean literal",
            )),
        })
        .context(expected("a boolean literal (either true or false)"))
        .parse_next(i)?;
    Ok(Node::new(
        Literal {
            value: LiteralValue::Bool(value),
            raw: value.to_string(),
            digest: None,
        },
        token.start,
        token.end,
        token.module_id,
    ))
}

fn minus_sign(i: &mut TokenSlice) -> ModalResult<Token> {
    any.verify_map(|token: Token| {
        if token.token_type == TokenType::Operator && token.value == "-" {
            Some(token)
        } else {
            None
        }
    })
    .context(expected("a minus sign `-`"))
    .parse_next(i)
}

fn plus_sign(i: &mut TokenSlice) -> ModalResult<Token> {
    any.verify_map(|token: Token| {
        if token.token_type == TokenType::Operator && token.value == "+" {
            Some(token)
        } else {
            None
        }
    })
    .context(expected("a plus sign `+`"))
    .parse_next(i)
}

/// Numeric literal with suffix and optional leading negative sign.
fn numeric_literal(i: &mut TokenSlice) -> ModalResult<Node<NumericLiteral>> {
    let prefix_token = opt(alt((minus_sign, plus_sign))).parse_next(i)?;
    let is_negative = prefix_token.as_ref().is_some_and(|tok| tok.value == "-");
    let (value, suffix, number_token) = any
        .try_map(|token: Token| match token.token_type {
            TokenType::Number => {
                let value: f64 = token.numeric_value().ok_or_else(|| {
                    CompilationIssue::fatal(token.as_source_range(), format!("Invalid float: {}", token.value))
                })?;

                let suffix = token.numeric_suffix();
                if let NumericSuffix::Unknown = suffix {
                    ParseContext::warn(CompilationIssue::err(token.as_source_range(), "The 'unknown' numeric suffix is not properly supported; it is likely to change or be removed, and may be buggy."));
                }

                Ok((value, suffix, token))
            }
            _ => Err(CompilationIssue::fatal(token.as_source_range(), "invalid number literal")),
        })
        .context(expected("a number literal (e.g. 3 or 12.5)"))
        .parse_next(i)?;
    let start = prefix_token.as_ref().map(|t| t.start).unwrap_or(number_token.start);
    Ok(Node::new(
        NumericLiteral {
            value: if is_negative { -value } else { value },
            suffix,
            raw: format!(
                "{}{}",
                prefix_token.map(|t| t.value).unwrap_or_default(),
                number_token.value
            ),
            digest: None,
        },
        start,
        number_token.end,
        number_token.module_id,
    ))
}

fn literal(i: &mut TokenSlice) -> ModalResult<BoxNode<Literal>> {
    alt((string_literal, unsigned_number_literal, bool_value))
        .map(BoxNode::new)
        .context(expected("a KCL literal, like 'myPart' or 3"))
        .parse_next(i)
}

/// Parse a KCL string literal
fn string_literal(i: &mut TokenSlice) -> ModalResult<Node<Literal>> {
    let (value, token) = any
        .try_map(|token: Token| match token.token_type {
            TokenType::String => {
                let s = token.value[1..token.value.len() - 1].to_string();
                Ok((LiteralValue::from(s), token))
            }
            _ => Err(CompilationIssue::fatal(
                token.as_source_range(),
                "invalid string literal",
            )),
        })
        .context(expected("string literal (like \"myPart\""))
        .parse_next(i)?;

    let result = Node::new(
        Literal {
            value,
            raw: token.value,
            digest: None,
        },
        token.start,
        token.end,
        token.module_id,
    );

    if let Some(suggestion) = super::deprecation(result.value.string_value().unwrap(), DeprecationKind::String) {
        ParseContext::warn(
            CompilationIssue::err(
                result.as_source_range(),
                format!(
                    "Using `\"{}\"` is deprecated, prefer using `{}`.",
                    result.value.string_value().unwrap(),
                    suggestion
                ),
            )
            .with_suggestion(
                format!(
                    "Replace `\"{}\"` with `{}`",
                    result.value.string_value().unwrap(),
                    suggestion
                ),
                suggestion,
                None,
                Tag::Deprecated,
            ),
        );
    }

    Ok(result)
}

/// Parse a KCL literal number, with no - sign.
pub(crate) fn unsigned_number_literal(i: &mut TokenSlice) -> ModalResult<Node<Literal>> {
    let (value, token) = any
        .try_map(|token: Token| match token.token_type {
            TokenType::Number => {
                let value: f64 = token.numeric_value().ok_or_else(|| {
                    CompilationIssue::fatal(token.as_source_range(), format!("Invalid float: {}", token.value))
                })?;

                let suffix = token.numeric_suffix();
                if let NumericSuffix::Unknown = suffix {
                    ParseContext::warn(CompilationIssue::err(token.as_source_range(), "The 'unknown' numeric suffix is not properly supported; it is likely to change or be removed, and may be buggy."));
                }

                Ok((
                    LiteralValue::Number {
                        value,
                        suffix,
                    },
                    token,
                ))
            }
            _ => Err(CompilationIssue::fatal(token.as_source_range(), "invalid literal")),
        })
        .context(expected("an unsigned number literal (e.g. 3 or 12.5)"))
        .parse_next(i)?;
    Ok(Node::new(
        Literal {
            value,
            raw: token.value,
            digest: None,
        },
        token.start,
        token.end,
        token.module_id,
    ))
}

fn sketch_var(i: &mut TokenSlice) -> ModalResult<Node<SketchVar>> {
    let var_token = keyword(i, "var")?;
    let literal = opt(preceded(require_whitespace, numeric_literal)).parse_next(i)?;
    let end = literal.as_ref().map(|t| t.end).unwrap_or(var_token.end);
    let kind = CTXT.with_borrow(|ctx| ctx.as_ref().map_or(CodeKind::Standard, |ctx| ctx.code_kind));
    if kind == CodeKind::Standard {
        ParseContext::experimental(
            "sketch var",
            SourceRange::new(var_token.start, end, var_token.module_id),
        );
    } else if kind == CodeKind::Sketch && literal.is_none() {
        ParseContext::experimental(
            "sketch var without initial value",
            SourceRange::new(var_token.start, end, var_token.module_id),
        );
    }

    Ok(Node::new(
        SketchVar {
            initial: literal.map(BoxNode::new),
            digest: None,
        },
        var_token.start,
        end,
        var_token.module_id,
    ))
}

/// Parse a KCL operator that takes a left- and right-hand side argument.
fn binary_operator(i: &mut TokenSlice) -> ModalResult<BinaryOperator> {
    any.try_map(|token: Token| {
        if !matches!(token.token_type, TokenType::Operator) {
            return Err(CompilationIssue::fatal(
                token.as_source_range(),
                format!("unexpected token, should be an operator but was {}", token.token_type),
            ));
        }
        let op = match token.value.as_str() {
            "+" => BinaryOperator::Add,
            "-" => BinaryOperator::Sub,
            "/" => BinaryOperator::Div,
            "*" => BinaryOperator::Mul,
            "%" => BinaryOperator::Mod,
            "^" => BinaryOperator::Pow,
            "==" => BinaryOperator::Eq,
            "!=" => BinaryOperator::Neq,
            ">" => BinaryOperator::Gt,
            ">=" => BinaryOperator::Gte,
            "<" => BinaryOperator::Lt,
            "<=" => BinaryOperator::Lte,
            "|" => BinaryOperator::Or,
            "&" => BinaryOperator::And,
            "||" => {
                ParseContext::err(
                    CompilationIssue::err(
                        token.as_source_range(),
                        "`||` is not an operator, did you mean to use `|`?",
                    )
                    .with_suggestion("Replace `||` with `|`", "|", None, Tag::None),
                );
                BinaryOperator::Or
            }
            "&&" => {
                ParseContext::err(
                    CompilationIssue::err(
                        token.as_source_range(),
                        "`&&` is not an operator, did you mean to use `&`?",
                    )
                    .with_suggestion("Replace `&&` with `&`", "&", None, Tag::None),
                );
                BinaryOperator::And
            }
            _ => {
                return Err(CompilationIssue::fatal(
                    token.as_source_range(),
                    format!("{} is not a binary operator", token.value.as_str()),
                ));
            }
        };
        Ok(op)
    })
    .context(expected("a binary operator (like + or *)"))
    .parse_next(i)
}

/// Parse a KCL operand that can be used with an operator.
fn operand(i: &mut TokenSlice) -> ModalResult<BinaryPart> {
    let _nesting_guard = ParseContext::enter_nesting(i.as_source_range())?;
    const TODO_783: &str = "found a value, but this kind of value cannot be used as the operand to an operator yet (see https://github.com/KittyCAD/modeling-app/issues/783)";
    let op = possible_operands
        .try_map(|part| {
            let source_range = SourceRange::from(&part);
            let expr = match part {
                // TODO: these should be valid operands eventually,
                // users should be able to run "let x = f() + g()"
                // see https://github.com/KittyCAD/modeling-app/issues/783
                Expr::FunctionExpression(_)
                | Expr::PipeExpression(_)
                | Expr::PipeSubstitution(_)
                | Expr::LabelledExpression(..) => return Err(CompilationIssue::fatal(source_range, TODO_783)),
                Expr::CallExpressionKw(call) if call.block.is_some() && !ParseContext::generalized_blocks() => {
                    return Err(CompilationIssue::fatal(source_range, TODO_783));
                }
                Expr::None(_) => {
                    return Err(CompilationIssue::fatal(
                        source_range,
                        // TODO: Better error message here.
                        // Once we have ways to use None values (e.g. by replacing with a default value)
                        // we should suggest one of them here.
                        "cannot use a KCL None value as an operand",
                    ));
                }
                Expr::TagDeclarator(_) => {
                    return Err(CompilationIssue::fatal(
                        source_range,
                        // TODO: Better error message here.
                        // Once we have ways to use None values (e.g. by replacing with a default value)
                        // we should suggest one of them here.
                        "cannot use a KCL tag declaration as an operand",
                    ));
                }
                Expr::UnaryExpression(x) => BinaryPart::UnaryExpression(x),
                Expr::Literal(x) => BinaryPart::Literal(x),
                Expr::Name(x) => BinaryPart::Name(x),
                Expr::BinaryExpression(x) => BinaryPart::BinaryExpression(x),
                Expr::CallExpressionKw(x) => BinaryPart::CallExpressionKw(x),
                Expr::MemberExpression(x) => BinaryPart::MemberExpression(x),
                Expr::ArrayExpression(x) => BinaryPart::ArrayExpression(x),
                Expr::ArrayRangeExpression(x) => BinaryPart::ArrayRangeExpression(x),
                Expr::ObjectExpression(x) => BinaryPart::ObjectExpression(x),
                Expr::IfExpression(x) => BinaryPart::IfExpression(x),
                Expr::AscribedExpression(x) => BinaryPart::AscribedExpression(x),
                Expr::SketchVar(x) => BinaryPart::SketchVar(x),
            };
            Ok(expr)
        })
        .context(expected("an operand (a value which can be used with an operator)"))
        .parse_next(i)?;
    Ok(op)
}

impl TokenType {
    fn parse_from(self, i: &mut TokenSlice) -> ModalResult<Token> {
        any.try_map(|token: Token| {
            if token.token_type == self {
                Ok(token)
            } else {
                Err(CompilationIssue::fatal(
                    token.as_source_range(),
                    format!(
                        "expected {self} but found {} which is a {}",
                        token.value.as_str(),
                        token.token_type
                    ),
                ))
            }
        })
        .parse_next(i)
    }
}

/// Parse some whitespace (i.e. at least one whitespace token)
fn whitespace(i: &mut TokenSlice) -> ModalResult<Vec<Token>> {
    repeat(
        1..,
        any.try_map(|token: Token| {
            if token.token_type == TokenType::Whitespace {
                Ok(token)
            } else {
                Err(CompilationIssue::fatal(
                    token.as_source_range(),
                    format!(
                        "expected whitespace, found '{}' which is {}",
                        token.value.as_str(),
                        token.token_type
                    ),
                ))
            }
        }),
    )
    .context(expected("some whitespace (e.g. spaces, tabs, new lines)"))
    .parse_next(i)
}

/// A shebang is a line at the start of a file that starts with `#!`.
/// If the shebang is present it takes up the whole line.
fn shebang(i: &mut TokenSlice) -> ModalResult<Node<Shebang>> {
    // Parse the hash and the bang.
    hash.parse_next(i)?;
    let tok = bang.parse_next(i)?;
    // Get the rest of the line.
    // Parse everything until the next newline.
    let tokens = take_till(0.., |token: Token| token.value.contains('\n')).parse_next(i)?;
    let value = tokens.iter().map(|t| t.value.as_str()).collect::<String>();

    if tokens.is_empty() {
        return Err(ErrMode::Cut(
            CompilationIssue::fatal(tok.as_source_range(), "expected a shebang value after #!").into(),
        ));
    }

    // Strip all the whitespace after the shebang.
    opt(whitespace).parse_next(i)?;

    Ok(Node::new(
        Shebang::new(format!("#!{value}")),
        0,
        tokens.last().unwrap().end,
        tokens.first().unwrap().module_id,
    ))
}

#[allow(clippy::large_enum_variant)]
pub enum NonCodeOr<T> {
    NonCode(Node<NonCodeNode>),
    Code(T),
}

/// Parse a KCL array of elements.
fn array(i: &mut TokenSlice) -> ModalResult<Expr> {
    alt((
        array_empty.map(BoxNode::new).map(Expr::ArrayExpression),
        array_end_start.map(BoxNode::new).map(Expr::ArrayRangeExpression),
        array_elem_by_elem.map(BoxNode::new).map(Expr::ArrayExpression),
    ))
    .parse_next(i)
}

/// Match an empty array.
fn array_empty(i: &mut TokenSlice) -> ModalResult<Node<ArrayExpression>> {
    let open = open_bracket(i)?;
    let start = open.start;
    ignore_whitespace(i);
    let end = close_bracket(i)?.end;
    Ok(Node::new(
        ArrayExpression {
            elements: Default::default(),
            non_code_meta: Default::default(),
            digest: None,
        },
        start,
        end,
        open.module_id,
    ))
}

/// Match something that separates elements of an array.
fn array_separator(i: &mut TokenSlice) -> ModalResult<()> {
    alt((
        // Normally you need a comma.
        comma_sep,
        // But, if the array is ending, no need for a comma.
        peek((
            opt(whitespace),
            repeat(0.., terminated(non_code_node, opt(whitespace))).map(|_: Vec<_>| ()),
            opt(whitespace),
            close_bracket,
        ))
        .void(),
    ))
    .parse_next(i)
}

pub(crate) fn array_elem_by_elem(i: &mut TokenSlice) -> ModalResult<Node<ArrayExpression>> {
    let open = open_bracket(i)?;
    let start = open.start;
    ignore_whitespace(i);
    let elements: Vec<_> = repeat(
        0..,
        alt((
            terminated(expression.map(NonCodeOr::Code), array_separator),
            terminated(non_code_node.map(NonCodeOr::NonCode), opt(whitespace)),
        )),
    )
    .context(expected("array contents, a list of elements (like [1, 2, 3])"))
    .parse_next(i)?;
    ignore_trailing_comma(i);
    ignore_whitespace(i);

    let maybe_end = close_bracket(i).map_err(|e| {
        if let Ok(mut err) = e.clone().into_inner() {
            let start_range = open.as_source_range();
            let end_range = i.as_source_range();
            err.cause = Some(CompilationIssue::fatal(
                SourceRange::from([start_range.start(), end_range.start(), end_range.module_id().as_usize()]),
                "Encountered an unexpected character(s) before finding a closing bracket(`]`) for the array",
            ));
            ErrMode::Cut(err)
        } else {
            // ErrMode::Incomplete, not sure if it's actually possible to end up with this here
            e
        }
    });

    if maybe_end.is_err() {
        // if there is a closing bracket at some point, but it wasn't the next token, it's likely that they forgot a comma between some
        // of the elements
        let maybe_closing_bracket: ModalResult<((), Token)> = peek(repeat_till(
            0..,
            none_of(|token: Token| {
                // bail out early if we encounter something that is for sure not allowed in an
                // array, otherwise we could seek to find a closing bracket until the end of the
                // file
                RESERVED_WORDS
                    .iter()
                    .chain([",,", "{", "}", "["].iter())
                    .any(|word| *word == token.value)
            })
            .void(),
            one_of(|term: Token| term.value == "]"),
        ))
        .parse_next(i);
        if let Ok(((), closing_bracket)) = maybe_closing_bracket {
            let start_range = i.as_source_range();
            let end_range = closing_bracket.as_source_range();
            let e = ContextError {
                context: vec![],
                cause: Some(CompilationIssue::fatal(
                    SourceRange::from([start_range.start(), end_range.end(), end_range.module_id().as_usize()]),
                    "Unexpected character encountered. You might be missing a comma in between elements.",
                )),
            };
            return Err(ErrMode::Cut(e));
        }
    }
    let end = maybe_end?.end;

    // Sort the array's elements (i.e. expression nodes) from the noncode nodes.
    let (elements, non_code_nodes): (Vec<_>, BTreeMap<usize, _>) = elements.into_iter().enumerate().fold(
        (Vec::new(), BTreeMap::new()),
        |(mut elements, mut non_code_nodes), (i, e)| {
            match e {
                NonCodeOr::NonCode(x) => {
                    non_code_nodes.insert(i, vec![x]);
                }
                NonCodeOr::Code(x) => {
                    elements.push(x);
                }
            }
            (elements, non_code_nodes)
        },
    );
    let non_code_meta = NonCodeMeta {
        non_code_nodes,
        start_nodes: Vec::new(),
        digest: None,
    };
    Ok(Node::new(
        ArrayExpression {
            elements,
            non_code_meta,
            digest: None,
        },
        start,
        end,
        open.module_id,
    ))
}

fn array_end_start(i: &mut TokenSlice) -> ModalResult<Node<ArrayRangeExpression>> {
    let open = open_bracket(i)?;
    let start = open.start;
    ignore_whitespace(i);
    let start_element = expression.parse_next(i)?;
    ignore_whitespace(i);
    let end_inclusive = alt((end_inclusive_range.map(|_| true), end_exclusive_range.map(|_| false))).parse_next(i)?;
    ignore_whitespace(i);
    let end_element = expression.parse_next(i)?;
    ignore_whitespace(i);
    let end = close_bracket(i)?.end;
    Ok(Node::new(
        ArrayRangeExpression {
            start_element,
            end_element,
            end_inclusive,
            digest: None,
        },
        start,
        end,
        open.module_id,
    ))
}

fn object_property_same_key_and_val(i: &mut TokenSlice) -> ModalResult<Node<ObjectProperty>> {
    let key = nameable_identifier.context(expected("the property's key (the name or identifier of the property), e.g. in 'height = 4', 'height' is the property key")).parse_next(i)?;
    ignore_whitespace(i);
    let start = key.start;
    let end = key.end;
    let module_id = key.module_id;
    Ok(Node::new(
        ObjectProperty {
            value: Expr::Name(BoxNode::new(key.clone().into())),
            key,
            digest: None,
        },
        start,
        end,
        module_id,
    ))
}

fn object_property(i: &mut TokenSlice) -> ModalResult<Node<ObjectProperty>> {
    let key_token = identifier_or_keyword.context(expected("the property's key (the name or identifier of the property), e.g. in 'height = 4', 'height' is the property key")).parse_next(i)?;
    ignore_whitespace(i);
    // Temporarily accept both `:` and `=` for compatibility.
    let sep = alt((colon, equals))
        .context(expected(
            "`=`, which separates the property's key from the value you're setting it to, e.g. 'height = 4'",
        ))
        .parse_next(i)?;
    ignore_whitespace(i);
    let expr = match expression
        .context(expected(
            "the value which you're setting the property to, e.g. in 'height = 4', the value is 4",
        ))
        .parse_next(i)
    {
        Ok(expr) => expr,
        Err(err) => {
            if matches!(err, ErrMode::Cut(_)) {
                return Err(err);
            }
            return Err(ErrMode::Cut(
                CompilationIssue::fatal(
                    SourceRange::from(sep),
                    "This property has a label, but no value. Put some value after the equals sign",
                )
                .into(),
            ));
        }
    };

    // Now that we've verified that we can parse everything, ensure that the key
    // is valid.  A non-identifier key (e.g. a reserved keyword) is a hard error;
    // the conversion already reports what was found, so propagate it as a cut.
    let key = Node::<Identifier>::try_from(key_token).map_err(|e| ErrMode::Cut(e.into()))?;

    let start = key.start;
    let end = expr.end();
    let module_id = key.module_id;
    let result = Node::new(
        ObjectProperty {
            key,
            value: expr,
            digest: None,
        },
        start,
        end,
        module_id,
    );

    if sep.token_type == TokenType::Colon {
        ParseContext::err(
            CompilationIssue::err(
                sep.into(),
                "Using `:` to initialize objects is deprecated, prefer using `=`.",
            )
            .with_suggestion("Replace `:` with `=`", " =", None, Tag::Deprecated),
        );
    }

    Ok(result)
}

/// Match something that separates properties of an object.
fn property_separator(i: &mut TokenSlice) -> ModalResult<()> {
    alt((
        // Normally you need a comma.
        comma_sep,
        // But, if the object is ending, no need for a comma.
        peek((
            opt(whitespace),
            repeat(0.., terminated(non_code_node, opt(whitespace))).map(|_: Vec<_>| ()),
            opt(whitespace),
            close_brace,
        ))
        .void(),
    ))
    .parse_next(i)
}

/// Match something that separates the labeled arguments of a fn call.
/// Returns the source range of the erroneous separator, if any was found.
fn labeled_arg_separator(i: &mut TokenSlice) -> ModalResult<Option<SourceRange>> {
    alt((
        // Normally you need a comma.
        comma_sep.map(|_| None),
        // Let the caller consume the closing parenthesis or diagnose a stray bracket.
        peek((
            opt(whitespace),
            repeat(0.., terminated(non_code_node, opt(whitespace))).map(|_: Vec<_>| ()),
            opt(whitespace),
            alt((close_paren, close_bracket)),
        ))
        .void()
        .map(|_| None),
        whitespace.map(|mut tokens| {
            // Safe to unwrap here because `whitespace` is guaranteed to return at least 1 whitespace.
            let first_token = tokens.pop().unwrap();
            Some(SourceRange::from(&first_token))
        }),
    ))
    .parse_next(i)
}

/// Parse a KCL object value.
pub(crate) fn object(i: &mut TokenSlice) -> ModalResult<Node<ObjectExpression>> {
    let open = open_brace(i)?;
    let start = open.start;
    ignore_whitespace(i);
    let properties: Vec<_> = repeat(
        0..,
        alt((
            terminated(non_code_node.map(NonCodeOr::NonCode), opt(whitespace)),
            terminated(
                alt((object_property, object_property_same_key_and_val)),
                property_separator,
            )
            .map(NonCodeOr::Code),
        )),
    )
    .context(expected(
        "a comma-separated list of key-value pairs, e.g. 'height = 4, width = 3'",
    ))
    .parse_next(i)?;
    ignore_trailing_comma(i);
    ignore_whitespace(i);

    let maybe_end = close_brace(i).map_err(|e| {
        if let Ok(mut err) = e.clone().into_inner() {
            let start_range = open.as_source_range();
            let end_range = i.as_source_range();
            err.cause = Some(CompilationIssue::fatal(
                SourceRange::from([start_range.start(), end_range.start(), end_range.module_id().as_usize()]),
                "Encountered an unexpected character(s) before finding a closing brace(`}`) for the object",
            ));
            ErrMode::Cut(err)
        } else {
            // ErrMode::Incomplete, not sure if it's actually possible to end up with this here
            e
        }
    });
    if maybe_end.is_err() {
        // if there is a closing brace at some point, but it wasn't the next token, it's likely that they forgot a comma between some
        // of the properties
        let maybe_closing_brace: ModalResult<((), Token)> = peek(repeat_till(
            0..,
            none_of(|token: Token| {
                // bail out early if we encounter something that is for sure not allowed in an
                // object, otherwise we could seek to find a closing brace until the end of the
                // file
                RESERVED_WORDS
                    .iter()
                    .chain([",,", "[", "]", "{"].iter())
                    .any(|word| *word == token.value)
            })
            .void(),
            one_of(|c: Token| c.value == "}"),
        ))
        .parse_next(i);
        if let Ok(((), closing_brace)) = maybe_closing_brace {
            let start_range = i.as_source_range();
            let end_range = closing_brace.as_source_range();

            let e = ContextError {
                context: vec![],
                cause: Some(CompilationIssue::fatal(
                    SourceRange::from([start_range.start(), end_range.end(), end_range.module_id().as_usize()]),
                    "Unexpected character encountered. You might be missing a comma in between properties.",
                )),
            };
            return Err(ErrMode::Cut(e));
        }
    }

    let end = maybe_end?.end;
    // Sort the object's properties from the noncode nodes.
    let (properties, non_code_nodes): (Vec<_>, BTreeMap<usize, _>) = properties.into_iter().enumerate().fold(
        (Vec::new(), BTreeMap::new()),
        |(mut properties, mut non_code_nodes), (i, e)| {
            match e {
                NonCodeOr::NonCode(x) => {
                    non_code_nodes.insert(i, vec![x]);
                }
                NonCodeOr::Code(x) => {
                    properties.push(x);
                }
            }
            (properties, non_code_nodes)
        },
    );

    let non_code_meta = NonCodeMeta {
        non_code_nodes,
        ..Default::default()
    };
    Ok(Node::new(
        ObjectExpression {
            properties,
            non_code_meta,
            digest: None,
        },
        start,
        end,
        open.module_id,
    ))
}

/// Parse the % symbol, used to substitute a curried argument from a |> (pipe).
fn pipe_sub(i: &mut TokenSlice) -> ModalResult<Node<PipeSubstitution>> {
    any.try_map(|token: Token| {
        if matches!(token.token_type, TokenType::Operator) && token.value == PIPE_SUBSTITUTION_OPERATOR {
            Ok(Node::new(
                PipeSubstitution { digest: None },
                token.start,
                token.end,
                token.module_id,
            ))
        } else {
            Err(CompilationIssue::fatal(
                token.as_source_range(),
                format!(
                    "expected a pipe substitution symbol (%) but found {}",
                    token.value.as_str()
                ),
            ))
        }
    })
    .context(expected("the substitution symbol, %"))
    .parse_next(i)
}

fn condition(i: &mut TokenSlice) -> ModalResult<Expr> {
    if !ParseContext::generalized_blocks() {
        return expression(i);
    }
    let outer = CTXT.with_borrow_mut(|ctx| ctx.as_mut().and_then(|c| c.condition_brace.replace(None)));
    let expr = expression(i);
    let brace = CTXT.with_borrow_mut(|ctx| {
        ctx.as_mut()
            .and_then(|c| std::mem::replace(&mut c.condition_brace, outer))
            .flatten()
    });
    let expr = expr?;
    // A final brace starts the if arm. A brace consumed within the
    // condition (e.g. as an object argument during recovery) cannot be a block.
    if let Some(brace) = brace
        && brace.start() < expr.end()
    {
        return Err(ErrMode::Cut(
            CompilationIssue::fatal(brace, "A trailing block cannot be used in an if condition.").into(),
        ));
    }
    Ok(expr)
}

fn if_arm(i: &mut TokenSlice) -> ModalResult<Node<Program>> {
    // An arm is a statement body even when the if expression is part of an outer condition.
    let outer = CTXT.with_borrow_mut(|ctx| ctx.as_mut().and_then(|c| c.condition_brace.take()));
    let body = program(i);
    CTXT.with_borrow_mut(|ctx| {
        if let Some(c) = ctx {
            c.condition_brace = outer;
        }
    });
    body
}

fn else_if(i: &mut TokenSlice) -> ModalResult<Node<ElseIf>> {
    let else_ = any
        .try_map(|token: Token| {
            if matches!(token.token_type, TokenType::Keyword) && token.value == "else" {
                Ok(token)
            } else {
                Err(CompilationIssue::fatal(
                    token.as_source_range(),
                    format!("{} is not 'else'", token.value.as_str()),
                ))
            }
        })
        .context(expected("the 'else' keyword"))
        .parse_next(i)?;
    ignore_whitespace(i);
    let _if = any
        .try_map(|token: Token| {
            if matches!(token.token_type, TokenType::Keyword) && token.value == "if" {
                Ok(token.start)
            } else {
                Err(CompilationIssue::fatal(
                    token.as_source_range(),
                    format!("{} is not 'if'", token.value.as_str()),
                ))
            }
        })
        .context(expected("the 'if' keyword"))
        .parse_next(i)?;
    ignore_whitespace(i);
    let cond = condition(i)?;
    ignore_whitespace(i);
    let _ = open_brace(i)?;
    let then_val = if_arm
        .verify(|block| block.ends_with_expr())
        .parse_next(i)
        .map(BoxNode::new)?;
    ignore_whitespace(i);
    let end = close_brace(i)?.end;
    ignore_whitespace(i);
    Ok(Node::new(
        ElseIf {
            cond,
            then_val,
            digest: Default::default(),
        },
        else_.start,
        end,
        else_.module_id,
    ))
}

fn if_expr(i: &mut TokenSlice) -> ModalResult<BoxNode<IfExpression>> {
    let if_ = any
        .try_map(|token: Token| {
            if matches!(token.token_type, TokenType::Keyword) && token.value == "if" {
                Ok(token)
            } else {
                Err(CompilationIssue::fatal(
                    token.as_source_range(),
                    format!("{} is not 'if'", token.value.as_str()),
                ))
            }
        })
        .context(expected("the 'if' keyword"))
        .parse_next(i)?;
    let _ = whitespace(i)?;
    let cond = condition(i).map(Box::new)?;
    let _ = whitespace(i)?;
    let _ = open_brace(i)?;
    ignore_whitespace(i);
    let then_val = if_arm
        .verify(|block| block.ends_with_expr())
        .parse_next(i)
        .map_err(|e| e.cut())
        .map(BoxNode::new)?;
    ignore_whitespace(i);
    let _ = close_brace(i)?;
    ignore_whitespace(i);
    let else_ifs: NodeList<_> = repeat(0.., else_if).parse_next(i)?;

    ignore_whitespace(i);

    // If there's a non-fatal parser error (e.g. a problem with the `else` branch),
    // return this after emitting the nonfatal error.
    let if_with_no_else = |cond, then_val, else_ifs| {
        Ok(Node::boxed(
            if_.start,
            if_.end,
            if_.module_id,
            IfExpression {
                cond,
                then_val,
                else_ifs,
                final_else: Node::boxed(0, 0, if_.module_id, Default::default()),
                digest: Default::default(),
            },
        ))
    };

    // Parse the else keyword
    let else_: ModalResult<_> = any
        .try_map(|token: Token| {
            if matches!(token.token_type, TokenType::Keyword) && token.value == "else" {
                Ok(token.start)
            } else {
                Err(CompilationIssue::fatal(
                    token.as_source_range(),
                    format!("{} is not 'else'", token.value.as_str()),
                ))
            }
        })
        .context(expected("the 'else' keyword"))
        .parse_next(i);
    let Ok(else_) = else_ else {
        ParseContext::err(CompilationIssue::err(if_.as_source_range(), MISSING_ELSE));
        return if_with_no_else(cond, then_val, else_ifs);
    };
    let else_range = SourceRange::new(else_, else_ + 4, if_.module_id);
    ignore_whitespace(i);

    // Parse the else clause
    if open_brace(i).is_err() {
        ParseContext::err(CompilationIssue::err(else_range, ELSE_STRUCTURE));
        return if_with_no_else(cond, then_val, else_ifs);
    }
    ignore_whitespace(i);
    let final_else = match if_arm(i).map(BoxNode::new) {
        Ok(final_else) => final_else,
        Err(ErrMode::Backtrack(_)) => {
            ParseContext::err(CompilationIssue::err(else_range, IF_ELSE_CANNOT_BE_EMPTY));
            let _ = opt(close_brace).parse_next(i);
            return if_with_no_else(cond, then_val, else_ifs);
        }
        Err(e) => return Err(e),
    };
    ignore_whitespace(i);

    if final_else.body.is_empty() {
        ParseContext::err(CompilationIssue::err(else_range, IF_ELSE_CANNOT_BE_EMPTY));
        let _ = opt(close_brace).parse_next(i);
        return if_with_no_else(cond, then_val, else_ifs);
    }
    if !final_else.ends_with_expr() {
        ParseContext::err(CompilationIssue::err(else_range, ELSE_MUST_END_IN_EXPR));
        let _ = opt(close_brace).parse_next(i);
        return if_with_no_else(cond, then_val, else_ifs);
    }

    let end = close_brace(i)?.end;
    Ok(Node::boxed(
        if_.start,
        end,
        if_.module_id,
        IfExpression {
            cond,
            then_val,
            else_ifs,
            final_else,
            digest: Default::default(),
        },
    ))
}

fn function_expr(i: &mut TokenSlice) -> ModalResult<Expr> {
    let fn_tok = opt(fun).parse_next(i)?;
    ignore_whitespace(i);
    let name = opt(binding_name).parse_next(i)?;
    ignore_whitespace(i);
    let mut result = function_decl.parse_next(i)?;
    // Make the function expression aware of its name.
    result.name = name;
    if fn_tok.is_none() {
        let err = CompilationIssue::fatal(result.as_source_range(), "Anonymous function requires `fn` before `(`");
        return Err(ErrMode::Cut(err.into()));
    }
    Ok(Expr::FunctionExpression(BoxNode::new(result)))
}

// Looks like
// (arg0, arg1) {
//     const x = arg0 + arg1;
//     return x
// }
fn function_decl(i: &mut TokenSlice) -> ModalResult<Node<FunctionExpression>> {
    let _nesting_guard = ParseContext::enter_nesting(i.as_source_range())?;

    fn return_type(i: &mut TokenSlice) -> ModalResult<Node<Type>> {
        colon(i)?;
        ignore_whitespace(i);
        type_(i)
    }

    let open = open_paren(i)?;
    let start = open.start;
    let params = parameters(i)?;
    ignore_whitespace(i);
    close_paren(i)?;
    ignore_whitespace(i);
    // Optional return type.
    let return_type = opt(return_type).parse_next(i)?;
    ignore_whitespace(i);
    let (_, body, close) = parse_block(i)?;
    let end = close.end;
    let result = Node::new(
        FunctionExpression {
            name: None,
            params,
            body: body.into(),
            return_type,
            digest: None,
        },
        start,
        end,
        open.module_id,
    );

    Ok(result)
}

/// Parse a block of code enclosed in braces `{ ... }`.
fn parse_block(i: &mut TokenSlice) -> ModalResult<(Token, Node<Block>, Token)> {
    let brace = open_brace(i)?;
    let close: Option<(Vec<Vec<Token>>, Token)> = opt((repeat(0.., whitespace), close_brace)).parse_next(i)?;
    let (body, close) = match close {
        Some((_, close)) => (
            Node::new(Block::default(), brace.end, brace.end, brace.module_id),
            close,
        ),
        None => (function_body(i)?, close_brace(i)?),
    };
    Ok((brace, body, close))
}

/// E.g. `person.name`
fn member_expression_dot(i: &mut TokenSlice) -> ModalResult<(Expr, usize, bool)> {
    period.parse_next(i)?;
    let property = nameable_identifier
        .map(Box::new)
        .map(|p| {
            let ni: Node<Identifier> = *p;
            let nn: Node<Name> = ni.into();
            Expr::Name(BoxNode::new(nn))
        })
        .parse_next(i)?;
    let end = property.end();
    let computed = false;
    Ok((property, end, computed))
}

fn member_expression_subscript(i: &mut TokenSlice) -> ModalResult<(Expr, usize, bool)> {
    let _ = open_bracket.parse_next(i)?;
    ignore_whitespace(i);
    let property = expression.parse_next(i)?;
    ignore_whitespace(i);
    let end = close_bracket.parse_next(i)?.end;
    let computed = true;
    Ok((property, end, computed))
}

fn find_members(i: &mut TokenSlice) -> ModalResult<Vec<(Expr, usize, bool)>> {
    // Now a sequence of members.
    let member = alt((member_expression_dot, member_expression_subscript)).context(expected("a member/property, e.g. size.x and size['height'] and size[0] are all different ways to access a member/property of 'size'"));
    repeat(1.., member)
        .context(expected("a sequence of at least one members/properties"))
        .parse_next(i)
}

/// Get a property of an object, or an index of an array, or a member of a collection.
/// Can be arbitrarily nested, e.g. `people[i]['adam'].age`.
fn build_member_expression(object: Expr, mut members: Vec<(Expr, usize, bool)>) -> Node<MemberExpression> {
    // Process the first member.
    // It's safe to call remove(0), because the vec is created from repeat(1..),
    // which is guaranteed to have >=1 elements.
    let (property, end, computed) = members.remove(0);
    let start = object.start();
    let module_id = object.module_id();
    let initial_member_expression = Node::new(
        MemberExpression {
            object,
            computed,
            property,
            digest: None,
        },
        start,
        end,
        module_id,
    );

    // Each remaining member wraps the current member expression inside another member expression.
    members
        .into_iter()
        // Take the accumulated member expression from the previous iteration,
        // and use it as the `object` of a new, bigger member expression.
        .fold(initial_member_expression, |accumulated, (property, end, computed)| {
            Node::new(
                MemberExpression {
                    object: Expr::MemberExpression(BoxNode::new(accumulated)),
                    computed,
                    property,
                    digest: None,
                },
                start,
                end,
                module_id,
            )
        })
}

/// Find a noncode node which occurs just after a body item,
/// such that if the noncode item is a comment, it might be an inline comment.
fn noncode_just_after_code(i: &mut TokenSlice) -> ModalResult<Node<NonCodeNode>> {
    let checkpoint = i.checkpoint();
    let ws = opt(whitespace).parse_next(i)?;

    // What is the preceding whitespace like?
    let (has_newline, has_empty_line) = if let Some(ref ws) = ws {
        (
            ws.iter().any(|token| token.value.contains('\n')),
            ws.iter().any(|token| count_in('\n', &token.value) >= 2),
        )
    } else {
        (false, false)
    };

    if has_empty_line {
        i.reset(&checkpoint);
        return Err(ErrMode::Backtrack(ContextError::default()));
    }

    // Look for a non-code node (e.g. comment)
    let nc = non_code_node_no_leading_whitespace
        .map(|nc| {
            if has_newline {
                // Nothing has to change, a single newline does not need preserving.
                nc
            } else {
                // There's no newline between the body item and comment,
                // so if this is a comment, it must be inline with code.
                let value = match nc.inner.value {
                    // Change block comments to inline, as discussed above
                    NonCodeValue::BlockComment { value, style } => NonCodeValue::InlineComment { value, style },
                    // Other variants don't need to change.
                    x @ NonCodeValue::InlineComment { .. } => x,
                    x @ NonCodeValue::NewLine => x,
                };
                Node::new(NonCodeNode { value, ..nc.inner }, nc.start, nc.end, nc.module_id)
            }
        })
        .map(|nc| Node::new(nc.inner, nc.start, nc.end, nc.module_id))
        .parse_next(i)?;
    Ok(nc)
}

/// Find noncode after a pipe expression step, allowing empty lines to be preserved.
fn noncode_just_after_pipe_code(i: &mut TokenSlice) -> ModalResult<Vec<Node<NonCodeNode>>> {
    let checkpoint = i.checkpoint();
    let mut nodes = Vec::new();
    loop {
        let ws = opt(whitespace).parse_next(i)?;
        let (newline_count, ws_start, ws_end, ws_module_id) = if let Some(ref ws) = ws {
            let newline_count = ws.iter().map(|token| count_in('\n', &token.value)).sum::<usize>();
            let ws_start = ws.first();
            let ws_end = ws.last();
            (
                newline_count,
                ws_start.map(|tok| tok.start),
                ws_end.map(|tok| tok.end),
                ws_start.map(|tok| tok.module_id),
            )
        } else {
            (0, None, None, None)
        };

        match non_code_node_no_leading_whitespace.parse_next(i) {
            Ok(nc) => {
                for _ in 0..newline_count {
                    if let (Some(start), Some(end), Some(module_id)) = (ws_start, ws_end, ws_module_id) {
                        nodes.push(Node::new(
                            NonCodeNode {
                                value: NonCodeValue::NewLine,
                                digest: None,
                            },
                            start,
                            end,
                            module_id,
                        ));
                    }
                }
                let value = match nc.inner.value {
                    NonCodeValue::BlockComment { value, style } if newline_count == 0 => {
                        NonCodeValue::InlineComment { value, style }
                    }
                    x => x,
                };
                nodes.push(Node::new(
                    NonCodeNode { value, ..nc.inner },
                    nc.start,
                    nc.end,
                    nc.module_id,
                ));
                continue;
            }
            Err(ErrMode::Backtrack(_)) => {
                break;
            }
            Err(e) => return Err(e),
        }
    }

    if nodes.is_empty() || peek(pipe_surrounded_by_whitespace).parse_next(i).is_err() {
        i.reset(&checkpoint);
        Err(ErrMode::Backtrack(ContextError::default()))
    } else {
        Ok(nodes)
    }
}

// the large_enum_variant lint below introduces a LOT of code complexity in a
// match!() that's super clean that isn't worth it for the marginal space
// savings. revisit if that's a lie.
#[derive(Debug)]
#[allow(clippy::large_enum_variant)]
enum WithinFunction {
    Annotation(Node<Annotation>),
    BodyItem((BodyItem, Option<Node<NonCodeNode>>)),
    NonCode(Node<NonCodeNode>),
}

impl WithinFunction {
    fn is_newline(&self) -> bool {
        match self {
            WithinFunction::NonCode(nc) => nc.value == NonCodeValue::NewLine,
            _ => false,
        }
    }
}

fn body_items_within_function(i: &mut TokenSlice) -> ModalResult<WithinFunction> {
    // A reserved keyword followed by `=` cannot begin a valid statement. Commit to
    // this error before trying other statement forms so the parser keeps the useful
    // keyword location instead of reporting a later token.
    if let Ok(keyword) = peek(terminated(any_keyword, (opt(whitespace), equals))).parse_next(i) {
        let alternative = format!("{}Value", keyword.value);
        return Err(ErrMode::Cut(
            CompilationIssue::fatal(
                keyword.as_source_range(),
                format!(
                    "`{}` is a reserved keyword and cannot be used as a variable name. Use a different name, such as `{alternative}`.",
                    keyword.value
                ),
            )
            .into(),
        ));
    }

    // Any of the body item variants, each of which can optionally be followed by a comment.
    // If there is a comment, it may be preceded by whitespace.
    let item = dispatch! {peek(any);
        token if token.visibility_keyword().is_some() => (alt((import_stmt.map(BodyItem::ImportStatement), ty_decl.map(BodyItem::TypeDeclaration), declaration.map(BodyItem::VariableDeclaration))), opt(noncode_just_after_code)).map(WithinFunction::BodyItem),
        token if token.value == "type" && matches!(token.token_type, TokenType::Keyword) =>
            (ty_decl.map(BodyItem::TypeDeclaration), opt(noncode_just_after_code)).map(WithinFunction::BodyItem),
        token if token.declaration_keyword().is_some() =>
            (declaration.map(BodyItem::VariableDeclaration), opt(noncode_just_after_code)).map(WithinFunction::BodyItem),
        token if token.value == "import" && matches!(token.token_type, TokenType::Keyword) =>
            (import_stmt.map(BodyItem::ImportStatement), opt(noncode_just_after_code)).map(WithinFunction::BodyItem),
        Token { ref value, .. } if value == "return" =>
            (return_stmt.map(BodyItem::ReturnStatement), opt(noncode_just_after_code)).map(WithinFunction::BodyItem),
        token if !token.is_code_token() => {
            non_code_node.map(WithinFunction::NonCode)
        },
        token if token.token_type == TokenType::At => {
            annotation.map(WithinFunction::Annotation)
        },
        _ =>
            alt((
                (
                    declaration.map(BodyItem::VariableDeclaration),
                    opt(noncode_just_after_code)
                ).map(WithinFunction::BodyItem),
                (
                    expression_stmt.map(BodyItem::ExpressionStatement),
                    opt(noncode_just_after_code)
                ).map(WithinFunction::BodyItem),
            ))
    }
    .context(expected("a function body items (functions are made up of variable declarations, expressions, and return statements, each of those is a possible body item"))
    .parse_next(i)?;
    Ok(item)
}

/// Parse the body of a user-defined function.
fn function_body(i: &mut TokenSlice) -> ModalResult<Node<Block>> {
    let leading_whitespace_start = alt((
        peek(non_code_node).map(|_| None),
        // Subtract 1 from `t.start` to match behaviour of the old parser.
        // Consider removing the -1 in the future because I think it's inaccurate, but for now,
        // I prefer to match the old parser exactly when I can.
        opt(whitespace).map(|tok| tok.and_then(|t| t.first().map(|t| (t.start.saturating_sub(1), t.module_id)))),
    ))
    .parse_next(i)?;

    let mut things_within_body = Vec::new();
    // Parse the first item
    things_within_body.push(body_items_within_function.parse_next(i)?);

    // This loop is complicated! I'm sorry!
    // It's almost identical to the loop in `winnow::combinator::separated1`,
    // see <https://docs.rs/winnow/latest/winnow/combinator/fn.separated1.html>,
    // where the "main" parser is body_items_within_function and the `sep` (separator) parser is
    // ws_with_newline.
    //
    // Except for one thing.
    //
    // In this case, one of the body items being matched could be a whitespace with a newline,
    // and that could _also_ be the separator.
    //
    // So, if both the main parser and the `sep` parser within `separated1` try to match the same
    // token, the main parser will consume it and then the `sep` parser will fail.
    //
    // The solution is that this parser should check if the last matched body item was an empty line,
    // and if so, then ignore the separator parser for the current iteration.
    loop {
        // Preserve the comma's source range when an enclosing expression parser can backtrack.
        if let Ok((_, comma)) = peek((opt(whitespace), one_of(TokenType::Comma))).parse_next(i) {
            return Err(ErrMode::Cut(
                CompilationIssue::fatal(
                    comma.as_source_range(),
                    "Unexpected comma after a statement. Remove the comma; statements are separated by newlines.",
                )
                .into(),
            ));
        }

        let last_match_was_empty_line = things_within_body.last().map(|wf| wf.is_newline()).unwrap_or(false);

        use winnow::stream::Stream;

        let start = i.checkpoint();
        let len = i.eof_offset();

        let found_ws = ws_with_newline.parse_next(i);

        // The separator whitespace might be important:
        // if it has an empty line, it should be considered a noncode token, because the user
        // deliberately put an empty line there. We should track this and preserve it.
        if let Ok(ref ws_token) = found_ws
            && (ws_token.value.contains("\n\n") || ws_token.value.contains("\n\r\n"))
        {
            things_within_body.push(WithinFunction::NonCode(Node::new(
                NonCodeNode {
                    value: NonCodeValue::NewLine,
                    digest: None,
                },
                ws_token.start,
                ws_token.end,
                ws_token.module_id,
            )));
        }

        match (found_ws, last_match_was_empty_line) {
            (Ok(_), _) | (_, true) => {
                // Infinite loop check: this loop must always consume tokens from the input.
                // That can either happen through the `sep` parser (i.e. ws_with_newline) or through
                // the main parser (body_items_within_function).
                // LHS of this checks fht
                if i.eof_offset() == len && !last_match_was_empty_line {
                    use winnow::error::ParserError;
                    return Err(ErrMode::assert(i, "sep parsers must always consume"));
                }

                match body_items_within_function.parse_next(i) {
                    Err(ErrMode::Backtrack(_)) => {
                        i.reset(&start);
                        break;
                    }
                    Err(e) => return Err(e),
                    Ok(o) => {
                        things_within_body.push(o);
                    }
                }
            }
            (Err(ErrMode::Backtrack(_)), _) => {
                i.reset(&start);
                break;
            }
            (Err(e), _) => return Err(e),
        }
    }

    let mut body = Vec::new();
    let mut inner_attrs = Vec::new();
    let mut pending_attrs = Vec::new();
    let mut non_code_meta = NonCodeMeta::default();
    let mut pending_non_code: Vec<Node<NonCodeNode>> = Vec::new();
    let mut end = 0;
    let mut start = leading_whitespace_start;

    trait CommentStart {
        fn comment_start(&self) -> usize;
    }

    impl CommentStart for BodyItem {
        fn comment_start(&self) -> usize {
            self.start()
        }
    }

    impl<T> CommentStart for Node<T> {
        #[allow(clippy::misnamed_getters)]
        fn comment_start(&self) -> usize {
            self.start
        }
    }

    macro_rules! handle_pending_non_code {
        ($node: ident) => {
            if !pending_non_code.is_empty() {
                let attach_after_inner_attrs = body.is_empty() && !inner_attrs.is_empty();
                let force_disoc = !attach_after_inner_attrs
                    && matches!(
                        &pending_non_code.last().unwrap().inner.value,
                        NonCodeValue::NewLine
                    );
                let mut comments = Vec::new();
                let mut comment_start = None;
                for nc in pending_non_code {
                    match nc.inner.value {
                        NonCodeValue::BlockComment { value, style } if !force_disoc => {
                            comment_start.get_or_insert(nc.start);
                            comments.push(style.render_comment(&value));
                        }
                        NonCodeValue::NewLine if attach_after_inner_attrs && comments.is_empty() => {}
                        NonCodeValue::NewLine if !force_disoc && !comments.is_empty() => {
                            comments.push(String::new());
                            comments.push(String::new());
                        }
                        _ => {
                            if body.is_empty() {
                                non_code_meta.start_nodes.push(nc);
                            } else {
                                non_code_meta.insert(body.len() - 1, nc);
                            }
                        }
                    }
                }
                let start = comment_start.unwrap_or_else(|| $node.comment_start());
                $node.set_comments(comments, start);
                pending_non_code = Vec::new();
            }
        };
    }

    for thing_in_body in things_within_body {
        match thing_in_body {
            WithinFunction::Annotation(mut attr) => {
                if start.is_none() {
                    start = Some((attr.start, attr.module_id))
                }
                handle_pending_non_code!(attr);
                if attr.is_inner() {
                    if !body.is_empty() {
                        ParseContext::warn(CompilationIssue::err(
                            attr.as_source_range(),
                            "Named attributes should appear before any declarations or expressions.\n\nBecause named attributes apply to the whole function or module, including code written before them, it can be confusing for readers to not have these attributes at the top of code blocks.",
                        ));
                    }
                    end = attr.end;
                    inner_attrs.push(attr);
                } else {
                    pending_attrs.push(attr);
                }
            }
            WithinFunction::BodyItem((mut b, maybe_noncode)) => {
                if start.is_none() {
                    start = Some((b.start(), b.module_id()));
                }
                end = b.end();
                if !pending_attrs.is_empty() {
                    reject_repeated_attribute_keys(&pending_attrs);
                    b.set_attrs(pending_attrs);
                    pending_attrs = Vec::new();
                }
                handle_pending_non_code!(b);
                body.push(b);
                if let Some(nc) = maybe_noncode {
                    end = nc.end;
                    pending_non_code.push(nc);
                }
            }
            WithinFunction::NonCode(nc) => {
                if start.is_none() {
                    start = Some((nc.start, nc.module_id));
                }
                end = nc.end;
                pending_non_code.push(nc);
            }
        }
    }

    let start = start.expect(
        "the `things_within_body` vec should have looped at least once, and each loop overwrites `start` if it is None",
    );

    if !pending_attrs.is_empty() {
        for a in pending_attrs {
            ParseContext::err(CompilationIssue::err(
                a.as_source_range(),
                "Attribute is not attached to any item",
            ));
        }
        return Err(ErrMode::Cut(
            CompilationIssue::fatal(
                SourceRange::new(start.0, end, start.1),
                "Block contains un-attached attributes",
            )
            .into(),
        ));
    }

    for nc in pending_non_code {
        if body.is_empty() {
            non_code_meta.start_nodes.push(nc);
        } else {
            non_code_meta.insert(body.len() - 1, nc);
        }
    }

    // Safe to unwrap `body.first()` because `body` is `separated1` therefore guaranteed
    // to have len >= 1.
    let end_ws = opt(whitespace)
        .parse_next(i)?
        .and_then(|ws| ws.first().map(|tok| tok.end));
    if let Some(end_ws) = end_ws {
        end = end.max(end_ws);
    }
    end += 1;
    let block = Node::new(
        Block {
            is_being_edited: false,
            static_context: Default::default(),
            items: body,
            non_code_meta,
            inner_attrs,
            digest: None,
        },
        start.0,
        end,
        start.1,
    );
    if let Ok(open) = peek(open_paren).parse_next(i)
        && let Some(Expr::CallExpressionKw(call)) = block.get_expr_for_position(open.start.saturating_sub(1))
        && call.end == open.start
        && call.block.is_none()
    {
        let message = "KCL cannot chain calls. If the result is a function, assign it to a variable before calling it.";
        let err = CompilationIssue::fatal(open.as_source_range(), message);
        return Err(ErrMode::Cut(err.into()));
    }

    Ok(block)
}

fn import_items(i: &mut TokenSlice) -> ModalResult<NodeList<ImportItem>> {
    separated(1.., import_item, comma_sep)
        .parse_next(i)
        .map_err(|e| e.cut())
}

fn glob(i: &mut TokenSlice) -> ModalResult<Token> {
    one_of((TokenType::Operator, "*"))
        .context(expected("the multiple import operator, *"))
        .parse_next(i)
}

pub(super) fn import_stmt(i: &mut TokenSlice) -> ModalResult<BoxNode<ImportStatement>> {
    let (visibility, visibility_token) = opt(terminated(item_visibility, whitespace))
        .parse_next(i)?
        .map_or((ItemVisibility::Default, None), |pair| (pair.0, Some(pair.1)));
    let import_token = any
        .try_map(|token: Token| {
            if matches!(token.token_type, TokenType::Keyword) && token.value == "import" {
                Ok(token)
            } else {
                Err(CompilationIssue::fatal(
                    token.as_source_range(),
                    format!("{} is not the 'import' keyword", token.value.as_str()),
                ))
            }
        })
        .context(expected("the 'import' keyword"))
        .parse_next(i)?;

    let module_id = import_token.module_id;
    let start = visibility_token.unwrap_or(import_token).start;

    require_whitespace(i)?;

    let (mut selector, path) = alt((
        string_literal.map(|s| (ImportSelector::None { alias: None }, Some(s))),
        glob.map(|t| {
            let s = t.as_source_range();
            (
                ImportSelector::Glob(Node::new((), s.start(), s.end(), s.module_id())),
                None,
            )
        }),
        import_items.map(|items| (ImportSelector::List { items }, None)),
    ))
    .parse_next(i)?;

    let path = match path {
        Some(path) => path,
        None => {
            require_whitespace(i)?;
            any.try_map(|token: Token| {
                if matches!(token.token_type, TokenType::Keyword | TokenType::Word) && token.value == "from" {
                    Ok(())
                } else {
                    Err(CompilationIssue::fatal(
                        token.as_source_range(),
                        format!("{} is not the 'from' keyword", token.value.as_str()),
                    ))
                }
            })
            .context(expected("the 'from' keyword"))
            .parse_next(i)
            .map_err(|e: ErrMode<ContextError>| e.cut())?;

            require_whitespace(i)?;

            string_literal(i)?
        }
    };

    let mut end: usize = path.end;

    if let ImportSelector::None {
        alias: ref mut selector_alias,
    } = selector
        && let Some(alias) = opt(preceded(
            (whitespace, import_as_keyword, whitespace),
            binding_name.context(expected("an identifier to alias the import")),
        ))
        .parse_next(i)?
    {
        end = alias.end;
        *selector_alias = Some(alias);
    }

    let path_string = match path.inner.value {
        LiteralValue::String(s) => s,
        _ => unreachable!(),
    };
    let path = validate_path_string(
        path_string,
        selector.exposes_imported_name(),
        SourceRange::new(path.start, path.end, path.module_id),
    )?;

    if matches!(path, ImportPath::Foreign { .. }) && selector.imports_items() {
        return Err(ErrMode::Cut(
            CompilationIssue::fatal(
                SourceRange::new(start, end, module_id),
                "individual items can only be imported from KCL files",
            )
            .into(),
        ));
    }

    Ok(Node::boxed(
        start,
        end,
        module_id,
        ImportStatement {
            selector,
            visibility,
            path,
            digest: None,
        },
    ))
}

/// Same as `char::is_ascii_digit`, but accepts an owned `char` instead of a
/// shared reference.
fn is_char_ascii_digit(c: char) -> bool {
    c.is_ascii_digit()
}

fn is_stdlib_import_path(path_str: &str) -> bool {
    path_str == "std" || (path_str.starts_with("std::") && !path_str.ends_with(".kcl"))
}

fn to_stdlib_identifier_segments(path_str: &str) -> Vec<String> {
    path_str.split("::").map(str::to_owned).collect()
}

/// Given an import path, is it a safe identifier? We support Unicode
/// identifiers.
fn is_path_safe_identifier(path_str: &str) -> bool {
    if is_stdlib_import_path(path_str) {
        // stdlib case
        let segments = to_stdlib_identifier_segments(path_str);
        // The rest of the segments will be checked elsewhere to give a better
        // error message.
        let Some(name) = segments.last() else {
            return false;
        };
        return !name.starts_with('_')
            && !name.starts_with(is_char_ascii_digit)
            && name.chars().all(|c| c.is_alphanumeric() || c == '_');
    }
    // Non-stdlib case
    let typed_path = TypedPath::new(path_str);
    let Some(name) = ImportStatement::non_std_module_name(&typed_path) else {
        return false;
    };
    !name.starts_with('_')
        && !name.starts_with(is_char_ascii_digit)
        && name.chars().all(|c| c.is_alphanumeric() || c == '_')
}

/// Validates the path string in an `import` statement.
///
/// `var_name` is `true` if the path will be used as a variable name.
fn validate_path_string(path_string: String, var_name: bool, path_range: SourceRange) -> ModalResult<ImportPath> {
    if path_string.is_empty() {
        return Err(ErrMode::Cut(
            CompilationIssue::fatal(path_range, "import path cannot be empty").into(),
        ));
    }

    let is_kcl_path = path_string.ends_with(".kcl");

    // Check these conditions first so that the error messages are more helpful.
    // Users should be told about the file location restrictions before the
    // details of aliasing the identifier.
    if is_kcl_path {
        if path_string.starts_with("..") {
            return Err(ErrMode::Cut(
                CompilationIssue::fatal(
                    path_range,
                    "import path may not start with '..'. Cannot reference a parent module or anything outside the bounds of your project.",
                )
                .into(),
            ));
        }

        // Make sure they are not using an absolute path. We normalize all paths
        // to Unix elsewhere, but here, we also check for Windows paths to make
        // the error more helpful.
        if path_string.starts_with('/')
            || path_string.starts_with('\\')
            || typed_path::TypedPath::derive(&path_string).is_absolute()
        {
            return Err(ErrMode::Cut(
                CompilationIssue::fatal(
                    path_range,
                    "import path may not start with '/' or '\\'. Cannot traverse to something outside the bounds of your project. If this path is inside your project, use a relative path.",
                )
                .into(),
            ));
        }

        if (path_string.contains('/') || path_string.contains('\\'))
            && !(path_string.ends_with("/main.kcl") || path_string.ends_with("\\main.kcl"))
        {
            return Err(ErrMode::Cut(
                CompilationIssue::fatal(path_range, "import path to a subdirectory must only refer to main.kcl.")
                    .into(),
            ));
        }
    }

    // This check applies to all file types.
    if var_name && !is_path_safe_identifier(&path_string) {
        return Err(ErrMode::Cut(
            CompilationIssue::fatal(path_range, "Import path is not a valid identifier and must be aliased using `as someName`. For example: `import \"my-part.kcl\" as myPart`").into(),
        ));
    }

    let path = if is_kcl_path {
        ImportPath::Kcl {
            filename: TypedPath::new(&path_string),
        }
    } else if is_stdlib_import_path(&path_string) {
        ParseContext::experimental("explicit imports from the standard library", path_range);

        let segments: Vec<String> = to_stdlib_identifier_segments(&path_string);

        for s in &segments {
            if !s.starts_with(|c: char| c.is_ascii_alphabetic())
                || s.chars().any(|c| !c.is_ascii_alphanumeric() && c != '_')
            {
                return Err(ErrMode::Cut(
                    CompilationIssue::fatal(path_range, "invalid path in import statement.").into(),
                ));
            }
        }

        ImportPath::Std { path: segments }
    } else if path_string.contains('.') {
        if import_format_from_path(&path_string).is_none() {
            ParseContext::warn(CompilationIssue::err(
                path_range,
                format!(
                    "unsupported import path format. KCL files can be imported from the current project, CAD files with the following formats are supported: {}",
                    IMPORT_FILE_EXTENSIONS.join(", ")
                ),
            ))
        }
        ImportPath::Foreign {
            path: TypedPath::new(&path_string),
        }
    } else {
        return Err(ErrMode::Cut(
            CompilationIssue::fatal(
                path_range,
                format!("unsupported import path format. KCL files can be imported from the current project, CAD files with the following formats are supported: {}", IMPORT_FILE_EXTENSIONS.join(", ")),
            )
            .into(),
        ));
    };

    Ok(path)
}

fn import_item(i: &mut TokenSlice) -> ModalResult<Node<ImportItem>> {
    let name = nameable_identifier
        .context(expected("an identifier to import"))
        .parse_next(i)?;
    let start = name.start;
    let module_id = name.module_id;
    let alias = opt(preceded(
        (whitespace, import_as_keyword, whitespace),
        binding_name.context(expected("an identifier to alias the import")),
    ))
    .parse_next(i)?;
    let end = if let Some(ref alias) = alias {
        alias.end
    } else {
        name.end
    };
    Ok(Node::new(
        ImportItem {
            name,
            alias,
            digest: None,
        },
        start,
        end,
        module_id,
    ))
}

fn import_as_keyword(i: &mut TokenSlice) -> ModalResult<Token> {
    any.try_map(|token: Token| {
        if matches!(token.token_type, TokenType::Keyword | TokenType::Word) && token.value == "as" {
            Ok(token)
        } else {
            Err(CompilationIssue::fatal(
                token.as_source_range(),
                format!("{} is not the 'as' keyword", token.value.as_str()),
            ))
        }
    })
    .context(expected("the 'as' keyword"))
    .parse_next(i)
}

/// Parse a return statement of a user-defined function, e.g. `return x`.
fn return_stmt(i: &mut TokenSlice) -> ModalResult<Node<ReturnStatement>> {
    let ret = any
        .try_map(|token: Token| {
            if matches!(token.token_type, TokenType::Keyword) && token.value == "return" {
                Ok(token)
            } else {
                Err(CompilationIssue::fatal(
                    token.as_source_range(),
                    format!("{} is not a return keyword", token.value.as_str()),
                ))
            }
        })
        .context(expected(
            "the 'return' keyword, which ends your function (and becomes this function's value when it's called)",
        ))
        .parse_next(i)?;
    require_whitespace(i)?;
    let argument = expression(i)?;
    let end = argument.end();
    Ok(Node::new(
        ReturnStatement { argument, digest: None },
        ret.start,
        end,
        ret.module_id,
    ))
}

fn expression_but_not_pipe(i: &mut TokenSlice) -> ModalResult<Expr> {
    fn is_binary_operator_token(token: &Token) -> bool {
        matches!(
            (token.token_type, token.value.as_str()),
            (TokenType::Operator, "+")
                | (TokenType::Operator, "-")
                | (TokenType::Operator, "/")
                | (TokenType::Operator, "*")
                | (TokenType::Operator, "%")
                | (TokenType::Operator, "^")
                | (TokenType::Operator, "==")
                | (TokenType::Operator, "!=")
                | (TokenType::Operator, ">")
                | (TokenType::Operator, ">=")
                | (TokenType::Operator, "<")
                | (TokenType::Operator, "<=")
                | (TokenType::Operator, "|")
                | (TokenType::Operator, "&")
                | (TokenType::Operator, "||")
                | (TokenType::Operator, "&&")
        )
    }

    fn can_start_operand_token(token: &Token) -> bool {
        matches!(
            (token.token_type, token.value.as_str()),
            (TokenType::Word, _)
                | (TokenType::String, _)
                | (TokenType::Number, _)
                | (TokenType::Bang, _)
                | (TokenType::DoubleColon, _)
                | (TokenType::Brace, "(")
                | (TokenType::Brace, "[")
                | (TokenType::Brace, "{")
                | (TokenType::Operator, "+")
                | (TokenType::Operator, "-")
                | (TokenType::Keyword, "if")
                | (TokenType::Keyword, "true")
                | (TokenType::Keyword, "false")
                | (TokenType::Keyword, "var")
        )
    }

    fn has_binary_operator_after_optional_ascription(i: &mut TokenSlice) -> bool {
        let checkpoint = i.checkpoint();
        let _ = opt(whitespace).parse_next(i);

        if peek(colon).parse_next(i).is_ok() && (colon, opt(whitespace), type_).parse_next(i).is_err() {
            i.reset(&checkpoint);
            return false;
        }

        let _ = opt(whitespace).parse_next(i);
        let has_binary_operator = i.next_token().filter(is_binary_operator_token).is_some_and(|_| {
            let _ = opt(whitespace).parse_next(i);
            i.peek_token().as_ref().is_some_and(can_start_operand_token)
        });
        i.reset(&checkpoint);
        has_binary_operator
    }

    let start = i.checkpoint();
    let mut expr = alt((
        unary_expression.map(BoxNode::new).map(Expr::UnaryExpression),
        expr_allowed_in_pipe_expr,
    ))
    .context(expected("a KCL value"))
    .parse_next(i)?;

    if has_binary_operator_after_optional_ascription(i) {
        i.reset(&start);
        expr = Expr::BinaryExpression(BoxNode::new(binary_expression.parse_next(i)?));
    }

    let ty = opt((colon, opt(whitespace), type_)).parse_next(i)?;
    if let Some((_, _, ty)) = ty {
        expr = Expr::AscribedExpression(BoxNode::new(AscribedExpression::new(expr, ty)))
    }
    let label = opt(label).parse_next(i)?;
    match label {
        Some(label) => Ok(Expr::LabelledExpression(BoxNode::new(LabelledExpression::new(
            expr, label,
        )))),
        None => Ok(expr),
    }
}

fn label(i: &mut TokenSlice) -> ModalResult<Node<Identifier>> {
    let result = preceded(
        (whitespace, import_as_keyword, whitespace),
        binding_name.context(expected("an identifier")),
    )
    .parse_next(i)?;

    ParseContext::experimental(
        "`as` for tagging expressions",
        SourceRange::new(result.start, result.end, result.module_id),
    );

    Ok(result)
}

fn unnecessarily_bracketed(i: &mut TokenSlice) -> ModalResult<Expr> {
    delimited(
        terminated(open_paren, opt(whitespace)),
        expression,
        preceded(opt(whitespace), close_paren),
    )
    .parse_next(i)
}

fn expr_allowed_in_pipe_expr(i: &mut TokenSlice) -> ModalResult<Expr> {
    let parsed_expr = alt((
        alt((
            bool_value.map(BoxNode::new).map(Expr::Literal),
            tag.map(BoxNode::new).map(Expr::TagDeclarator),
            literal.map(Expr::Literal),
            sketch_var.map(BoxNode::new).map(Expr::SketchVar),
            fn_call_or_sketch_block,
            name.map(BoxNode::new).map(Expr::Name),
            array,
            object.map(BoxNode::new).map(Expr::ObjectExpression),
            pipe_sub.map(BoxNode::new).map(Expr::PipeSubstitution),
        )),
        alt((function_expr, if_expr.map(Expr::IfExpression), unnecessarily_bracketed)),
    ))
    .context(expected("a KCL expression (but not a pipe expression)"))
    .parse_next(i)?;

    if let Ok(Some(members)) = opt(find_members).parse_next(i) {
        let mem = build_member_expression(parsed_expr, members);
        return Ok(Expr::MemberExpression(BoxNode::new(mem)));
    }
    Ok(parsed_expr)
}

fn possible_operands(i: &mut TokenSlice) -> ModalResult<Expr> {
    let _nesting_guard = ParseContext::enter_nesting(i.as_source_range())?;
    let mut expr = alt((
        alt((
            if_expr.map(Expr::IfExpression),
            unary_expression.map(BoxNode::new).map(Expr::UnaryExpression),
            bool_value.map(BoxNode::new).map(Expr::Literal),
            literal.map(Expr::Literal),
            sketch_var.map(BoxNode::new).map(Expr::SketchVar),
            fn_call_or_sketch_block,
            name.map(BoxNode::new).map(Expr::Name),
            array,
            object.map(BoxNode::new).map(Expr::ObjectExpression),
        )),
        alt((
            binary_expr_in_parens.map(BoxNode::new).map(Expr::BinaryExpression),
            unnecessarily_bracketed,
        )),
    ))
    .context(expected(
        "a KCL value which can be used as an argument/operand to an operator",
    ))
    .parse_next(i)?;
    if let Ok(Some(members)) = opt(find_members).parse_next(i) {
        let mem = build_member_expression(expr, members);
        expr = Expr::MemberExpression(BoxNode::new(mem));
    }

    let ty = opt((colon, opt(whitespace), type_)).parse_next(i)?;
    if let Some((_, _, ty)) = ty {
        expr = Expr::AscribedExpression(BoxNode::new(AscribedExpression::new(expr, ty)))
    }

    Ok(expr)
}

/// Parse an item visibility specifier, e.g. export.
fn item_visibility(i: &mut TokenSlice) -> ModalResult<(ItemVisibility, Token)> {
    any.verify_map(|token: Token| {
        if token.token_type == TokenType::Keyword && token.value == "export" {
            Some((ItemVisibility::Export, token))
        } else {
            None
        }
    })
    .context(expected("item visibility, e.g. 'export'"))
    .parse_next(i)
}

fn declaration_keyword(i: &mut TokenSlice) -> ModalResult<(VariableKind, Token)> {
    let res = any
        .verify_map(|token: Token| token.declaration_keyword().map(|kw| (kw, token)))
        .parse_next(i)?;
    Ok(res)
}

/// Parse a variable/constant declaration.
fn declaration(i: &mut TokenSlice) -> ModalResult<BoxNode<VariableDeclaration>> {
    let (visibility, visibility_token) = opt(terminated(item_visibility, whitespace))
        .parse_next(i)?
        .map_or((ItemVisibility::Default, None), |pair| (pair.0, Some(pair.1)));
    let decl_token = opt(declaration_keyword).parse_next(i)?;
    if decl_token.is_some() {
        // If there was a declaration keyword like `fn`, then it must be followed by some spaces.
        // `fnx = ...` is not valid!
        require_whitespace(i)?;
    }

    let id = binding_name
        .context(expected(
            "an identifier, which becomes name you're binding the value to",
        ))
        .parse_next(i)?;
    let (kind, mut start) = if let Some((kind, token)) = &decl_token {
        (*kind, token.start)
    } else {
        (VariableKind::Const, id.start)
    };
    if let Some(token) = visibility_token {
        start = token.start;
    }

    ignore_whitespace(i);

    let val =
        if kind == VariableKind::Fn {
            let eq = opt(equals).parse_next(i)?;
            ignore_whitespace(i);

            let val = function_decl
                .map(|mut func| {
                    // Make the function expression aware of its name.
                    func.name = Some(id.clone());
                    func
                })
                .map(BoxNode::new)
                .map(Expr::FunctionExpression)
                .context(expected("a KCL function expression, like () { return 1 }"))
                .parse_next(i);

            if let Some(t) = eq {
                ParseContext::warn(
                    CompilationIssue::err(t.as_source_range(), "Unnecessary `=` in function declaration")
                        .with_suggestion("Remove `=`", "", None, Tag::Unnecessary),
                );
            }

            val
        } else {
            equals(i).map_err(|err| match i.first() {
                Some(token) if decl_token.is_some() => ErrMode::Cut(
                    CompilationIssue::fatal(token.as_source_range(), format!("Expected `=` after `{}`", id.name))
                        .into(),
                ),
                _ => err,
            })?;
            ignore_whitespace(i);

            let val = expression
                .try_map(|val| {
                    // Check if declaring a variable where the value is a
                    // function expression, e.g. `f = fn() {}`. If so, suggest
                    // using `fn f() {}` instead.
                    if matches!(val, Expr::FunctionExpression(_)) {
                        let fn_end = val.start();
                        ParseContext::warn(
                            CompilationIssue::err(
                                SourceRange::new(start, fn_end, id.module_id),
                                "Define a function with `fn name()` instead of assigning the function to a variable",
                            )
                            .with_suggestion(
                                format!("Use `fn {}`", id.name),
                                format!("fn {}", id.name),
                                Some(SourceRange::new(start, fn_end, id.module_id)),
                                Tag::None,
                            ),
                        );
                    }
                    Ok(val)
                })
                .context(expected("a KCL value, which is being bound to a variable"))
                .parse_next(i);

            if let Some((_, tok)) = decl_token {
                let range_to_remove = SourceRange::new(tok.start, id.start, id.module_id);
                ParseContext::err(
                    CompilationIssue::err(
                        tok.as_source_range(),
                        format!(
                            "Using `{}` to declare constants is deprecated; no keyword is required",
                            tok.value
                        ),
                    )
                    .with_suggestion(
                        format!("Remove `{}`", tok.value),
                        "",
                        Some(range_to_remove),
                        Tag::Deprecated,
                    ),
                );
            }

            val
        }
        .map_err(|e| e.cut())?;

    let end = val.end();
    let module_id = id.module_id;
    let declaration_start = id.start;
    Ok(Node::boxed(
        start,
        end,
        module_id,
        VariableDeclaration {
            declaration: Node::new(
                VariableDeclarator {
                    id,
                    init: val,
                    digest: None,
                },
                declaration_start,
                end,
                module_id,
            ),
            visibility,
            kind,
            digest: None,
        },
    ))
}

fn ty_decl(i: &mut TokenSlice) -> ModalResult<BoxNode<TypeDeclaration>> {
    let (visibility, visibility_token) = opt(terminated(item_visibility, whitespace))
        .parse_next(i)?
        .map_or((ItemVisibility::Default, None), |pair| (pair.0, Some(pair.1)));

    let decl_token = ty(i)?;
    let start = visibility_token.map(|t| t.start).unwrap_or_else(|| decl_token.start);
    whitespace(i)?;

    let name = alt((
        fun.map(|t| {
            Node::new(
                Identifier {
                    name: "fn".to_owned(),
                    digest: None,
                },
                t.start,
                t.end,
                t.module_id,
            )
        }),
        binding_name,
    ))
    .parse_next(i)?;
    let mut end = name.end;

    let mut args_range = None;
    let args = if peek((opt(whitespace), open_paren)).parse_next(i).is_ok() {
        ignore_whitespace(i);
        let args_start = open_paren(i)?.start;
        ignore_whitespace(i);
        let args: Vec<_> = separated(0.., identifier, comma_sep).parse_next(i)?;
        ignore_trailing_comma(i);
        ignore_whitespace(i);
        let close = close_paren(i)?;
        end = close.end;
        args_range = Some(SourceRange::new(args_start, close.end, close.module_id));
        Some(args)
    } else {
        None
    };

    let definition = if peek((opt(whitespace), equals)).parse_next(i).is_ok() {
        ignore_whitespace(i);
        equals(i)?;
        ignore_whitespace(i);
        let ty = type_(i)?;
        TypeDeclarationDefinition::Alias { ty: BoxNode::new(ty) }
    } else if peek((opt(whitespace), open_brace)).parse_next(i).is_ok() {
        ignore_whitespace(i);
        if let Some(args_range) = args_range {
            return Err(ErrMode::Cut(
                CompilationIssue::fatal(args_range, "Generic enum declarations are not supported yet").into(),
            ));
        }
        let (enum_def, close_end) = enum_definition(i)?;
        end = close_end;
        TypeDeclarationDefinition::Enum(Box::new(enum_def))
    } else {
        TypeDeclarationDefinition::Bare
    };

    let module_id = name.module_id;
    let result = Node::boxed(
        start,
        end,
        module_id,
        TypeDeclaration {
            name,
            args,
            definition,
            visibility,
            digest: None,
        },
    );

    if matches!(result.definition, TypeDeclarationDefinition::Bare) {
        ParseContext::experimental("type declarations", result.as_source_range());
    }

    Ok(result)
}

/// Parse the body of an enum type declaration, from `{` through `}`, e.g.
/// `{ | Red | Green }`. An enum with no variants keeps the standalone arm
/// marker which classifies the body as a nominal sum: `{ | }`.
///
/// Returns the declaration and the source offset just past the closing brace.
/// The caller has already committed to the `{...}` definition form, so every
/// syntax error in here is fatal rather than a backtrack, keeping diagnostics
/// focused on the enum body.
fn enum_definition(i: &mut TokenSlice) -> ModalResult<(EnumDeclaration, usize)> {
    let open = open_brace(i)?;
    let module_id = open.module_id;

    let mut variants: NodeList<EnumVariant> = Vec::new();
    let mut non_code_meta = NonCodeMeta::default();
    // Comments and blank lines seen since the last variant (or the `{`), not
    // yet attached to a variant's pre-comments or to `non_code_meta`.
    let mut pending_non_code: Vec<Node<NonCodeNode>> = Vec::new();
    // End of the most recently consumed token, for errors at end of file.
    let mut last_pos = open.end;

    macro_rules! peek_token {
        () => {
            match peek(any).parse_next(i) {
                Ok(token) => token,
                Err(ErrMode::Backtrack(_)) => {
                    return Err(ErrMode::Cut(
                        CompilationIssue::fatal(
                            SourceRange::new(last_pos, last_pos, module_id),
                            "This enum body is never closed; expected `}`",
                        )
                        .into(),
                    ));
                }
                Err(e) => return Err(e),
            }
        };
    }

    // The first token of the body must be the `|` of the first variant arm,
    // or the standalone marker of an enum with no variants.
    enum_body_non_code(i, false, &mut pending_non_code, &mut last_pos)?;
    let token = peek_token!();
    let mut bar = match (&token.token_type, token.value.as_str()) {
        (TokenType::Operator, "|") => any.parse_next(i)?,
        (TokenType::Brace, "}") => {
            return Err(ErrMode::Cut(
                CompilationIssue::fatal(
                    token.as_source_range(),
                    "An enum without variants still needs its arm marker; write it as `{ | }`",
                )
                .into(),
            ));
        }
        (TokenType::At, _) => return reject_variant_annotation(i),
        _ => {
            return Err(ErrMode::Cut(
                CompilationIssue::fatal(token.as_source_range(), "Enum variants must each begin with `|`").into(),
            ));
        }
    };
    last_pos = bar.end;
    // `}` may directly follow only the standalone first `|`.
    let mut zero_variants_ok = true;

    loop {
        // Expect the variant name for the arm opened by `bar`.
        enum_body_non_code(i, false, &mut pending_non_code, &mut last_pos)?;
        let token = peek_token!();
        match (&token.token_type, token.value.as_str()) {
            (TokenType::Word, _) => {
                let name = identifier(i)?;
                last_pos = name.end;
                let mut variant = Node::new(EnumVariant { name, digest: None }, bar.start, last_pos, bar.module_id);
                attach_enum_non_code(
                    &mut pending_non_code,
                    Some(&mut variant),
                    variants.len(),
                    &mut non_code_meta,
                );
                variants.push(variant);
            }
            (TokenType::Brace, "}") if zero_variants_ok => break,
            (TokenType::At, _) => return reject_variant_annotation(i),
            _ => {
                return Err(ErrMode::Cut(
                    CompilationIssue::fatal(token.as_source_range(), "Expected a variant name after `|`").into(),
                ));
            }
        }

        // After a variant: `|` opens the next arm, `}` ends the body.
        enum_body_non_code(i, true, &mut pending_non_code, &mut last_pos)?;
        let token = peek_token!();
        match (&token.token_type, token.value.as_str()) {
            (TokenType::Operator, "|") => {
                bar = any.parse_next(i)?;
                last_pos = bar.end;
                zero_variants_ok = false;
            }
            (TokenType::Brace, "}") => break,
            (TokenType::Comma, _) => {
                return Err(ErrMode::Cut(
                    CompilationIssue::fatal(
                        token.as_source_range(),
                        "Commas are not used between enum variants; each variant begins with `|`",
                    )
                    .with_suggestion("Replace `,` with `|`", " |", None, Tag::None)
                    .into(),
                ));
            }
            (TokenType::Brace, "(") => {
                return Err(ErrMode::Cut(
                    CompilationIssue::fatal(
                        token.as_source_range(),
                        "Enum variants with payloads are not supported yet",
                    )
                    .into(),
                ));
            }
            (TokenType::Word, _) => {
                return Err(ErrMode::Cut(
                    CompilationIssue::fatal(token.as_source_range(), "Enum variants must each begin with `|`").into(),
                ));
            }
            (TokenType::At, _) => return reject_variant_annotation(i),
            _ => {
                return Err(ErrMode::Cut(
                    CompilationIssue::fatal(token.as_source_range(), "Expected `|` or `}` in the enum body").into(),
                ));
            }
        }
    }

    let close = close_brace(i)?;
    attach_enum_non_code(&mut pending_non_code, None, variants.len(), &mut non_code_meta);

    Ok((
        EnumDeclaration {
            variants,
            non_code_meta,
            digest: None,
        },
        close.end,
    ))
}

/// Collect whitespace, comments, and blank lines inside an enum body into
/// `pending`. A comment on the same line as a preceding variant is converted
/// to an inline comment, like trailing comments on statements.
fn enum_body_non_code(
    i: &mut TokenSlice,
    after_variant: bool,
    pending: &mut Vec<Node<NonCodeNode>>,
    last_pos: &mut usize,
) -> ModalResult<()> {
    let mut first = true;
    loop {
        let ws = opt(whitespace).parse_next(i)?;
        let mut newline_count = 0;
        if let Some(ws) = ws {
            newline_count = ws.iter().map(|token| count_in('\n', &token.value)).sum::<usize>();
            let (start, end) = (ws.first().unwrap().start, ws.last().unwrap().end);
            *last_pos = end;
            if newline_count >= 2 {
                // A deliberate blank line, preserved like `Program` does.
                pending.push(Node::new(
                    NonCodeNode {
                        value: NonCodeValue::NewLine,
                        digest: None,
                    },
                    start,
                    end,
                    ws.first().unwrap().module_id,
                ));
            }
        }
        match non_code_node_no_leading_whitespace.parse_next(i) {
            Ok(nc) => {
                *last_pos = nc.end;
                let value = match nc.inner.value {
                    NonCodeValue::BlockComment { value, style } if after_variant && first && newline_count == 0 => {
                        NonCodeValue::InlineComment { value, style }
                    }
                    x => x,
                };
                pending.push(Node::new(
                    NonCodeNode { value, digest: None },
                    nc.start,
                    nc.end,
                    nc.module_id,
                ));
                first = false;
            }
            Err(ErrMode::Backtrack(_)) => return Ok(()),
            Err(e) => return Err(e),
        }
    }
}

/// Distribute pending non-code within an enum body: comments strongly
/// associated with the upcoming variant become its pre-comments; everything
/// else lands in the declaration's `non_code_meta`, keyed like `Program`'s
/// comment model (`start_nodes` before the first variant, otherwise keyed by
/// the previous variant's index).
fn attach_enum_non_code(
    pending: &mut Vec<Node<NonCodeNode>>,
    variant: Option<&mut Node<EnumVariant>>,
    variants_len: usize,
    non_code_meta: &mut NonCodeMeta,
) {
    if pending.is_empty() {
        return;
    }
    // A blank line between comments and the variant dissociates them from it.
    let force_disoc = matches!(&pending.last().unwrap().inner.value, NonCodeValue::NewLine);
    let can_attach = variant.is_some() && !force_disoc;
    let mut comments = Vec::new();
    let mut comment_start = None;
    for nc in pending.drain(..) {
        match nc.inner.value {
            NonCodeValue::BlockComment { value, style } if can_attach => {
                comment_start.get_or_insert(nc.start);
                comments.push(style.render_comment(&value));
            }
            NonCodeValue::NewLine if can_attach && !comments.is_empty() => {
                comments.push(String::new());
                comments.push(String::new());
            }
            _ => {
                if variants_len == 0 {
                    non_code_meta.start_nodes.push(nc);
                } else {
                    non_code_meta.insert(variants_len - 1, nc);
                }
            }
        }
    }
    if let Some(variant) = variant
        && !comments.is_empty()
    {
        let start = comment_start.unwrap_or(variant.start);
        variant.set_comments(comments, start);
    }
}

/// Consume an `@` and produce the focused error for variant annotations,
/// which are planned (`@repr(...)`) but not part of this round.
fn reject_variant_annotation<T>(i: &mut TokenSlice) -> ModalResult<T> {
    let at = at_sign(i)?;
    let mut end = at.end;
    let name: ModalResult<Token> = peek(any).parse_next(i);
    if let Ok(token) = name
        && token.token_type == TokenType::Word
        && token.start == at.end
    {
        end = token.end;
    }
    Err(ErrMode::Cut(
        CompilationIssue::fatal(
            SourceRange::new(at.start, end, at.module_id),
            "Annotations on enum variants, such as `@repr(...)`, are not supported yet",
        )
        .into(),
    ))
}

impl TryFrom<Token> for Node<Identifier> {
    type Error = CompilationIssue;

    fn try_from(token: Token) -> Result<Self, Self::Error> {
        if token.token_type == TokenType::Word {
            return Ok(Node::new(
                Identifier {
                    name: token.value,
                    digest: None,
                },
                token.start,
                token.end,
                token.module_id,
            ));
        }

        // Only `Keyword` tokens are reserved keywords; name what was actually found
        // for anything else, so a comment or brace is not mislabelled as a keyword.
        let message = match token.token_type {
            TokenType::Keyword => {
                format!(
                    "Expected an identifier, but found the reserved keyword `{}`.",
                    token.value
                )
            }
            TokenType::LineComment | TokenType::BlockComment => {
                "Expected an identifier, but found a comment.".to_owned()
            }
            _ => format!("Expected an identifier, but found `{}`.", token.value),
        };
        Err(CompilationIssue::fatal(token.as_source_range(), message))
    }
}

/// Parse a KCL identifier (name of a constant/variable/function)
fn identifier(i: &mut TokenSlice) -> ModalResult<Node<Identifier>> {
    any.try_map(Node::<Identifier>::try_from)
        .context(expected("an identifier, e.g. 'width' or 'myPart'"))
        .parse_next(i)
}

fn identifier_or_keyword(i: &mut TokenSlice) -> ModalResult<Token> {
    any.verify(|token: &Token| token.token_type == TokenType::Word || token.token_type == TokenType::Keyword)
        .context(expected("an identifier or keyword"))
        .parse_next(i)
}

fn nameable_identifier(i: &mut TokenSlice) -> ModalResult<Node<Identifier>> {
    let result = identifier.parse_next(i)?;

    report_unnameable_identifier(&result);

    Ok(result)
}

fn report_unnameable_identifier(result: &Node<Identifier>) {
    if !result.is_nameable() {
        let desc = if result.name == "_" {
            "Underscores"
        } else {
            "Names with a leading underscore"
        };
        ParseContext::err(CompilationIssue::err(
            SourceRange::new(result.start, result.end, result.module_id),
            format!("{desc} cannot be referred to, only declared."),
        ));
    }
}

fn unvalidated_name(i: &mut TokenSlice) -> ModalResult<Node<Name>> {
    let abs_path = opt(double_colon).parse_next(i)?;
    let mut idents: NodeList<Identifier> = separated(1.., identifier, double_colon)
        .parse_next(i)
        .map_err(|e| e.backtrack())?;

    let mut start = idents[0].start;
    if let Some(abs_path) = &abs_path {
        start = abs_path.start;
    }
    let abs_path = abs_path.is_some();

    let name = idents.pop().unwrap();
    let end = name.end;
    let module_id = name.module_id;
    Ok(Node::new(
        Name {
            name,
            path: idents,
            abs_path,
            digest: None,
        },
        start,
        end,
        module_id,
    ))
}

fn name(i: &mut TokenSlice) -> ModalResult<Node<Name>> {
    let result = unvalidated_name.parse_next(i)?;

    for ident in result.path.iter().chain(std::iter::once(&result.name)) {
        report_unnameable_identifier(ident);
    }

    if let Some(suggestion) = super::deprecation(&result.to_string(), DeprecationKind::Const) {
        ParseContext::warn(
            CompilationIssue::err(
                result.as_source_range(),
                format!("Using `{result}` is deprecated, prefer using `{suggestion}`."),
            )
            .with_suggestion(
                format!("Replace `{result}` with `{suggestion}`"),
                suggestion,
                None,
                Tag::Deprecated,
            ),
        );
    }

    Ok(result)
}

impl TryFrom<Token> for Node<TagDeclarator> {
    type Error = CompilationIssue;

    fn try_from(token: Token) -> Result<Self, Self::Error> {
        match token.token_type {
            TokenType::Word => {
                if !is_safe_sketch_block_binding_name(&token.value) {
                    ParseContext::err(CompilationIssue::err(
                        SourceRange::new(token.start - 1, token.end, token.module_id),
                        format!("Cannot use a reserved name for a tag: {}", token.value.as_str()),
                    ));
                }
                Ok(Node::new(
                    TagDeclarator {
                        // We subtract 1 from the start because the tag starts with a `$`.
                        name: token.value,
                        digest: None,
                    },
                    token.start - 1,
                    token.end,
                    token.module_id,
                ))
            }
            TokenType::Number => Err(CompilationIssue::fatal(
                token.as_source_range(),
                format!(
                    "Tag names must not start with a number. Tag starts with `{}`",
                    token.value.as_str()
                ),
            )),

            // e.g. `line(%, $)` or `line(%, $ , 5)`
            TokenType::Brace | TokenType::Whitespace | TokenType::Comma => Err(CompilationIssue::fatal(
                token.as_source_range(),
                "Tag names must not be empty".to_string(),
            )),

            TokenType::Type => Err(CompilationIssue::fatal(
                token.as_source_range(),
                format!("Cannot assign a tag to a reserved keyword: {}", token.value.as_str()),
            )),

            _ => Err(CompilationIssue::fatal(
                token.as_source_range(),
                // this is `start with` because if most of these cases are in the middle, it ends
                // up hitting a different error path(e.g. including a bang) or being valid(e.g. including a comment) since it will get broken up into
                // multiple tokens
                format!("Tag names must not start with a {}", token.token_type),
            )),
        }
    }
}

/// Parse a Kcl tag that starts with a `$`.
fn tag(i: &mut TokenSlice) -> ModalResult<Node<TagDeclarator>> {
    dollar.parse_next(i)?;
    any.try_map(Node::<TagDeclarator>::try_from)
        .context(expected("a tag, e.g. '$seg01' or '$line01'"))
        .parse_next(i)
        .map_err(|e: ErrMode<ContextError>| e.cut())
}

/// Helper function. Matches any number of whitespace tokens and ignores them.
fn ignore_whitespace(i: &mut TokenSlice) {
    let _: ModalResult<()> = repeat(0.., whitespace).parse_next(i);
}

// A helper function to ignore a trailing comma.
fn ignore_trailing_comma(i: &mut TokenSlice) {
    let _ = opt(comma).parse_next(i);
}

/// Matches at least 1 whitespace.
fn require_whitespace(i: &mut TokenSlice) -> ModalResult<()> {
    repeat(1.., whitespace).parse_next(i)
}

fn unary_expression(i: &mut TokenSlice) -> ModalResult<Node<UnaryExpression>> {
    let _nesting_guard = ParseContext::enter_nesting(i.as_source_range())?;
    const EXPECTED: &str = "expected a unary operator (like '-', the negative-numeric operator),";
    let (operator, op_token) = any
        .try_map(|token: Token| match token.token_type {
            TokenType::Operator if token.value == "-" => Ok((UnaryOperator::Neg, token)),
            TokenType::Operator if token.value == "+" => Ok((UnaryOperator::Plus, token)),
            TokenType::Operator => Err(CompilationIssue::fatal(
                 token.as_source_range(),
                 format!("{EXPECTED} but found {} which is an operator, but not a unary one (unary operators apply to just a single operand, your operator applies to two or more operands)", token.value.as_str(),),
            )),
            TokenType::Bang => Ok((UnaryOperator::Not, token)),
            other => Err(CompilationIssue::fatal(  token.as_source_range(), format!("{EXPECTED} but found {} which is {}", token.value.as_str(), other,) )),
        })
        .context(expected("a unary expression, e.g. -x or -3"))
        .parse_next(i)?;
    ignore_whitespace(i);
    let argument = operand.parse_next(i)?;
    let end = argument.end();
    Ok(Node::new(
        UnaryExpression {
            operator,
            argument,
            digest: None,
        },
        op_token.start,
        end,
        op_token.module_id,
    ))
}

/// Consume tokens that make up a binary expression, but don't actually return them.
/// Why not?
/// Because this is designed to be used with .take() within the `binary_expression` parser.
fn binary_expression_tokens(i: &mut TokenSlice) -> ModalResult<Vec<BinaryExpressionToken>> {
    let first = operand.parse_next(i).map(BinaryExpressionToken::from)?;
    let remaining: Vec<_> = repeat(
        1..,
        (
            preceded(opt(whitespace), binary_operator).map(BinaryExpressionToken::from),
            preceded(opt(whitespace), operand).map(BinaryExpressionToken::from),
        ),
    )
    .context(expected(
        "one or more binary operators (like + or -) and operands for them, e.g. 1 + 2 - 3",
    ))
    .parse_next(i)?;
    let mut out = Vec::with_capacity(1 + 2 * remaining.len());
    out.push(first);
    out.extend(remaining.into_iter().flat_map(|(a, b)| [a, b]));
    Ok(out)
}

/// Parse an infix binary expression.
fn binary_expression(i: &mut TokenSlice) -> ModalResult<Node<BinaryExpression>> {
    // Find the slice of tokens which makes up the binary expression
    let tokens = binary_expression_tokens.parse_next(i)?;

    // Pass the token slice into the specialized math parser, for things like
    // precedence and converting infix operations to an AST.
    let expr = super::math::parse(tokens).map_err(|e| ErrMode::Backtrack(e.into()))?;
    Ok(expr)
}

fn binary_expr_in_parens(i: &mut TokenSlice) -> ModalResult<Node<BinaryExpression>> {
    let span_with_brackets = bracketed_section.take().parse_next(i)?;
    let mut span_no_brackets = span_with_brackets.without_ends();
    let expr = binary_expression.parse_next(&mut span_no_brackets)?;
    Ok(expr)
}

/// Match a starting bracket, then match to the corresponding end bracket.
/// Return the count of how many tokens are in that span
/// (not including the bracket tokens).
fn bracketed_section(i: &mut TokenSlice) -> ModalResult<usize> {
    // Find the start of this bracketed expression.
    let _ = open_paren.parse_next(i)?;
    let mut opened_braces = 1usize;
    let mut tokens_examined = 0;
    while opened_braces > 0 {
        let tok = any.parse_next(i)?;
        tokens_examined += 1;
        if matches!(tok.token_type, TokenType::Brace) {
            if tok.value == "(" {
                opened_braces += 1;
            } else if tok.value == ")" {
                opened_braces -= 1;
            }
        }
    }
    Ok(tokens_examined)
}

/// Parse a KCL expression statement.
fn expression_stmt(i: &mut TokenSlice) -> ModalResult<Node<ExpressionStatement>> {
    let val = expression
        .context(expected(
            "an expression (i.e. a value, or an algorithm for calculating one), e.g. 'x + y' or '3' or 'width * 2'",
        ))
        .parse_next(i)?;
    if ParseContext::is_in_sketch_block() {
        let checkpoint = i.checkpoint();
        let _ = opt(whitespace).parse_next(i);
        if let Ok(eq) = equals(i) {
            return Err(ErrMode::Cut(
                CompilationIssue::fatal(eq.as_source_range(), ERR_INVALID_ASSIGNMENT_IN_SKETCH_BLOCK).into(),
            ));
        }
        i.reset(&checkpoint);
    }
    let start = val.start();
    let end = val.end();
    let module_id = val.module_id();
    Ok(Node::new(
        ExpressionStatement {
            expression: val,
            digest: None,
        },
        start,
        end,
        module_id,
    ))
}

/// Parse the given brace symbol.
fn some_brace(symbol: &'static str, i: &mut TokenSlice) -> ModalResult<Token> {
    one_of((TokenType::Brace, symbol))
        .context(expected(symbol))
        .parse_next(i)
}

/// Parse a |> operator.
fn pipe_operator(i: &mut TokenSlice) -> ModalResult<Token> {
    one_of((TokenType::Operator, PIPE_OPERATOR))
        .context(expected(
            "the |> operator, used for 'piping' one function's output into another function's input",
        ))
        .parse_next(i)
}

fn ws_with_newline(i: &mut TokenSlice) -> ModalResult<Token> {
    one_of(TokenType::Whitespace)
        .verify(|token: &Token| token.value.contains('\n'))
        .context(expected("a newline, possibly with whitespace"))
        .parse_next(i)
}

/// (
fn open_paren(i: &mut TokenSlice) -> ModalResult<Token> {
    some_brace("(", i)
}

/// )
fn close_paren(i: &mut TokenSlice) -> ModalResult<Token> {
    some_brace(")", i)
}

/// [
fn open_bracket(i: &mut TokenSlice) -> ModalResult<Token> {
    some_brace("[", i)
}

/// ]
fn close_bracket(i: &mut TokenSlice) -> ModalResult<Token> {
    some_brace("]", i)
}

/// {
fn open_brace(i: &mut TokenSlice) -> ModalResult<Token> {
    some_brace("{", i)
}

/// }
fn close_brace(i: &mut TokenSlice) -> ModalResult<Token> {
    some_brace("}", i)
}

fn comma(i: &mut TokenSlice) -> ModalResult<()> {
    TokenType::Comma.parse_from(i)?;
    Ok(())
}

fn hash(i: &mut TokenSlice) -> ModalResult<()> {
    TokenType::Hash.parse_from(i)?;
    Ok(())
}

fn bang(i: &mut TokenSlice) -> ModalResult<Token> {
    TokenType::Bang.parse_from(i)
}

fn dollar(i: &mut TokenSlice) -> ModalResult<()> {
    TokenType::Dollar.parse_from(i)?;
    Ok(())
}

fn period(i: &mut TokenSlice) -> ModalResult<()> {
    TokenType::Period.parse_from(i)?;
    Ok(())
}

fn end_inclusive_range(i: &mut TokenSlice) -> ModalResult<Token> {
    any.try_map(|token: Token| {
        if matches!(token.token_type, TokenType::DoublePeriod) {
            Ok(token)
        } else {
            Err(CompilationIssue::fatal(
                token.as_source_range(),
                format!(
                    "expected a '..' (double period) found {} which is {}",
                    token.value.as_str(),
                    token.token_type
                ),
            ))
        }
    })
    .context(expected("the .. operator, used for array ranges like [0..10]"))
    .parse_next(i)
}

fn end_exclusive_range(i: &mut TokenSlice) -> ModalResult<Token> {
    any.try_map(|token: Token| {
        if matches!(token.token_type, TokenType::DoublePeriodLessThan) {
            Ok(token)
        } else {
            Err(CompilationIssue::fatal(
                token.as_source_range(),
                format!("expected a '..<' but found {}", token.value.as_str()),
            ))
        }
    })
    .context(expected("the ..< operator, used for array ranges like [0..<10]"))
    .parse_next(i)
}

fn colon(i: &mut TokenSlice) -> ModalResult<Token> {
    TokenType::Colon.parse_from(i)
}

fn semi_colon(i: &mut TokenSlice) -> ModalResult<Token> {
    TokenType::SemiColon.parse_from(i)
}

fn plus(i: &mut TokenSlice) -> ModalResult<Token> {
    one_of((TokenType::Operator, "+")).parse_next(i)
}

fn double_colon(i: &mut TokenSlice) -> ModalResult<Token> {
    TokenType::DoubleColon.parse_from(i)
}

fn equals(i: &mut TokenSlice) -> ModalResult<Token> {
    one_of((TokenType::Operator, "="))
        .context(expected("the equals operator, ="))
        .parse_next(i)
}

fn question_mark(i: &mut TokenSlice) -> ModalResult<()> {
    TokenType::QuestionMark.parse_from(i)?;
    Ok(())
}

fn at_sign(i: &mut TokenSlice) -> ModalResult<Token> {
    TokenType::At.parse_from(i)
}

fn fun(i: &mut TokenSlice) -> ModalResult<Token> {
    keyword(i, "fn")
}

fn ty(i: &mut TokenSlice) -> ModalResult<Token> {
    keyword(i, "type")
}

fn any_keyword(i: &mut TokenSlice) -> ModalResult<Token> {
    any.try_map(|token: Token| match token.token_type {
        TokenType::Keyword => Ok(token),
        _ => Err(CompilationIssue::fatal(
            token.as_source_range(),
            "expected some reserved keyword".to_owned(),
        )),
    })
    .parse_next(i)
}

fn keyword(i: &mut TokenSlice, expected: &str) -> ModalResult<Token> {
    any.try_map(|token: Token| match token.token_type {
        TokenType::Keyword if token.value == expected => Ok(token),
        _ => Err(CompilationIssue::fatal(
            token.as_source_range(),
            format!("expected '{expected}', found {}", token.value.as_str(),),
        )),
    })
    .parse_next(i)
}

/// Parse a comma, optionally followed by some whitespace.
fn comma_sep(i: &mut TokenSlice) -> ModalResult<()> {
    (opt(whitespace), comma, opt(whitespace))
        .context(expected("a comma, optionally followed by whitespace"))
        .parse_next(i)?;
    Ok(())
}

/// Parse a `|`, optionally followed by some whitespace.
fn pipe_sep(i: &mut TokenSlice) -> ModalResult<()> {
    (opt(whitespace), one_of((TokenType::Operator, "|")), opt(whitespace)).parse_next(i)?;
    Ok(())
}

// Keep the consumed syntax separate from the expression span used by diagnostics.
fn argument_value(i: &mut TokenSlice) -> ModalResult<(Expr, Option<SourceRange>)> {
    let before = i.clone();
    let arg = expression(i)?;
    let tokens = &before[..before.len() - i.len()];
    let range = match (
        tokens.iter().find(|token| token.is_code_token()),
        tokens.iter().rfind(|token| token.is_code_token()),
    ) {
        (Some(first), Some(last)) => SourceRange::new(first.start, last.end, first.module_id),
        _ => return Ok((arg, None)),
    };
    let extended = (range != SourceRange::from(&arg)).then_some(range);
    Ok((arg, extended))
}

fn labeled_argument(i: &mut TokenSlice) -> ModalResult<(LabeledArg, Option<SourceRange>)> {
    let label = opt((
        terminated(nameable_identifier, opt(whitespace)),
        terminated(one_of((TokenType::Operator, "=")), opt(whitespace)),
    ))
    .parse_next(i)?
    .map(|(label, _)| label);
    let (arg, range) = argument_value(i)?;
    Ok((LabeledArg { label, arg }, range))
}

fn record_ty_field(i: &mut TokenSlice) -> ModalResult<(Node<Identifier>, Node<Type>)> {
    (identifier, colon, opt(whitespace), type_)
        .map(|(id, _, _, ty)| (id, ty))
        .parse_next(i)
}

/// Parse a type in various positions.
fn type_(i: &mut TokenSlice) -> ModalResult<Node<Type>> {
    let _nesting_guard = ParseContext::enter_nesting(i.as_source_range())?;
    separated(1.., type_not_union, pipe_sep)
        .map(|mut tys: Vec<_>| {
            if tys.len() == 1
                && let Some(ty) = tys.pop()
            {
                ty
            } else {
                let start = tys[0].start;
                let module_id = tys[0].module_id;
                let end = tys.last().unwrap().end;
                Node::new(Type::Union { tys }, start, end, module_id)
            }
        })
        .parse_next(i)
}

fn type_not_union(i: &mut TokenSlice) -> ModalResult<Node<Type>> {
    alt((
        // Object types
        (
            open_brace,
            opt(whitespace),
            separated(0.., record_ty_field, comma_sep),
            opt(comma),
            opt(whitespace),
            close_brace,
        )
            .try_map(|(open, _, params, _, _, close)| {
                Ok(Node::new(
                    Type::Object { properties: params },
                    open.start,
                    close.end,
                    open.module_id,
                ))
            }),
        // Array types
        array_type,
        // Primary types
        primary_type,
    ))
    .parse_next(i)
}

fn primary_type(i: &mut TokenSlice) -> ModalResult<Node<Type>> {
    alt((
        // A function type: `fn` (`(` type?, (id: type,)* `)` (`:` type)?)?
        (
            fun,
            opt((
                // `(` type?, (id: type,)* `)`
                delimited(
                    open_paren,
                    opt(alt((
                        // type, (id: type,)+
                        (
                            type_,
                            comma,
                            opt(whitespace),
                            separated(
                                1..,
                                (identifier, colon, opt(whitespace), type_).map(|(id, _, _, ty)| (id, ty)),
                                comma_sep,
                            ),
                        )
                            .map(|(t, _, _, args)| (Some(t), args)),
                        // (id: type,)+
                        separated(
                            1..,
                            (identifier, colon, opt(whitespace), type_).map(|(id, _, _, ty)| (id, ty)),
                            comma_sep,
                        )
                        .map(|args| (None, args)),
                        // type
                        type_.map(|t| (Some(t), Vec::new())),
                    ))),
                    close_paren,
                ),
                // `:` type
                opt((colon, opt(whitespace), type_)),
            )),
        )
            .map(|(t, tys)| {
                let mut ft = FunctionType::empty_fn_type();

                if let Some((args, ret)) = tys {
                    if let Some((unnamed, named)) = args {
                        if let Some(unnamed) = unnamed {
                            ft.unnamed_arg = Some(BoxNode::new(unnamed));
                        }
                        ft.named_args = named;
                    }
                    if let Some((_, _, ty)) = ret {
                        ft.return_type = Some(BoxNode::new(ty));
                    }
                }

                Node::new(
                    Type::Primitive(PrimitiveType::Function(ft)),
                    t.start,
                    t.end,
                    t.module_id,
                )
            }),
        // A named type, possibly with a numeric suffix.
        (unvalidated_name, opt((open_paren, uom_for_type, close_paren))).map(|(name, suffix)| {
            if name.abs_path {
                ParseContext::err(CompilationIssue::fatal(
                    name.as_source_range(),
                    ABSOLUTE_PATHS_NOT_SUPPORTED,
                ));
            }
            if !name.path.is_empty() && suffix.is_some() {
                ParseContext::err(CompilationIssue::fatal(
                    name.as_source_range(),
                    "Numeric suffixes cannot be applied to qualified type names",
                ));
            }

            let start = name.start;
            let end = suffix.as_ref().map_or(name.end, |(_, _, close)| close.end);
            let module_id = name.module_id;
            let suffix = suffix.map(|(_, suffix, _)| suffix);
            let primitive = if name.path.is_empty() && !name.abs_path {
                PrimitiveType::primitive_from_str(&name.name.name, suffix)
            } else {
                None
            };
            let result = if let Some(primitive) = primitive {
                Node::new(Type::Primitive(primitive), start, end, module_id)
            } else {
                Node::new(Type::Named { name }, start, end, module_id)
            };

            if *result == Type::Primitive(PrimitiveType::None) {
                ParseContext::experimental("none type", result.as_source_range());
            }
            if *result == Type::Primitive(PrimitiveType::Never) {
                CTXT.with_borrow_mut(|ctxt| {
                    ctxt.as_mut().unwrap().never_type_ranges.push(result.as_source_range());
                });
            }

            result
        }),
    ))
    .parse_next(i)
}

fn array_type(i: &mut TokenSlice) -> ModalResult<Node<Type>> {
    fn opt_whitespace(i: &mut TokenSlice) -> ModalResult<()> {
        ignore_whitespace(i);
        Ok(())
    }

    let open = open_bracket(i)?;
    let ty = type_(i)?;
    let len = opt((
        semi_colon,
        opt_whitespace,
        any.try_map(|token: Token| match token.token_type {
            TokenType::Number => {
                let value = token.uint_value().ok_or_else(|| {
                    CompilationIssue::fatal(
                        token.as_source_range(),
                        format!("Expected unsigned integer literal, found: {}", token.value),
                    )
                })?;

                Ok(value as usize)
            }
            _ => Err(CompilationIssue::fatal(token.as_source_range(), "invalid array length")),
        }),
        opt(plus),
    ))
    .parse_next(i)?;
    let close = close_bracket(i)?;

    let len = if let Some((_, _, n, plus)) = len {
        if plus.is_some() {
            ArrayLen::Minimum(n)
        } else {
            ArrayLen::Known(n)
        }
    } else {
        ArrayLen::None
    };

    Ok(Node::new(
        Type::Array {
            ty: Box::new(ty.inner),
            len,
        },
        open.start,
        close.end,
        open.module_id,
    ))
}

fn uom_for_type(i: &mut TokenSlice) -> ModalResult<NumericSuffix> {
    any.try_map(|t: Token| t.value.parse()).parse_next(i)
}

fn comment(i: &mut TokenSlice) -> ModalResult<Node<String>> {
    any.verify_map(|token: Token| {
        let value = match token.token_type {
            TokenType::LineComment => token.value,
            TokenType::BlockComment => token.value,
            _ => return None,
        };
        Some(Node::new(value, token.start, token.end, token.module_id))
    })
    .context(expected("Comment"))
    .parse_next(i)
}

fn comments(i: &mut TokenSlice) -> ModalResult<Node<Vec<String>>> {
    let comments: Vec<Node<String>> = repeat(1.., (comment, opt(whitespace)).map(|(c, _)| c)).parse_next(i)?;
    let start = comments[0].start;
    let module_id = comments[0].module_id;
    let end = comments.last().unwrap().end;
    let inner = comments.into_iter().map(|n| n.inner).collect();
    Ok(Node::new(inner, start, end, module_id))
}

struct ParamDescription {
    labeled: bool,
    arg_name: Token,
    type_: std::option::Option<Node<Type>>,
    default_value: Option<DefaultParamVal>,
    attr: Option<Node<Annotation>>,
    comments: Option<Node<Vec<String>>>,
}

fn parameter(i: &mut TokenSlice) -> ModalResult<ParamDescription> {
    let (_, comments, _, attr, _, found_at_sign) = (
        opt(whitespace),
        opt(comments),
        opt(whitespace),
        opt(outer_annotation),
        opt(whitespace),
        opt(at_sign),
    )
        .parse_next(i)?;
    let (arg_name, question_mark, _, type_, _ws, default_literal) = (
        any.verify(|token: &Token| !matches!(token.token_type, TokenType::Brace) || token.value != ")"),
        opt(question_mark),
        opt(whitespace),
        opt((colon, opt(whitespace), type_).map(|tup| tup.2)),
        opt(whitespace),
        opt((equals, opt(whitespace), literal).map(|(_, _, literal)| literal)),
    )
        .parse_next(i)?;

    Ok(ParamDescription {
        labeled: found_at_sign.is_none(),
        arg_name,
        type_,
        default_value: match (question_mark.is_some(), default_literal) {
            (true, Some(lit)) => Some(DefaultParamVal::Literal(lit.into_node())),
            (true, None) => Some(DefaultParamVal::none()),
            (false, None) => None,
            (false, Some(lit)) => {
                let msg = "You're trying to set a default value for an argument, but only optional arguments can have default values, and this argument is mandatory. Try putting a ? after the argument name, to make the argument optional.";
                let e = CompilationIssue::fatal((&lit).into(), msg);
                return Err(ErrMode::Backtrack(ContextError::from(e)));
            }
        },
        attr,
        comments,
    })
}

/// Parameters are declared in a function signature, and used within a function.
fn parameters(i: &mut TokenSlice) -> ModalResult<Vec<Parameter>> {
    // Get all tokens until the next ), because that ends the parameter list.
    let candidates: Vec<_> = separated(0.., parameter, comma_sep)
        .context(expected("function parameters"))
        .parse_next(i)?;
    opt(comma_sep).parse_next(i)?;

    // Make sure all those tokens are valid parameters.
    let params: Vec<Parameter> = candidates
        .into_iter()
        .map(
            |ParamDescription {
                 labeled,
                 arg_name,
                 type_,
                 default_value,
                 attr,
                 comments,
             }| {
                let mut identifier = Node::<Identifier>::try_from(arg_name)?;
                if let Some(comments) = comments {
                    identifier.comment_start = comments.start;
                    identifier.pre_comments = comments.inner;
                }
                let mut experimental = false;
                let mut added_in = None;
                let mut deprecated = false;
                let mut deprecated_since = None;
                let mut removed_in = None;
                if let Some(attr) = attr {
                    if let Some(property) = attr.property(EXPERIMENTAL)
                        && let Some(value) = property.value.literal_bool()
                    {
                        experimental = value;
                    }
                    if let Some(property) = attr.property(ADDED_IN) {
                        if let Some(s) = property.value.literal_str()
                            && let Some(version) = VersionConstraint::parse(s)
                        {
                            added_in = Some(version);
                        } else {
                            ParseContext::err(CompilationIssue::fatal(
                                SourceRange::from(&property.value),
                                format!(
                                    "Invalid value for `{ADDED_IN}`; expected a dotted integer version string, e.g., \"3.0\"",
                                ),
                            ));
                        }
                        if !labeled {
                            ParseContext::err(CompilationIssue::fatal(
                                SourceRange::from(&attr),
                                format!(
                                    "`{ADDED_IN}` cannot be used on the unlabeled parameter; only labeled parameters can be added in a later version"
                                ),
                            ));
                        } else if default_value.is_none() {
                            // A caller on an older version cannot pass the
                            // parameter, so the function body must be able to
                            // run with its default value.
                            ParseContext::err(CompilationIssue::fatal(
                                SourceRange::from(&identifier),
                                format!(
                                    "A parameter with `{ADDED_IN}` must be optional; add `?` after `{}`",
                                    identifier.name
                                ),
                            ));
                        }
                    }
                    if let Some(property) = attr.property(DEPRECATED)
                        && let Some(value) = property.value.literal_bool()
                    {
                        deprecated = value;
                    }
                    if let Some(property) = attr.property(DEPRECATED_SINCE) {
                        if let Some(s) = property.value.literal_str()
                            && let Some(version) = VersionConstraint::parse(s)
                        {
                            deprecated_since = Some(version);
                        } else {
                            ParseContext::err(CompilationIssue::fatal(
                                SourceRange::from(&property.value),
                                format!(
                                    "Invalid value for `{DEPRECATED_SINCE}`; expected a dotted integer version string, e.g., \"2.0\"",
                                ),
                            ));
                        }
                    }
                    if deprecated && deprecated_since.is_some() {
                        ParseContext::err(CompilationIssue::fatal(
                            SourceRange::from(&attr),
                            format!("A parameter cannot set both `{DEPRECATED}` and `{DEPRECATED_SINCE}`; only one may be specified"),
                        ));
                    }
                    if let Some(property) = attr.property(REMOVED_IN) {
                        if let Some(s) = property.value.literal_str()
                            && let Some(version) = VersionConstraint::parse(s)
                        {
                            removed_in = Some(version);
                        } else {
                            ParseContext::err(CompilationIssue::fatal(
                                SourceRange::from(&property.value),
                                format!(
                                    "Invalid value for `{REMOVED_IN}`; expected a dotted integer version string, e.g., \"3.0\"",
                                ),
                            ));
                        }
                        if !labeled {
                            ParseContext::err(CompilationIssue::fatal(
                                SourceRange::from(&attr),
                                format!(
                                    "`{REMOVED_IN}` cannot be used on the unlabeled parameter; only labeled parameters can be removed"
                                ),
                            ));
                        } else if default_value.is_none() {
                            // A caller on the removed version cannot pass the
                            // parameter, so the function body must be able to
                            // run with its default value.
                            ParseContext::err(CompilationIssue::fatal(
                                SourceRange::from(&identifier),
                                format!(
                                    "A parameter with `{REMOVED_IN}` must be optional; add `?` after `{}`",
                                    identifier.name
                                ),
                            ));
                        }
                    }
                    // A parameter cannot be deprecated before it exists, nor
                    // removed in the version that added it. These are mistakes
                    // in the declaration's metadata that do not prevent the
                    // program from running, so they are not fatal.
                    if let Some(added) = &added_in {
                        if let Some(since) = &deprecated_since
                            && since.is_before(added)
                            && let Some(property) = attr.property(DEPRECATED_SINCE)
                        {
                            ParseContext::err(CompilationIssue::err(
                                SourceRange::from(&property.value),
                                format!(
                                    "`{DEPRECATED_SINCE}` (KCL {since}) must not be earlier than `{ADDED_IN}` (KCL {added})"
                                ),
                            ));
                        }
                        if let Some(removed) = &removed_in
                            && !added.is_before(removed)
                            && let Some(property) = attr.property(REMOVED_IN)
                        {
                            ParseContext::err(CompilationIssue::err(
                                SourceRange::from(&property.value),
                                format!("`{REMOVED_IN}` (KCL {removed}) must be later than `{ADDED_IN}` (KCL {added})"),
                            ));
                        }
                    }
                    identifier.outer_attrs.push(attr);
                }

                Ok(Parameter {
                    experimental,
                    added_in,
                    deprecated,
                    deprecated_since,
                    removed_in,
                    identifier,
                    param_type: type_,
                    default_value,
                    labeled,
                    digest: None,
                })
            },
        )
        .collect::<Result<_, _>>()
        .map_err(|e: CompilationIssue| ErrMode::Backtrack(ContextError::from(e)))?;

    // Make sure the only unlabeled parameter is the first one.
    if let Some(param) = params.iter().skip(1).find(|param| !param.labeled) {
        let source_range = SourceRange::from(param);
        return Err(ErrMode::Cut(ContextError::from(CompilationIssue::fatal(
            source_range,
            "Only the first parameter can be declared unlabeled",
        ))));
    }

    // Make sure optional parameters are last.
    if let Err(e) = optional_after_required(&params) {
        return Err(ErrMode::Cut(ContextError::from(e)));
    }
    Ok(params)
}

fn optional_after_required(params: &[Parameter]) -> Result<(), CompilationIssue> {
    let mut found_optional = false;
    for p in params {
        if p.optional() {
            found_optional = true;
        }
        if !p.optional() && found_optional {
            let e = CompilationIssue::fatal(
                (&p.identifier).into(),
                "mandatory parameters must be declared before optional parameters",
            );
            return Err(e);
        }
    }
    Ok(())
}

fn is_safe_sketch_block_binding_name(name: &str) -> bool {
    !ParseContext::is_in_sketch_block() || !SKETCH_BLOCK_RESERVED_WORDS.contains(name) && !name.starts_with("__")
}

fn is_safe_binding_name_anywhere(name: &str) -> bool {
    !name.starts_with("__kcl")
}

fn is_safe_binding_name(name: &str) -> bool {
    is_safe_binding_name_anywhere(name) && is_safe_sketch_block_binding_name(name)
}

/// Introduce a new name, which binds some value.
fn binding_name(i: &mut TokenSlice) -> ModalResult<Node<Identifier>> {
    let ident = identifier
        .context(expected("an identifier, which will be the name of some value"))
        .parse_next(i)?;

    if !is_safe_binding_name(&ident.name) {
        ParseContext::err(CompilationIssue::err(
            SourceRange::new(ident.start, ident.end, ident.module_id),
            format!("`{}` is a reserved name and cannot be defined.", ident.name),
        ));
    }

    Ok(ident)
}

fn labelled_fn_call(i: &mut TokenSlice) -> ModalResult<Expr> {
    let expr = fn_call_or_sketch_block.parse_next(i)?;

    let label = opt(label).parse_next(i)?;
    match label {
        Some(label) => Ok(Expr::LabelledExpression(BoxNode::new(LabelledExpression::new(
            expr, label,
        )))),
        None => Ok(expr),
    }
}

fn is_sketch_block_arg_shorthand(arg: &Expr) -> bool {
    let Expr::Name(name) = arg else {
        return false;
    };
    if name.abs_path || !name.path.is_empty() {
        return false;
    }
    if name.name.name != crate::execution::SKETCH_BLOCK_PARAM_ON {
        return false;
    }
    true
}

fn fn_call_or_sketch_block(i: &mut TokenSlice) -> ModalResult<Expr> {
    let mut fn_call = fn_call_kw.parse_next(i)?;
    let kind = if ParseContext::generalized_blocks() {
        CodeKind::Block
    } else if fn_call.has_sketch_callee() {
        CodeKind::Sketch
    } else {
        return Ok(Expr::CallExpressionKw(BoxNode::new(fn_call)));
    };
    let after_call = i.checkpoint();
    ignore_whitespace(i);
    let before_block = if kind == CodeKind::Block {
        opt(comments).parse_next(i)?
    } else {
        None
    };
    if let Ok(brace) = peek(open_brace).parse_next(i)
        && (kind == CodeKind::Sketch || ParseContext::can_attach_block(brace.as_source_range()))
    {
        let (_, mut body, close) = ParseContext::with_code_kind(kind, || parse_block(i)).map_err(|e| e.cut())?;
        if let Some(comments) = before_block {
            body.comment_start = comments.start;
            body.pre_comments = comments.inner;
        }
        if kind == CodeKind::Sketch
            && let Some(unlabeled) = fn_call.unlabeled.take()
        {
            if is_sketch_block_arg_shorthand(&unlabeled) {
                fn_call.arguments.insert(
                    0,
                    LabeledArg {
                        label: None,
                        arg: unlabeled,
                    },
                );
                // The shorthand argument now occupies the first slot of the
                // argument sequence, so shift the non-code nodes (e.g.
                // comments) to keep them positioned after it.
                let non_code_meta = &mut fn_call.non_code_meta;
                non_code_meta.non_code_nodes = std::mem::take(&mut non_code_meta.non_code_nodes)
                    .into_iter()
                    .map(|(index, nodes)| (index + 1, nodes))
                    .collect();
            } else {
                // Drop the corresponding written value from the recovered call too.
                if let Some(ranges) = &mut fn_call.argument_ranges {
                    ranges.drain(..1);
                }
                ParseContext::err(CompilationIssue::err(
                    unlabeled.into(),
                    "Sketch blocks cannot have an unlabeled argument. Use a labeled argument instead, like `on = XY`.",
                ));
            }
        }
        fn_call.end = close.end;
        fn_call.block = Some(BoxNode::new(body));
    } else {
        i.reset(&after_call);
    }
    Ok(Expr::CallExpressionKw(BoxNode::new(fn_call)))
}

fn fn_call_kw(i: &mut TokenSlice) -> ModalResult<Node<CallExpressionKw>> {
    let fn_name = name(i)?;
    opt(whitespace).parse_next(i)?;
    let _ = open_paren.parse_next(i)?;
    ignore_whitespace(i);

    // Special case: no args or one arg (unlabeled)
    let checkpoint = i.checkpoint();
    let (mut initial_unlabeled_arg, initial_range) = opt(argument_value).parse_next(i)?.unzip();
    let mut argument_ranges = initial_range.flatten().map(|range| vec![Some(range)]);

    // A label would parse as an expression, but if there's an `=` following then it is more likely
    // to be a labelled arg.
    if peek((opt(whitespace), equals)).parse_next(i).is_ok() {
        i.reset(&checkpoint);
        initial_unlabeled_arg = None;
        argument_ranges = None;
    } else {
        let early_close = peek((opt(whitespace), close_paren)).parse_next(i);
        if early_close.is_ok() {
            ignore_whitespace(i);
            let end = close_paren.parse_next(i)?.end;
            let start = fn_name.start;
            let module_id = fn_name.module_id;
            let result = Node::new(
                CallExpressionKw {
                    callee: fn_name,
                    unlabeled: initial_unlabeled_arg,
                    argument_ranges,
                    arguments: Default::default(),
                    digest: None,
                    non_code_meta: Default::default(),
                    block: None,
                },
                start,
                end,
                module_id,
            );
            return Ok(result);
        }
    }

    if initial_unlabeled_arg.is_some() {
        // The comma following the unlabelled arg. If there are no more arguments, then we should
        // hit the above path, so the comma is not optional.
        labeled_arg_separator.parse_next(i)?;
    }

    #[derive(Debug)]
    #[allow(clippy::large_enum_variant)]
    enum ArgPlace {
        NonCode(Node<NonCodeNode>),
        LabeledArg(((LabeledArg, Option<SourceRange>), Option<SourceRange>)),
        UnlabeledArg((Expr, Option<SourceRange>)),
        Keyword(Token),
    }
    let args: Vec<_> = repeat(
        0..,
        alt((
            terminated(non_code_node.map(ArgPlace::NonCode), whitespace),
            terminated(any_keyword.map(ArgPlace::Keyword), whitespace),
            (labeled_argument, labeled_arg_separator).map(ArgPlace::LabeledArg),
            argument_value.map(ArgPlace::UnlabeledArg),
        )),
    )
    .parse_next(i)?;
    let mut record_range = |index: usize, range: Option<SourceRange>| {
        if let Some(range) = range {
            let position = usize::from(initial_unlabeled_arg.is_some()) + index;
            let ranges = argument_ranges.get_or_insert_with(Vec::new);
            ranges.resize(position, None);
            ranges.push(Some(range));
        }
    };
    let (args, non_code_nodes): (Vec<_>, BTreeMap<usize, _>) = args.into_iter().enumerate().try_fold(
        (Vec::new(), BTreeMap::new()),
        |(mut args, mut non_code_nodes), (index, e)| {
            match e {
                ArgPlace::NonCode(x) => {
                    non_code_nodes.insert(index, vec![x]);
                }
                ArgPlace::LabeledArg(((x, range), bad_token_source_range)) => {
                    if let Some(bad_token_source_range) = bad_token_source_range {
                        return Err(ErrMode::Cut(
                            CompilationIssue::fatal(
                                bad_token_source_range,
                                "Missing comma between arguments, try adding a comma in",
                            )
                            .into(),
                        ));
                    }
                    record_range(args.len(), range);
                    args.push(x);
                }
                ArgPlace::Keyword(kw) => {
                    return Err(ErrMode::Cut(
                        CompilationIssue::fatal(
                            SourceRange::from(kw.clone()),
                            format!(
                                "`{}` is not the name of an argument (it's a reserved keyword)",
                                kw.value
                            ),
                        )
                        .into(),
                    ));
                }
                ArgPlace::UnlabeledArg((arg, range)) => {
                    let followed_by_equals = peek((opt(whitespace), equals)).parse_next(i).is_ok();
                    if followed_by_equals {
                        return Err(ErrMode::Cut(
                            CompilationIssue::fatal(
                                SourceRange::from(arg),
                                "This argument has a label, but no value. Put some value after the equals sign",
                            )
                            .into(),
                        ));
                    } else {
                        record_range(args.len(), range);
                        args.push(LabeledArg { label: None, arg });
                    }
                }
            }
            Ok((args, non_code_nodes))
        },
    )?;
    ignore_whitespace(i);
    opt(comma_sep).parse_next(i)?;
    let end = match close_paren.parse_next(i) {
        Ok(tok) => tok.end,
        Err(e) => {
            if let Some(tok) = i.next_token() {
                return Err(ErrMode::Cut(
                    CompilationIssue::fatal(
                        SourceRange::from(&tok),
                        format!("There was an unexpected `{}`. Try removing it.", tok.value),
                    )
                    .into(),
                ));
            } else {
                return Err(e);
            }
        }
    };

    // Validate there aren't any duplicate labels.
    let mut counted_labels = IndexMap::with_capacity(args.len());
    for arg in &args {
        if let Some(l) = &arg.label {
            *counted_labels.entry(&l.inner.name).or_insert(0) += 1;
        }
    }
    if let Some((duplicated, n)) = counted_labels.iter().find(|(_label, n)| n > &&1) {
        let msg = format!(
            "You've used the parameter labelled '{duplicated}' {n} times in a single function call. You can only set each parameter once! Remove all but one use."
        );
        ParseContext::err(CompilationIssue::err(
            SourceRange::new(fn_name.start, end, fn_name.module_id),
            msg,
        ));
    }
    let non_code_meta = NonCodeMeta {
        non_code_nodes,
        ..Default::default()
    };
    let start = fn_name.start;
    let module_id = fn_name.module_id;
    let result = Node::new(
        CallExpressionKw {
            callee: fn_name,
            unlabeled: initial_unlabeled_arg,
            argument_ranges,
            arguments: args,
            digest: None,
            non_code_meta,
            block: None,
        },
        start,
        end,
        module_id,
    );

    let callee_str = result.callee.name.name.to_string();
    if let Some(suggestion) = super::deprecation(&callee_str, DeprecationKind::Function) {
        ParseContext::warn(
            CompilationIssue::err(
                result.as_source_range(),
                format!("Calling `{callee_str}` is deprecated, prefer using `{suggestion}`."),
            )
            .with_suggestion(
                format!("Replace `{callee_str}` with `{suggestion}`"),
                suggestion,
                None,
                Tag::Deprecated,
            ),
        );
    }

    Ok(result)
}

#[cfg(test)]
mod tests {
    use std::panic;

    use itertools::Itertools;
    use pretty_assertions::assert_eq;

    use super::*;
    use crate::ModuleId;
    use crate::NodePath;
    use crate::NodePathStep;
    use crate::parsing::ast::types::BodyItem;
    use crate::parsing::ast::types::Expr;
    use crate::parsing::ast::types::VariableKind;

    fn in_ctx<R, F: FnOnce() -> R>(f: F) -> R {
        ParseContext::init();
        let result = f();
        ParseContext::take();
        result
    }

    fn in_sketch_ctx<R, F: FnOnce() -> R>(f: F) -> R {
        ParseContext::init();
        let result = ParseContext::with_code_kind(CodeKind::Sketch, f);
        ParseContext::take();
        result
    }

    fn assert_reserved(word: &str) {
        let alternative = format!("{word}Value");
        let expected_message = format!(
            "`{word}` is a reserved keyword and cannot be used as a variable name. Use a different name, such as `{alternative}`."
        );

        for code in [format!("{word} = 0"), format!("sketch() {{\n  {word} = 0\n}}")] {
            let expected_start = code.find(word).unwrap();
            let expected_end = expected_start + word.len();
            let result = crate::parsing::top_level_parse(&code);
            let errors: Vec<_> = result.unwrap_errs().collect();

            assert_eq!(errors.len(), 1, "Unexpected errors for `{code}`: {errors:#?}");
            assert_eq!(errors[0].message, expected_message, "Incorrect error for `{code}`");
            assert_eq!(
                errors[0].source_range,
                SourceRange::new(expected_start, expected_end, ModuleId::default()),
                "Incorrect error range for `{code}`",
            );

            let corrected = format!("{}{}{}", &code[..expected_start], alternative, &code[expected_end..]);
            assert!(
                crate::parsing::top_level_parse(&corrected).is_ok(),
                "Suggested alternative should parse: `{corrected}`",
            );
        }
    }

    #[test]
    fn test_if_is_in_comment_again() {
        let code = r#"x = 4
e
// hewwo"#;
        let ast = crate::parsing::top_level_parse(code).unwrap();
        // First line is chars 0 to 5 (inclusive).
        // Second line (an empty line) is 'e' and then a newline.
        assert_eq!(code.chars().nth(6), Some('e'));
        assert!(!ast.in_comment(6));
        assert_eq!(code.chars().nth(7), Some('\n'));
        assert!(!ast.in_comment(7));
        // The whole line should be a comment.
        assert_eq!(code.chars().nth(8), Some('/'));
        assert!(ast.in_comment(8));
    }

    // Simulation tests require an error-free parse before execution. Test
    // rejected syntax here.
    #[test]
    fn reserved_sketch_block_words() {
        for version in ["1.0", "2.0", "3.0"] {
            let header = format!("@settings(kclVersion = \"{version}\")\n");
            for word in SKETCH_BLOCK_RESERVED_WORDS.iter().sorted() {
                let code = format!("{header}sketch(on = XY) {{\n  {word} = 5\n}}\n");
                let result = crate::Program::parse_no_errs(&code);
                assert!(result.is_err(), "reserved `{word}` under {version:?}: {result:?}");
            }
        }
    }

    #[test]
    fn double_underscore_prefix_in_sketch_block() {
        for version in ["1.0", "2.0", "3.0"] {
            let header = format!("@settings(kclVersion = \"{version}\")\n");
            let code = format!("{header}sketch(on = XY) {{\n  __foo = 5\n}}\n");
            let result = crate::Program::parse_no_errs(&code);
            assert!(
                result.is_err(),
                "double underscore binding under {version:?}: {result:?}"
            );
        }
    }

    // In KCL 3 and earlier, only the bare name `sketch` selects sketch syntax,
    // even if a variable or function shadows it. Keep this rule when
    // generalizing blocks.
    #[test]
    fn historical_sketch_call_recognition() {
        for version in ["1.0", "2.0", "3.0"] {
            let header = format!("@settings(kclVersion = \"{version}\", experimentalFeatures = allow)\n");
            let separated = format!("{header}s = sketch(on = XY)\n// Comment\n{{ v = 1 }}");
            let program = crate::Program::parse_no_errs(&separated).unwrap();
            let [_, BodyItem::ExpressionStatement(stmt)] = program.ast.body.as_slice() else {
                panic!("expected a separate statement after the sketch call under KCL {version}");
            };
            assert!(matches!(stmt.expression, Expr::ObjectExpression(_)));

            for code in [
                "sketch(on = XY) {}",
                "on = XY\nsketch(on) {}",
                "sketch = 123\ns = sketch(on = XY) {}",
                "fn sketch() { return 123 }\ns = sketch(on = XY) {}",
            ] {
                crate::Program::parse_no_errs(&format!("{header}{code}\n"))
                    .unwrap_or_else(|e| panic!("literal sketch call under {version:?}: {code}: {e:?}"));
            }
            for code in [
                "std::sketch::sketch(on = XY) {}",
                "::sketch(on = XY) {}",
                "draw(on = XY) {}",
                "1 + sketch(on = XY) {}",
                "sketch(on = XY, on = XZ) {}",
                "sketch(on = XY) { value = var foo }",
            ] {
                let result = crate::Program::parse_no_errs(&format!("{header}{code}\n"));
                assert!(
                    result.is_err(),
                    "invalid sketch call under {version:?}: {code}: {result:?}"
                );
            }
        }
    }

    // The simulation harness requires valid syntax before executing a fixture.
    #[test]
    fn trailing_block_expression_positions() {
        let header = "@settings(kclVersion = \"4.0-preview\")\n";
        for invalid in [
            "x = if f() {} { 1 } else { 2 }",
            "x = if check(f() {}) { 1 } else { 2 }",
            "x = if check(f() /* comment */ {}) { 1 } else { 2 }",
            "x = if check(a = 1, f() {}) { 1 } else { 2 }",
            "x = if check(a = 1, b = f() {}) { 1 } else { 2 }",
            "x = if true { 1 } else if values[f() {}] { 2 } else { 3 }",
            "x = if 1 + f() {} > 0 { 1 } else { 2 }",
            "if (if check(f() {}) { true } else { false }) { 1 } else { 0 }",
            "if (if true { 1 } else if check(f() {}) { 2 } else { 3 }) { 1 } else { 0 }",
            "if check(if true { f() {} } else { false }, b = g() {}) { 1 } else { 0 }",
        ] {
            assert!(
                crate::Program::parse_no_errs(&format!("{header}{invalid}")).is_err(),
                "{invalid}"
            );
        }
        for valid in [
            "x = if f(code = value) { 1 } else { 2 }",
            "x = if check(f(), {}) { 1 } else { 2 }",
            "x = if check(if f() { 1 } else { 2 }) { 3 } else { 4 }",
            "if (if true { f() { x = 1 } } else { false }) { 1 } else { 0 }",
            "if false { 0 } else if (if a() { false } else if b() { f() {} } else { g() {} }) { 1 } else { 2 }",
            "x = f() {} + f() {}",
            "x = 1 + sketch(on = XY) {}",
        ] {
            crate::Program::parse_no_errs(&format!("{header}{valid}")).unwrap();
        }
        crate::Program::parse_no_errs(&format!("x = f() {{}} + 1\n{header}")).unwrap();
        crate::Program::parse_no_errs(&format!("{header}x = f() {{}}\n@settings(kclVersion = 3.0)")).unwrap_err();
    }

    #[test]
    fn reserved_words() {
        // The default parser uses KCL 1.0, where `use` remains an identifier.
        // Sort the other reserved words for deterministic assertion order.
        for word in crate::parsing::token::RESERVED_WORDS
            .iter()
            .filter(|word| **word != "use")
            .sorted()
        {
            assert_reserved(word);
        }
    }

    #[test]
    fn parse_names() {
        for (test, expected_len) in [("someVar", 0), ("::foo", 0), ("foo::bar::baz", 2)] {
            let tokens = crate::parsing::token::lex(test, ModuleId::default()).unwrap();
            match in_ctx(|| name.parse(tokens.as_slice())) {
                Ok(n) => assert_eq!(n.path.len(), expected_len, "Could not parse name from `{test}`: {n:?}"),
                Err(e) => panic!("Could not parse name from `{test}`: {e:?}"),
            }
        }
    }

    #[test]
    fn weird_program_unclosed_paren() {
        let tokens = crate::parsing::token::lex("fn firstPrime(", ModuleId::default()).unwrap();
        let tokens = tokens.as_slice();
        let last = tokens.last().unwrap().as_source_range();
        let err: CompilationIssue = error_from_winnow_error(in_ctx(|| program.parse(tokens)).unwrap_err());
        assert_eq!(err.source_range, last);
        // TODO: Better comment. This should explain the compiler expected ) because the user had started declaring the function's parameters.
        // Part of https://github.com/KittyCAD/modeling-app/issues/784
        assert_eq!(err.message, "Unexpected end of file. The compiler expected )");
    }

    #[test]
    fn kw_call_as_operand() {
        let tokens = crate::parsing::token::lex("f(x = 1)", ModuleId::default()).unwrap();
        let tokens = tokens.as_slice();
        in_ctx(|| operand.parse(tokens)).unwrap();
    }

    #[test]
    fn parse_binary_operator_on_array() {
        let tokens = crate::parsing::token::lex("[0] + 1", ModuleId::default()).unwrap();
        let tokens = tokens.as_slice();
        in_ctx(|| binary_expression.parse(tokens)).unwrap();
    }

    #[test]
    fn expression_in_array_index() {
        let tokens = crate::parsing::token::lex("arr[x + 1]", ModuleId::default()).unwrap();
        let tokens = tokens.as_slice();
        let Expr::MemberExpression(expr) = in_ctx(|| expression.parse(tokens)).unwrap() else {
            panic!();
        };
        let Expr::BinaryExpression(be) = expr.into_node().inner.property else {
            panic!();
        };
        assert_eq!(be.inner.operator, BinaryOperator::Add);
    }

    #[test]
    fn parse_binary_operator_on_object() {
        let tokens = crate::parsing::token::lex("{ a = 1 } + 2", ModuleId::default()).unwrap();
        let tokens = tokens.as_slice();
        in_ctx(|| binary_expression.parse(tokens)).unwrap();
    }

    #[test]
    fn grouped_argument_program_json_round_trip() {
        let (program, _) = crate::Program::parse("pillar = post(height = 20mm / (1 + 1))").unwrap();
        let program = program.unwrap();
        // Match Studio's JSON.parse and JSON.stringify round trip through JS objects.
        let json = serde_json::to_value(&program).unwrap().to_string();
        assert!(json.contains("argumentRanges"));
        let decoded: crate::Program = serde_json::from_str(&json).unwrap();
        assert_eq!(serde_json::to_value(decoded).unwrap().to_string(), json);
    }

    #[test]
    fn complete_argument_ranges() {
        let module = ModuleId::from_usize(7);
        for (src, index, value) in [
            ("f(((10mm)))", 0, "((10mm))"),
            ("f((8 + 2) / 2, y = 3)", 0, "(8 + 2) / 2"),
            ("f(x = 20mm / (1 + 1))", 0, "20mm / (1 + 1)"),
            ("f(x = ((8 + 2) / (1 + 1)))", 0, "((8 + 2) / (1 + 1))"),
            ("f(height, width, x = -(2mm + 1mm))", 2, "-(2mm + 1mm)"),
            ("f(x = bar(y = (1 + 2)))", 0, "bar(y = (1 + 2))"),
            (
                r#"f("é (1)", x = 20mm / (1 + 1 /* ) */),)"#,
                1,
                "20mm / (1 + 1 /* ) */)",
            ),
            (
                "f(height, // keep (\n x = 20mm / (1 + 1 // )\n), y = 3)",
                1,
                "20mm / (1 + 1 // )\n)",
            ),
            ("f(height, width)", 1, "width"),
        ] {
            let tokens = crate::parsing::token::lex(src, module).unwrap();
            let call = in_ctx(|| fn_call_kw.parse(tokens.as_slice())).unwrap();
            let arg = call
                .unlabeled
                .iter()
                .chain(call.arguments.iter().map(|a| &a.arg))
                .nth(index)
                .unwrap();
            let span = call
                .argument_ranges
                .as_ref()
                .and_then(|ranges| ranges.get(index))
                .copied()
                .flatten()
                .unwrap_or_else(|| SourceRange::from(arg));
            assert_eq!(span.module_id(), module);
            assert_eq!(&src[span.start()..span.end()], value);
            let replaced = src.replacen(value, "30mm", 1);
            let mut edited = src.to_owned();
            edited.replace_range(span.start()..span.end(), "30mm");
            assert_eq!(edited, replaced);
            let edited = crate::parsing::token::lex(&edited, module).unwrap();
            in_ctx(|| fn_call_kw.parse(edited.as_slice())).unwrap();
        }
    }

    #[test]
    fn parse_call_array_operator() {
        let tokens = crate::parsing::token::lex("f([0] + 1)", ModuleId::default()).unwrap();
        let tokens = tokens.as_slice();
        in_ctx(|| fn_call_kw.parse(tokens)).unwrap();
    }

    #[test]
    fn parse_sketch_block_no_args() {
        let tokens = crate::parsing::token::lex("sketch() {}", ModuleId::default()).unwrap();
        let tokens = tokens.as_slice();
        let actual = in_ctx(|| fn_call_or_sketch_block.parse(tokens)).unwrap();
        assert!(matches!(actual, Expr::CallExpressionKw(call) if call.sketch_block().is_some()));
    }

    #[test]
    fn parse_sketch_block_kw_args() {
        let tokens = crate::parsing::token::lex("sketch(on = XY) {}", ModuleId::default()).unwrap();
        let tokens = tokens.as_slice();
        let actual = in_ctx(|| fn_call_or_sketch_block.parse(tokens)).unwrap();
        assert!(matches!(actual, Expr::CallExpressionKw(call) if call.sketch_block().is_some()));
    }

    #[test]
    fn parse_sketch_block_arg_shorthand() {
        let tokens = crate::parsing::token::lex("sketch(on) {}", ModuleId::default()).unwrap();
        let tokens = tokens.as_slice();
        let actual = in_ctx(|| fn_call_or_sketch_block.parse(tokens)).unwrap();
        let Expr::CallExpressionKw(sketch_block) = actual else {
            panic!("not a sketch block")
        };
        assert_eq!(sketch_block.arguments.len(), 1);
        let arg = &sketch_block.arguments[0];
        assert!(arg.label.is_none());
        assert_eq!(arg.arg.ident_name(), Some("on"));
    }

    #[test]
    fn parse_sketch_var_with_initial_value() {
        let tokens = crate::parsing::token::lex("var 1.5", ModuleId::default()).unwrap();
        let tokens = tokens.as_slice();
        let actual = in_sketch_ctx(|| sketch_var.parse(tokens)).unwrap();
        let initial = actual.inner.initial.unwrap();
        assert_eq!(initial.value, 1.5);
        assert_eq!(initial.suffix, NumericSuffix::None);

        let tokens = crate::parsing::token::lex("var -1.5", ModuleId::default()).unwrap();
        let tokens = tokens.as_slice();
        let actual = in_sketch_ctx(|| sketch_var.parse(tokens)).unwrap();
        let initial = actual.inner.initial.unwrap();
        assert_eq!(initial.value, -1.5);
        assert_eq!(initial.suffix, NumericSuffix::None);

        let tokens = crate::parsing::token::lex("var 1.5ft", ModuleId::default()).unwrap();
        let tokens = tokens.as_slice();
        let actual = in_sketch_ctx(|| sketch_var.parse(tokens)).unwrap();
        let initial = actual.inner.initial.unwrap();
        assert_eq!(initial.value, 1.5);
        assert_eq!(initial.suffix, NumericSuffix::Ft);
    }

    #[test]
    fn parse_sketch_var_without_initial_value() {
        let tokens = crate::parsing::token::lex("var", ModuleId::default()).unwrap();
        let tokens = tokens.as_slice();
        let actual = in_sketch_ctx(|| sketch_var.parse(tokens)).unwrap();
        assert_eq!(actual.inner.initial, None);
    }

    #[test]
    fn parse_sketch_var_outside_sketch_block_is_experimental() {
        let tokens = crate::parsing::token::lex("var 0", ModuleId::default()).unwrap();
        let tokens = tokens.as_slice();
        ParseContext::init();
        sketch_var.parse(tokens).unwrap();
        let ctxt = ParseContext::take();
        let error = ctxt.errors.first().unwrap();
        assert!(
            error.message.contains("sketch var is experimental"),
            "Actual: {}",
            error.message
        );
        assert_eq!(error.severity, Severity::Error);
    }

    #[test]
    fn parse_sketch_var_without_initial_value_is_experimental() {
        let tokens = crate::parsing::token::lex(
            "sketch(on = XY) {
  x = var
}
",
            ModuleId::default(),
        )
        .unwrap();
        let tokens = tokens.as_slice();
        let result = run_parser(tokens);
        let errors = result.unwrap_errs().collect::<Vec<_>>();
        let Some(error) = errors.iter().find(|error| {
            error
                .message
                .contains("sketch var without initial value is experimental")
        }) else {
            panic!("Expected error not found; Actual errors: {errors:#?}",)
        };
        assert_eq!(error.severity, Severity::Error);
    }

    #[test]
    fn parse_sketch_block_sketch_var() {
        let tokens = crate::parsing::token::lex(
            "sketch() {
  x = var 1.5
}",
            ModuleId::default(),
        )
        .unwrap();
        let tokens = tokens.as_slice();
        let actual = in_ctx(|| fn_call_or_sketch_block.parse(tokens)).unwrap();
        let Expr::CallExpressionKw(sketch_block) = actual else {
            panic!("not a sketch block")
        };
        let item = sketch_block.block.as_ref().unwrap().items.first().unwrap();
        let BodyItem::VariableDeclaration(var_dec) = item else {
            panic!("not a variable declaration")
        };
        let Expr::SketchVar(sketch_var) = &var_dec.inner.declaration.init else {
            panic!("not a sketch var")
        };
        assert_eq!(sketch_var.inner.initial.as_ref().unwrap().value, 1.5);
    }

    #[test]
    fn weird_program_just_a_pipe() {
        let tokens = crate::parsing::token::lex("|", ModuleId::default()).unwrap();
        let err: CompilationIssue = error_from_winnow_error(in_ctx(|| program.parse(tokens.as_slice())).unwrap_err());
        assert_eq!(err.source_range, SourceRange::new(0, 1, ModuleId::default()));
        assert_eq!(err.message, "Unexpected token: |");
    }

    #[test]
    fn parse_binary_expressions() {
        for (i, test_program) in ["1 + 2 + 3"].into_iter().enumerate() {
            let tokens = crate::parsing::token::lex(test_program, ModuleId::default()).unwrap();
            let _actual = match in_ctx(|| binary_expression.parse_next(&mut tokens.as_slice())) {
                Ok(x) => x,
                Err(e) => panic!("Failed test {i}, could not parse binary expressions from \"{test_program}\": {e:?}"),
            };
        }
    }

    #[test]
    fn test_vardec_no_keyword() {
        let tokens = crate::parsing::token::lex("x = 4", ModuleId::default()).unwrap();
        let vardec = in_ctx(|| declaration(&mut tokens.as_slice())).unwrap();
        assert_eq!(vardec.inner.kind, VariableKind::Const);
        let vardec = &vardec.declaration;
        assert_eq!(vardec.id.name, "x");
        let Expr::Literal(init_val) = &vardec.init else {
            panic!("weird init value")
        };
        assert_eq!(init_val.raw, "4");
    }

    #[test]
    fn test_negative_operands() {
        let tokens = crate::parsing::token::lex("-leg2", ModuleId::default()).unwrap();
        let _s = in_ctx(|| operand.parse_next(&mut tokens.as_slice())).unwrap();
    }

    #[test]
    fn test_comments_in_function1() {
        let test_program = r#"() {
            // comment 0
            a = 1
            // comment 1
            b = 2
            /// comment 2
            return 1
        }"#;
        let tokens = crate::parsing::token::lex(test_program, ModuleId::default()).unwrap();
        let expr = in_ctx(|| function_decl.parse_next(&mut tokens.as_slice())).unwrap();
        assert_eq!(expr.params, vec![]);
        let comment_start = expr.body.body[0].get_comments();
        let comment0 = expr.body.body[1].get_comments();
        let comment1 = expr.body.body[2].get_comments();
        assert_eq!(comment_start, vec!["// comment 0".to_owned()]);
        assert_eq!(comment0, vec!["// comment 1".to_owned()]);
        assert_eq!(comment1, vec!["/// comment 2".to_owned()]);
    }

    #[test]
    fn test_comments_in_function2() {
        let test_program = r#"() {
  yo = { a = { b = { c = '123' } } } /* block
comment */
}"#;
        let tokens = crate::parsing::token::lex(test_program, ModuleId::default()).unwrap();
        let expr = in_ctx(|| function_decl.parse_next(&mut tokens.as_slice())).unwrap();
        let comment0 = &expr.body.non_code_meta.non_code_nodes.get(&0).unwrap()[0];
        assert_eq!(comment0.value(), "block\ncomment");
    }

    #[test]
    fn test_comment_at_start_of_program() {
        let test_program = r#"
/* comment at start */

mySk1 = startSketchOn(XY)
  |> startProfile(at = [0, 0])"#;
        let tokens = crate::parsing::token::lex(test_program, ModuleId::default()).unwrap();
        let program = in_ctx(|| program.parse(tokens.as_slice())).unwrap();
        let mut starting_comments = program.inner.non_code_meta.start_nodes;
        assert_eq!(starting_comments.len(), 2);
        let start0 = starting_comments.remove(0);
        let start1 = starting_comments.remove(0);
        assert_eq!(
            start0.value,
            NonCodeValue::BlockComment {
                value: "comment at start".to_owned(),
                style: CommentStyle::Block
            }
        );
        assert_eq!(start1.value, NonCodeValue::NewLine);
    }

    #[test]
    fn test_comment_in_pipe() {
        let tokens = crate::parsing::token::lex(r#"x = y() |> /*hi*/ z(%)"#, ModuleId::default()).unwrap();
        let mut body = in_ctx(|| program.parse(tokens.as_slice())).unwrap().inner.body;
        let BodyItem::VariableDeclaration(item) = body.remove(0) else {
            panic!("expected vardec");
        };
        let val = item.into_node().inner.declaration.inner.init;
        let Expr::PipeExpression(pipe) = val else {
            panic!("expected pipe");
        };
        let mut noncode = pipe.into_node().inner.non_code_meta;
        assert_eq!(noncode.non_code_nodes.len(), 1);
        let comment = noncode.non_code_nodes.remove(&0).unwrap().pop().unwrap();
        assert_eq!(
            comment.value,
            NonCodeValue::BlockComment {
                value: "hi".to_owned(),
                style: CommentStyle::Block
            }
        );
    }

    #[test]
    fn test_whitespace_in_function() {
        let test_program = r#"() {
            return sg
            return sg
          }"#;
        let tokens = crate::parsing::token::lex(test_program, ModuleId::default()).unwrap();
        let _expr = in_ctx(|| function_decl.parse_next(&mut tokens.as_slice())).unwrap();
    }

    #[test]
    fn test_empty_lines_in_function() {
        let test_program = "() {

                return 2
            }";
        let module_id = ModuleId::from_usize(1);
        let tokens = crate::parsing::token::lex(test_program, module_id).unwrap();
        let expr = in_ctx(|| function_decl.parse_next(&mut tokens.as_slice())).unwrap();
        assert_eq!(
            expr.body.non_code_meta.start_nodes,
            vec![Node::new(
                NonCodeNode {
                    value: NonCodeValue::NewLine,
                    digest: None
                },
                4,
                22,
                module_id,
            )]
        );
    }

    #[test]
    fn inline_comment_pipe_expression() {
        let test_input = r#"a(XY)
        |> b(%)
        |> c(%) // inline-comment
        |> d(%)"#;

        let tokens = crate::parsing::token::lex(test_input, ModuleId::default()).unwrap();
        let (body, non_code_meta) = match in_ctx(|| expression.parse_next(&mut tokens.as_slice())).unwrap() {
            Expr::PipeExpression(e) => {
                let e = e.into_node();
                (e.inner.body, e.inner.non_code_meta)
            }
            _ => panic!(),
        };

        assert_eq!(non_code_meta.non_code_nodes.len(), 1);
        assert_eq!(
            non_code_meta.non_code_nodes.get(&2).unwrap()[0].value,
            NonCodeValue::InlineComment {
                value: "inline-comment".to_owned(),
                style: CommentStyle::Line
            }
        );
        assert_eq!(body.len(), 4);
    }

    #[test]
    fn many_comments() {
        let test_program = r#"// this is a comment
  yo = { a = { b = { c = '123' } } } /* block
  comment */

  key = 'c'
  // this is also a comment
  return things
"#;

        let module_id = ModuleId::default();
        let tokens = crate::parsing::token::lex(test_program, module_id).unwrap();
        let Block {
            items, non_code_meta, ..
        } = in_ctx(|| function_body.parse(tokens.as_slice())).unwrap().inner;
        assert_eq!(items[0].get_comments(), vec!["// this is a comment".to_owned()],);

        assert_eq!(
            Some(&vec![
                Node::new(
                    NonCodeNode {
                        value: NonCodeValue::InlineComment {
                            value: "block\n  comment".to_owned(),
                            style: CommentStyle::Block
                        },
                        digest: None,
                    },
                    58,
                    79,
                    module_id,
                ),
                Node::new(
                    NonCodeNode {
                        value: NonCodeValue::NewLine,
                        digest: None,
                    },
                    79,
                    83,
                    module_id,
                )
            ]),
            non_code_meta.non_code_nodes.get(&0),
        );

        assert_eq!(items[2].get_comments(), vec!["// this is also a comment".to_owned()],);
    }

    #[test]
    fn inline_block_comments() {
        let test_program = r#"yo = 3 /* block
  comment */
  return 1"#;

        let tokens = crate::parsing::token::lex(test_program, ModuleId::default()).unwrap();
        let actual = in_ctx(|| program.parse(tokens.as_slice())).unwrap();
        assert_eq!(actual.non_code_meta.non_code_nodes.len(), 1);
        assert_eq!(
            actual.non_code_meta.non_code_nodes.get(&0).unwrap()[0].value,
            NonCodeValue::InlineComment {
                value: "block\n  comment".to_owned(),
                style: CommentStyle::Block
            }
        );
    }

    #[test]
    fn test_bracketed_binary_expression() {
        let input = "(2 - 3)";
        let tokens = crate::parsing::token::lex(input, ModuleId::default()).unwrap();
        let actual = match in_ctx(|| binary_expr_in_parens.parse(tokens.as_slice())) {
            Ok(x) => x,
            Err(e) => panic!("{e:?}"),
        };
        assert_eq!(actual.operator, BinaryOperator::Sub);
    }

    #[test]
    fn test_arg() {
        for input in [
            "( sigmaAllow * width )",
            "6 / ( sigmaAllow * width )",
            "sqrt(distance * p * FOS * 6 / ( sigmaAllow * width ))",
        ] {
            let tokens = crate::parsing::token::lex(input, ModuleId::default()).unwrap();
            let _actual = match in_ctx(|| expression.parse(tokens.as_slice())) {
                Ok(x) => x,
                Err(e) => panic!("{e:?}"),
            };
        }
    }

    #[test]
    fn test_deeply_nested_parenthesized_expression() {
        let depth = usize::from(MAX_NESTING_DEPTH) + 1;
        let input = format!("{}x{}", "(".repeat(depth), ")".repeat(depth));
        assert_err_contains(&input, MAX_NESTING_DEPTH_MESSAGE);
    }

    #[test]
    fn test_deeply_nested_unary_expression() {
        let depth = usize::from(MAX_NESTING_DEPTH) + 1;
        let input = format!("{}x", "-".repeat(depth));
        assert_err_contains(&input, MAX_NESTING_DEPTH_MESSAGE);
    }

    #[test]
    fn test_deeply_nested_array_expression() {
        let depth = usize::from(MAX_NESTING_DEPTH) + 1;
        let input = format!("{}x{}", "[".repeat(depth), "]".repeat(depth));
        assert_err_contains(&input, MAX_NESTING_DEPTH_MESSAGE);
    }

    #[test]
    fn test_deeply_nested_array_expression_with_multiple_elements() {
        let depth = usize::from(MAX_NESTING_DEPTH) + 1;
        let mut input = "x".to_owned();
        for _ in 0..depth {
            input = format!("[{input}, 0]");
        }
        assert_err_contains(&input, MAX_NESTING_DEPTH_MESSAGE);
    }

    #[test]
    fn test_deeply_nested_array_expression_with_multiple_elements_nested_second() {
        let depth = usize::from(MAX_NESTING_DEPTH) + 1;
        let mut input = "x".to_owned();
        for _ in 0..depth {
            input = format!("[0, {input}]");
        }
        assert_err_contains(&input, MAX_NESTING_DEPTH_MESSAGE);
    }

    #[test]
    fn test_deeply_nested_object_expression() {
        let depth = usize::from(MAX_NESTING_DEPTH) + 1;
        let input = format!("{}x{}", "{a=".repeat(depth), "}".repeat(depth));
        assert_err_contains(&input, MAX_NESTING_DEPTH_MESSAGE);
    }

    #[test]
    fn test_deeply_nested_call_expression() {
        let depth = usize::from(MAX_NESTING_DEPTH) + 1;
        let input = format!("{}x{}", "f(".repeat(depth), ")".repeat(depth));
        assert_err_contains(&input, MAX_NESTING_DEPTH_MESSAGE);
    }

    #[test]
    fn test_deeply_nested_array_expression_with_comments() {
        // One above the limit to ensure we validate the boundary correctly.
        let depth = usize::from(MAX_NESTING_DEPTH) + 1;
        let input = format!("{}x{}", "[/*c*/".repeat(depth), "]".repeat(depth));
        assert_err_contains(&input, MAX_NESTING_DEPTH_MESSAGE);
    }

    #[test]
    fn test_arithmetic() {
        let input = "1 * (2 - 3)";
        let tokens = crate::parsing::token::lex(input, ModuleId::default()).unwrap();
        // The RHS should be a binary expression.
        let actual = in_ctx(|| binary_expression.parse(tokens.as_slice())).unwrap();
        assert_eq!(actual.operator, BinaryOperator::Mul);
        let BinaryPart::BinaryExpression(rhs) = actual.inner.right else {
            panic!("Expected RHS to be another binary expression");
        };
        assert_eq!(rhs.operator, BinaryOperator::Sub);
        match &rhs.right {
            BinaryPart::Literal(lit) => {
                assert!(lit.start == 9 && lit.end == 10);
                assert!(
                    lit.value
                        == LiteralValue::Number {
                            value: 3.0,
                            suffix: NumericSuffix::None
                        }
                        && &lit.raw == "3"
                        && lit.digest.is_none()
                );
            }
            _ => panic!(),
        }
    }

    #[test]
    fn assign_brackets() {
        for (i, test_input) in [
            "thickness_squared = (1 + 1)",
            "thickness_squared = ( 1 + 1)",
            "thickness_squared = (1 + 1 )",
            "thickness_squared = ( 1 + 1 )",
        ]
        .into_iter()
        .enumerate()
        {
            let tokens = crate::parsing::token::lex(test_input, ModuleId::default()).unwrap();
            let actual = match in_ctx(|| declaration.parse(tokens.as_slice())) {
                Err(e) => panic!("Could not parse test {i}: {e:#?}"),
                Ok(a) => a,
            };
            let Expr::BinaryExpression(_expr) = &actual.declaration.inner.init else {
                panic!(
                    "Expected test {i} to be a binary expression but it wasn't, it was {:?}",
                    actual.declaration
                );
            };
            // TODO: check both sides are 1... probably not necessary but should do.
        }
    }

    #[test]
    fn test_function_call() {
        for (i, test_input) in ["x = f(1)", "x = f( 1 )"].into_iter().enumerate() {
            let tokens = crate::parsing::token::lex(test_input, ModuleId::default()).unwrap();
            let _actual = match in_ctx(|| declaration.parse(tokens.as_slice())) {
                Err(e) => panic!("Could not parse test {i}: {e:#?}"),
                Ok(a) => a,
            };
        }
    }

    #[test]
    fn test_nested_arithmetic() {
        let input = "1 * ((2 - 3) / 4)";
        let tokens = crate::parsing::token::lex(input, ModuleId::default()).unwrap();
        // The RHS should be a binary expression.
        let outer = in_ctx(|| binary_expression.parse(tokens.as_slice())).unwrap();
        assert_eq!(outer.operator, BinaryOperator::Mul);
        let BinaryPart::BinaryExpression(middle) = outer.inner.right else {
            panic!("Expected RHS to be another binary expression");
        };

        assert_eq!(middle.operator, BinaryOperator::Div);
        let BinaryPart::BinaryExpression(inner) = middle.into_node().inner.left else {
            panic!("expected nested binary expression");
        };
        assert_eq!(inner.operator, BinaryOperator::Sub);
    }

    #[test]
    fn binary_expression_ignores_whitespace() {
        let tests = ["1 - 2", "1- 2", "1 -2", "1-2"];
        for test in tests {
            let tokens = crate::parsing::token::lex(test, ModuleId::default()).unwrap();
            let actual = in_ctx(|| binary_expression.parse(tokens.as_slice())).unwrap();
            assert_eq!(actual.operator, BinaryOperator::Sub);
            let BinaryPart::Literal(left) = actual.inner.left else {
                panic!("should be expression");
            };
            assert_eq!(
                left.value,
                LiteralValue::Number {
                    value: 1.0,
                    suffix: NumericSuffix::None
                }
            );
            let BinaryPart::Literal(right) = actual.inner.right else {
                panic!("should be expression");
            };
            assert_eq!(
                right.value,
                LiteralValue::Number {
                    value: 2.0,
                    suffix: NumericSuffix::None
                }
            );
        }
    }

    #[test]
    fn some_pipe_expr() {
        let test_program = r#"x()
        |> y(%) /* this is
        a comment
        spanning a few lines */
        |> z(%)"#;
        let tokens = crate::parsing::token::lex(test_program, ModuleId::default()).unwrap();
        let non_code_meta = match in_ctx(|| expression.parse(tokens.as_slice())).unwrap() {
            Expr::PipeExpression(e) => e.non_code_meta.clone(),
            _ => panic!(),
        };
        let n = non_code_meta.non_code_nodes.len();
        assert_eq!(n, 1, "expected one comment in pipe expression but found {n}");
        let nc = &non_code_meta.non_code_nodes.get(&1).unwrap()[0];
        assert!(nc.value().starts_with("this"));
        assert!(nc.value().ends_with("lines"));
    }

    #[test]
    fn comments_in_pipe_expr() {
        for (i, test_program) in [
            r#"y() |> /*hi*/ z(%)"#,
            "1 |>/*hi*/ f(%)",
            r#"y() |> /*hi*/ z(%)"#,
            "1 /*hi*/ |> f(%)",
            "1
        // Hi
        |> f(%)",
            "1
        /* Hi
        there
        */
        |> f(%)",
        ]
        .into_iter()
        .enumerate()
        {
            let tokens = crate::parsing::token::lex(test_program, ModuleId::default()).unwrap();
            let actual = in_ctx(|| expression.parse(tokens.as_slice()));
            assert!(actual.is_ok(), "could not parse test {i}, '{test_program}'");

            match actual.unwrap() {
                Expr::PipeExpression(e) => {
                    let n = e.non_code_meta.non_code_nodes.len();
                    assert_eq!(n, 1, "expected one comment in pipe expression but found {n}",);
                }
                _ => panic!(),
            }
        }
    }

    #[test]
    fn comments() {
        let module_id = ModuleId::from_usize(1);
        for (i, (test_program, expected)) in [
            (
                "//hi",
                vec![Node::new(
                    NonCodeNode {
                        value: NonCodeValue::BlockComment {
                            value: "hi".to_owned(),
                            style: CommentStyle::Line,
                        },
                        digest: None,
                    },
                    0,
                    4,
                    module_id,
                )],
            ),
            (
                "/*hello*/",
                vec![Node::new(
                    NonCodeNode {
                        value: NonCodeValue::BlockComment {
                            value: "hello".to_owned(),
                            style: CommentStyle::Block,
                        },
                        digest: None,
                    },
                    0,
                    9,
                    module_id,
                )],
            ),
            (
                "/* hello */",
                vec![Node::new(
                    NonCodeNode {
                        value: NonCodeValue::BlockComment {
                            value: "hello".to_owned(),
                            style: CommentStyle::Block,
                        },
                        digest: None,
                    },
                    0,
                    11,
                    module_id,
                )],
            ),
            (
                "/* \nhello */",
                vec![Node::new(
                    NonCodeNode {
                        value: NonCodeValue::BlockComment {
                            value: "hello".to_owned(),
                            style: CommentStyle::Block,
                        },
                        digest: None,
                    },
                    0,
                    12,
                    module_id,
                )],
            ),
            (
                "\n/* hello */",
                vec![Node::new(
                    NonCodeNode {
                        value: NonCodeValue::BlockComment {
                            value: "hello".to_owned(),
                            style: CommentStyle::Block,
                        },
                        digest: None,
                    },
                    1,
                    12,
                    module_id,
                )],
            ),
            (
                // Empty line with trailing whitespace
                "\n  \n/* hello */",
                vec![
                    Node::new(
                        NonCodeNode {
                            value: NonCodeValue::NewLine,
                            digest: None,
                        },
                        0,
                        4,
                        module_id,
                    ),
                    Node::new(
                        NonCodeNode {
                            value: NonCodeValue::BlockComment {
                                value: "hello".to_owned(),
                                style: CommentStyle::Block,
                            },
                            digest: None,
                        },
                        4,
                        15,
                        module_id,
                    ),
                ],
            ),
            (
                // Empty line, no trailing whitespace
                "\n\n/* hello */",
                vec![
                    Node::new(
                        NonCodeNode {
                            value: NonCodeValue::NewLine,
                            digest: None,
                        },
                        0,
                        2,
                        module_id,
                    ),
                    Node::new(
                        NonCodeNode {
                            value: NonCodeValue::BlockComment {
                                value: "hello".to_owned(),
                                style: CommentStyle::Block,
                            },
                            digest: None,
                        },
                        2,
                        13,
                        module_id,
                    ),
                ],
            ),
            (
                r#"/* block
                    comment */"#,
                vec![Node::new(
                    NonCodeNode {
                        value: NonCodeValue::BlockComment {
                            value: "block\n                    comment".to_owned(),
                            style: CommentStyle::Block,
                        },
                        digest: None,
                    },
                    0,
                    39,
                    module_id,
                )],
            ),
        ]
        .into_iter()
        .enumerate()
        {
            let tokens = crate::parsing::token::lex(test_program, module_id).unwrap();
            let mut slice = tokens.as_slice();
            for (index, expected_node) in expected.into_iter().enumerate() {
                let actual = in_ctx(|| non_code_node.parse_next(&mut slice));
                assert!(actual.is_ok(), "could not parse test {i}.{index}: {actual:#?}");
                let actual = actual.unwrap();
                assert_eq!(actual, expected_node, "failed test {i}.{index}");
            }
        }
    }

    #[test]
    fn recognize_invalid_params() {
        let test_fn = "(let) => { return 1 }";
        let module_id = ModuleId::from_usize(2);
        let tokens = crate::parsing::token::lex(test_fn, module_id).unwrap();
        let err = in_ctx(|| function_decl.parse(tokens.as_slice()))
            .unwrap_err()
            .into_inner();
        let cause = err.cause.unwrap();
        // This is the token `let`
        assert_eq!(cause.source_range, SourceRange::new(1, 4, ModuleId::from_usize(2)));
        assert_eq!(
            cause.message,
            "Expected an identifier, but found the reserved keyword `let`."
        );
    }

    #[test]
    fn comment_in_string() {
        let string_literal = r#""
           // a comment
             ""#;
        let tokens = crate::parsing::token::lex(string_literal, ModuleId::default()).unwrap();
        let parsed_literal = in_ctx(|| literal.parse(tokens.as_slice())).unwrap();
        assert_eq!(
            parsed_literal.value,
            "
           // a comment
             "
            .into()
        );
    }

    #[test]
    fn test_cube() {
        let test_program = include_str!("../../e2e/executor/inputs/cube.kcl");
        let tokens = crate::parsing::token::lex(test_program, ModuleId::default()).unwrap();
        match in_ctx(|| program.parse(tokens.as_slice())) {
            Ok(_) => {}
            Err(e) => {
                panic!("{e:#?}");
            }
        }
    }

    #[test]
    fn parse_numeric() {
        let test_program = "fn foo(x: number(Length)) {}";
        let tokens = crate::parsing::token::lex(test_program, ModuleId::default()).unwrap();
        run_parser(tokens.as_slice()).unwrap();

        let test_program = "42_mm";
        let tokens = crate::parsing::token::lex(test_program, ModuleId::default()).unwrap();
        assert_eq!(tokens.iter().count(), 1);
        run_parser(tokens.as_slice()).unwrap();

        let test_program = "42_Length";
        let tokens = crate::parsing::token::lex(test_program, ModuleId::default()).unwrap();
        assert_eq!(tokens.iter().count(), 2);
        assert_eq!(run_parser(tokens.as_slice()).unwrap_errs().count(), 1);
    }

    #[test]
    fn test_parameter_list() {
        let tests = [
            ("", vec![]),
            ("a", vec!["a"]),
            ("a, b", vec!["a", "b"]),
            ("a,b", vec!["a", "b"]),
        ];
        for (i, (input, expected)) in tests.into_iter().enumerate() {
            let tokens = crate::parsing::token::lex(input, ModuleId::default()).unwrap();
            let actual = in_ctx(|| parameters.parse(tokens.as_slice()));
            assert!(actual.is_ok(), "could not parse test {i}");
            let actual_ids: Vec<_> = actual.unwrap().into_iter().map(|p| p.identifier.inner.name).collect();
            assert_eq!(actual_ids, expected);
        }
    }

    #[test]
    fn test_user_function() {
        let input = "() {
            return 2
        }";

        let tokens = crate::parsing::token::lex(input, ModuleId::default()).unwrap();
        let actual = in_ctx(|| function_decl.parse(tokens.as_slice()));
        assert!(actual.is_ok(), "could not parse test function");
    }

    #[test]
    fn test_declaration() {
        let tests = ["myVar = 5", "myVar=5", "myVar =5", "myVar= 5"];
        for test in tests {
            // Run the original parser
            let tokens = crate::parsing::token::lex(test, ModuleId::default()).unwrap();
            let mut expected_body = crate::parsing::parse_tokens(tokens.clone()).unwrap().inner.body;
            assert_eq!(expected_body.len(), 1);
            let BodyItem::VariableDeclaration(expected) = expected_body.pop().unwrap() else {
                panic!("Expected variable declaration");
            };

            // Run the second parser, check it matches the first parser.
            let actual = in_ctx(|| declaration.parse(tokens.as_slice())).unwrap();
            // Note: node_paths won't match since the narrow parse function
            // won't add that.
            assert_eq!(expected.as_source_range(), actual.as_source_range());
            assert_eq!(expected.inner.declaration.inner.id, actual.inner.declaration.id);
            assert_eq!(
                expected.inner.declaration.inner.id.as_source_range(),
                actual.inner.declaration.id.as_source_range()
            );
            match (&expected.inner.declaration.inner.init, &actual.inner.declaration.init) {
                (Expr::Literal(expected), Expr::Literal(actual)) => {
                    assert_eq!(expected.value, actual.value);
                    assert_eq!(expected.as_source_range(), actual.as_source_range());
                }
                (left, right) => panic!("Unexpected expressions: left={left:#?}, right={right:#?}"),
            }

            // Inspect its output in more detail.
            assert_eq!(actual.inner.kind, VariableKind::Const);
            assert_eq!(actual.start, 0);
            let decl = &actual.declaration;
            assert_eq!(decl.id.name, "myVar");
            let Expr::Literal(value) = &decl.inner.init else {
                panic!("value should be a literal")
            };
            assert_eq!(value.end, test.len());
            assert_eq!(value.raw, "5");
        }
    }

    #[test]
    fn test_math_parse() {
        let module_id = ModuleId::default();
        let actual = crate::parsing::parse_str(r#"5 + "a""#, module_id).unwrap().inner.body;
        let expr = Node::boxed_with_node_path(
            0,
            7,
            module_id,
            NodePath {
                steps: vec![
                    NodePathStep::ProgramBodyItem { index: 0 },
                    NodePathStep::ExpressionStatementExpr,
                ],
            },
            BinaryExpression {
                operator: BinaryOperator::Add,
                left: BinaryPart::Literal(BoxNode::new(Node::with_node_path(
                    Literal {
                        value: LiteralValue::Number {
                            value: 5.0,
                            suffix: NumericSuffix::None,
                        },
                        raw: "5".to_owned(),
                        digest: None,
                    },
                    0,
                    1,
                    module_id,
                    NodePath {
                        steps: vec![
                            NodePathStep::ProgramBodyItem { index: 0 },
                            NodePathStep::ExpressionStatementExpr,
                            NodePathStep::BinaryLeft,
                        ],
                    },
                ))),
                right: BinaryPart::Literal(BoxNode::new(Node::with_node_path(
                    Literal {
                        value: "a".into(),
                        raw: r#""a""#.to_owned(),
                        digest: None,
                    },
                    4,
                    7,
                    module_id,
                    NodePath {
                        steps: vec![
                            NodePathStep::ProgramBodyItem { index: 0 },
                            NodePathStep::ExpressionStatementExpr,
                            NodePathStep::BinaryRight,
                        ],
                    },
                ))),
                digest: None,
            },
        );
        let expected = vec![BodyItem::ExpressionStatement(Node::with_node_path(
            ExpressionStatement {
                expression: Expr::BinaryExpression(expr),
                digest: None,
            },
            0,
            7,
            module_id,
            NodePath {
                steps: vec![NodePathStep::ProgramBodyItem { index: 0 }],
            },
        ))];
        assert_eq!(expected, actual);
    }

    #[test]
    fn test_abstract_syntax_tree() {
        let code = "5 +6";
        let module_id = ModuleId::default();
        let result = crate::parsing::parse_str(code, module_id).unwrap();
        let expected_result = Node::new(
            Program {
                body: vec![BodyItem::ExpressionStatement(Node::with_node_path(
                    ExpressionStatement {
                        expression: Expr::BinaryExpression(Node::boxed_with_node_path(
                            0,
                            4,
                            module_id,
                            NodePath {
                                steps: vec![
                                    NodePathStep::ProgramBodyItem { index: 0 },
                                    NodePathStep::ExpressionStatementExpr,
                                ],
                            },
                            BinaryExpression {
                                left: BinaryPart::Literal(BoxNode::new(Node::with_node_path(
                                    Literal {
                                        value: LiteralValue::Number {
                                            value: 5.0,
                                            suffix: NumericSuffix::None,
                                        },
                                        raw: "5".to_string(),
                                        digest: None,
                                    },
                                    0,
                                    1,
                                    module_id,
                                    NodePath {
                                        steps: vec![
                                            NodePathStep::ProgramBodyItem { index: 0 },
                                            NodePathStep::ExpressionStatementExpr,
                                            NodePathStep::BinaryLeft,
                                        ],
                                    },
                                ))),
                                operator: BinaryOperator::Add,
                                right: BinaryPart::Literal(BoxNode::new(Node::with_node_path(
                                    Literal {
                                        value: LiteralValue::Number {
                                            value: 6.0,
                                            suffix: NumericSuffix::None,
                                        },
                                        raw: "6".to_string(),
                                        digest: None,
                                    },
                                    3,
                                    4,
                                    module_id,
                                    NodePath {
                                        steps: vec![
                                            NodePathStep::ProgramBodyItem { index: 0 },
                                            NodePathStep::ExpressionStatementExpr,
                                            NodePathStep::BinaryRight,
                                        ],
                                    },
                                ))),
                                digest: None,
                            },
                        )),
                        digest: None,
                    },
                    0,
                    4,
                    module_id,
                    NodePath {
                        steps: vec![NodePathStep::ProgramBodyItem { index: 0 }],
                    },
                ))],
                shebang: None,
                non_code_meta: NonCodeMeta::default(),
                inner_attrs: Vec::new(),
                digest: None,
            },
            0,
            4,
            module_id,
        );

        assert_eq!(result, expected_result);
    }

    #[test]
    fn test_empty_file() {
        let some_program_string = r#""#;
        let result = crate::parsing::top_level_parse(some_program_string);
        assert!(result.is_ok());
    }

    #[track_caller]
    fn assert_no_err(p: &str) -> (Node<Program>, Vec<CompilationIssue>) {
        let result = crate::parsing::top_level_parse(p);
        let result = result.0.unwrap();
        assert!(result.1.iter().all(|e| !e.severity.is_err()), "found: {:#?}", result.1);
        (result.0.unwrap().ast, result.1)
    }

    #[track_caller]
    fn assert_no_fatal(p: &str) -> (Node<Program>, Vec<CompilationIssue>) {
        let result = crate::parsing::top_level_parse(p);
        let result = result.0.unwrap();
        assert!(
            result.1.iter().all(|e| e.severity != Severity::Fatal),
            "found: {:#?}",
            result.1
        );
        (result.0.unwrap().ast, result.1)
    }

    #[track_caller]
    fn assert_err(p: &str, msg: &str, src_expected: [usize; 2]) {
        let result = crate::parsing::top_level_parse(p);
        let err = result.unwrap_errs().next().unwrap();
        assert!(
            err.message.starts_with(msg),
            "Found `{}`, expected `{msg}`",
            err.message
        );
        let src_actual = [err.source_range.start(), err.source_range.end()];
        assert_eq!(
            src_expected,
            src_actual,
            "expected error would highlight `{}` but it actually highlighted `{}`",
            &p[src_expected[0]..src_expected[1]],
            &p[src_actual[0]..src_actual[1]],
        );
    }

    #[track_caller]
    fn assert_err_contains(p: &str, expected: &str) {
        let result = crate::parsing::top_level_parse(p);
        let err = &result
            .unwrap_errs()
            .next()
            .expect("Expected an error but found none")
            .message;
        assert!(err.contains(expected), "actual='{err}'");
    }

    #[track_caller]
    fn assert_statement_comma_error(code: &str, comma_start: usize) -> String {
        let (program, issues) = crate::parsing::top_level_parse(code).0.unwrap();
        assert!(program.is_none(), "Unexpected AST for `{code}`");
        assert_eq!(issues.len(), 1, "Unexpected diagnostics for `{code}`: {issues:#?}");
        let issue = &issues[0];
        assert_eq!(issue.severity, Severity::Fatal);
        assert_eq!(
            issue.message,
            "Unexpected comma after a statement. Remove the comma; statements are separated by newlines."
        );
        assert_eq!(
            issue.source_range,
            SourceRange::new(comma_start, comma_start + 1, ModuleId::default()),
            "Incorrect comma range for `{code}`"
        );
        assert_eq!(&code[comma_start..comma_start + 1], ",");
        format!("{}{}", &code[..comma_start], &code[comma_start + 1..])
    }

    #[test]
    fn test_statement_comma_issue_13876() {
        let body = r#"plateSketch = sketch(on = XY) {
  s1 = line(start = [var 0, var 0], end = [var 1, var 0]),
  s2 = line(start = [var 1, var 0], end = [var 1, var 1]),
  s3 = line(start = [var 1, var 1], end = [var 0, var 1]),
  s4 = line(start = [var 0, var 1], end = [var 0, var 0]),
  distance([s1.start, s1.end]) == plateDim,
  distance([s2.start, s2.end]) == plateDim,
  distance([s3.start, s3.end]) == plateDim,
  distance([s4.start, s4.end]) == plateDim,
}"#;
        for version in ["2.0", "3.0"] {
            let mut code = format!("@settings(kclVersion = {version})\n{body}");
            // Check the diagnostic for the comma after every statement in the reported source.
            for _ in 0..8 {
                let comma_start = code.find(",\n").unwrap();
                code = assert_statement_comma_error(&code, comma_start);
            }
            assert_no_err(&code);
        }
    }

    /// Check that parsing fails with one fatal error, with this exact message and range.
    #[track_caller]
    fn assert_single_fatal(code: &str, msg: &str, start: usize, end: usize) {
        let (program, issues) = crate::parsing::top_level_parse(code).0.unwrap();
        assert!(program.is_none(), "Unexpected AST for `{code}`");
        assert_eq!(issues.len(), 1, "Unexpected diagnostics for `{code}`: {issues:#?}");
        let issue = &issues[0];
        assert_eq!(issue.severity, Severity::Fatal);
        assert_eq!(issue.message, msg);
        assert_eq!(
            issue.source_range,
            SourceRange::new(start, end, ModuleId::default()),
            "Incorrect range for `{code}`"
        );
    }

    #[test]
    fn test_chained_call_diagnostic() {
        let message = "KCL cannot chain calls. If the result is a function, assign it to a variable before calling it.";
        assert_single_fatal("x = ok(1)(2)", message, 9, 10);
        assert_single_fatal("ok(1)(2)", message, 5, 6);
        assert_single_fatal("x = ok(1)(2)\ny = 0", message, 9, 10);
        assert_single_fatal("fn f() {\n    x = ok(1)(2)\n    return x\n}", message, 22, 23);
        assert_single_fatal("fn f() {\n    a = 1\n    ok(a)(2)\n    return a\n}", message, 28, 29);
        assert_single_fatal("fn f() { return ok(1)(2) }", message, 21, 22);
        assert_err_contains("x = [ok(1)(2)]", "missing a comma");
        assert_single_fatal("x = (ok(1))(2)", "Unexpected token: (", 11, 12);
        assert_no_err("f = ok(1)\nx = f(2)");
        assert_no_err("x = ok(1)\n(2)");
    }

    #[test]
    fn test_stray_token_in_sketch_block() {
        // A stray token after a statement in a sketch block used to be reported at `sketch(`.
        for version in ["2.0", "3.0"] {
            for stray in [";", ")", "]"] {
                let code = format!(
                    "@settings(kclVersion = {version})
s = sketch(on = XY) {{
  s1 = line(start = [var 0, var 0], end = [var 1, var 0]){stray}
  s2 = line(start = [var 1, var 0], end = [var 1, var 1])
}}"
                );
                let start = code.find(&format!("]){stray}")).unwrap() + 2;
                assert_single_fatal(&code, &format!("Unexpected token: {stray}"), start, start + 1);
                // Without the stray token, the code is valid.
                assert_no_err(&format!("{}{}", &code[..start], &code[start + 1..]));
            }
        }
    }

    #[test]
    fn test_stray_token_in_embedded_sketch_block() {
        // Used to be reported at the array's `[`.
        for version in ["2.0", "3.0"] {
            let code = format!("@settings(kclVersion = {version})\nvalues = [sketch(on = XY) {{ x = 1; }}]");
            let start = code.find(';').unwrap();
            assert_single_fatal(&code, "Unexpected token: ;", start, start + 1);
            assert_no_err(&format!("{}{}", &code[..start], &code[start + 1..]));
        }
    }

    #[test]
    fn test_unclosed_sketch_block() {
        // Used to be reported at `sketch(`.
        for version in ["2.0", "3.0"] {
            let code = format!("@settings(kclVersion = {version})\ns = sketch(on = XY) {{\n  x = 1");
            let end = code.len();
            assert_single_fatal(&code, "Unexpected end of file. The compiler expected }", end - 1, end);
        }
    }

    #[test]
    fn test_sketch_block_recovered_error_keeps_ast() {
        // An error the parser recovers from inside a sketch block is not made fatal.
        for version in ["2.0", "3.0"] {
            let code = format!("@settings(kclVersion = {version})\ns = sketch(on = XY) {{\n  x = f(a = 1, a = 2)\n}}");
            let (program, issues) = crate::parsing::top_level_parse(&code).0.unwrap();
            assert!(program.is_some(), "Expected an AST for `{code}`");
            assert_eq!(issues.len(), 1, "Unexpected diagnostics for `{code}`: {issues:#?}");
            assert_eq!(issues[0].severity, Severity::Error);
            assert!(
                issues[0]
                    .message
                    .starts_with("You've used the parameter labelled 'a' 2 times"),
                "found: {}",
                issues[0].message
            );
        }
    }

    #[test]
    fn test_statement_comma_body_contexts() {
        for version in ["2.0", "3.0"] {
            for body in [
                "x = 1,\n",
                "f(),\n",
                "fn f() {\n  x = 1,\n  return x\n}",
                "fn f() {\n  return 1,\n}",
                "f = fn() {\n  return 1,\n}",
                "s = sketch(on = XY) {\n  distance([a, b]) == 1,\n}",
                "x = if true {\n  1,\n} else {\n  2\n}",
                "x = if true {\n  1\n} else if false {\n  2,\n} else {\n  3\n}",
                "x = if true {\n  1\n} else {\n  2,\n}",
            ] {
                let code = format!("@settings(kclVersion = {version})\n{body}");
                let comma_start = code.rfind(',').unwrap();
                let corrected = assert_statement_comma_error(&code, comma_start);
                assert_no_err(&corrected);
            }
        }
    }

    #[test]
    fn test_statement_comma_whitespace_and_comments() {
        for version in ["2.0", "3.0"] {
            for (statement, marker) in [
                ("x = 1  ,\n", ",\n"),
                ("x = 1,\r\n", ",\r\n"),
                ("x = 1\n  ,\n", ",\n"),
                (
                    "x = 1, // Commas, including this one, are permitted in comments.\n",
                    ", //",
                ),
                (
                    "x = 1 /* Commas, including this one, are permitted in comments. */ ,\n",
                    ",\n",
                ),
                (
                    "x = 1\n// Commas, including this one, are permitted in comments.\n,\n",
                    "\n,\n",
                ),
            ] {
                let code = format!("@settings(kclVersion = {version})\ns = sketch(on = XY) {{\n{statement}}}");
                let comma_start = code.find(marker).unwrap() + marker.find(',').unwrap();
                let corrected = assert_statement_comma_error(&code, comma_start);
                assert_no_err(&corrected);
            }
        }
    }

    #[test]
    fn test_statement_comma_valid_expression_commas() {
        for version in ["2.0", "3.0"] {
            for body in [
                "values = [1, 2,]\n",
                "properties = {x = 1, y = 2,}\n",
                "value = f(1, x = 2,)\n",
                "fn f(a, b) { return a }\n",
                "values = [fn() { return 1 }, fn() { return 2 },]\n",
                "sketches = [sketch(on = XY) { x = 1 },]\n",
                "s = sketch(on = XY) {\n  x = f(a = [1, 2,], b = {c = 3,})\n}\n",
                "s = sketch(on = XY) {\n  x = 1 // Commas, including this one, are permitted in comments.\n}\n",
            ] {
                let code = format!("@settings(kclVersion = {version})\n{body}");
                assert_no_err(&code);
            }
        }
    }

    #[test]
    fn test_statement_comma_empty_else_recovery() {
        for version in ["2.0", "3.0"] {
            let code = format!("@settings(kclVersion = {version})\nx = if true {{ 1 }} else {{}}");
            let (_, issues) = assert_no_fatal(&code);
            assert_eq!(issues.len(), 1);
            assert_eq!(issues[0].message, IF_ELSE_CANNOT_BE_EMPTY);
            assert_eq!(issues[0].severity, Severity::Error);
        }
    }

    #[test]
    fn test_parse_half_pipe_small() {
        assert_err_contains(
            "secondExtrude = startSketchOn(XY)
  |> startProfile(at = [0,0])
  |",
            "Unexpected token: |",
        );
    }

    #[test]
    fn test_parse_member_expression_double_nested_braces() {
        let code = r#"prop = yo["one"][two]"#;
        crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn test_parse_member_expression_binary_expression_period_number_first() {
        let code = r#"obj = { a: 1, b: 2 }
height = 1 - obj.a"#;
        crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn test_parse_member_expression_allowed_type_in_expression() {
        let code = r#"obj = { thing: 1 }
startSketchOn(obj.sketch)"#;

        crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn test_parse_member_expression_binary_expression_brace_number_first() {
        let code = r#"obj = { a: 1, b: 2 }
height = 1 - obj["a"]"#;
        crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn test_parse_member_expression_binary_expression_brace_number_second() {
        let code = r#"obj = { a: 1, b: 2 }
height = obj["a"] - 1"#;
        crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn test_parse_member_expression_binary_expression_in_array_number_first() {
        let code = r#"obj = { a: 1, b: 2 }
height = [1 - obj["a"], 0]"#;
        crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn test_parse_member_expression_binary_expression_in_array_number_second() {
        let code = r#"obj = { a: 1, b: 2 }
height = [obj["a"] - 1, 0]"#;
        crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn test_parse_member_expression_binary_expression_in_array_number_second_missing_space() {
        let code = r#"obj = { a: 1, b: 2 }
height = [obj["a"] -1, 0]"#;
        crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn test_anon_fn() {
        crate::parsing::top_level_parse("foo(num=42, closure=fn(x) { return x + 1 })").unwrap();
    }

    #[test]
    fn test_fn_optional_parameter_with_default_value_and_trailing_whitespace() {
        // Use whitespace before the close paren.
        let code = r#"fn foo(x?: string = "default" ) {}"#;

        crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn test_annotation_fn() {
        crate::parsing::top_level_parse(
            r#"fn foo() {
  @annotated
  return 1
}"#,
        )
        .unwrap();
    }

    #[test]
    fn test_annotation_settings() {
        crate::parsing::top_level_parse("@settings(units = mm)").unwrap();
    }

    #[test]
    fn test_program_end_includes_final_settings_annotation() {
        for source in [
            "@settings(kclVersion = 3.0)",
            "@settings(kclVersion = 3.0)\n",
            "// π\n@settings(kclVersion = 3.0)",
        ] {
            let (program, _) = assert_no_err(source);
            assert_eq!(program.end, source.len(), "{source:?}");
        }
    }

    #[test]
    fn test_param_deprecated_annotation() {
        crate::parsing::top_level_parse(
            r#"fn foo(
  @(deprecated = true)
  x?: number,
) {
  return x
}"#,
        )
        .unwrap();
    }

    #[test]
    fn test_param_deprecated_and_deprecated_since_conflict() {
        assert_err_contains(
            r#"fn foo(
  @(deprecated = true, deprecated_since = "2.0")
  x?: number,
) {
  return x
}"#,
            "cannot set both `deprecated` and `deprecated_since`",
        );
    }

    #[test]
    fn test_param_removed_in_annotation() {
        let tokens = crate::parsing::token::lex(
            r#"fn foo(
  @(deprecated_since = "2.0", removed_in = "3.0")
  x?: number,
) {
  return x
}"#,
            ModuleId::default(),
        )
        .unwrap();
        let mut body = in_ctx(|| program.parse(tokens.as_slice())).unwrap().inner.body;
        let BodyItem::VariableDeclaration(item) = body.remove(0) else {
            panic!("expected function declaration");
        };
        let Expr::FunctionExpression(func) = item.into_node().inner.declaration.inner.init else {
            panic!("expected function expression");
        };
        let param = &func.params[0];
        assert_eq!(param.deprecated_since, VersionConstraint::parse("2.0"));
        assert_eq!(param.removed_in, VersionConstraint::parse("3.0"));
    }

    #[test]
    fn test_param_removed_in_invalid_value() {
        assert_err_contains(
            r#"fn foo(
  @(removed_in = "3.x")
  x?: number,
) {
  return x
}"#,
            "Invalid value for `removed_in`",
        );
    }

    #[test]
    fn test_param_removed_in_on_unlabeled_param() {
        assert_err_contains(
            r#"fn foo(
  @(removed_in = "3.0")
  @x: number,
) {
  return x
}"#,
            "`removed_in` cannot be used on the unlabeled parameter",
        );
    }

    /// Byte range of the last occurrence of `needle` in `src`.
    fn last_range(src: &str, needle: &str) -> [usize; 2] {
        let start = src.rfind(needle).unwrap();
        [start, start + needle.len()]
    }

    #[test]
    fn test_attribute_key_repeated_in_one_annotation() {
        let src = r#"@(added_in = "2.0", added_in = "3.0")
fn f() {
  return 1
}"#;
        assert_err(
            src,
            "`added_in` is specified more than once. Remove all but one.",
            last_range(src, r#"added_in = "3.0""#),
        );
    }

    #[test]
    fn test_attribute_key_repeated_across_stacked_annotations() {
        let src = r#"@(added_in = "2.0")
@(added_in = "3.0")
fn f() {
  return 1
}"#;
        assert_err(
            src,
            "`added_in` is specified more than once. Remove all but one.",
            last_range(src, r#"added_in = "3.0""#),
        );
    }

    #[test]
    fn test_distinct_attribute_keys_across_stacked_annotations_are_fine() {
        crate::parsing::top_level_parse(
            r#"@(added_in = "2.0")
@(experimental = true)
fn f() {
  return 1
}"#,
        )
        .parse_errs_as_err()
        .unwrap();
    }

    #[test]
    fn test_setting_repeated_in_one_annotation() {
        let src = "@settings(kclVersion = 2.0, kclVersion = 3.0)\nx = 1\n";
        assert_err(
            src,
            "`kclVersion` is specified more than once. Remove all but one.",
            last_range(src, "kclVersion = 3.0"),
        );
    }

    #[test]
    fn test_parameter_attribute_key_repeated() {
        let src = r#"fn f(
  @(added_in = "2.0", added_in = "3.0")
  x?: number,
) {
  return x
}"#;
        assert_err(
            src,
            "`added_in` is specified more than once. Remove all but one.",
            last_range(src, r#"added_in = "3.0""#),
        );
    }

    #[test]
    fn test_param_removed_in_requires_optional_param() {
        assert_err(
            r#"fn foo(
  @(removed_in = "3.0")
  x: number,
) {
  return x
}"#,
            "A parameter with `removed_in` must be optional; add `?` after `x`",
            [34, 35],
        );
    }

    #[test]
    fn test_param_removed_in_allows_optional_param_with_default() {
        crate::parsing::top_level_parse(
            r#"fn foo(
  @(removed_in = "3.0")
  x?: number = 7,
) {
  return x
}"#,
        )
        .unwrap();
    }

    /// The first parameter of the function declared by the program's first
    /// statement.
    fn first_fn_param(mut program: Node<Program>) -> Parameter {
        let BodyItem::VariableDeclaration(item) = program.inner.body.remove(0) else {
            panic!("expected function declaration");
        };
        let Expr::FunctionExpression(func) = item.into_node().inner.declaration.inner.init else {
            panic!("expected function expression");
        };
        func.params[0].clone()
    }

    #[test]
    fn test_param_added_in_annotation() {
        // `added_in` may equal `deprecated_since`: a parameter can arrive
        // already deprecated.
        let (program, _) = assert_no_err(
            r#"fn foo(
  @(added_in = "2.0", deprecated_since = "2.0", removed_in = "3.0")
  x?: number,
) {
  return x
}"#,
        );
        let param = first_fn_param(program);
        assert_eq!(param.added_in, VersionConstraint::parse("2.0"));
        assert_eq!(param.deprecated_since, VersionConstraint::parse("2.0"));
        assert_eq!(param.removed_in, VersionConstraint::parse("3.0"));
    }

    #[test]
    fn test_param_added_in_invalid_value() {
        assert_err_contains(
            r#"fn foo(
  @(added_in = "3.x")
  x?: number,
) {
  return x
}"#,
            "Invalid value for `added_in`",
        );
    }

    #[test]
    fn test_param_added_in_on_unlabeled_param() {
        assert_err_contains(
            r#"fn foo(
  @(added_in = "3.0")
  @x: number,
) {
  return x
}"#,
            "`added_in` cannot be used on the unlabeled parameter",
        );
    }

    #[test]
    fn test_param_added_in_requires_optional_param() {
        assert_err(
            r#"fn foo(
  @(added_in = "3.0")
  x: number,
) {
  return x
}"#,
            "A parameter with `added_in` must be optional; add `?` after `x`",
            [32, 33],
        );
    }

    #[test]
    fn test_param_added_in_allows_optional_param_with_default() {
        assert_no_err(
            r#"fn foo(
  @(added_in = "3.0")
  x?: number = 7,
) {
  return x
}"#,
        );
    }

    #[test]
    fn test_param_added_in_later_than_deprecated_since_is_nonfatal_error() {
        // The declaration's metadata is inconsistent, but the program can
        // still run, so the error is not fatal and the AST is kept.
        let (program, issues) = assert_no_fatal(
            r#"fn foo(
  @(added_in = "3.0", deprecated_since = "2.0")
  x?: number,
) {
  return x
}"#,
        );
        let errors: Vec<_> = issues.iter().filter(|e| e.severity == Severity::Error).collect();
        assert_eq!(errors.len(), 1, "found: {issues:#?}");
        assert_eq!(
            errors[0].message,
            "`deprecated_since` (KCL 2.0) must not be earlier than `added_in` (KCL 3.0)"
        );
        assert_eq!(first_fn_param(program).added_in, VersionConstraint::parse("3.0"));
    }

    #[test]
    fn test_param_added_in_not_before_removed_in_is_nonfatal_error() {
        let (_, issues) = assert_no_fatal(
            r#"fn foo(
  @(added_in = "3.0", removed_in = "3.0")
  x?: number,
) {
  return x
}"#,
        );
        let errors: Vec<_> = issues.iter().filter(|e| e.severity == Severity::Error).collect();
        assert_eq!(errors.len(), 1, "found: {issues:#?}");
        assert_eq!(
            errors[0].message,
            "`removed_in` (KCL 3.0) must be later than `added_in` (KCL 3.0)"
        );
    }

    #[test]
    fn test_anon_fn_no_fn() {
        assert_err_contains("foo(42, (x) { return x + 1 })", "Anonymous function requires `fn`");
    }

    #[test]
    fn test_parse_half_pipe() {
        let code = "height = 10

firstExtrude = startSketchOn(XY)
  |> startProfile(at = [0,0])
  |> line(at = [0, 8])
  |> line(at = [20, 0])
  |> line(at = [0, -8])
  |> close()
  |> extrude(length=2)

secondExtrude = startSketchOn(XY)
  |> startProfile(at = [0,0])
  |";
        assert_err_contains(code, "Unexpected token: |");
    }

    #[test]
    fn test_parse_greater_bang() {
        assert_err(">!", "Unexpected token: >", [0, 1]);
    }

    #[test]
    fn test_parse_unlabeled_param_not_allowed() {
        assert_err(
            "fn f(@x, @y) { return 1 }",
            "Only the first parameter can be declared unlabeled",
            [9, 11],
        );
        assert_err(
            "fn f(x, @y) { return 1 }",
            "Only the first parameter can be declared unlabeled",
            [8, 10],
        );
    }

    #[test]
    fn test_parse_z_percent_parens() {
        assert_err("z%)", "Unexpected token: %", [1, 2]);
    }

    #[test]
    fn test_parse_ascription_in_binop() {
        crate::parsing::top_level_parse("foo = tan(0): number(rad) - 4deg").unwrap();
        crate::parsing::top_level_parse("foo = tan(0): rad - 4deg").unwrap();
    }

    #[test]
    fn test_parse_parens_unicode() {
        let result = crate::parsing::top_level_parse("(ޜ");
        let details = result.0.unwrap().1.pop().unwrap();
        // TODO: Highlight where the unmatched open parenthesis is.
        // https://github.com/KittyCAD/modeling-app/issues/696
        assert_eq!(details.message, "Unexpected end of file. The compiler expected )");
    }

    #[test]
    fn test_parse_negative_in_array_binary_expression() {
        let code = r#"leg1 = 5
thickness = 0.56

bracket = [-leg2 + thickness, 0]
"#;
        crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn test_parse_nested_open_brackets() {
        let _ = crate::parsing::top_level_parse(
            r#"
z(-[["#,
        )
        .unwrap_errs();
    }

    #[test]
    fn test_parse_weird_new_line_function() {
        assert_err(
            r#"z
(--#"#,
            "There was an unexpected `-`. Try removing it.",
            [3, 4],
        );
    }

    #[test]
    fn test_parse_weird_lots_of_fancy_brackets() {
        assert_err(
            r#"zz({{{{{{{{)iegAng{{{{{{{##"#,
            "Encountered an unexpected character(s) before finding a closing brace(`}`) for the object",
            [3, 4],
        );
    }

    #[test]
    fn test_parse_weird_close_before_open() {
        assert_err_contains(
            r#"fn)n
e
["#,
            "expected whitespace, found ')' which is brace",
        );
    }

    #[test]
    fn test_parse_weird_close_before_nada() {
        assert_err_contains(r#"fn)n-"#, "expected whitespace, found ')' which is brace");
    }

    #[test]
    fn test_optional_param_order() {
        for (i, (params, expect_ok)) in [
            (
                vec![Parameter {
                    experimental: Default::default(),
                    added_in: None,
                    deprecated: false,
                    deprecated_since: None,
                    removed_in: None,
                    identifier: Node::no_src(Identifier {
                        name: "a".to_owned(),
                        digest: None,
                    }),
                    param_type: None,
                    default_value: Some(DefaultParamVal::none()),
                    labeled: true,
                    digest: None,
                }],
                true,
            ),
            (
                vec![Parameter {
                    experimental: Default::default(),
                    added_in: None,
                    deprecated: false,
                    deprecated_since: None,
                    removed_in: None,
                    identifier: Node::no_src(Identifier {
                        name: "a".to_owned(),
                        digest: None,
                    }),
                    param_type: None,
                    default_value: None,
                    labeled: true,
                    digest: None,
                }],
                true,
            ),
            (
                vec![
                    Parameter {
                        experimental: Default::default(),
                        added_in: None,
                        deprecated: false,
                        deprecated_since: None,
                        removed_in: None,
                        identifier: Node::no_src(Identifier {
                            name: "a".to_owned(),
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
                            name: "b".to_owned(),
                            digest: None,
                        }),
                        param_type: None,
                        default_value: Some(DefaultParamVal::none()),
                        labeled: true,
                        digest: None,
                    },
                ],
                true,
            ),
            (
                vec![
                    Parameter {
                        experimental: Default::default(),
                        added_in: None,
                        deprecated: false,
                        deprecated_since: None,
                        removed_in: None,
                        identifier: Node::no_src(Identifier {
                            name: "a".to_owned(),
                            digest: None,
                        }),
                        param_type: None,
                        default_value: Some(DefaultParamVal::none()),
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
                            name: "b".to_owned(),
                            digest: None,
                        }),
                        param_type: None,
                        default_value: None,
                        labeled: true,
                        digest: None,
                    },
                ],
                false,
            ),
        ]
        .into_iter()
        .enumerate()
        {
            let actual = optional_after_required(&params);
            assert_eq!(actual.is_ok(), expect_ok, "failed test {i}");
        }
    }

    #[test]
    fn function_defined_with_var() {
        let code = r#"
        foo = fn(@x) {
            return x
        }
        answer = foo(2)
        "#;
        let (_, errs) = assert_no_err(code);
        assert!(errs[0].message.contains("Define a function with `fn name()` instead") && errs[0].suggestion.is_some());
    }

    #[test]
    fn function_defined_with_var_and_recursive_name() {
        let code = r#"
        foo = fn bar(@x) {
            return x
        }
        answer = foo(2)
        "#;
        let (_, errs) = assert_no_err(code);
        assert!(errs[0].message.contains("Define a function with `fn name()` instead") && errs[0].suggestion.is_some());
    }

    #[test]
    fn test_missing_equals_after_declaration_name() {
        assert_single_fatal("let x\n()", "Expected `=` after `x`", 6, 7);
        assert_single_fatal("const width 42", "Expected `=` after `width`", 12, 14);
        assert_single_fatal("x = 1\nvar y x", "Expected `=` after `y`", 12, 13);
        assert_no_fatal("let x\n= 4");
        assert_no_err("fn f() { return 1 }\nf()\nx = f()");
    }

    #[test]
    fn test_error_keyword_in_variable() {
        assert_err(
            r#"const let = "thing""#,
            "Expected an identifier, but found the reserved keyword `let`.",
            [6, 9],
        );
    }

    #[test]
    fn test_error_keyword_in_fn_name() {
        assert_err(
            r#"fn let = () {}"#,
            "Expected an identifier, but found the reserved keyword `let`.",
            [3, 6],
        );
    }

    #[test]
    fn test_error_keyword_in_fn_args() {
        assert_err(
            r#"fn thing = (let) => {
    return 1
}"#,
            "Expected an identifier, but found the reserved keyword `let`.",
            [12, 15],
        )
    }

    #[test]
    fn bad_imports() {
        assert_err(
            r#"import cube from "../cube.kcl""#,
            "import path may not start with '..'. Cannot reference a parent module or anything outside the bounds of your project.",
            [17, 30],
        );
        assert_err(
            r#"import cube from "/cube.kcl""#,
            "import path may not start with '/' or '\\'. Cannot traverse to something outside the bounds of your project. If this path is inside your project, use a relative path.",
            [17, 28],
        );
        assert_err(
            r#"import cube from "C:\cube.kcl""#,
            "import path may not start with '/' or '\\'. Cannot traverse to something outside the bounds of your project. If this path is inside your project, use a relative path.",
            [17, 30],
        );
        assert_err(
            r#"import cube from "cube/cube.kcl""#,
            "import path to a subdirectory must only refer to main.kcl.",
            [17, 32],
        );
        assert_err(
            r#"import * as foo from "dsfs""#,
            "as is not the 'from' keyword",
            [9, 11],
        );
        assert_err(
            r#"import a from "dsfs" as b"#,
            "unsupported import path format",
            [14, 20],
        );
        assert_err(
            r#"import * from "dsfs" as b"#,
            "unsupported import path format",
            [14, 20],
        );
        assert_err(r#"import a from b"#, "invalid string literal", [14, 15]);
        assert_err(r#"import * "dsfs""#, "\"dsfs\" is not the 'from' keyword", [9, 15]);
        assert_err(r#"import from "dsfs""#, "\"dsfs\" is not the 'from' keyword", [12, 18]);
        assert_err(r#"import "dsfs.kcl" as *"#, "Unexpected token: as", [18, 20]);
        assert_err(r#"import "dsfs""#, "unsupported import path format", [7, 13]);
        assert_err(
            r#"import "foo.bar.kcl""#,
            "Import path is not a valid identifier and must be aliased using `as someName`. For example: `import \"my-part.kcl\" as myPart`",
            [7, 20],
        );
        assert_err(
            r#"import "_foo.kcl""#,
            "Import path is not a valid identifier and must be aliased using `as someName`. For example: `import \"my-part.kcl\" as myPart`",
            [7, 17],
        );
        assert_err(
            r#"import "foo-bar.kcl""#,
            "Import path is not a valid identifier and must be aliased using `as someName`. For example: `import \"my-part.kcl\" as myPart`",
            [7, 20],
        );
    }

    #[test]
    fn invalid_nested_std_import_paths() {
        for path in [
            "std::::lang",
            "std::assembly::",
            "std::a::_invalid::b",
            "std::a::1bad::b",
        ] {
            assert_err_contains(&format!("import \"{path}\""), "invalid path in import statement");
        }
    }

    #[test]
    fn creo_import_paths() {
        for path in ["part.prt", "part.prt.1", "parts/part.PRT.23"] {
            assert_no_err(&format!(r#"import "{path}" as part"#));
        }
    }

    #[test]
    fn import_kcl_with_spaces_in_name_with_alias() {
        let code = r#"import "my file.kcl" as myFile"#;
        let (_, errs) = assert_no_err(code);
        assert!(errs.is_empty(), "found: {errs:#?}");
    }

    #[test]
    fn import_kcl_with_spaces_in_name_without_alias() {
        assert_err_contains(
            r#"import "my file.kcl""#,
            "Import path is not a valid identifier and must be aliased using `as someName`. For example: `import \"my-part.kcl\" as myPart`",
        );
    }

    #[test]
    fn import_kcl_starting_with_name_starting_with_number_without_alias() {
        assert_err_contains(
            r#"import "0th.kcl""#,
            "Import path is not a valid identifier and must be aliased using `as someName`. For example: `import \"my-part.kcl\" as myPart`",
        );
    }

    #[test]
    fn test_module_name() {
        #[track_caller]
        fn assert_mod_name(stmt: &str, name: &str) {
            let tokens = crate::parsing::token::lex(stmt, ModuleId::default()).unwrap();
            let stmt = in_ctx(|| import_stmt(&mut tokens.as_slice())).unwrap();
            assert_eq!(stmt.module_name().unwrap(), name);
        }

        assert_mod_name("import 'foo.kcl'", "foo");
        assert_mod_name("import 'foo.kcl' as bar", "bar");
        assert_mod_name("import 'main.kcl'", "main");
        assert_mod_name("import 'std::assembly::lang'", "lang");
        assert_mod_name("import 'std::a::b::c::d' as nested", "nested");
        assert_mod_name("import 'foo/main.kcl'", "foo");
        assert_mod_name("import 'foo\\bar\\main.kcl'", "bar");
    }

    #[test]
    fn std_fn_decl() {
        let code = r#"/// Compute the cosine of a number (in radians).
///
/// ```
/// exampleSketch = startSketchOn(XZ)
///   |> startProfile(at = [0, 0])
///   |> angledLine(
///        angle = 30,
///        length = 3 / cos(toRadians(30)),
///      )
///   |> yLine(endAbsolute = 0)
///   |> close(%)
///
/// example = extrude(exampleSketch, length = 5)
/// ```
@(impl = std_rust)
export fn cos(num: number(rad)): number(_) {}"#;
        let _ast = crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn warn_import() {
        let some_program_string = r#"import "foo.bad""#;
        let (_, errs) = assert_no_err(some_program_string);
        assert_eq!(errs.len(), 1, "{errs:#?}");
    }

    #[test]
    fn warn_late_settings() {
        let some_program_string = r#"foo = 42
@settings(defaultLengthUnit = mm)
"#;
        let (_, errs) = assert_no_err(some_program_string);
        assert_eq!(errs.len(), 1, "{errs:#?}");
    }

    #[test]
    fn warn_unknown_suffix() {
        let some_program_string = r#"foo = 42_?
"#;
        let (_, errs) = assert_no_err(some_program_string);
        assert_eq!(errs.len(), 1, "{errs:#?}");
    }

    #[test]
    fn fn_decl_uom_ty() {
        let some_program_string = r#"fn foo(x: number(mm)): number(_) { return 1 }"#;
        let (_, errs) = assert_no_fatal(some_program_string);
        assert!(errs.is_empty(), "Expected no errors, found: {errs:?}");
    }

    #[test]
    fn error_underscore() {
        let (_, errs) = assert_no_fatal("_foo(a=_blah, b=_)");
        assert_eq!(errs.len(), 3, "found: {errs:#?}");
    }

    #[test]
    fn error_double_and() {
        let (_, errs) = assert_no_fatal("foo = true && false");
        assert_eq!(errs.len(), 1, "found: {errs:#?}");
        assert!(errs[0].message.contains("`&&`") && errs[0].message.contains("`&`") && errs[0].suggestion.is_some());
    }

    #[test]
    fn error_type_ascription() {
        let (_, errs) = assert_no_fatal("a + b: number");
        assert!(errs.is_empty());
    }

    #[test]
    fn type_source_ranges_include_units_and_array_delimiters() {
        let module_id = ModuleId::from_usize(2);
        for source in [
            "number",
            "number(mm)",
            "[number(mm)]",
            "[number; 3]",
            "[number; 3+]",
            "[[number(mm)]; 2]",
            "[number(mm)] | number(mm)",
        ] {
            let tokens = crate::parsing::token::lex(source, module_id).unwrap();
            let ty = in_ctx(|| type_.parse(tokens.as_slice())).unwrap();
            assert_eq!(
                ty.as_source_range(),
                SourceRange::new(0, source.len(), module_id),
                "{source}"
            );
        }
    }

    #[test]
    fn zero_param_function() {
        let code = r#"
        fn firstPrimeNumber() {
            return 2
        }
        firstPrimeNumber()
        "#;
        let _ast = crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn array() {
        let program = r#"[1, 2, 3]"#;
        let module_id = ModuleId::default();
        let tokens = crate::parsing::token::lex(program, module_id).unwrap();
        let _arr = in_ctx(|| array_elem_by_elem(&mut tokens.as_slice())).unwrap();
    }

    #[test]
    fn array_linesep_trailing_comma() {
        let program = r#"[
            1,
            2,
            3,
        ]"#;
        let module_id = ModuleId::default();
        let tokens = crate::parsing::token::lex(program, module_id).unwrap();
        let _arr = in_ctx(|| array_elem_by_elem(&mut tokens.as_slice())).unwrap();
    }

    #[allow(unused)]
    #[test]
    fn array_linesep_no_trailing_comma() {
        let program = r#"[
            1,
            2,
            3
        ]"#;
        let module_id = ModuleId::default();
        let tokens = crate::parsing::token::lex(program, module_id).unwrap();
        let _arr = in_ctx(|| array_elem_by_elem(&mut tokens.as_slice())).unwrap();
    }

    #[test]
    fn array_no_trailing_comma_with_comment() {
        let program = r#"[
            1, // one
            2, // two
            3  // three
        ]"#;
        let module_id = ModuleId::default();
        let tokens = crate::parsing::token::lex(program, module_id).unwrap();
        let _arr = in_ctx(|| array_elem_by_elem(&mut tokens.as_slice())).unwrap();
    }

    #[test]
    fn array_block_comment_no_whitespace() {
        let program = r#"[1/* comment*/]"#;
        let module_id = ModuleId::default();
        let tokens = crate::parsing::token::lex(program, module_id).unwrap();
        let _arr = in_ctx(|| array_elem_by_elem(&mut tokens.as_slice())).unwrap();
    }

    #[test]
    fn object_no_trailing_comma_with_comment() {
        let program = r#"{
            x=1, // one
            y=2, // two
            z=3  // three
        }"#;
        let module_id = ModuleId::default();
        let tokens = crate::parsing::token::lex(program, module_id).unwrap();
        let _arr = in_ctx(|| object(&mut tokens.as_slice())).unwrap();
    }

    #[test]
    fn object_block_comment_no_whitespace() {
        let program = r#"{x=1/* comment*/}"#;
        let module_id = ModuleId::default();
        let tokens = crate::parsing::token::lex(program, module_id).unwrap();
        let _arr = in_ctx(|| object(&mut tokens.as_slice())).unwrap();
    }

    #[test]
    fn basic_if_else() {
        let some_program_string = "if true {
            3
        } else {
            4
        }";
        let module_id = ModuleId::default();
        let tokens = crate::parsing::token::lex(some_program_string, module_id).unwrap();
        let _res = in_ctx(|| if_expr(&mut tokens.as_slice())).unwrap();
    }

    #[test]
    fn basic_else_if() {
        let some_program_string = "else if true {
            4
        }";
        let module_id = ModuleId::default();
        let tokens = crate::parsing::token::lex(some_program_string, module_id).unwrap();
        let _res = in_ctx(|| else_if(&mut tokens.as_slice())).unwrap();
    }

    #[test]
    fn basic_if_else_if() {
        let some_program_string = "if true {
            3
        } else if true {
            4
        } else {
            5
        }";
        let module_id = ModuleId::default();
        let tokens = crate::parsing::token::lex(some_program_string, module_id).unwrap();
        let _res = in_ctx(|| if_expr(&mut tokens.as_slice())).unwrap();
    }

    #[test]
    fn test_keyword_ok_in_fn_args_return() {
        let some_program_string = r#"fn thing(param) {
    return true
}

thing(false)
"#;
        crate::parsing::top_level_parse(some_program_string).unwrap();
    }

    #[test]
    fn test_mul_if() {
        let some_program_string = r#"10 * if true { 1 } else { 0}"#;
        let tokens = crate::parsing::token::lex(some_program_string, ModuleId::default()).unwrap();
        in_ctx(|| super::binary_expression_tokens.parse(tokens.as_slice())).unwrap();
    }

    #[test]
    fn test_error_define_var_as_function() {
        // TODO: https://github.com/KittyCAD/modeling-app/issues/784
        // Improve this error message.
        // It should say that the compiler is expecting a function expression on the RHS.
        assert_err(r#"fn thing = "thing""#, "Unexpected token: \"thing\"", [11, 18]);
    }

    #[test]
    fn random_words_fail() {
        let test_program = r#"part001 = startSketchOn(-XZ)
    |> startProfile(at = [8.53, 11.8])
    asdasd asdasd
    |> line(at = [11.12, -14.82])
    |> line(at = [-13.27, -6.98])
    |> line(at = [-5.09, 12.33])
    asdasd
"#;
        let _ = crate::parsing::top_level_parse(test_program).unwrap_errs();
    }

    #[test]
    fn test_member_expression_sketch() {
        let some_program_string = r#"fn cube(pos, scale) {
  sg = startSketchOn(XY)
  |> startProfile(pos)
    |> line(at = [0, scale])
    |> line(at = [scale, 0])
    |> line(at = [0, -scale])

  return sg
}

b1 = cube(pos=[0,0], scale=10)
b2 = cube(pos=[3,3], scale=4)

pt1 = b1[0]
pt2 = b2[0]
"#;
        crate::parsing::top_level_parse(some_program_string).unwrap();
    }

    #[test]
    fn test_math_with_stdlib() {
        let some_program_string = r#"d2r = pi() / 2
let other_thing = 2 * cos(3)"#;
        crate::parsing::top_level_parse(some_program_string).unwrap();
    }

    #[test]
    fn test_negative_arguments() {
        let some_program_string = r#"fn box(p, h, l, w) {
 myBox = startSketchOn(XY)
    |> startProfile(p)
    |> line(at = [0, l])
    |> line(at = [w, 0])
    |> line(at = [0, -l])
    |> close()
    |> extrude(length=h)

  return myBox
}
let myBox = box(p=[0,0], h=-3, l=-16, w=-10)
"#;
        crate::parsing::top_level_parse(some_program_string).unwrap();
    }

    #[test]
    fn kw_fn() {
        for input in ["val = foo(x, y = z)", "val = foo(y = z)"] {
            let module_id = ModuleId::default();
            let tokens = crate::parsing::token::lex(input, module_id).unwrap();
            in_ctx(|| super::program.parse(tokens.as_slice())).unwrap();
        }
    }

    #[test]
    fn test_parse_empty_tag_brace() {
        let some_program_string = r#"startSketchOn(XY)
    |> startProfile(at = [0, 0])
    |> line(%, $)
    "#;
        assert_err(some_program_string, "Tag names must not be empty", [67, 68]);
    }
    #[test]
    fn test_parse_empty_tag_whitespace() {
        let some_program_string = r#"startSketchOn(XY)
    |> startProfile(at = [0, 0])
    |> line(%, $ ,01)
    "#;
        assert_err(some_program_string, "Tag names must not be empty", [67, 68]);
    }

    #[test]
    fn test_parse_empty_tag_comma() {
        let some_program_string = r#"startSketchOn(XY)
    |> startProfile(at = [0, 0])
    |> line(%, $,)
    "#;
        assert_err(some_program_string, "Tag names must not be empty", [67, 68]);
    }
    #[test]
    fn test_parse_tag_starting_with_digit() {
        let some_program_string = r#"
    startSketchOn(XY)
    |> startProfile(at = [0, 0])
    |> line(%, $01)"#;
        assert_err(
            some_program_string,
            "Tag names must not start with a number. Tag starts with `01`",
            [72, 74],
        );
    }
    #[test]
    fn test_parse_tag_including_digit() {
        let some_program_string = r#"
    startSketchOn(XY)
    |> startProfile(at = [0, 0])
    |> line(%, tag = $var01)"#;
        assert_no_err(some_program_string);
    }

    #[test]
    fn test_parse_param_bool_default() {
        let some_program_string = r#"fn patternTransform(
  use_original?: boolean = false,
) {}"#;
        assert_no_err(some_program_string);
    }

    #[test]
    fn parse_function_types() {
        let code = r#"@settings(experimentalFeatures = allow)
foo = x: fn
foo = x: fn(number)
fn foo(x: fn(): number): fn { return 0 }
fn foo(x: fn(a, b: number(mm), c: d): number(Angle)): fn { return 0 }
type fn
type foo = fn
type foo = fn(a: string, b: { f: fn(): any })
type foo = fn(a: string, b: {})
type foo = fn(a: string, b: { })
type foo = fn([fn])
type foo = fn(fn, f: fn(number(_))): [fn([any]): string]
    "#;
        assert_no_err(code);
    }

    #[test]
    fn qualified_type_path_in_parameter_types() {
        assert_no_err("fn labeled(@o: view::Orientation) {}\nfn unlabeled(o: view::Orientation) {}");
    }

    #[test]
    fn qualified_type_path_in_return_type() {
        assert_no_err("fn front(): view::Orientation {}");
    }

    #[test]
    fn qualified_type_path_in_type_alias() {
        assert_no_err("@settings(experimentalFeatures = allow)\ntype Front = view::Orientation");
    }

    #[test]
    fn qualified_type_path_in_ascription() {
        assert_no_err("front = orientation: view::Orientation");
    }

    #[test]
    fn qualified_type_path_in_union_member() {
        assert_no_err("@settings(experimentalFeatures = allow)\ntype Direction = view::Orientation | math::Axis");
    }

    #[test]
    fn qualified_type_path_in_array_element() {
        assert_no_err("@settings(experimentalFeatures = allow)\ntype Views = [view::Orientation; 3]");
    }

    #[test]
    fn qualified_type_path_in_object_field() {
        assert_no_err("@settings(experimentalFeatures = allow)\ntype View = { front: view::Orientation }");
    }

    #[test]
    fn qualified_type_path_in_function_type() {
        assert_no_err(
            "@settings(experimentalFeatures = allow)\ntype Mapper = fn(view::Orientation, axis: math::Axis): view::Orientation",
        );
    }

    #[test]
    fn qualified_type_path_in_ascription_binary_lookahead() {
        assert_no_err("x: a::b > 1");
    }

    #[test]
    fn qualified_type_path_named_number_is_not_a_primitive() {
        let tokens = crate::parsing::token::lex("view::number", ModuleId::default()).unwrap();
        let ty = in_ctx(|| type_.parse(tokens.as_slice())).unwrap();

        let Type::Named { name } = &*ty else {
            panic!("expected a named type, found {ty:?}");
        };
        assert_eq!(name.path.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["view"]);
        assert_eq!(name.name.name, "number");
        assert_eq!(ty.to_string(), "view::number");
        assert_eq!(ty.human_friendly_type(), "a value with type `view::number`");
    }

    #[test]
    fn qualified_type_path_rejects_numeric_suffix() {
        assert_err(
            "fn front(@o: view::Orientation(mm)) {}",
            "Numeric suffixes cannot be applied to qualified type names",
            [13, 30],
        );
    }

    #[test]
    fn qualified_type_path_rejects_absolute_path() {
        let code = "fn front(@o: ::view::Orientation) {}";
        let result = crate::parsing::top_level_parse(code);
        let errors = result.unwrap_errs().collect::<Vec<_>>();

        assert_eq!(errors.len(), 1, "found errors: {errors:#?}");
        assert_eq!(errors[0].message, ABSOLUTE_PATHS_NOT_SUPPORTED);
    }

    #[test]
    fn experimental() {
        let code = r#"4 as foo"#;
        assert_err(code, "Use of `as` for tagging expressions is experimental", [5, 8]);

        let code = r#"@settings(experimentalFeatures = allow)
4 as foo
    "#;
        assert_no_err(code);

        let code = r#"@settings(experimentalFeatures = warn)
4 as foo
    "#;
        let (_, errs) = assert_no_err(code);
        assert_eq!(errs.len(), 1);
    }

    #[test]
    fn never_type_requires_v3() {
        for (settings, version) in [
            ("", "1.0"),
            ("@settings(kclVersion = 1.0, experimentalFeatures = allow)\n", "1.0"),
            ("@settings(kclVersion = 2.0, experimentalFeatures = allow)\n", "2.0"),
        ] {
            for body in [
                "fn stop(): never {}",
                "fn accept(@stop: fn(): never) {}",
                "type impossible = never",
            ] {
                let code = format!("{settings}{body}");
                let start = code.find("never").unwrap();
                assert_err(
                    &code,
                    &format!("The `never` type requires KCL 3.0-preview, but this program uses KCL {version}."),
                    [start, start + "never".len()],
                );
            }
        }

        assert_no_err("@settings(kclVersion = \"3.0-preview\")\nfn stop(): never {}");
        assert_no_err("never = 1\nvalue = never\nmessage = \"never\"");
        assert_no_err("fn stop(): never {}\n@settings(kclVersion = \"3.0-preview\")");
        let code = "@settings(kclVersion = \"3.0-preview\")\n@settings(kclVersion = 2.0)\nfn stop(): never {}";
        let start = code.find("never").unwrap();
        assert_err(
            code,
            "The `never` type requires KCL 3.0-preview, but this program uses KCL 2.0.",
            [start, start + "never".len()],
        );
    }

    fn assert_enum(program: &Node<Program>, index: usize) -> (&Node<TypeDeclaration>, &EnumDeclaration) {
        let BodyItem::TypeDeclaration(decl) = &program.body[index] else {
            panic!("expected a type declaration, found {:?}", program.body[index]);
        };
        let TypeDeclarationDefinition::Enum(e) = &decl.definition else {
            panic!("expected an enum definition, found {:?}", decl.definition);
        };
        (decl, e)
    }

    #[test]
    fn parse_enum_basic() {
        let code = r#"@settings(experimentalFeatures = allow)
type Color { | Red | Green | Blue }
"#;
        let (program, _) = assert_no_err(code);
        let (decl, e) = assert_enum(&program, 0);
        assert_eq!(decl.name.name, "Color");
        assert_eq!(decl.visibility, ItemVisibility::Default);
        let names: Vec<_> = e.variants.iter().map(|v| v.name.name.as_str()).collect();
        assert_eq!(names, ["Red", "Green", "Blue"]);
        assert!(e.non_code_meta.is_empty());
        // A variant's range covers its arm, from `|` through the name.
        let red = &e.variants[0];
        assert_eq!(&code[red.start..red.end], "| Red");
        // The declaration's range covers the whole body.
        assert_eq!(&code[decl.start..decl.end], "type Color { | Red | Green | Blue }");
    }

    #[test]
    fn parse_enum_export() {
        let code = r#"@settings(experimentalFeatures = allow)
export type Color { | Red }
"#;
        let (program, _) = assert_no_err(code);
        let (decl, e) = assert_enum(&program, 0);
        assert_eq!(decl.visibility, ItemVisibility::Export);
        assert_eq!(e.variants.len(), 1);
    }

    #[test]
    fn parse_enum_no_variants() {
        let code = r#"@settings(experimentalFeatures = allow)
type Empty { | }
"#;
        let (program, _) = assert_no_err(code);
        let (_, e) = assert_enum(&program, 0);
        assert!(e.variants.is_empty());
        assert!(e.non_code_meta.is_empty());
    }

    #[test]
    fn parse_enum_no_variants_with_comments() {
        let code = r#"@settings(experimentalFeatures = allow)
type Empty { /* a */ | /* b */ }
"#;
        let (program, _) = assert_no_err(code);
        let (_, e) = assert_enum(&program, 0);
        assert!(e.variants.is_empty());
        let comments: Vec<_> = e
            .non_code_meta
            .start_nodes
            .iter()
            .map(|nc| match &nc.value {
                NonCodeValue::BlockComment { value, .. } => value.as_str(),
                other => panic!("expected a block comment, found {other:?}"),
            })
            .collect();
        assert_eq!(comments, ["a", "b"]);
    }

    #[test]
    fn parse_enum_brace_on_next_line() {
        // Like a type alias' `=`, the enum body may start on a later line.
        let code = "@settings(experimentalFeatures = allow)
type Color
{ | Red }
";
        let (program, _) = assert_no_err(code);
        let (_, e) = assert_enum(&program, 0);
        assert_eq!(e.variants.len(), 1);
    }

    #[test]
    fn parse_enum_followed_by_code() {
        let code = r#"@settings(experimentalFeatures = allow)
type Color { | Red | Green }
x = 1
"#;
        let (program, _) = assert_no_err(code);
        assert_enum(&program, 0);
        assert_eq!(program.body.len(), 2);
    }

    #[test]
    fn parse_enum_comments() {
        let code = r#"@settings(experimentalFeatures = allow)
type Color {
  // before red
  | Red // after red
  | /* inside green arm */ Green

  | Blue
  // trailing
}
"#;
        let (program, _) = assert_no_err(code);
        let (_, e) = assert_enum(&program, 0);
        let names: Vec<_> = e.variants.iter().map(|v| v.name.name.as_str()).collect();
        assert_eq!(names, ["Red", "Green", "Blue"]);

        // Comments directly above an arm, or between its `|` and name, are
        // strongly associated with the variant.
        assert_eq!(e.variants[0].pre_comments, vec!["// before red".to_owned()]);
        assert_eq!(e.variants[1].pre_comments, vec!["/* inside green arm */".to_owned()]);
        assert!(e.variants[2].pre_comments.is_empty());

        // A comment on the same line as a variant stays inline with it.
        let after_red = &e.non_code_meta.non_code_nodes[&0];
        assert!(
            matches!(&after_red[0].value, NonCodeValue::InlineComment { value, .. } if value == "after red"),
            "found {after_red:?}"
        );
        // The deliberate blank line between Green and Blue is preserved.
        let after_green = &e.non_code_meta.non_code_nodes[&1];
        assert!(
            matches!(&after_green[0].value, NonCodeValue::NewLine),
            "found {after_green:?}"
        );
        // A comment after the last variant belongs to the declaration.
        let after_blue = &e.non_code_meta.non_code_nodes[&2];
        assert!(
            matches!(&after_blue[0].value, NonCodeValue::BlockComment { value, .. } if value == "trailing"),
            "found {after_blue:?}"
        );
    }

    #[test]
    fn aliases_and_enums_have_no_parser_experimental_diagnostic() {
        for declaration in ["type Color { | Red }", "type Distance = number(mm)"] {
            for settings in ["", "@settings(experimentalFeatures = warn)\n"] {
                let (_, issues) = assert_no_err(&format!("{settings}{declaration}"));
                assert!(issues.is_empty(), "declaration: {declaration}; issues: {issues:?}");
            }
        }
    }

    #[test]
    fn enum_body_rejections() {
        // An empty body still needs the arm marker which classifies the
        // declaration as an enum.
        assert_err(
            "type Empty { }",
            "An enum without variants still needs its arm marker; write it as `{ | }`",
            [13, 14],
        );

        // The first variant must have its arm marker.
        assert_err("type Color { Red }", "Enum variants must each begin with `|`", [13, 16]);

        // Commas do not separate variants.
        assert_err(
            "type Color { | Red, Green }",
            "Commas are not used between enum variants; each variant begins with `|`",
            [18, 19],
        );

        // Every later variant must have its arm marker too.
        assert_err(
            "type Color { | Red Green }",
            "Enum variants must each begin with `|`",
            [19, 24],
        );

        // Payload variants are planned, but not part of enum V1.
        assert_err(
            "type Color { | Red(1) }",
            "Enum variants with payloads are not supported yet",
            [18, 19],
        );

        // Variant annotations (`@repr`) follow in a later round.
        assert_err(
            "type Color { | @repr(1) Red }",
            "Annotations on enum variants, such as `@repr(...)`, are not supported yet",
            [15, 20],
        );

        // Generic enum declarations follow with parametric polymorphism.
        assert_err(
            "type Option(T) { | None }",
            "Generic enum declarations are not supported yet",
            [11, 14],
        );

        // An arm marker must be followed by a variant name; only the
        // standalone marker of an empty enum stands alone.
        assert_err("type Color { | | }", "Expected a variant name after `|`", [15, 16]);
        assert_err("type Color { | Red | }", "Expected a variant name after `|`", [21, 22]);

        // An unclosed enum body.
        assert_err(
            "type Color { | Red",
            "This enum body is never closed; expected `}`",
            [18, 18],
        );
    }

    #[test]
    fn enum_outer_comment_rejections() {
        // Comments between `type` and the name are rejected, exactly as for
        // alias and bare type declarations.
        assert_err(
            "type /* c */ Color { | Red }",
            "Expected an identifier, but found a comment.",
            [5, 12],
        );

        // A comment between the name and the body stops definition detection
        // (alias and enum alike), leaving a bare declaration followed by an
        // unparsable `{...}` statement.
        let code = r#"@settings(experimentalFeatures = allow)
type Color /* c */ { | Red }
"#;
        assert_err(code, "Unexpected token: {", [59, 60]);
    }

    #[test]
    fn identifier_from_keyword_token_names_the_keyword() {
        // The keyword branch reports which reserved keyword was found.
        let token = Token::from_range(0..3, ModuleId::from_usize(0), TokenType::Keyword, "let".to_owned());
        let err = Node::<Identifier>::try_from(token).unwrap_err();
        assert_eq!(
            err.message,
            "Expected an identifier, but found the reserved keyword `let`."
        );
    }

    #[test]
    fn identifier_from_comment_token_reports_a_comment() {
        // A comment is never a keyword; the old fallback quoted the comment body
        // as if it were the keyword's name. Regression test for `type /* c */ Color`.
        for token_type in [TokenType::BlockComment, TokenType::LineComment] {
            let token = Token::from_range(0..7, ModuleId::from_usize(0), token_type, "/* c */".to_owned());
            let err = Node::<Identifier>::try_from(token).unwrap_err();
            assert_eq!(err.message, "Expected an identifier, but found a comment.");
        }
    }

    #[test]
    fn identifier_from_other_token_names_what_was_found() {
        // Any other non-word token names the offending value rather than claiming
        // a reserved keyword.
        for (token_type, value) in [
            (TokenType::Number, "42"),
            (TokenType::Brace, "{"),
            (TokenType::Operator, "+"),
        ] {
            let token = Token::from_range(0..value.len(), ModuleId::from_usize(0), token_type, value.to_owned());
            let err = Node::<Identifier>::try_from(token).unwrap_err();
            assert_eq!(err.message, format!("Expected an identifier, but found `{value}`."));
        }
    }

    #[test]
    fn bare_type_decl_followed_by_object_literal_is_an_enum_error() {
        // A `{` after a type declaration's name is committed to as an enum
        // body (like `=` commits to an alias), even across a newline, so it
        // cannot be a separate object-literal expression statement.
        assert_err(
            "type Foo\n{ a = 1 }",
            "Enum variants must each begin with `|`",
            [11, 12],
        );
    }

    #[test]
    fn test_parse_tag_starting_with_bang() {
        let some_program_string = r#"startSketchOn(XY)
    |> startProfile(at = [0, 0])
    |> line(%, $!var,01)
    "#;
        assert_err(some_program_string, "Tag names must not start with a bang", [67, 68]);
    }
    #[test]
    fn test_parse_tag_starting_with_dollar() {
        let some_program_string = r#"startSketchOn(XY)
    |> startProfile(at = [0, 0])
    |> line(%, $$,01)
    "#;
        assert_err(some_program_string, "Tag names must not start with a dollar", [67, 68]);
    }
    #[test]
    fn test_parse_tag_starting_with_fn() {
        let some_program_string = r#"startSketchOn(XY)
    |> startProfile(at = [0, 0])
    |> line(%, $fn,01)
    "#;
        assert_err(some_program_string, "Tag names must not start with a keyword", [67, 69]);
    }
    #[test]
    fn test_parse_tag_starting_with_a_comment() {
        let some_program_string = r#"startSketchOn(XY)
    |> startProfile(at = [0, 0])
    |> line(%, $//
    ,01)
    "#;
        assert_err(
            some_program_string,
            "Tag names must not start with a lineComment",
            [67, 69],
        );
    }

    #[test]
    fn test_parse_tag_with_reserved_in_middle_works() {
        let some_program_string = r#"
    startSketchOn(XY)
    |> startProfile(at = [0, 0])
    |> line(end = [5, 5], tag = $sketching)
    "#;
        assert_no_err(some_program_string);
    }

    #[test]
    fn test_parse_fn_call_then_field() {
        let some_program_string = "myFunction().field";
        let module_id = ModuleId::default();
        let tokens = crate::parsing::token::lex(some_program_string, module_id).unwrap(); // Updated import path
        let actual = in_ctx(|| expression.parse(tokens.as_slice())).unwrap();
        let Expr::MemberExpression(_expr) = actual else {
            panic!("expected member expression")
        };
    }

    #[test]
    fn test_parse_array_missing_closing_bracket() {
        let some_program_string = r#"
sketch001 = startSketchOn(XZ) |> startProfile(at = [90.45, 119.09)"#;
        assert_err(
            some_program_string,
            "Encountered an unexpected character(s) before finding a closing bracket(`]`) for the array",
            [52, 60],
        );
    }
    #[test]
    fn test_parse_array_missing_comma() {
        let some_program_string = r#"
sketch001 = startSketchOn(XZ) |> startProfile(at = [90.45 119.09])"#;
        assert_err(
            some_program_string,
            "Unexpected character encountered. You might be missing a comma in between elements.",
            [53, 66],
        );
    }
    #[test]
    fn test_parse_array_reserved_word_early_exit() {
        // since there is an early exit if encountering a reserved word, the error should be about
        // that and not the missing comma
        let some_program_string = r#"
sketch001 = startSketchOn(XZ) |> startProfile(at = [90.45 $struct])"#;
        assert_err(
            some_program_string,
            "Encountered an unexpected character(s) before finding a closing bracket(`]`) for the array",
            [52, 53],
        );
    }

    #[test]
    fn test_parse_array_random_brace() {
        let some_program_string = r#"
sketch001 = startSketchOn(XZ) |> startProfile(at = [}])"#;
        assert_err(
            some_program_string,
            "Encountered an unexpected character(s) before finding a closing bracket(`]`) for the array",
            [52, 53],
        );
    }

    #[test]
    fn test_parse_object_missing_closing_brace() {
        let some_program_string = r#"{
            foo = bar,"#;

        assert_err(
            some_program_string,
            "Encountered an unexpected character(s) before finding a closing brace(`}`) for the object",
            [0, 23],
        );
    }
    #[test]
    fn test_parse_object_reserved_word_early_exit() {
        // since there is an early exit if encountering a reserved word, the error should be about
        // that and not the missing comma
        let some_program_string = r#"{bar = foo struct = man}"#;

        assert_err(
            some_program_string,
            "Encountered an unexpected character(s) before finding a closing brace(`}`) for the object",
            [0, 1],
        );
    }
    #[test]
    fn test_parse_object_missing_comma() {
        let some_program_string = r#"{
            foo = bar,
            bar = foo
            bat = man
        }"#;

        assert_err(
            some_program_string,
            "Unexpected character encountered. You might be missing a comma in between properties.",
            [37, 78],
        );
    }

    #[test]
    fn test_parse_object_missing_comma_one_line() {
        let some_program_string = r#"{bar = foo bat = man}"#;

        assert_err(
            some_program_string,
            "Unexpected character encountered. You might be missing a comma in between properties.",
            [1, 21],
        );
    }

    #[test]
    fn test_parse_object_random_bracket() {
        let some_program_string = r#"{]}"#;

        assert_err(
            some_program_string,
            "Encountered an unexpected character(s) before finding a closing brace(`}`) for the object",
            [0, 1],
        );
    }

    #[test]
    fn test_parse_object_shorthand_missing_comma() {
        let some_program_string = r#"
bar = 1
        {
            foo = bar,
            bar
            bat = man
        }"#;

        assert_err(
            some_program_string,
            "Unexpected character encountered. You might be missing a comma in between properties.",
            [54, 89],
        );
    }

    #[test]
    fn test_unary_not_on_keyword_bool() {
        let some_program_string = r#"!true"#;
        let module_id = ModuleId::default();
        let tokens = crate::parsing::token::lex(some_program_string, module_id).unwrap(); // Updated import path
        let actual = match in_ctx(|| unary_expression.parse(tokens.as_slice())) {
            // Use tokens.as_slice() for parsing
            Ok(x) => x,
            Err(e) => panic!("{e:?}"),
        };
        assert_eq!(actual.operator, UnaryOperator::Not);
        crate::parsing::top_level_parse(some_program_string).unwrap(); // Updated import path
    }

    #[test]
    fn test_comments_in_args() {
        // This currently fails because there's no trailing comma between the
        // z = 1 and the comment which follows.
        // We should tolerate that though, if it's the last argument.
        let code = r#"x = rectangle(
  recessSketch,
  x = [cx, cy],
  y = 1, // y component
  z = 1 // axial thickness
)"#;
        let _result = crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn test_comments_and_block_in_args() {
        let code = r#"shape = rectangle(
  recessSketch,
  x = [cx, cy],
  y = 1,
  z = 1 /* axial thickness */
  // finishing comment
  /* block metadata */
)"#;
        crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn test_array_multiple_trailing_comments() {
        let code = r#"points = [
  0,
  1,
  2 // radial segment
  // keep origin
  /* padding */
]"#;
        crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn test_object_multiple_trailing_comments() {
        let code = r#"config = {
  width = 10,
  height = 5,
  depth = 3 // final face depth
  // allow taper
  /* tolerance */
}"#;
        crate::parsing::top_level_parse(code).unwrap();
    }

    #[test]
    fn test_sensible_error_when_missing_comma_between_fn_args() {
        let program_source = "startSketchOn(XY)
|> arc(
    endAbsolute = [0, 50]
    interiorAbsolute = [-50, 0]
)";
        let expected_src_start = program_source.find("]").unwrap();
        let tokens = crate::parsing::token::lex(program_source, ModuleId::default()).unwrap();
        ParseContext::init();
        let err = program
            .parse(tokens.as_slice())
            .expect_err("Program succeeded, but it should have failed");
        let cause = err
            .inner()
            .cause
            .as_ref()
            .expect("Found an error, but there was no cause. Add a cause.");
        assert_eq!(cause.message, "Missing comma between arguments, try adding a comma in",);
        assert_eq!(cause.source_range.start() - 1, expected_src_start);
    }

    #[test]
    fn test_sensible_error_when_operation_undefined_in_sketch_block() {
        let program_source = "sketch(on = XY) {
  line001 = line(start = [var 0mm, var 0mm], end = [var 0mm, var 1mm])
  distance([line001.start, line001.end]) = 5mm
}";
        let expected_src_start = program_source.find("= 5mm").unwrap();
        let tokens = crate::parsing::token::lex(program_source, ModuleId::default()).unwrap();
        ParseContext::init();
        let err = program
            .parse(tokens.as_slice())
            .expect_err("Program succeeded, but it should have failed");
        let cause = err
            .inner()
            .cause
            .as_ref()
            .expect("Found an error, but there was no cause. Add a cause.");
        assert_eq!(cause.source_range.start(), expected_src_start);
        assert_eq!(cause.message, ERR_INVALID_ASSIGNMENT_IN_SKETCH_BLOCK,);
    }

    #[test]
    fn test_sensible_error_when_missing_rhs_of_kw_arg() {
        for (i, program) in ["f(x, y=)"].into_iter().enumerate() {
            let tokens = crate::parsing::token::lex(program, ModuleId::default()).unwrap();
            let err = in_ctx(|| fn_call_kw.parse(tokens.as_slice())).unwrap_err();
            let cause = err.inner().cause.as_ref().unwrap();
            assert_eq!(
                cause.message, "This argument has a label, but no value. Put some value after the equals sign",
                "failed test {i}: {program}"
            );
            assert_eq!(
                cause.source_range.start(),
                program.find("y").unwrap(),
                "failed test {i}: {program}"
            );
        }
    }

    #[test]
    fn test_sensible_error_when_unexpected_token_in_fn_call() {
        let program_source = "1
|> extrude(
  length=depth,
})";
        let expected_src_start = program_source.find("}").expect("Program should have an extraneous }");
        let tokens = crate::parsing::token::lex(program_source, ModuleId::default()).unwrap();
        ParseContext::init();
        let err = program.parse(tokens.as_slice()).unwrap_err();
        let cause = err
            .inner()
            .cause
            .as_ref()
            .expect("Found an error, but there was no cause. Add a cause.");
        assert_eq!(cause.message, "There was an unexpected `}`. Try removing it.",);
        assert_eq!(cause.source_range.start(), expected_src_start);
    }

    #[test]
    fn test_stray_bracket_after_labeled_argument() {
        assert_single_fatal(
            "f(x = 1\n  ], y = 2)",
            "There was an unexpected `]`. Try removing it.",
            10,
            11,
        );
    }

    #[test]
    fn test_sensible_error_when_using_keyword_as_arg_label() {
        for (i, program) in ["pow(2, fn = 8)"].into_iter().enumerate() {
            let tokens = crate::parsing::token::lex(program, ModuleId::default()).unwrap();
            let err = match in_ctx(|| fn_call_kw.parse(tokens.as_slice())) {
                Err(e) => e,
                Ok(_ast) => {
                    panic!("Expected this to error but it didn't");
                }
            };
            let cause = err.inner().cause.as_ref().unwrap();
            assert_eq!(
                cause.message, "`fn` is not the name of an argument (it's a reserved keyword)",
                "failed test {i}: {program}"
            );
            assert_eq!(
                cause.source_range.start(),
                program.find("fn").unwrap(),
                "failed test {i}: {program}"
            );
        }
    }

    #[test]
    fn test_sensible_error_when_missing_rhs_of_obj_property() {
        for (i, program) in ["{x = 1, y =}"].into_iter().enumerate() {
            let tokens = crate::parsing::token::lex(program, ModuleId::default()).unwrap();
            let err = in_ctx(|| object.parse(tokens.as_slice())).unwrap_err();
            let cause = err.inner().cause.as_ref().unwrap();
            assert_eq!(
                cause.message, "This property has a label, but no value. Put some value after the equals sign",
                "failed test {i}: {program}"
            );
            assert_eq!(
                cause.source_range.start(),
                program.rfind('=').unwrap(),
                "failed test {i}: {program}"
            );
        }
    }

    #[test]
    fn test_sensible_error_duplicated_args() {
        let program = r#"f(arg = 1, normal = 44, arg = 2)"#;
        let (_, mut errs) = assert_no_fatal(program);
        assert_eq!(errs.len(), 1);
        let err = errs.pop().unwrap();
        assert_eq!(
            err.message,
            "You've used the parameter labelled 'arg' 2 times in a single function call. You can only set each parameter once! Remove all but one use.",
        );
    }

    #[test]
    fn test_sensible_error_when_missing_else() {
        let program_source = "x = if (true) { 2 }";
        let expected_src_start = program_source.find("if").unwrap();
        let cause = must_fail_compilation(program_source);
        assert!(!cause.was_fatal);
        assert_eq!(cause.err.message, MISSING_ELSE);
        assert_eq!(cause.err.source_range.start(), expected_src_start);
    }

    #[test]
    fn test_cannot_declare_vars_with_special_kcl_prefix() {
        let program_source = "__kcl = 2";
        let expected_src_start = program_source.find("_").unwrap();
        let expected_src_end = expected_src_start + "__kcl".len();
        let cause = must_fail_compilation(program_source);
        assert!(!cause.was_fatal);
        assert!(cause.err.message.contains("reserved name"));
        assert_eq!(cause.err.source_range.start(), expected_src_start);
        assert_eq!(cause.err.source_range.end(), expected_src_end);
    }

    #[test]
    fn test_sensible_error_when_using_keyword_as_object_key() {
        let source = r#"material = {
  type = "Steel 45"
}"#;
        let expected_src_start = source.find("type").unwrap();
        let cause = must_fail_compilation(source);
        assert!(cause.was_fatal);
        assert_eq!(
            cause.err.message,
            "Expected an identifier, but found the reserved keyword `type`."
        );
        assert_eq!(cause.err.source_range.start(), expected_src_start);
    }

    struct MustFail {
        err: CompilationIssue,
        was_fatal: bool,
    }

    fn must_fail_compilation(program_source: &str) -> MustFail {
        let tokens = crate::parsing::token::lex(program_source, ModuleId::default()).unwrap();
        ParseContext::init();
        match program.parse(tokens.as_slice()) {
            // Fatal parse error
            Err(e) => {
                let err = e
                    .into_inner()
                    .cause
                    .expect("found a parse error, but no cause. Add a cause.");
                MustFail { err, was_fatal: true }
            } // Nonfatal parse error
            Ok(_) => {
                let mut e = None;
                CTXT.with_borrow(|v| e = v.clone().map(|ctxt| ctxt.errors));
                let err = e
                    .unwrap()
                    .first()
                    .expect("Program succeeded, but it should have failed")
                    .to_owned();
                MustFail { err, was_fatal: false }
            }
        }
    }

    #[test]
    fn is_comment_boundary_right() {
        let program_source = r#"dog = 42

// nice
"#;
        let module_id = crate::ModuleId::default();
        let tokens = crate::parsing::token::lex(program_source, module_id).unwrap();
        ParseContext::init();
        let program = match program.parse(tokens.as_slice()) {
            Ok(x) => x,
            Err(e) => panic!("could not parse test: {e:?}"),
        };

        // Find the comment, i.e. `// nice`
        let comment = program.non_code_meta.non_code_nodes.get(&0).unwrap();
        let comment = comment
            .iter()
            .find(|node| matches!(node.value, NonCodeValue::BlockComment { .. }))
            .expect("expected a block comment node");
        assert_eq!(
            comment.value,
            NonCodeValue::BlockComment {
                value: "nice".to_owned(),
                style: CommentStyle::Line
            }
        );

        // The comment should start at the first / in `// nice`,
        // as that is where the comment actually starts.
        let comment_starts_at = program_source.as_bytes()[comment.start] as char;
        let comment_ends_at = program_source.as_bytes()[comment.end] as char;
        assert_eq!(comment_starts_at, '/');
        assert_eq!(comment_ends_at, '\n');
    }

    #[test]
    fn test_if_is_in_comment() {
        let code = r#"x = 4

// hewwo"#;
        let ast = crate::parsing::top_level_parse(code).unwrap();
        // First line is chars 0 to 5 (inclusive).
        // Second line (an empty line) is just char 6, '\n'.
        // It is not a comment. It is a newline.
        assert!(!ast.in_comment(6));
        // The following line should be a comment.
        assert!(ast.in_comment(7));
    }

    #[test]
    fn test_sensible_error_when_missing_else_brace() {
        let program_source = "x = if (true) { 2 } else ";
        let expected_src_start = program_source.find("else").unwrap();
        let cause = must_fail_compilation(program_source);
        assert!(!cause.was_fatal);
        assert_eq!(cause.err.message, ELSE_STRUCTURE);
        assert_eq!(cause.err.source_range.start(), expected_src_start);
    }

    #[test]
    fn test_sensible_error_when_does_not_end_in_expr() {
        let program_source = "x = if (true) { 2 } else {y = 3}";
        let expected_src_start = program_source.find("else").unwrap();
        let cause = must_fail_compilation(program_source);
        assert!(!cause.was_fatal);
        assert_eq!(cause.err.message, ELSE_MUST_END_IN_EXPR);
        assert_eq!(cause.err.source_range.start(), expected_src_start);
    }

    #[test]
    fn test_if_expr_in_pipeline() {
        let code = r#"0
|> if true {
  f(%)
} else {
  f(%)
}"#;
        let _result = crate::parsing::top_level_parse(code).unwrap();
    }
}

#[cfg(test)]
mod snapshot_math_tests {
    use super::*;

    // This macro generates a test function with the given function name.
    // The macro takes a KCL program, ensures it tokenizes and parses, then compares
    // its parsed AST to a snapshot (kept in this repo in a file under snapshots/ dir)
    macro_rules! snapshot_test {
        ($func_name:ident, $test_kcl_program:expr_2021) => {
            #[test]
            fn $func_name() {
                let module_id = crate::ModuleId::default();
                let tokens = crate::parsing::token::lex($test_kcl_program, module_id).unwrap();
                ParseContext::init();

                let actual = match binary_expression.parse(tokens.as_slice()) {
                    Ok(x) => x,
                    Err(_e) => panic!("could not parse test"),
                };
                insta::assert_json_snapshot!(actual);
                let _ = ParseContext::take();
            }
        };
    }

    snapshot_test!(a, "1 + 2");
    snapshot_test!(b, "1+2");
    snapshot_test!(c, "1 -2");
    snapshot_test!(d, "1 + 2 * 3");
    snapshot_test!(e, "1 * ( 2 + 3 )");
    snapshot_test!(f, "1 * ( 2 + 3 ) / 4");
    snapshot_test!(g, "1 + ( 2 + 3 ) / 4");
    snapshot_test!(h, "1 * (( 2 + 3 ) / 4 + 5 )");
    snapshot_test!(i, "1 * ((( 2 + 3 )))");
    snapshot_test!(j, "distance * p * FOS * 6 / (sigmaAllow * width)");
    snapshot_test!(k, "2 + (((3)))");
}

#[cfg(test)]
mod snapshot_tests {
    use super::*;

    // This macro generates a test function with the given function name.
    // The macro takes a KCL program, ensures it tokenizes and parses, then compares
    // its parsed AST to a snapshot (kept in this repo in a file under snapshots/ dir)
    macro_rules! snapshot_test {
        ($func_name:ident, $test_kcl_program:expr_2021) => {
            #[test]
            fn $func_name() {
                let module_id = crate::ModuleId::default();
                println!("{}", $test_kcl_program);
                let tokens = crate::parsing::token::lex($test_kcl_program, module_id).unwrap();
                print_tokens(tokens.as_slice());
                ParseContext::init();
                let actual = match program.parse(tokens.as_slice()) {
                    Ok(x) => x,
                    Err(e) => panic!("could not parse test: {e:?}"),
                };
                let mut settings = insta::Settings::clone_current();
                settings.set_sort_maps(true);
                settings.bind(|| {
                    insta::assert_json_snapshot!(actual);
                });
                let _ = ParseContext::take();
            }
        };
    }

    snapshot_test!(
        a,
        r#"boxSketch = startSketchOn(XY)
    |> startProfileAt(at = [0, 0])
    |> line(at = [0, 10])
    |> tangentialArc(end = [-5, 5])
    |> line(at = [5, -15])
    |> extrude(length=10)
"#
    );
    snapshot_test!(b, "myVar = min(x=5 , y=-legLen(5, z=4))"); // Space before comma

    snapshot_test!(c, "myVar = min(x=-legLen(a=5, b=4), y=5)");
    snapshot_test!(d, "myVar = 5 + 6 |> myFunc(45)");
    snapshot_test!(e, "x = 1 * (3 - 4)");
    snapshot_test!(f, r#"x = 1 // this is an inline comment"#);
    snapshot_test!(
        g,
        r#"fn x() {
        return sg
        return sg
      }"#
    );
    snapshot_test!(d2, r#"x = -leg2 + thickness"#);
    snapshot_test!(
        h,
        r#"obj = { a = 1, b = 2 }
    height = 1 - obj.a"#
    );
    snapshot_test!(
        i,
        r#"obj = { a = 1, b = 2 }
     height = 1 - obj["a"]"#
    );
    snapshot_test!(
        j,
        r#"obj = { a = 1, b = 2 }
    height = obj["a"] - 1"#
    );
    snapshot_test!(
        k,
        r#"obj = { a = 1, b = 2 }
    height = [1 - obj["a"], 0]"#
    );
    snapshot_test!(
        l,
        r#"obj = { a = 1, b = 2 }
    height = [obj["a"] - 1, 0]"#
    );
    snapshot_test!(
        m,
        r#"obj = {a = 1, b = 2 }
    height = [obj["a"] -1, 0]"#
    );
    snapshot_test!(n, "height = 1 - obj.a");
    snapshot_test!(o, "six = 1 + 2 + 3");
    snapshot_test!(p, "five = 3 * 1 + 2");
    snapshot_test!(q, r#"height = [ obj["a"], 0 ]"#);
    snapshot_test!(
        r,
        r#"obj = { a = 1, b = 2 }
    height = obj["a"]"#
    );
    snapshot_test!(s, r#"prop = yo["one"][two]"#);
    snapshot_test!(t, r#"pt1 = b1[x]"#);
    snapshot_test!(u, "prop = yo.one.two.three.four");
    snapshot_test!(v, r#"pt1 = b1[0]"#);
    snapshot_test!(w, r#"pt1 = b1['zero']"#);
    snapshot_test!(x, r#"pt1 = b1.zero"#);
    snapshot_test!(y, r#"sg = startSketchOn(XY) |> startProfile(pos)"#);
    snapshot_test!(
        z,
        "sg = startSketchOn(XY)
    |> startProfile(pos) |> line([0, -scale])"
    );
    snapshot_test!(aa, r#"sg = -scale"#);
    snapshot_test!(ab, "line(endAbsolute = [0, -1])");
    snapshot_test!(
        ad,
        r#"
    fn firstPrimeNumber() {
        return 2
    }
    firstPrimeNumber()"#
    );
    snapshot_test!(
        ae,
        r#"fn thing(param) {
        return true
    }
    thing(false)"#
    );
    snapshot_test!(
        af,
        r#"mySketch = startSketchOn(XY)
        |> startProfile(at = [0,0])
        |> line(endAbsolute = [0, 1], tag = $myPath)
        |> line(endAbsolute = [1, 1])
        |> line(endAbsolute = [1, 0], tag = $rightPath)
        |> close()"#
    );
    snapshot_test!(
        ag,
        "mySketch = startSketchOn(XY) |> startProfile(at = [0,0]) |> line(endAbsolute = [1, 1]) |> close()"
    );
    snapshot_test!(ah, "myBox = startSketchOn(XY) |> startProfile(at = p)");
    snapshot_test!(ai, r#"myBox = f(1) |> g(2)"#);
    snapshot_test!(
        aj,
        r#"myBox = startSketchOn(XY) |> startProfile(at = p) |> line(end = [0, l])"#
    );
    snapshot_test!(ak, "line(endAbsolute = [0, 1])");
    snapshot_test!(ap, "mySketch = startSketchOn(XY) |> startProfile(at = [0,0])");
    snapshot_test!(aq, "log(number = 5, msg = \"hello\", id=aIdentifier)");
    snapshot_test!(ar, r#"5 + "a""#);
    snapshot_test!(at, "line([0, l])");
    snapshot_test!(au, include_str!("../../e2e/executor/inputs/cylinder.kcl"));
    snapshot_test!(av, "fn f(angle?) { return default(maybe=angle, otherwise=360) }");
    snapshot_test!(
        aw,
        "numbers = [
            1,
            // A,
            // B,
            3,
        ]"
    );
    snapshot_test!(
        ax,
        "numbers = [
            1,
            2,
            // A,
            // B,
        ]"
    );
    snapshot_test!(
        ay,
        "let props = {
            a: 1,
            // b: 2,
            c: 3,
        }"
    );
    snapshot_test!(
        az,
        "props = {
            a: 1,
            // b: 2,
            c: 3
        }"
    );
    snapshot_test!(
        bb,
        r#"
my14 = 4 ^ 2 - 3 ^ 2 * 2
"#
    );
    snapshot_test!(
        bc,
        r#"x = if true {
            3
        } else {
            4
        }"#
    );
    snapshot_test!(
        bd,
        r#"x = if true {
            3
        } else if func(radius) {
            4
        } else {
            5
        }"#
    );
    snapshot_test!(be, "x = 3 == 3");
    snapshot_test!(bf, "x = 3 != 3");
    snapshot_test!(bg, r#"x = 4"#);
    snapshot_test!(bh, "obj = {center = [10, 10], radius =5}");
    snapshot_test!(
        bi,
        r#"x = 3
        obj = { x, y = 4}"#
    );
    snapshot_test!(bj, "true");
    snapshot_test!(bk, "truee");
    snapshot_test!(bl, "x = !true");
    snapshot_test!(bm, "x = true & false");
    snapshot_test!(bn, "x = true | false");
    snapshot_test!(kw_function_unnamed_first, r#"val = foo(x, y = z)"#);
    snapshot_test!(kw_function_all_named, r#"val = foo(x = a, y = b)"#);
    snapshot_test!(kw_function_decl_all_labeled, r#"fn foo(x, y) { return 1 }"#);
    snapshot_test!(kw_function_decl_first_unlabeled, r#"fn foo(@x, y) { return 1 }"#);
    snapshot_test!(kw_function_decl_with_default_no_type, r#"fn foo(x? = 2) { return 1 }"#);
    snapshot_test!(
        kw_function_decl_with_default_and_type,
        r#"fn foo(x?: number = 2) { return 1 }"#
    );
    snapshot_test!(kw_function_call_in_pipe, r#"val = 1 |> f(arg = x)"#);
    snapshot_test!(
        kw_function_call_multiline,
        r#"val = f(
             arg = x,
             foo = x,
             bar = x,
           )"#
    );
    snapshot_test!(
        kw_function_call_multiline_with_comments,
        r#"val = f(
             arg = x,
             // foo = x,
             bar = x,
           )"#
    );
    snapshot_test!(kw_function_in_binary_op, r#"val = f(x = 1) + 1"#);
    snapshot_test!(
        array_ranges,
        r#"incl = [1..10]
        excl = [0..<10]"#
    );
    snapshot_test!(space_between_unary_and_operand, r#"x = - 1"#);
    snapshot_test!(
        space_between_expr_and_array,
        r#"outer_points = [1, 2, 3]
i = 0
outer_points[ if i + 1 < 5 { i + 1 } else { 0 } ]"#
    );
}

#[allow(unused)]
#[cfg(test)]
pub(crate) fn print_tokens(tokens: TokenSlice) {
    for (i, tok) in tokens.iter().enumerate() {
        println!("{i:.2}: ({:?}):) '{}'", tok.token_type, tok.value.replace("\n", "\\n"));
    }
}
