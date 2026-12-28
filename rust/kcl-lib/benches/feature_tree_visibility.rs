use std::hint::black_box;
use std::time::Instant;

use dhat::HeapStats;
use kcl_api::ArtifactId;
use kcl_api::OpArg;
use kcl_api::OpKclValue;
use kcl_api::Operation;
use kcl_lib::feature_tree::FeatureTreeReader;
use kcl_lib::feature_tree::OperationsByModule;

const ROWS: usize = 2_000_000;
const HIDE_INTERVAL: usize = 1_000;
const WARM_QUERIES: u32 = 1_000_000;

fn id(value: usize) -> ArtifactId {
    uuid::Uuid::from_u128(value as u128).into()
}

fn history() -> OperationsByModule {
    let source_range = Default::default();
    let mut history = OperationsByModule::default();
    let operations = (0..ROWS)
        .map(|i| {
            let (name, unlabeled_arg) = if i % HIDE_INTERVAL == 0 {
                (
                    "hide",
                    Some(OpArg::new(OpKclValue::Plane { artifact_id: id(i) }, source_range)),
                )
            } else {
                ("line", None)
            };
            Operation::StdLibCall {
                name: name.into(),
                unlabeled_arg,
                labeled_args: Default::default(),
                node_path: Default::default(),
                source_range,
                stdlib_entry_source_range: None,
                is_error: false,
            }
        })
        .collect();
    history.insert(Default::default(), operations);
    history
}

fn measure(label: &str, target: ArtifactId, expected: bool) {
    let history = history();
    let before = HeapStats::get().curr_bytes;
    let start = Instant::now();
    let reader = FeatureTreeReader::new(black_box(history));
    let construction = start.elapsed();
    let constructed = HeapStats::get().curr_bytes;

    let start = Instant::now();
    let found = black_box(reader.hide_operation(black_box(target))).is_some();
    let first = start.elapsed();
    assert_eq!(found, expected);
    let queried = HeapStats::get().curr_bytes;

    let start = Instant::now();
    for _ in 0..WARM_QUERIES {
        black_box(reader.hide_operation(black_box(target)));
    }
    let warm = start.elapsed() / WARM_QUERIES;
    println!("{label},{construction:?},{first:?},{warm:?},{constructed},{queried},{before}");
}

fn main() {
    let _profiler = dhat::Profiler::builder().testing().build();
    println!("first_query,construction,first,warm_per_query,heap_after_construction,heap_after_query,heap_before");
    measure("hit", id(ROWS - HIDE_INTERVAL), true);
    measure("miss", id(ROWS - 1), false);
}
