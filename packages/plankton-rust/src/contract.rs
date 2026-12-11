use std::{
    any::{Any, TypeId, type_name},
    cell::Cell,
    collections::{BTreeSet, HashMap, HashSet},
    fmt,
    marker::PhantomData,
    rc::Rc,
};

use crate::{
    Origin, ReadSignal, RegistryError, RegistryInspection, ServiceHandle, signal::Notifier,
};

thread_local! {
    static EVALUATING_FACET: Cell<bool> = const { Cell::new(false) };
}

/// Marks synchronous source and combiner execution on the current thread.
pub(crate) struct FacetEvaluation(bool);

impl FacetEvaluation {
    pub(crate) fn is_active() -> bool {
        EVALUATING_FACET.with(Cell::get)
    }

    fn enter() -> Self {
        Self(EVALUATING_FACET.with(|evaluating| evaluating.replace(true)))
    }
}

impl Drop for FacetEvaluation {
    fn drop(&mut self) {
        EVALUATING_FACET.with(|evaluating| evaluating.set(self.0));
    }
}

/// A marker type identifies one contract. Its associated types pair the input
/// accepted by a binding with the output returned to readers.
///
/// ```compile_fail
/// use plankton_rust::{Binding, Facet};
///
/// struct Panels;
/// impl Facet for Panels {
///     type Input = String;
///     type Output = Vec<String>;
///     fn combine(inputs: Vec<String>) -> Vec<String> { inputs }
/// }
///
/// Binding::new::<Panels>(|| 42);
/// ```
pub trait Facet: 'static {
    type Input: 'static;
    type Output;

    /// Combine effective contributions in precedence order, including an empty list.
    fn combine(inputs: Vec<Self::Input>) -> Self::Output;
}

/// A marker type names a capability contract. Multiple services can use the
/// same capability type. Trait object capabilities can hide the implementation.
///
/// ```compile_fail
/// use std::rc::Rc;
/// use plankton_rust::{Binding, Service};
///
/// trait FileAccess {}
/// struct Files;
/// impl Service for Files { type Capability = dyn FileAccess; }
///
/// Binding::provide::<Files>(Rc::new(String::new()));
/// ```
pub trait Service: 'static {
    type Capability: ?Sized + 'static;
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
pub enum Precedence {
    Highest,
    High,
    #[default]
    Default,
    Low,
    Lowest,
}

#[derive(Debug, Clone, Default)]
pub struct BindingOptions {
    pub key: Option<String>,
    pub precedence: Precedence,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContributionInfo {
    pub origin: Origin,
    pub key: Option<String>,
    pub precedence: Precedence,
}

/// A value read by a binding each time its Facet is evaluated.
pub trait Source<T>: Fn() -> T {}

impl<T, F: Fn() -> T + ?Sized> Source<T> for F {}

#[derive(Debug)]
pub enum Resolution<T: ?Sized> {
    Missing,
    Ready(ServiceHandle<T>),
    Conflict(Vec<Origin>),
}

/// Metadata for the effective providers of a service.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ServiceDebug {
    Missing,
    Ready(ContributionInfo),
    Conflict(Vec<ContributionInfo>),
}

impl ServiceDebug {
    pub(crate) fn from_contributions(mut providers: Vec<ContributionInfo>) -> Self {
        match providers.len() {
            0 => Self::Missing,
            1 => Self::Ready(providers.swap_remove(0)),
            _ => Self::Conflict(providers),
        }
    }
}

impl<T: ?Sized> Resolution<T> {
    pub(crate) fn from_providers(mut providers: Vec<(Origin, Rc<T>)>) -> Self {
        match providers.len() {
            0 => Self::Missing,
            1 => Self::Ready(ServiceHandle::new(providers.swap_remove(0).1)),
            _ => Self::Conflict(providers.into_iter().map(|(origin, _)| origin).collect()),
        }
    }

    pub(crate) fn required(
        self,
        service: &str,
    ) -> Result<ServiceHandle<T>, ServiceResolutionError> {
        self.optional(service)?
            .ok_or_else(|| ServiceResolutionError::Missing {
                service: service.into(),
            })
    }

    pub(crate) fn optional(
        self,
        service: &str,
    ) -> Result<Option<ServiceHandle<T>>, ServiceResolutionError> {
        match self {
            Self::Missing => Ok(None),
            Self::Ready(handle) => Ok(Some(handle)),
            Self::Conflict(providers) => Err(ServiceResolutionError::Conflict {
                service: service.into(),
                providers,
            }),
        }
    }
}

