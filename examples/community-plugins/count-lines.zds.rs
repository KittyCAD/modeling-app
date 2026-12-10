use zds_plugin::{
    Block, DocumentSnapshot, DocumentView, DocumentViewInput, EditorViewOptions, Permission,
    Plugin, PluginMetadata, export_plugin,
};

const METADATA: PluginMetadata = PluginMetadata {
    id: "count-lines",
    name: "Count lines",
    description: "Show the number of lines in a Markdown buffer.",
    api_version: 1,
    permissions: &[
        Permission::DocumentRead,
        Permission::DocumentRunAutomatically,
    ],
};

fn activate(plugin: &mut Plugin) {
    plugin.executor("lines", ".md", |document: DocumentSnapshot| {
        document.text().lines().count()
    });

    plugin.editor_view(
        EditorViewOptions {
            id: "lines",
            title: "Line count",
            matches: ".md",
            executor: "lines",
            run_automatically: true,
        },
        |input: DocumentViewInput<usize>| {
            let count = input.result;
            let unit = if count == 1 { "line" } else { "lines" };
            DocumentView::single_page([Block::heading(format!("{count} {unit}"))])
        },
    );
}

export_plugin!(METADATA, activate);
