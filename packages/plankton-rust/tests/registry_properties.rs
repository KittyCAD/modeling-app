use std::{cell::Cell, rc::Rc};

use futures_lite::future::block_on;
use plankton_rust::{Binding, Dependencies, Facet, Factory, Instance, ItemKind, Registry, plan};
use proptest::prelude::*;

const NODE_COUNT: usize = 6;
type Edges = Vec<(usize, usize)>;

struct MountedNodes;

impl Facet for MountedNodes {
    type Input = usize;
    type Output = Vec<usize>;

    fn combine(mut inputs: Vec<usize>) -> Vec<usize> {
        inputs.sort_unstable();
        inputs
    }
}

fn edges() -> impl Strategy<Value = Edges> {
    prop::collection::vec((0..NODE_COUNT, 0..NODE_COUNT), 0..24).prop_map(|pairs| {
        pairs
            .into_iter()
            .filter(|(left, right)| left != right)
            .map(|(left, right)| (left.max(right), left.min(right)))
            .collect()
    })
}

#[derive(Default)]
struct Hooks {
    created: [Cell<usize>; NODE_COUNT],
    disposed: [Cell<usize>; NODE_COUNT],
}

fn factories(edges: &Edges, hooks: Rc<Hooks>) -> Vec<Factory<()>> {
    let mut factories: Vec<Factory<()>> = Vec::new();
    for node in 0..NODE_COUNT {
        let mut dependencies = Dependencies::none();
        for &(consumer, dependency) in edges {
            if consumer == node {
                dependencies = dependencies
                    .zip(factories[dependency].dependency(dependency.to_string()))
                    .map(|_| ());
            }
        }
        let hooks = hooks.clone();
        factories.push(Factory::keyed(
            node.to_string(),
            dependencies,
            move |(), _| {
                hooks.created[node].set(hooks.created[node].get() + 1);
                let hooks = hooks.clone();
                Ok(Instance::new(())
                    .with_children(vec![Binding::new::<MountedNodes>(move || node).into()])
                    .on_dispose(move || {
                        hooks.disposed[node].set(hooks.disposed[node].get() + 1);
                        Ok(())
                    }))
            },
        ));
    }
    factories
}

// Close the root set over edges by repeated scans, independently of traversal order.
fn reachable(edges: &Edges, roots: &[usize]) -> [bool; NODE_COUNT] {
    let mut reached = [false; NODE_COUNT];
    for &root in roots {
        reached[root] = true;
    }
    loop {
        let before = reached;
        for &(consumer, dependency) in edges {
            reached[dependency] |= reached[consumer];
        }
        if reached == before {
            return reached;
        }
    }
}

proptest! {
    #[test]
    fn plans_cover_reachable_factories_with_dependencies_first(
        edges in edges(),
        roots in prop::collection::vec(0..NODE_COUNT, 0..12),
    ) {
        let hooks = Rc::new(Hooks::default());
        let factories = factories(&edges, hooks.clone());
        let items = roots.iter().map(|&root| factories[root].clone().into()).collect::<Vec<_>>();
        let planned = plan(&items).unwrap();
        let mut positions = [None; NODE_COUNT];
        for (position, item) in planned.iter().enumerate() {
            let ItemKind::Factory { key: Some(key) } = item.kind() else {
                prop_assert!(false, "expected only keyed factories");
                continue;
            };
            let node = key.parse::<usize>().unwrap();
            prop_assert_eq!(positions[node].replace(position), None);
        }
        prop_assert_eq!(positions.map(|position| position.is_some()), reachable(&edges, &roots));
        for (consumer, dependency) in edges {
            if let Some(consumer_position) = positions[consumer] {
                prop_assert!(positions[dependency].is_some_and(|position| position < consumer_position));
            }
        }
        prop_assert_eq!(hooks.created.each_ref().map(Cell::get), [0; NODE_COUNT]);
    }

    #[test]
    fn root_changes_preserve_shared_instances_and_release_unreachable_ones(
        edges in edges(),
        configurations in prop::collection::vec(prop::collection::vec(0..NODE_COUNT, 0..9), 1..16),
    ) {
        let hooks = Rc::new(Hooks::default());
        let factories = factories(&edges, hooks.clone());
        let mut registry = Registry::new();
        let mut previous = [false; NODE_COUNT];
        let mut created = [0; NODE_COUNT];
        let mut disposed = [0; NODE_COUNT];

        for roots in configurations.into_iter().chain([Vec::new()]) {
            let desired = reachable(&edges, &roots);
            for node in 0..NODE_COUNT {
                created[node] += usize::from(desired[node] && !previous[node]);
                disposed[node] += usize::from(previous[node] && !desired[node]);
            }

            block_on(registry.configure(
                roots.iter().map(|&root| factories[root].clone().into()).collect(),
            )).unwrap();
            let expected = (0..NODE_COUNT).filter(|&node| desired[node]).collect::<Vec<_>>();
            prop_assert_eq!(registry.get::<MountedNodes>(), expected);
            prop_assert_eq!(hooks.created.each_ref().map(Cell::get), created);
            prop_assert_eq!(hooks.disposed.each_ref().map(Cell::get), disposed);
            previous = desired;
        }
        block_on(registry.dispose()).unwrap();
    }
}
