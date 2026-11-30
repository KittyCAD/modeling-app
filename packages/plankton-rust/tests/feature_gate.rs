#[path = "../examples/support/feature_gate.rs"]
mod feature_gate;

use std::{
    cell::Cell,
    future::Future,
    rc::Rc,
    task::{Context, Waker},
};

use feature_gate::feature_gate;
use futures_lite::future::{block_on, yield_now};
use plankton_rust::{Binding, Dependencies, Facet, Factory, Instance, Registry, Signal};

struct Panels;

impl Facet for Panels {
    type Input = &'static str;
    type Output = Vec<&'static str>;

    fn combine(inputs: Vec<Self::Input>) -> Self::Output {
        inputs
    }
}

fn diagnostics(acquisitions: Rc<Cell<usize>>) -> Factory<()> {
    Factory::new(Dependencies::none(), move |(), _| {
        acquisitions.set(acquisitions.get() + 1);
        Ok(Instance::new(()).with_children(vec![Binding::new::<Panels>(|| "diagnostics").into()]))
    })
}

#[test]
fn flag_writes_during_async_cleanup_apply_the_latest_value_at_the_next_queue_drain() {
    block_on(async {
        let flag = Signal::new(false);
        let acquisitions = Rc::new(Cell::new(0));
        let gate = feature_gate(
            flag.read_only(),
            vec![diagnostics(acquisitions.clone()).into()],
        );
        let retired = Factory::new(Dependencies::none(), |(), _| {
            Ok(Instance::new(()).on_dispose_async(|| async {
                yield_now().await;
                Ok(())
            }))
        });
        let mut registry = Registry::new();
        registry
            .configure(vec![retired.into(), gate.clone().into()])
            .await
            .unwrap();
        let panels = registry.observe::<Panels>();

        let mut update = Box::pin(registry.configure(vec![gate.into()]));
        assert!(
            update
                .as_mut()
                .poll(&mut Context::from_waker(Waker::noop()))
                .is_pending()
        );
        flag.set(true);
        flag.set(false);
        flag.set(true);
        assert!(panels.get().unwrap().is_empty());

        update.await.unwrap();
        registry.apply_queued_replacements().await.unwrap();
        assert_eq!(panels.get().unwrap(), ["diagnostics"]);
        assert_eq!(acquisitions.get(), 1);
    });
}

#[test]
fn a_queued_flag_update_cannot_acquire_content_after_the_gate_owner_is_removed() {
    block_on(async {
        let flag = Signal::new(false);
        let acquisitions = Rc::new(Cell::new(0));
        let gate = feature_gate(
            flag.read_only(),
            vec![diagnostics(acquisitions.clone()).into()],
        );
        let mut registry = Registry::new();
        registry.configure(vec![gate.clone().into()]).await.unwrap();
        flag.set(true);

        registry.configure(Vec::new()).await.unwrap();
        flag.set(false);
        registry.configure(vec![gate.into()]).await.unwrap();
        registry.apply_queued_replacements().await.unwrap();
        assert!(registry.get::<Panels>().is_empty());
        assert_eq!(acquisitions.get(), 0);

        flag.set(true);
        registry.apply_queued_replacements().await.unwrap();
        assert_eq!(registry.get::<Panels>(), ["diagnostics"]);
    });
}

#[test]
fn a_gate_samples_the_flag_again_if_cleanup_changed_it_before_startup() {
    block_on(async {
        let flag = Signal::new(false);
        let retired = Factory::new(Dependencies::none(), {
            let flag = flag.clone();
            move |(), _| {
                let flag = flag.clone();
                Ok(Instance::new(()).on_dispose_async(move || async move {
                    yield_now().await;
                    flag.set(true);
                    Ok(())
                }))
            }
        });
        let mut registry = Registry::new();
        registry.configure(vec![retired.into()]).await.unwrap();
        let gate = feature_gate(
            flag.read_only(),
            vec![Binding::new::<Panels>(|| "diagnostics").into()],
        );

        registry.configure(vec![gate.into()]).await.unwrap();
        registry.apply_queued_replacements().await.unwrap();
        assert_eq!(registry.get::<Panels>(), ["diagnostics"]);
    });
}
