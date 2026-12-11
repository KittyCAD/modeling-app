use std::{
    any::type_name,
    cell::{Cell, RefCell},
    rc::Rc,
};

use futures_lite::future::block_on;
use plankton_rust::{
    Binding, BindingOptions, Dependencies, Facet, Factory, Instance, Precedence, Registry,
    RegistryError, Signal, facet_input, slot,
};

struct Sum<const N: usize>;

impl<const N: usize> Facet for Sum<N> {
    type Input = i32;
    type Output = i32;

    fn combine(inputs: Vec<i32>) -> i32 {
        inputs.into_iter().sum()
    }
}

type Base = Sum<0>;
type Left = Sum<1>;
type Right = Sum<2>;
type Total = Sum<3>;

#[test]
fn a_diamond_notifies_once_per_signal_write_or_publication_and_reads_its_own_snapshot() {
    block_on(async {
        let base = Signal::new(2);
        let original = Binding::new::<Base>({
            let base = base.read_only();
            move || base.get()
        })
        .depending_on(&base);
        let source = slot(vec![original.into()]);
        let mut registry = Registry::new();
        registry
            .configure(vec![
                Binding::from_facets::<Total, _>(
                    facet_input::<Left>().zip(facet_input::<Right>()),
                    |(left, right)| left + right,
                )
                .into(),
                Binding::from_facets::<Right, _>(facet_input::<Base>(), |base| base * 2).into(),
                Binding::from_facets::<Left, _>(facet_input::<Base>(), |base| base + 1).into(),
                source.clone().into(),
            ])
            .await
            .unwrap();
        let old_snapshot = registry.snapshot();
        let total = registry.observe::<Total>();
        assert_eq!(total.get().unwrap(), 7);
        let updates = Rc::new(RefCell::new(Vec::new()));
        let _subscription = total
            .subscribe({
                let updates = updates.clone();
                move |total| updates.borrow_mut().push(total)
            })
            .unwrap();
        let _debug = registry
            .debug::<Total>()
            .subscribe(|_| {
                panic!("upstream value changes should leave the derived binding's metadata alone");
            })
            .unwrap();

        base.set(3);
        assert_eq!(*updates.borrow(), [10]);

        registry
            .replace(&source, vec![Binding::new::<Base>(|| 10).into()])
            .await
            .unwrap();
        assert_eq!(*updates.borrow(), [10, 31]);
        assert_eq!(total.get().unwrap(), 31);
        assert_eq!(old_snapshot.get::<Total>(), 10);

        base.set(4);
        assert_eq!(*updates.borrow(), [10, 31]);
        assert_eq!(old_snapshot.get::<Total>(), 13);
    });
}

#[test]
fn a_declared_facet_cycle_rolls_back_new_instances_and_preserves_the_previous_graph() {
    block_on(async {
        let base = Binding::from_facets::<Base, _>(facet_input::<Left>(), |left| left + 1);
        let disposed = Rc::new(Cell::new(false));
        let cycle = Factory::new(Dependencies::none(), {
            let disposed = disposed.clone();
            move |(), _| {
                let disposed = disposed.clone();
                Ok(Instance::new(())
                    .with_children(vec![
                        Binding::from_facets::<Left, _>(facet_input::<Base>(), |_| {
                            panic!("cycle validation must not evaluate a source")
                        })
                        .into(),
                    ])
                    .on_start(|| panic!("a rolled back instance must not start"))
                    .on_dispose(move || {
                        disposed.set(true);
                        Ok(())
                    }))
            }
        });
        let mut registry = Registry::new();
        registry.configure(vec![base.clone().into()]).await.unwrap();
        let inspection = registry.inspect();

        assert!(matches!(
            registry.configure(vec![base.into(), cycle.into()]).await,
            Err(RegistryError::FacetDependencyCycle(path))
                if path == [type_name::<Base>(), type_name::<Left>(), type_name::<Base>()]
        ));
        assert!(disposed.get());
        assert_eq!(registry.inspect(), inspection);
        assert_eq!(registry.get::<Base>(), 1);
    });
}

#[test]
fn a_shadowed_self_dependency_becomes_an_error_only_if_selected() {
    block_on(async {
        let shadowed = Binding::from_facets_with_options::<Base, _>(
            facet_input::<Base>(),
            |_| panic!("a self-dependent source must never run"),
            BindingOptions {
                key: Some("base".into()),
                precedence: Precedence::Low,
            },
        );
        let winner = Binding::with_options::<Base>(
            || 5,
            BindingOptions {
                key: Some("base".into()),
                precedence: Precedence::High,
            },
        );
        let mut registry = Registry::new();
        registry
            .configure(vec![shadowed.clone().into(), winner.into()])
            .await
            .unwrap();
        assert_eq!(registry.get::<Base>(), 5);

        assert!(matches!(
            registry.configure(vec![shadowed.into()]).await,
            Err(RegistryError::FacetDependencyCycle(path))
                if path == [type_name::<Base>(), type_name::<Base>()]
        ));
        assert_eq!(registry.get::<Base>(), 5);
    });
}
