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

/// KCL uses byte offsets. LSP uses zero-based lines and UTF-16 columns.
/// Preserve the empty final line when the prefix ends at a line break.
fn lsp_position(code: &str, offset: usize) -> Position {
    let prefix = code.get(..offset).unwrap_or_default();
    let line = prefix.bytes().filter(|&byte| byte == b'\n').count();
    let column = prefix.rsplit('\n').next().unwrap_or_default().encode_utf16().count();
    Position::new(line as u32, column as u32)
}

impl ToLspRange for crate::SourceRange {
    fn start_to_lsp_position(&self, code: &str) -> Position {
        lsp_position(code, self.start())
    }

    fn end_to_lsp_position(&self, code: &str) -> Position {
        lsp_position(code, self.end())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn range_at_start_of_line_keeps_its_line_and_utf16_columns() {
        for newline in ["\n", "\r\n"] {
            let prefix = format!("// part{newline}");
            let code = format!("{prefix}😀x{newline}");
            let range = crate::SourceRange::new(prefix.len(), prefix.len() + "😀x".len(), Default::default());
            assert_eq!(
                range.to_lsp_range(&code),
                Range::new(Position::new(1, 0), Position::new(1, 3))
            );
            assert_eq!(lsp_position(&code, code.len()), Position::new(2, 0));
        }
    }
}