/// A service lookup failed because a provider is absent or several providers conflict.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ServiceResolutionError {
    Missing {
        service: String,
    },
    Conflict {
        service: String,
        providers: Vec<Origin>,
    },
}

impl fmt::Display for ServiceResolutionError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Missing { service } => write!(f, "{service} has no provider"),
            Self::Conflict { service, providers } => {
                write!(f, "{service} has conflicting providers")?;
                for origin in providers {
                    write!(f, " [{}, {}]", origin.name, origin.path)?;
                }
                Ok(())
            }
        }
    }
}

impl std::error::Error for ServiceResolutionError {}

/// Declared Facet inputs and the typed values they supply from one snapshot.
pub struct FacetInputs<T> {
    facets: Vec<FacetId>,
    read: Box<dyn Fn(&Snapshot) -> T>,
}

/// Declare a dependency on a Facet's combined output.
pub fn facet_input<F: Facet>() -> FacetInputs<F::Output> {
    FacetInputs::new(FacetId::of::<F>(), Snapshot::get::<F>)
}

impl<T> FacetInputs<T> {
    pub(crate) fn new(id: FacetId, read: impl Fn(&Snapshot) -> T + 'static) -> Self {
        Self {
            facets: vec![id],
            read: Box::new(read),
        }
    }
}

impl<T: 'static> FacetInputs<T> {
    /// Read both sets of inputs from the same snapshot.
    pub fn zip<U: 'static>(self, other: FacetInputs<U>) -> FacetInputs<(T, U)> {
        let mut facets = self.facets;
        facets.extend(other.facets);
        let (left, right) = (self.read, other.read);
        FacetInputs {
            facets,
            read: Box::new(move |snapshot| (left(snapshot), right(snapshot))),
        }
    }
}

/// Marker types and runtime-created tokens occupy separate identity spaces.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub(crate) enum FacetId {
    Static(TypeId),
    Runtime(usize),
}

impl FacetId {
    pub(crate) fn of<F: Facet>() -> Self {
        Self::Static(TypeId::of::<F>())
    }
}

#[derive(Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct FacetKey {
    pub(crate) name: Rc<str>,
    pub(crate) id: FacetId,
}

impl FacetKey {
    fn of<F: Facet>() -> Self {
        Self {
            name: type_name::<F>().into(),
            id: FacetId::of::<F>(),
        }
    }
}

type Install = dyn Fn(&Binding, &mut Snapshot, ContributionInfo);

/// Cloning a binding preserves its graph identity. Creating another binding
/// contributes independently unless the two share a contribution key.
#[derive(Clone)]
pub struct Binding {
    pub(crate) options: Rc<BindingOptions>,
    pub(crate) install: Rc<Install>,
    signals: Vec<Rc<Notifier>>,
    facet_inputs: Vec<FacetId>,
}

impl Binding {
    pub(crate) fn identity(&self) -> usize {
        Rc::as_ptr(&self.options) as usize
    }

    pub fn new<F: Facet>(source: impl Source<F::Input> + 'static) -> Self {
        Self::with_options::<F>(source, BindingOptions::default())
    }

    pub fn with_options<F: Facet>(
        source: impl Source<F::Input> + 'static,
        options: BindingOptions,
    ) -> Self {
        Self::for_key(FacetKey::of::<F>(), move |_, _| source(), options)
    }

