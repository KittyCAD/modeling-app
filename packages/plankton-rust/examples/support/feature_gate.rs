use std::cell::Cell;

use plankton_rust::{Dependencies, Extension, Factory, Instance, ReadSignal};

pub fn feature_gate(flag: ReadSignal<bool>, content: Vec<Extension>) -> Factory<()> {
    Factory::new(Dependencies::none(), move |(), scope| {
        let initial = flag.get();
        let children = if initial { content.clone() } else { Vec::new() };
        let (slot, handle) = scope.slot(children);
        let flag = flag.clone();
        let content = content.clone();
        Ok(Instance::new(())
            .with_children(vec![slot])
            .on_start_with_cleanup(move || {
                let previous = Cell::new(initial);
                let update = move |enabled| {
                    if previous.replace(enabled) != enabled {
                        let children = if enabled { content.clone() } else { Vec::new() };
                        handle.request_replace(children);
                    }
                };
                // A retiring instance may have changed the flag after construction.
                update(flag.get());
                let subscription = flag.subscribe(update);
                Ok(move || {
                    drop(subscription);
                    Ok(())
                })
            }))
    })
}
