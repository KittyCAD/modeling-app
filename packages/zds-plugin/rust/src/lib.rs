//! Typed guest API for single-file Zoo Design Studio plugins.

use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

#[repr(u8)]
#[derive(Clone, Copy)]
pub enum Permission {
    Notify = 1,
    DocumentRead = 2,
    DocumentRunAutomatically = 4,
    DocumentWrite = 8,
}

pub struct PluginMetadata {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub api_version: u8,
    pub permissions: &'static [Permission],
}

#[derive(Deserialize)]
pub struct DocumentSnapshot {
    text: String,
    revision: String,
}

impl DocumentSnapshot {
    pub fn text(&self) -> &str {
        &self.text
    }

    pub fn revision(&self) -> &str {
        &self.revision
    }
}

#[derive(Deserialize)]
pub struct DocumentViewInput<T> {
    pub document: DocumentSnapshot,
    pub result: T,
    pub page: usize,
}

#[derive(Serialize)]
pub struct DocumentView {
    pages: Vec<Page>,
}

impl DocumentView {
    pub fn single_page(blocks: impl IntoIterator<Item = Block>) -> Self {
        Self {
            pages: vec![Page {
                blocks: blocks.into_iter().collect(),
            }],
        }
    }
}

#[derive(Serialize)]
struct Page {
    blocks: Vec<Block>,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Block {
    Heading { text: String },
    Text { text: String },
    Code { text: String },
    Markdown { from: usize, to: usize },
}

impl Block {
    pub fn heading(text: impl Into<String>) -> Self {
        Self::Heading { text: text.into() }
    }
}

type Callback = Box<dyn Fn(&[u8]) -> Option<Value>>;

#[derive(Default)]
pub struct Plugin {
    contributions: Vec<Value>,
    callbacks: Vec<Callback>,
}

impl Plugin {
    pub fn executor<T: Serialize>(
        &mut self,
        id: &str,
        matches: &str,
        run: impl Fn(DocumentSnapshot) -> T + 'static,
    ) {
        let callback = self.callback(run);
        self.contributions.push(json!({
            "kind": "executor",
            "definition": { "id": id, "matches": matches, "run": { "callback": callback } }
        }));
    }

    pub fn editor_view<T: DeserializeOwned>(
        &mut self,
        options: EditorViewOptions<'_>,
        render: impl Fn(DocumentViewInput<T>) -> DocumentView + 'static,
    ) {
        let callback = self.callback(render);
        self.contributions.push(json!({
            "kind": "editorView",
            "definition": {
                "id": options.id, "title": options.title, "matches": options.matches,
                "executor": options.executor, "runAutomatically": options.run_automatically,
                "render": { "callback": callback }
            }
        }));
    }

    fn callback<I: DeserializeOwned, O: Serialize>(
        &mut self,
        callback: impl Fn(I) -> O + 'static,
    ) -> usize {
        let index = self.callbacks.len();
        self.callbacks.push(Box::new(move |input| {
            let input = serde_json::from_slice(input).ok()?;
            serde_json::to_value(callback(input)).ok()
        }));
        index
    }
}

pub struct EditorViewOptions<'a> {
    pub id: &'a str,
    pub title: &'a str,
    pub matches: &'a str,
    pub executor: &'a str,
    pub run_automatically: bool,
}

/// Exports the guest interface and stores the metadata in a Wasm custom section
/// that ZDS can read before instantiating the module.
#[macro_export]
macro_rules! export_plugin {
    ($metadata:expr, $activate:path) => {
        const _: () = assert!(
            $metadata.api_version == 1,
            "this SDK supports plugin API v1"
        );
        #[cfg(target_arch = "wasm32")]
        #[used]
        #[unsafe(link_section = "zds.plugin.metadata")]
        static ZDS_PLUGIN_METADATA: [u8; $crate::__guest::metadata_size(&$metadata)] =
            $crate::__guest::encode_metadata(&$metadata);

        #[cfg(target_arch = "wasm32")]
        #[unsafe(no_mangle)]
        pub extern "C" fn zds_activate() -> u64 {
            $crate::__guest::activate($activate)
        }

        #[cfg(target_arch = "wasm32")]
        #[unsafe(no_mangle)]
        pub extern "C" fn zds_input() -> u32 {
            $crate::__guest::input()
        }

        #[cfg(target_arch = "wasm32")]
        #[unsafe(no_mangle)]
        pub extern "C" fn zds_invoke(callback: u32, length: u32) -> u64 {
            $crate::__guest::invoke(callback, length)
        }
    };
}

#[doc(hidden)]
pub mod __guest {
    use std::cell::RefCell;

    use super::{Plugin, PluginMetadata};

    const MAX_MESSAGE: usize = 256 * 1024;
    thread_local! {
        static PLUGIN: RefCell<Plugin> = RefCell::default();
        static INPUT: RefCell<Box<[u8]>> = RefCell::new(vec![0; MAX_MESSAGE].into_boxed_slice());
        static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }

    pub const fn metadata_size(metadata: &PluginMetadata) -> usize {
        5 + metadata.id.len() + metadata.name.len() + metadata.description.len()
    }

    pub const fn encode_metadata<const N: usize>(metadata: &PluginMetadata) -> [u8; N] {
        let mut bytes = [0; N];
        bytes[0] = metadata.api_version;
        let mut permission = 0;
        while permission < metadata.permissions.len() {
            bytes[1] |= metadata.permissions[permission] as u8;
            permission += 1;
        }
        let fields = [metadata.id, metadata.name, metadata.description];
        let mut field = 0;
        let mut offset = 2;
        while field < fields.len() {
            let value = fields[field].as_bytes();
            let mut index = 0;
            while index < value.len() {
                assert!(value[index] != 0, "metadata cannot contain NUL");
                bytes[offset] = value[index];
                offset += 1;
                index += 1;
            }
            offset += 1;
            field += 1;
        }
        bytes
    }

    fn reply(value: &impl serde::Serialize) -> u64 {
        OUTPUT.with_borrow_mut(|output| {
            output.clear();
            if serde_json::to_writer(&mut *output, value).is_err() || output.len() > MAX_MESSAGE {
                return 0;
            }
            ((output.as_ptr() as u64) << 32) | output.len() as u64
        })
    }

    pub fn activate(activate: fn(&mut Plugin)) -> u64 {
        let mut plugin = Plugin::default();
        activate(&mut plugin);
        let encoded = reply(&plugin.contributions);
        PLUGIN.replace(plugin);
        encoded
    }

    pub fn input() -> u32 {
        INPUT.with_borrow_mut(|input| input.as_mut_ptr() as u32)
    }

    pub fn invoke(callback: u32, length: u32) -> u64 {
        INPUT.with_borrow(|input| {
            let Some(input) = input.get(..length as usize) else {
                return 0;
            };
            PLUGIN.with_borrow(|plugin| {
                plugin
                    .callbacks
                    .get(callback as usize)
                    .and_then(|run| run(input))
                    .map_or(0, |value| reply(&value))
            })
        })
    }
}