    /// Contribute a value derived from explicitly declared Facet outputs.
    pub fn from_facets<F: Facet, T: 'static>(
        inputs: FacetInputs<T>,
        source: impl Fn(T) -> F::Input + 'static,
    ) -> Self {
        Self::from_facets_with_options::<F, T>(inputs, source, BindingOptions::default())
    }

    pub fn from_facets_with_options<F: Facet, T: 'static>(
        inputs: FacetInputs<T>,
        source: impl Fn(T) -> F::Input + 'static,
        options: BindingOptions,
    ) -> Self {
        Self::from_facet_inputs(FacetKey::of::<F>(), inputs, source, options)
    }

    pub(crate) fn from_facet_inputs<I: 'static, T: 'static>(
        key: FacetKey,
        inputs: FacetInputs<T>,
        source: impl Fn(T) -> I + 'static,
        options: BindingOptions,
    ) -> Self {
        let FacetInputs { facets, read } = inputs;
        let mut binding = Self::for_key(key, move |snapshot, _| source(read(snapshot)), options);
        binding.facet_inputs = facets;
        binding
    }

    /// Invalidate this binding's Facet when the signal is written.
    /// The source reads the signal explicitly when it needs the value.
    pub fn depending_on<T>(mut self, signal: &ReadSignal<T>) -> Self {
        let notifier = signal.notifier();
        if !self.signals.iter().any(|other| Rc::ptr_eq(notifier, other)) {
            self.signals.push(notifier.clone());
            // Adding a dependency creates a distinct binding, even after cloning.
            self.options = Rc::new((*self.options).clone());
        }
        self
    }

    pub fn provide<S: Service>(capability: Rc<S::Capability>) -> Self {
        Self::provide_with_options::<S>(capability, BindingOptions::default())
    }

    pub fn provide_with_options<S: Service>(
        capability: Rc<S::Capability>,
        options: BindingOptions,
    ) -> Self {
        Self::for_key(
            FacetKey::of::<Providers<S>>(),
            move |_, origin| (origin.clone(), Rc::clone(&capability)),
            options,
        )
    }

    pub(crate) fn for_key<I: 'static>(
        key: FacetKey,
        read: impl Fn(&Snapshot, &Origin) -> I + 'static,
        options: BindingOptions,
    ) -> Self {
        let read: Rc<Read<I>> = Rc::new(read);
        Self {
            options: Rc::new(options),
            install: Rc::new(move |binding, snapshot, info| {
                snapshot.insert(&key, binding, info, read.clone());
            }),
            signals: Vec::new(),
            facet_inputs: Vec::new(),
        }
    }
}

pub(crate) struct Providers<S>(PhantomData<S>);

impl<S: Service> Facet for Providers<S> {
    type Input = (Origin, Rc<S::Capability>);
    type Output = Resolution<S::Capability>;

    fn combine(inputs: Vec<Self::Input>) -> Self::Output {
        Resolution::from_providers(inputs)
    }
}

type Read<I> = dyn Fn(&Snapshot, &Origin) -> I;

struct Entry<I> {
    info: ContributionInfo,
    read: Rc<Read<I>>,
}

struct Contributions<I> {
    entries: Vec<Entry<I>>,
    keys: HashSet<String>,
}

impl<I> Default for Contributions<I> {
    fn default() -> Self {
        Self {
            entries: Vec::new(),
            keys: HashSet::new(),
        }
    }
}

#[derive(Default)]
struct EffectiveBindings(Vec<(Rc<BindingOptions>, ContributionInfo)>);

impl PartialEq for EffectiveBindings {
    fn eq(&self, other: &Self) -> bool {
        self.0.len() == other.0.len()
            && self
                .0
                .iter()
                .zip(&other.0)
                .all(|((left, left_info), (right, right_info))| {
                    Rc::ptr_eq(left, right) && left_info == right_info
                })
    }
}

pub(crate) struct SignalDependents {
    pub(crate) signal: Rc<Notifier>,
    pub(crate) facets: HashSet<FacetId>,
}

/// One published graph's effective sources. Reads evaluate the sources on
/// demand, so application state captured by those sources can still change.
#[derive(Default)]
pub struct Snapshot {
    pub(crate) inspection: RegistryInspection,
    facets: HashMap<FacetId, Box<dyn Any>>,
    effective: HashMap<FacetId, EffectiveBindings>,
    // Edges run from inputs to the Facets they can invalidate.
    facet_dependents: HashMap<FacetId, BTreeSet<FacetKey>>,
    pub(crate) signal_dependents: HashMap<*const Notifier, SignalDependents>,
}

impl Snapshot {
    /// Inspect the graph captured by this snapshot without evaluating sources.
    pub fn inspect(&self) -> &RegistryInspection {
        &self.inspection
    }

    pub(crate) fn facet_count(&self) -> usize {
        self.facets.len()
    }

    pub fn get<F: Facet>(&self) -> F::Output {
        self.read(FacetId::of::<F>(), F::combine)
    }

