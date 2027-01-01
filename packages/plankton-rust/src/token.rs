use std::{
    rc::{Rc, Weak},
    sync::atomic::{AtomicUsize, Ordering},
};

use crate::{
    Binding, BindingOptions, ContributionInfo, FacetInputs, Observation, Origin, Registry,
    Resolution, ServiceDebug, ServiceHandle, ServiceResolutionError, Snapshot, Source,
    contract::{FacetId, FacetKey},
    registry::Published,
};

static NEXT_TOKEN_ID: AtomicUsize = AtomicUsize::new(0);

/// A runtime-created Facet. Clones refer to the same contract. Each call to
/// `new` creates a distinct contract, even if names and types match.
///
/// ```compile_fail
/// use plankton_rust::FacetToken;
///
/// let panels = FacetToken::new("panels", |inputs: Vec<String>| inputs);
/// panels.bind(|| 42);
/// ```
///
/// ```compile_fail
/// use plankton_rust::FacetToken;
///
/// fn generalize(token: FacetToken<fn(&'static str), ()>) -> FacetToken<fn(&str), ()> {
///     token
/// }
/// ```
pub struct FacetToken<I, O> {
    key: FacetKey,
    // The trait object's type arguments are invariant. A coercion must not
    // change the input type associated with an existing token ID.
    combine: Rc<dyn Fn(Vec<I>) -> O>,
}

impl<I, O> Clone for FacetToken<I, O> {
    fn clone(&self) -> Self {
        Self {
            key: self.key.clone(),
            combine: self.combine.clone(),
        }
    }
}

impl<I: 'static, O: 'static> FacetToken<I, O> {
    pub fn new(name: impl Into<Rc<str>>, combine: impl Fn(Vec<I>) -> O + 'static) -> Self {
        let id = NEXT_TOKEN_ID
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |id| id.checked_add(1))
            .expect("runtime Facet identity space exhausted");
        Self {
            key: FacetKey {
                name: name.into(),
                id: FacetId::Runtime(id),
            },
            combine: Rc::new(combine),
        }
    }

    pub fn name(&self) -> &str {
        &self.key.name
    }

    pub fn bind(&self, source: impl Source<I> + 'static) -> Binding {
        self.bind_with_options(source, BindingOptions::default())
    }

    pub fn bind_with_options(
        &self,
        source: impl Source<I> + 'static,
        options: BindingOptions,
    ) -> Binding {
        Binding::for_key(self.key.clone(), move |_, _| source(), options)
    }

    /// Contribute a value derived from explicitly declared Facet inputs.
    pub fn bind_from_facets<T: 'static>(
        &self,
        inputs: FacetInputs<T>,
        source: impl Fn(T) -> I + 'static,
    ) -> Binding {
        self.bind_from_facets_with_options(inputs, source, BindingOptions::default())
    }

    pub fn bind_from_facets_with_options<T: 'static>(
        &self,
        inputs: FacetInputs<T>,
        source: impl Fn(T) -> I + 'static,
        options: BindingOptions,
    ) -> Binding {
        Binding::from_facet_inputs(self.key.clone(), inputs, source, options)
    }

    /// Declare this token as an input to another Facet binding.
    pub fn input(&self) -> FacetInputs<O> {
        let token = self.clone();
        FacetInputs::new(self.key.id, move |snapshot| token.get(snapshot))
    }

    pub fn get(&self, snapshot: &Snapshot) -> O {
        snapshot.read(self.key.id, |inputs| (self.combine)(inputs))
    }

    pub fn observe(&self, registry: &Registry) -> Observation<O> {
        let token = self.clone();
        registry.observe_facet(self.key.id, move |snapshot| token.get(snapshot))
    }

    pub(crate) fn observe_published(&self, published: Weak<Published>) -> Observation<O> {
        let token = self.clone();
        Observation::for_value(published, self.key.id, move |snapshot| token.get(snapshot))
    }

    pub fn debug(&self, registry: &Registry) -> Observation<Vec<ContributionInfo>> {
        registry.debug_facet::<I>(self.key.id)
    }
}

type Provider<T> = (Origin, Rc<T>);

/// A runtime-created service contract. Each token resolves its own providers.
///
/// ```compile_fail
/// use std::rc::Rc;
/// use plankton_rust::ServiceToken;
///
/// let service = ServiceToken::<String>::new("service");
/// service.provide(Rc::new(42));
/// ```
pub struct ServiceToken<T: ?Sized>(FacetToken<Provider<T>, Resolution<T>>);

impl<T: ?Sized> Clone for ServiceToken<T> {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}

impl<T: ?Sized + 'static> ServiceToken<T> {
    pub fn new(name: impl Into<Rc<str>>) -> Self {
        Self(FacetToken::new(name, Resolution::from_providers))
    }

    pub fn name(&self) -> &str {
        self.0.name()
    }

    pub fn provide(&self, capability: Rc<T>) -> Binding {
        self.provide_with_options(capability, BindingOptions::default())
    }

    pub fn provide_with_options(&self, capability: Rc<T>, options: BindingOptions) -> Binding {
        Binding::for_key(
            self.0.key.clone(),
            move |_, origin| (origin.clone(), capability.clone()),
            options,
        )
    }

    pub fn resolve(&self, snapshot: &Snapshot) -> Resolution<T> {
        self.0.get(snapshot)
    }

    pub fn required(
        &self,
        snapshot: &Snapshot,
    ) -> Result<ServiceHandle<T>, ServiceResolutionError> {
        self.resolve(snapshot).required(self.name())
    }

    pub fn optional(
        &self,
        snapshot: &Snapshot,
    ) -> Result<Option<ServiceHandle<T>>, ServiceResolutionError> {
        self.resolve(snapshot).optional(self.name())
    }

    pub fn observe(&self, registry: &Registry) -> Observation<Resolution<T>> {
        self.0.observe(registry)
    }

    pub(crate) fn observe_published(
        &self,
        published: Weak<Published>,
    ) -> Observation<Resolution<T>> {
        self.0.observe_published(published)
    }

    pub fn debug(&self, registry: &Registry) -> Observation<ServiceDebug> {
        self.0.debug(registry).map(ServiceDebug::from_contributions)
    }
}
