use std::{cell::RefCell, rc::Rc};

use futures_lite::future::block_on;
use plankton_rust::{
    BindingOptions, Dependencies, FacetToken, Factory, Instance, Registry, RegistryError,
    ServiceDebug, ServiceResolutionError, ServiceToken, Signal, slot,
};

#[test]
fn independently_created_facets_with_matching_types_and_names_stay_isolated() {
    block_on(async {
        let left = FacetToken::new("panels", |values: Vec<&'static str>| values);
        let right = FacetToken::new("panels", |values: Vec<&'static str>| values);
        let label = Signal::new("left");
        let options = BindingOptions {
            key: Some("panel".into()),
            ..BindingOptions::default()
        };
        let left_binding = left
            .clone()
            .bind_with_options(
                {
                    let label = label.read_only();
                    move || label.get()
                },
                options.clone(),
            )
            .depending_on(&label);
        let right_binding = right.bind_with_options(|| "right", options.clone());
        let sidebar = slot(vec![left_binding.into()]);
        let mut registry = Registry::new();
        registry
            .configure(vec![sidebar.clone().into(), right_binding.into()])
            .await
            .unwrap();

        let old = registry.snapshot();
        assert_eq!(left.get(&old), ["left"]);
        assert_eq!(right.get(&old), ["right"]);
        let updates = Rc::new(RefCell::new(Vec::new()));
        let _left = left
            .observe(&registry)
            .subscribe({
                let updates = updates.clone();
                move |value| updates.borrow_mut().push(value)
            })
            .unwrap();
        let _right = right
            .observe(&registry)
            .subscribe(|_| panic!("the other token did not change"))
            .unwrap();
        let _right_debug = right
            .debug(&registry)
            .subscribe(|_| panic!("the other token's bindings did not change"))
            .unwrap();

        label.set("edited");
        registry
            .replace(
                &sidebar,
                vec![left.bind_with_options(|| "search", options).into()],
            )
            .await
            .unwrap();
        assert_eq!(*updates.borrow(), [vec!["edited"], vec!["search"]]);
        assert_eq!(left.get(&old), ["edited"]);
        assert_eq!(left.get(&registry.snapshot()), ["search"]);
        assert_eq!(right.get(&registry.snapshot()), ["right"]);
        assert_eq!(right.debug(&registry).get().unwrap()[0].origin.path.root, 1);
    });
}

#[test]
fn runtime_facet_dependencies_follow_exact_token_identity_and_reject_cycles() {
    block_on(async {
        let input = FacetToken::new("sum", |values: Vec<i32>| values.into_iter().sum::<i32>());
        let output = FacetToken::new("sum", |values: Vec<i32>| values.into_iter().sum::<i32>());
        let value = Signal::new(4);
        let original = input
            .bind({
                let value = value.read_only();
                move || value.get()
            })
            .depending_on(&value);
        let derived = output.bind_from_facets(input.input(), |total| total * 2);
        let mut registry = Registry::new();
        registry
            .configure(vec![original.clone().into(), derived.clone().into()])
            .await
            .unwrap();
        let updates = Rc::new(RefCell::new(Vec::new()));
        let _subscription = output
            .observe(&registry)
            .subscribe({
                let updates = updates.clone();
                move |output| updates.borrow_mut().push(output)
            })
            .unwrap();

        value.set(5);
        assert_eq!(*updates.borrow(), [10]);

        let closes_cycle = input.bind_from_facets(output.input(), |output| output);
        assert!(matches!(
            registry.configure(vec![original.into(), derived.into(), closes_cycle.into()]).await,
            Err(RegistryError::FacetDependencyCycle(path)) if path == ["sum", "sum", "sum"]
        ));
        assert_eq!(output.get(&registry.snapshot()), 10);
        assert_eq!(*updates.borrow(), [10]);
    });
}

#[test]
fn a_conflict_on_one_runtime_service_leaves_a_matching_token_available() {
    block_on(async {
        let local = ServiceToken::<str>::new("storage");
        let remote = ServiceToken::<str>::new("storage");
        let provider = |name: &'static str, token: ServiceToken<str>| {
            Factory::keyed(name, Dependencies::none(), move |(), _| {
                Ok(Instance::new(()).with_children(vec![token.provide(Rc::from(name)).into()]))
            })
        };
        let local_cache = provider("local cache", local.clone());
        let local_backup = provider("local backup", local.clone());
        let remote_cache = provider("remote cache", remote.clone());
        let local_slot = slot(vec![local_cache.clone().into()]);
        let mut registry = Registry::new();
        assert!(matches!(local.required(&registry.snapshot()),
            Err(ServiceResolutionError::Missing { service }) if service == "storage"
        ));
        registry
            .configure(vec![local_slot.clone().into(), remote_cache.into()])
            .await
            .unwrap();

        let old = registry.snapshot();
        assert_eq!(
            local.required(&old).unwrap().call(str::len),
            Ok("local cache".len())
        );
        let _remote = remote
            .observe(&registry)
            .subscribe(|_| panic!("the other service did not change"))
            .unwrap();
        let _remote_debug = remote
            .debug(&registry)
            .subscribe(|_| panic!("the other service's providers did not change"))
            .unwrap();

        registry
            .replace(&local_slot, vec![local_cache.into(), local_backup.into()])
            .await
            .unwrap();
        let current = registry.snapshot();
        assert!(matches!(
            local.required(&current),
            Err(ServiceResolutionError::Conflict { providers, .. })
                if providers.iter().map(|origin| origin.name.as_str()).eq(["local cache", "local backup"])
        ));
        assert!(matches!(
            local.debug(&registry).get().unwrap(),
            ServiceDebug::Conflict(providers)
                if providers.iter().map(|provider| provider.origin.name.as_str()).eq(["local cache", "local backup"])
        ));
        let still_ready = remote.required(&current).unwrap();
        assert_eq!(
            still_ready.call(|service| service.to_owned()),
            Ok("remote cache".into())
        );
        assert_eq!(
            local
                .required(&old)
                .unwrap()
                .call(|service| service.to_owned()),
            Ok("local cache".into())
        );
    });
}