    pub(crate) fn read<I: 'static, O>(
        &self,
        facet: FacetId,
        combine: impl FnOnce(Vec<I>) -> O,
    ) -> O {
        let _evaluation = FacetEvaluation::enter();
        let entries = self.entries::<I>(facet);
        combine(
            entries
                .iter()
                .map(|entry| (entry.read)(self, &entry.info.origin))
                .collect(),
        )
    }

    pub fn resolve<S: Service>(&self) -> Resolution<S::Capability> {
        self.get::<Providers<S>>()
    }

    /// Resolve a service and require exactly one provider.
    pub fn required<S: Service>(
        &self,
    ) -> Result<ServiceHandle<S::Capability>, ServiceResolutionError> {
        self.resolve::<S>().required(type_name::<S>())
    }

    /// Resolve a service while permitting an empty provider list.
    pub fn optional<S: Service>(
        &self,
    ) -> Result<Option<ServiceHandle<S::Capability>>, ServiceResolutionError> {
        self.resolve::<S>().optional(type_name::<S>())
    }

    pub fn debug<F: Facet>(&self) -> impl Iterator<Item = &ContributionInfo> {
        self.debug_by::<F::Input>(FacetId::of::<F>())
    }

    pub(crate) fn debug_by<I: 'static>(
        &self,
        facet: FacetId,
    ) -> impl Iterator<Item = &ContributionInfo> {
        self.entries::<I>(facet).iter().map(|entry| &entry.info)
    }

    pub(crate) fn changed_facets<'a>(
        &'a self,
        previous: &'a Self,
    ) -> impl Iterator<Item = FacetId> + 'a {
        self.effective
            .keys()
            .chain(
                previous
                    .effective
                    .keys()
                    .filter(|key| !self.effective.contains_key(key)),
            )
            .copied()
            .filter(move |key| self.effective.get(key) != previous.effective.get(key))
    }

    pub(crate) fn dependents_of(&self, facet: FacetId) -> impl Iterator<Item = FacetId> + '_ {
        self.facet_dependents
            .get(&facet)
            .into_iter()
            .flatten()
            .map(|key| key.id)
    }

    pub(crate) fn validate_facet_dependencies(&self) -> Result<(), RegistryError> {
        let dependents: BTreeSet<_> = self.facet_dependents.values().flatten().cloned().collect();
        let mut visited = HashSet::new();
        let mut active = Vec::new();
        for facet in dependents {
            self.visit_facet(facet, &mut visited, &mut active)?;
        }
        Ok(())
    }

    fn visit_facet(
        &self,
        facet: FacetKey,
        visited: &mut HashSet<FacetId>,
        active: &mut Vec<FacetKey>,
    ) -> Result<(), RegistryError> {
        if let Some(start) = active.iter().position(|key| key.id == facet.id) {
            let cycle = active[start..]
                .iter()
                .chain(std::iter::once(&facet))
                .map(|key| key.name.to_string())
                .collect();
            return Err(RegistryError::FacetDependencyCycle(cycle));
        }
        if visited.insert(facet.id) {
            let id = facet.id;
            active.push(facet);
            for dependent in self.facet_dependents.get(&id).into_iter().flatten() {
                self.visit_facet(dependent.clone(), visited, active)?;
            }
            active.pop();
        }
        Ok(())
    }

    fn insert<I: 'static>(
        &mut self,
        key: &FacetKey,
        binding: &Binding,
        info: ContributionInfo,
        read: Rc<Read<I>>,
    ) {
        let facet = key.id;
        let contributions = self
            .facets
            .entry(facet)
            .or_insert_with(|| Box::<Contributions<I>>::default())
            .downcast_mut::<Contributions<I>>()
            .expect("a Facet marker uniquely determines its input type");
        if let Some(key) = &info.key
            && !contributions.keys.insert(key.clone())
        {
            return;
        }
        self.effective
            .entry(facet)
            .or_default()
            .0
            .push((binding.options.clone(), info.clone()));
        for signal in &binding.signals {
            self.signal_dependents
                .entry(Rc::as_ptr(signal))
                .or_insert_with(|| SignalDependents {
                    signal: signal.clone(),
                    facets: HashSet::new(),
                })
                .facets
                .insert(facet);
        }
        for &dependency in &binding.facet_inputs {
            self.facet_dependents
                .entry(dependency)
                .or_default()
                .insert(key.clone());
        }
        contributions.entries.push(Entry { info, read });
    }

    fn entries<I: 'static>(&self, facet: FacetId) -> &[Entry<I>] {
        self.facets.get(&facet).map_or(&[], |value| {
            &value
                .downcast_ref::<Contributions<I>>()
                .expect("a Facet marker uniquely determines its input type")
                .entries
        })
    }
}
