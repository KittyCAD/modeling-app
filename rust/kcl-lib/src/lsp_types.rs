//! Conversions between KCL source data and Language Server Protocol types.

use tower_lsp::lsp_types::Diagnostic;
use tower_lsp::lsp_types::DiagnosticSeverity;
use tower_lsp::lsp_types::DiagnosticTag;
use tower_lsp::lsp_types::Position;
use tower_lsp::lsp_types::Range;

use crate::CompilationIssue;
use crate::errors::Severity;
use crate::errors::Suggestion;
use crate::errors::Tag;

/// Convert an object into LSP diagnostics for a source document.
pub trait IntoDiagnostic {
    /// Convert the object to diagnostics. `uri` is the document under which
    /// the diagnostics are published.
    fn to_lsp_diagnostics(&self, text: &str, uri: &tower_lsp::lsp_types::Url) -> Vec<Diagnostic>;

    /// Get the severity of the diagnostic.
    fn severity(&self) -> DiagnosticSeverity;
}

impl IntoDiagnostic for CompilationIssue {
    fn to_lsp_diagnostics(&self, code: &str, _uri: &tower_lsp::lsp_types::Url) -> Vec<Diagnostic> {
        let edit = self.suggestion.as_ref().map(|s| to_lsp_edit(s, code));

        vec![Diagnostic {
            range: self.source_range.to_lsp_range(code),
            severity: Some(self.severity()),
            code: None,
            code_description: None,
            source: Some("kcl".to_string()),
            message: self.message.clone(),
            related_information: None,
            tags: tag_to_lsp_tags(self.tag),
            data: edit.map(|e| serde_json::to_value(e).unwrap()),
        }]
    }

    fn severity(&self) -> DiagnosticSeverity {
        match self.severity {
            Severity::Warning => DiagnosticSeverity::WARNING,
            _ => DiagnosticSeverity::ERROR,
        }
    }
}

fn tag_to_lsp_tags(tag: Tag) -> Option<Vec<DiagnosticTag>> {
    match tag {
        Tag::Deprecated => Some(vec![DiagnosticTag::DEPRECATED]),
        Tag::Unnecessary => Some(vec![DiagnosticTag::UNNECESSARY]),
        Tag::UnknownNumericUnits | Tag::None => None,
    }
}

pub type LspSuggestion = (Suggestion, tower_lsp::lsp_types::Range);

pub(crate) fn to_lsp_edit(suggestion: &Suggestion, code: &str) -> LspSuggestion {
    let range = suggestion.source_range.to_lsp_range(code);
    (suggestion.clone(), range)
}

pub trait ToLspRange {
    fn to_lsp_range(&self, code: &str) -> Range {
        let start = self.start_to_lsp_position(code);
        let end = self.end_to_lsp_position(code);
        Range { start, end }
    }

    fn start_to_lsp_position(&self, code: &str) -> Position;
    fn end_to_lsp_position(&self, code: &str) -> Position;
}

impl ToLspRange for crate::SourceRange {
    fn start_to_lsp_position(&self, code: &str) -> Position {
        // Calculate the line and column of the error from the source range.
        // Lines are zero indexed in vscode so we need to subtract 1.
        let code_slice = code.get(..self.start()).unwrap_or_default();
        let mut line = code_slice.split('\n').count();
        if line > 0 {
            line = line.saturating_sub(1);
        }
        let column = code_slice.split('\n').next_back().map(|l| l.len()).unwrap_or_default();

        Position {
            line: line as u32,
            character: column as u32,
        }
    }

    fn end_to_lsp_position(&self, code: &str) -> Position {
        let mut lines = code.get(..self.end()).unwrap_or_default().split('\n');
        if lines.clone().count() == 0 {
            return Position { line: 0, character: 0 };
        }

        // Calculate the line and column of the error from the source range.
        // Lines are zero indexed in vscode so we need to subtract 1.
        let line = lines.clone().count() - 1;
        let column = lines.next_back().map(|l| l.len()).unwrap_or_default();

        Position {
            line: line as u32,
            character: column as u32,
        }
    }
}

#[test]
fn lsp_ranges_at_line_starts() {
    for code in ["a = 1\nb = 2\n", "a = 1\r\nb = 2\r\n"] {
        let start = code.find('b').unwrap();
        let identifier = crate::SourceRange::from([start, start + 1, 0]);
        assert_eq!(
            identifier.to_lsp_range(code),
            Range::new(Position::new(1, 0), Position::new(1, 1))
        );

        let eof = crate::SourceRange::from([code.len(), code.len(), 0]);
        assert_eq!(
            eof.to_lsp_range(code),
            Range::new(Position::new(2, 0), Position::new(2, 0))
        );
    }
}
