use std::{
    any::Any,
    cell::{Cell, RefCell},
    collections::{HashMap, HashSet, VecDeque},
    error::Error,
    fmt,
    future::{Future, poll_fn},
    pin::{Pin, pin},
    rc::{Rc, Weak},
    task::{Context, Poll, Waker},
};

use crate::{
    Binding, ContributionInfo, Extension, Facet, Factory, HookError, ItemKind, Resolution, Scope,
    ScopedSlot, Service, ServiceDebug, ServiceHandle, ServiceResolutionError, Snapshot,
    Subscription,
    contract::{FacetEvaluation, FacetId, Providers},
    factory::{Cleanup, ExtensionKind, FactoryItem, FactoryKey, Start},
    planner::{Planned, PlannedItem, cycle, plan_selected},
    signal::Notifier,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Origin {
    pub name: String,
    pub path: ItemPath,
}

/// An occurrence in the configuration, used to explain selection and failures.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemPath {
    pub root: usize,
    pub steps: Vec<PathStep>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PathStep {
    Child(usize),
    Dependency(Rc<str>),
}

impl ItemPath {
    pub(crate) fn at(&self, step: PathStep) -> Self {
        let mut path = self.clone();
        path.steps.push(step);
        path
    }
}

impl fmt::Display for ItemPath {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "[{}]", self.root)?;
        for step in &self.steps {
            match step {
                PathStep::Child(index) => write!(f, ".items[{index}]")?,
                PathStep::Dependency(name) => write!(f, ".dependencies[{name:?}]")?,
            }
        }
        Ok(())
    }
}

/// A selected item in the published graph. A retained factory's origin
/// preserves its acquisition location even if its current path has moved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InspectedItem {
    pub kind: ItemKind,
    pub path: ItemPath,
    pub origin: Origin,
}

/// An inventory of the published graph, independent of contribution reads.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RegistryInspection {
    pub factories: usize,
    /// Installed bindings, including those shadowed by a contribution key.
    pub bindings: usize,
    /// Facets with installed contributions, including service provider facets.
    pub facets: usize,
    pub items: Rc<[InspectedItem]>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HookPhase {
    Start,
    Stop,
    Dispose,
}

#[derive(Debug)]
pub struct HookFailure {
    pub origin: Origin,
    pub phase: HookPhase,
    pub source: HookError,
}

#[derive(Debug)]
pub enum RegistryError {
    /// A registry mutation was attempted while a Facet source or combiner ran.
    FacetEvaluation,
    Disposed,
    Unmounted,
    WrongRegistry,
    ScopeExpired,
    SlotNotOwned,
    DependencyMismatch(String),
    RetainedFactoryChanged(Origin),
    DependencyCycle(Vec<ItemPath>),
    /// A closed path of Facet names, in input-to-dependent order.
    FacetDependencyCycle(Vec<String>),
    LifetimeCycle(Vec<Origin>),
    Create {
        origin: Origin,
        source: HookError,
    },
    Rollback {
        cause: Box<Self>,
        failures: Vec<HookFailure>,
    },
    Settling(Vec<HookFailure>),
}

impl fmt::Display for RegistryError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::FacetEvaluation => {
                f.write_str("cannot mutate a registry during Facet evaluation")
            }
            Self::Disposed => f.write_str("registry is disposed"),
            Self::Unmounted => f.write_str("factory is not mounted"),
            Self::WrongRegistry => {
                f.write_str("the selected registry did not acquire this scoped slot")
            }
            Self::ScopeExpired => {
                f.write_str("the scoped slot's owning instance is no longer mounted")
            }
            Self::SlotNotOwned => {
                f.write_str("the scoped slot is not installed among its owner's children")
            }
            Self::DependencyMismatch(name) => {
                write!(f, "dependency {name:?} does not match the selected factory")
            }
            Self::RetainedFactoryChanged(origin) => write!(
                f,
                "retained factory {:?} changed its export type or dependencies",
                origin.name
            ),
            Self::DependencyCycle(paths) => {
                f.write_str("cyclic extension dependency")?;
                for path in paths {
                    write!(f, " -> {path}")?;
                }
                Ok(())
            }
            Self::FacetDependencyCycle(names) => {
                write!(f, "cyclic Facet dependency: {}", names.join(" -> "))
            }
            Self::LifetimeCycle(origins) => {
                f.write_str("cyclic factory lifetimes")?;
                for origin in origins {
                    write!(f, " -> {}", origin.name)?;
                }
                Ok(())
            }
            Self::Create { origin, source } => write!(
                f,
                "creating {:?} at {} failed: {source}",
                origin.name, origin.path
            ),
            Self::Rollback { cause, failures } => {
                write!(f, "{cause} ({} rollback hook failures)", failures.len())
            }
            Self::Settling(failures) => write!(
                f,
                "{} lifecycle hook failures after publication",
                failures.len()
            ),
        }
    }
}

impl Error for RegistryError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::Create { source, .. } => Some(source.as_ref()),
            Self::Rollback { cause, .. } => Some(cause),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ObservationError {
    Acquiring,
    RegistryDropped,
}

impl fmt::Display for ObservationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Acquiring => "defer live observation reads until acquisition completes",
            Self::RegistryDropped => "the observed registry has been dropped",
        })
    }
}

impl Error for ObservationError {}

/// Graph changes invalidate both reads. Signal writes only invalidate values.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum ObservationKey {
    Value(FacetId),
    Debug(FacetId),
}

struct QueuedReplacement {
    slot: ScopedSlot,
    children: Vec<Extension>,
}

/// Owns the active signal connections and batches invalidation through reconciliation.
#[derive(Default)]
pub(crate) struct Published {
    snapshot: RefCell<Rc<Snapshot>>,
    acquiring: Cell<bool>,
    reconciling: Cell<bool>,
    notifying: Cell<bool>,
    observers: RefCell<HashMap<ObservationKey, Rc<Notifier>>>,
    signal_connections: RefCell<Vec<Subscription>>,
    dirty: RefCell<HashSet<ObservationKey>>,
    replacements: RefCell<VecDeque<QueuedReplacement>>,
}

impl Published {
    pub(crate) fn queue_replacement(&self, slot: ScopedSlot, children: Vec<Extension>) {
        let mut queue = self.replacements.borrow_mut();
        if let Some(previous) = queue
            .iter_mut()
            .find(|request| Weak::ptr_eq(&request.slot.target, &slot.target))
        {
            let superseded = std::mem::replace(&mut previous.children, children);
            drop(queue);
            drop(superseded);
        } else {
            queue.push_back(QueuedReplacement { slot, children });
        }
    }

    fn snapshot_for_observation(&self) -> Result<Rc<Snapshot>, ObservationError> {
        if self.acquiring.get() {
            return Err(ObservationError::Acquiring);
        }
        Ok(self.snapshot.borrow().clone())
    }

    fn publish(self: &Rc<Self>, snapshot: Snapshot) {
        let connections = snapshot
            .signal_dependents
            .values()
            .map(|dependents| {
                let published = Rc::downgrade(self);
                let facets = dependents.facets.clone();
                dependents.signal.subscribe(move || {
                    if let Some(published) = published.upgrade() {
                        published.invalidate(facets.iter().copied().map(ObservationKey::Value));
                    }
                })
            })
            .collect();
        let snapshot = Rc::new(snapshot);
        let previous = self.snapshot.replace(snapshot.clone());
        drop(self.signal_connections.replace(connections));
        self.invalidate(
            snapshot
                .changed_facets(&previous)
                .flat_map(|facet| [ObservationKey::Value(facet), ObservationKey::Debug(facet)]),
        );
    }

    fn invalidate(&self, keys: impl IntoIterator<Item = ObservationKey>) {
        self.dirty.borrow_mut().extend(keys);
        self.flush();
    }

    fn flush(&self) {
        if self.reconciling.get() || self.notifying.get() {
            return;
        }
        let _notifying = ActiveFlag::begin(&self.notifying);
        loop {
            let mut keys = std::mem::take(&mut *self.dirty.borrow_mut());
            if keys.is_empty() {
                break;
            }
            let snapshot = self.snapshot.borrow().clone();
            let mut facets = keys
                .iter()
                .filter_map(|key| match key {
                    ObservationKey::Value(facet) => Some(*facet),
                    ObservationKey::Debug(_) => None,
                })
                .collect::<Vec<_>>();
            while let Some(facet) = facets.pop() {
                for dependent in snapshot.dependents_of(facet) {
                    if keys.insert(ObservationKey::Value(dependent)) {
                        facets.push(dependent);
                    }
                }
            }

            for key in keys {
                let observers = self.observers.borrow().get(&key).cloned();
                if let Some(observers) = observers {
                    observers.notify();
                }
            }
        }
    }
}

/// A live, owned handle. Reading it samples the current published graph.
pub struct Observation<T> {
    published: Weak<Published>,
    key: ObservationKey,
    read: Rc<dyn Fn(&Snapshot) -> T>,
}

impl<T> Clone for Observation<T> {
    fn clone(&self) -> Self {
        Self {
            published: self.published.clone(),
            key: self.key,
            read: self.read.clone(),
        }
    }
}

impl<T> Observation<T> {
    pub(crate) fn for_facet<F: Facet<Output = T>>(published: Weak<Published>) -> Self {
        Self::for_value(published, FacetId::of::<F>(), Snapshot::get::<F>)
    }

    pub(crate) fn for_value(
        published: Weak<Published>,
        id: FacetId,
        read: impl Fn(&Snapshot) -> T + 'static,
    ) -> Self {
        Self {
            published,
            key: ObservationKey::Value(id),
            read: Rc::new(read),
        }
    }

    /// Lazily project this observation using the same published snapshot.
    /// Subscribers receive the original observation's invalidations, even
    /// when the projected value is equal. Keep the projection free of effects.
    pub fn map<U>(self, project: impl Fn(T) -> U + 'static) -> Observation<U>
    where
        T: 'static,
    {
        let Self {
            published,
            key,
            read,
        } = self;
        Observation {
            published,
            key,
            read: Rc::new(move |snapshot| project(read(snapshot))),
        }
    }

    pub fn get(&self) -> Result<T, ObservationError> {
        let published = self
            .published
            .upgrade()
            .ok_or(ObservationError::RegistryDropped)?;
        let snapshot = published.snapshot_for_observation()?;
        Ok((self.read)(&snapshot))
    }

    /// Read the latest output on each invalidation until the returned guard drops.
    /// Registration does not invoke the listener. Pending invalidations are
    /// delivered synchronously after reconciliation, including to new subscribers.
    pub fn subscribe(
        &self,
        listener: impl Fn(T) + 'static,
    ) -> Result<Subscription, ObservationError>
    where
        T: 'static,
    {
        let published = self
            .published
            .upgrade()
            .ok_or(ObservationError::RegistryDropped)?;
        published.snapshot_for_observation()?;
        let observers = published
            .observers
            .borrow_mut()
            .entry(self.key)
            .or_default()
            .clone();
        let observation = self.clone();
        Ok(observers.subscribe(move || {
            if let Ok(value) = observation.get() {
                listener(value);
            }
        }))
    }
}

struct ActiveFlag<'a>(&'a Cell<bool>);

impl<'a> ActiveFlag<'a> {
    fn begin(flag: &'a Cell<bool>) -> Self {
        flag.set(true);
        Self(flag)
    }
}

impl Drop for ActiveFlag<'_> {
    fn drop(&mut self) {
        self.0.set(false);
    }
}

#[derive(Clone)]
struct Mounted {
    instance: Rc<RuntimeInstance>,
    children: Vec<Extension>,
}

struct RuntimeInstance {
    lifetime: Rc<()>,
    definition: FactoryItem,
    dependencies: Vec<Rc<RuntimeInstance>>,
    exports: Rc<dyn Any>,
    origin: Origin,
    hooks: RefCell<Hooks>,
}

struct Hooks {
    start: Option<Start>,
    stop: Option<Cleanup>,
    dispose: Option<Cleanup>,
}

impl RuntimeInstance {
    fn start(&self, failures: &mut Vec<HookFailure>) {
        let start = self.hooks.borrow_mut().start.take();
        if let Some(start) = start {
            match start() {
                Ok(stop) => self.hooks.borrow_mut().stop = stop,
                Err(source) => failures.push(self.failure(HookPhase::Start, source)),
            }
        }
    }

    async fn release(&self, failures: &mut Vec<HookFailure>) {
        let (stop, dispose) = {
            let mut hooks = self.hooks.borrow_mut();
            (hooks.stop.take(), hooks.dispose.take())
        };
        for (phase, cleanup) in [(HookPhase::Stop, stop), (HookPhase::Dispose, dispose)] {
            if let Some(cleanup) = cleanup
                && let Err(source) = cleanup().await
            {
                failures.push(self.failure(phase, source));
            }
        }
    }

    fn failure(&self, phase: HookPhase, source: HookError) -> HookFailure {
        HookFailure {
            origin: self.origin.clone(),
            phase,
            source,
        }
    }
}

/// Work after acquisition. It owns all instances it must release or start so
/// the Registry can keep it even if the calling future is dropped.
enum Settlement {
    Commit {
        removed: Vec<Rc<RuntimeInstance>>,
        added: Vec<Rc<RuntimeInstance>>,
    },
    Rollback {
        cause: RegistryError,
        acquired: Vec<Rc<RuntimeInstance>>,
    },
}

impl Settlement {
    async fn finish(self) -> Result<(), RegistryError> {
        let mut failures = Vec::new();
        match self {
            Self::Commit { removed, added } => {
                for instance in removed {
                    instance.release(&mut failures).await;
                }
                for instance in added {
                    instance.start(&mut failures);
                }
                if failures.is_empty() {
                    Ok(())
                } else {
                    Err(RegistryError::Settling(failures))
                }
            }
            Self::Rollback { cause, acquired } => {
                for instance in acquired {
                    instance.release(&mut failures).await;
                }
                if failures.is_empty() {
                    Err(cause)
                } else {
                    Err(RegistryError::Rollback {
                        cause: Box::new(cause),
                        failures,
                    })
                }
            }
        }
    }
}

/// Invalidations are delivered after settlement, including when the next
/// mutation is the one that finishes a canceled caller's work.
struct NotificationPause(Rc<Published>);

impl NotificationPause {
    fn begin(published: Rc<Published>) -> Self {
        published.reconciling.set(true);
        Self(published)
    }
}

impl Drop for NotificationPause {
    fn drop(&mut self) {
        self.0.reconciling.set(false);
    }
}

type PendingSettlement = Pin<Box<dyn Future<Output = Result<(), RegistryError>>>>;

/// Owns a published graph and the Factory instances that keep it running.
/// Exclusive mutation serializes reconciliation and its lifecycle hooks.
#[derive(Default)]
pub struct Registry {
    published: Rc<Published>,
    roots: Vec<Extension>,
    mounted: HashMap<FactoryKey, Mounted>,
    disposal: Vec<FactoryKey>,
    disposed: bool,
    pending: Option<PendingSettlement>,
}

impl Registry {
    pub fn new() -> Self {
        Self::default()
    }

    /// Capture a graph for consistent reads across multiple Facets.
    pub fn snapshot(&self) -> Rc<Snapshot> {
        self.published.snapshot.borrow().clone()
    }

    /// Inspect the currently published graph without evaluating any sources.
    pub fn inspect(&self) -> RegistryInspection {
        self.snapshot().inspect().clone()
    }

    pub fn get<F: Facet>(&self) -> F::Output {
        self.snapshot().get::<F>()
    }

    pub fn resolve<S: Service>(&self) -> Resolution<S::Capability> {
        self.snapshot().resolve::<S>()
    }

    pub fn required<S: Service>(
        &self,
    ) -> Result<ServiceHandle<S::Capability>, ServiceResolutionError> {
        self.snapshot().required::<S>()
    }

    pub fn optional<S: Service>(
        &self,
    ) -> Result<Option<ServiceHandle<S::Capability>>, ServiceResolutionError> {
        self.snapshot().optional::<S>()
    }

    pub(crate) fn observe_facet<T>(
        &self,
        id: FacetId,
        read: impl Fn(&Snapshot) -> T + 'static,
    ) -> Observation<T> {
        Observation::for_value(Rc::downgrade(&self.published), id, read)
    }

    pub fn observe<F: Facet>(&self) -> Observation<F::Output> {
        Observation::for_facet::<F>(Rc::downgrade(&self.published))
    }

    /// Observe the effective contributions for a Facet in precedence order.
    /// Graph changes can notify this observation without evaluating sources.
    pub fn debug<F: Facet>(&self) -> Observation<Vec<ContributionInfo>> {
        self.debug_facet::<F::Input>(FacetId::of::<F>())
    }

    pub(crate) fn debug_facet<I: 'static>(
        &self,
        id: FacetId,
    ) -> Observation<Vec<ContributionInfo>> {
        Observation {
            published: Rc::downgrade(&self.published),
            key: ObservationKey::Debug(id),
            read: Rc::new(move |snapshot| snapshot.debug_by::<I>(id).cloned().collect()),
        }
    }

    /// Observe provider origins and conflicts without resolving or calling the service.
    pub fn debug_service<S: Service>(&self) -> Observation<ServiceDebug> {
        self.debug::<Providers<S>>()
            .map(ServiceDebug::from_contributions)
    }

    pub fn observe_service<S: Service>(&self) -> Observation<Resolution<S::Capability>> {
        Observation::for_facet::<Providers<S>>(Rc::downgrade(&self.published))
    }

    pub async fn configure(&mut self, roots: Vec<Extension>) -> Result<(), RegistryError> {
        self.finish_pending().await?;
        if self.disposed {
            return Err(RegistryError::Disposed);
        }
        self.begin_reconciliation(roots, None);
        self.finish_pending().await
    }

    pub async fn replace<T>(
        &mut self,
        owner: &Factory<T>,
        children: Vec<Extension>,
    ) -> Result<(), RegistryError> {
        self.finish_pending().await?;
        self.replace_factory(&owner.item, children).await
    }

    async fn replace_factory(
        &mut self,
        owner: &FactoryItem,
        children: Vec<Extension>,
    ) -> Result<(), RegistryError> {
        if self.disposed {
            return Err(RegistryError::Disposed);
        }
        let key = owner.key();
        let mounted = self.mounted.get(&key).ok_or(RegistryError::Unmounted)?;
        if mounted.instance.definition.0.exports != owner.0.exports {
            return Err(RegistryError::RetainedFactoryChanged(
                mounted.instance.origin.clone(),
            ));
        }
        self.begin_reconciliation(self.roots.clone(), Some((key, children)));
        self.finish_pending().await
    }

    pub(crate) async fn replace_scoped(
        &mut self,
        slot: &ScopedSlot,
        children: Vec<Extension>,
    ) -> Result<(), RegistryError> {
        if !Weak::ptr_eq(&slot.published, &Rc::downgrade(&self.published)) {
            return Err(RegistryError::WrongRegistry);
        }
        self.finish_pending().await?;
        let target = self.scoped_target(slot)?;
        self.replace_factory(&target, children).await
    }

    fn scoped_target(&self, slot: &ScopedSlot) -> Result<FactoryItem, RegistryError> {
        let owner = self
            .mounted
            .get(&slot.owner)
            .filter(|owner| Weak::ptr_eq(&slot.lifetime, &Rc::downgrade(&owner.instance.lifetime)))
            .ok_or(RegistryError::ScopeExpired)?;
        let target = FactoryItem(slot.target.upgrade().ok_or(RegistryError::SlotNotOwned)?);
        let key = target.key();
        if !owner
            .children
            .iter()
            .any(|item| item.contains_direct_factory(&key))
        {
            return Err(RegistryError::SlotNotOwned);
        }
        Ok(target)
    }

    /// Apply queued slot replacements after pending cleanup and startup.
    /// Requests whose owners or slots are gone are discarded. A replacement
    /// failure stops the drain and leaves later requests queued.
    pub async fn apply_queued_replacements(&mut self) -> Result<(), RegistryError> {
        self.finish_pending().await?;
        loop {
            let request = self.published.replacements.borrow_mut().pop_front();
            let Some(QueuedReplacement { slot, children }) = request else {
                return Ok(());
            };
            match self.scoped_target(&slot) {
                Ok(target) => self.replace_factory(&target, children).await?,
                Err(RegistryError::ScopeExpired | RegistryError::SlotNotOwned) => {}
                Err(error) => return Err(error),
            }
        }
    }

    /// Publish an empty graph and await terminal shutdown.
    pub async fn dispose(&mut self) -> Result<(), RegistryError> {
        self.finish_pending().await?;
        if self.disposed {
            return Ok(());
        }
        self.begin_reconciliation(Vec::new(), None);
        self.disposed = true;
        self.finish_pending().await
    }

    /// Finish cleanup, startup, or rollback left by a dropped operation.
    /// The next mutation also calls this before beginning its own work.
    pub async fn finish_pending(&mut self) -> Result<(), RegistryError> {
        poll_fn(|cx| {
            if FacetEvaluation::is_active() {
                return Poll::Ready(Err(RegistryError::FacetEvaluation));
            }
            let Some(mut pending) = self.pending.take() else {
                return Poll::Ready(Ok(()));
            };
            // Restore the work only if it suspends. If a hook panics, the future
            // unwinds here and cannot be polled again by a later mutation.
            let result = pending.as_mut().poll(cx);
            if result.is_pending() {
                self.pending = Some(pending);
            } else {
                if self.disposed {
                    drop(self.published.replacements.take());
                }
                self.published.flush();
            }
            result
        })
        .await
    }

    fn begin_reconciliation(
        &mut self,
        roots: Vec<Extension>,
        replacement: Option<(FactoryKey, Vec<Extension>)>,
    ) {
        let pause = NotificationPause::begin(self.published.clone());
        let settlement = self.stage_reconciliation(roots, replacement);
        self.pending = Some(Box::pin(async move {
            let result = settlement.finish().await;
            drop(pause);
            result
        }));
    }

    fn stage_reconciliation(
        &mut self,
        roots: Vec<Extension>,
        replacement: Option<(FactoryKey, Vec<Extension>)>,
    ) -> Settlement {
        let acquisition = ActiveFlag::begin(&self.published.acquiring);
        let mut draft = Draft {
            replacement,
            ..Draft::default()
        };
        let result = draft
            .acquire(&roots, None, None, self)
            .and_then(|()| draft.disposal_order(true))
            .and_then(|order| {
                let snapshot = draft.snapshot();
                snapshot.validate_facet_dependencies()?;
                Ok((order, snapshot))
            });
        drop(acquisition);
        let (disposal, snapshot) = match result {
            Ok(published) => published,
            Err(cause) => {
                return Settlement::Rollback {
                    cause,
                    acquired: draft.rollback_order(),
                };
            }
        };

        self.roots = roots;
        let mut previous = std::mem::replace(&mut self.mounted, draft.mounted);
        let previous_disposal = std::mem::replace(&mut self.disposal, disposal);
        self.published.publish(snapshot);

        let removed = previous_disposal
            .into_iter()
            .filter(|key| !self.mounted.contains_key(key))
            .map(|key| {
                previous
                    .remove(&key)
                    .expect("disposal order tracks mounted instances")
                    .instance
            })
            .collect();
        let added = draft
            .created
            .into_iter()
            .map(|key| self.mounted[&key].instance.clone())
            .collect();
        Settlement::Commit { removed, added }
    }
}

impl Drop for Registry {
    fn drop(&mut self) {
        if !std::thread::panicking() {
            // Drop can run immediately ready hooks without driving an executor.
            // A caller that needs async cleanup to finish must await shutdown.
            let _ = pin!(async {
                let _ = self.finish_pending().await;
                self.dispose().await
            })
            .poll(&mut Context::from_waker(Waker::noop()));
        }
    }
}

/// Only a successful draft can replace the published graph. Retained instances
/// are shared with the old graph and never enter the rollback list.
#[derive(Default)]
struct Draft {
    replacement: Option<(FactoryKey, Vec<Extension>)>,
    selected: HashMap<FactoryKey, FactoryItem>,
    mounted: HashMap<FactoryKey, Mounted>,
    exports: HashMap<FactoryKey, Rc<dyn Any>>,
    order: Vec<FactoryKey>,
    created: Vec<FactoryKey>,
    active: Vec<(FactoryKey, ItemPath)>,
    bindings: Vec<(Binding, ContributionInfo)>,
    seen_bindings: HashSet<usize>,
    items: Vec<InspectedItem>,
}

impl Draft {
    fn acquire(
        &mut self,
        items: &[Extension],
        parent: Option<&ItemPath>,
        owner: Option<&Origin>,
        registry: &Registry,
    ) -> Result<(), RegistryError> {
        for PlannedItem { path, item } in plan_selected(items, parent, &mut self.selected)? {
            match item {
                Planned::Binding(binding) => {
                    if self.seen_bindings.insert(binding.identity()) {
                        let info = ContributionInfo {
                            origin: owner.cloned().unwrap_or_else(|| Origin {
                                name: path.to_string(),
                                path: path.clone(),
                            }),
                            key: binding.options.key.clone(),
                            precedence: binding.options.precedence,
                        };
                        self.items.push(InspectedItem {
                            kind: ItemKind::binding(&binding),
                            path,
                            origin: info.origin.clone(),
                        });
                        self.bindings.push((binding, info));
                    }
                }
                Planned::Factory(factory) => self.mount(factory, path, registry)?,
            }
        }
        Ok(())
    }

    fn mount(
        &mut self,
        factory: FactoryItem,
        path: ItemPath,
        registry: &Registry,
    ) -> Result<(), RegistryError> {
        let key = factory.key();
        if let Some(error) = cycle(&self.active, &key, &path) {
            return Err(error);
        }
        if self.mounted.contains_key(&key) {
            return Ok(());
        }

        let dependencies = factory
            .0
            .edges
            .iter()
            .map(|edge| {
                self.mounted
                    .get(&edge.item.key())
                    .filter(|mounted| Rc::ptr_eq(&mounted.instance.definition.0, &edge.item.0))
                    .map(|mounted| mounted.instance.clone())
                    .ok_or_else(|| RegistryError::DependencyMismatch(edge.name.to_string()))
            })
            .collect::<Result<Vec<_>, _>>()?;

        let kind = ItemKind::factory(&factory);
        let mut mounted = match registry.mounted.get(&key) {
            Some(retained) => {
                let instance = &retained.instance;
                if instance.definition.0.exports != factory.0.exports
                    || instance.dependencies.len() != dependencies.len()
                    || instance
                        .definition
                        .0
                        .edges
                        .iter()
                        .zip(&factory.0.edges)
                        .any(|(old, new)| old.name != new.name)
                    || instance
                        .dependencies
                        .iter()
                        .zip(&dependencies)
                        .any(|(old, new)| !Rc::ptr_eq(old, new))
                {
                    return Err(RegistryError::RetainedFactoryChanged(
                        instance.origin.clone(),
                    ));
                }
                retained.clone()
            }
            None => {
                let origin = Origin {
                    name: factory
                        .0
                        .key
                        .as_deref()
                        .map_or_else(|| path.to_string(), str::to_owned),
                    path: path.clone(),
                };
                let lifetime = Rc::new(());
                let scope = Scope {
                    origin: origin.clone(),
                    published: Rc::downgrade(&registry.published),
                    owner: key.clone(),
                    lifetime: Rc::downgrade(&lifetime),
                };
                let instance = (factory.0.create)(&self.exports, scope)?;
                self.created.push(key.clone());
                Mounted {
                    children: instance.children,
                    instance: Rc::new(RuntimeInstance {
                        lifetime,
                        definition: factory,
                        dependencies,
                        exports: instance.exports,
                        origin,
                        hooks: RefCell::new(Hooks {
                            start: instance.start,
                            stop: None,
                            dispose: instance.dispose,
                        }),
                    }),
                }
            }
        };
        if let Some((owner, children)) = &self.replacement
            && owner == &key
        {
            mounted.children.clone_from(children);
        }
        self.order.push(key.clone());
        self.exports
            .insert(key.clone(), mounted.instance.exports.clone());
        self.mounted.insert(key.clone(), mounted.clone());
        self.items.push(InspectedItem {
            kind,
            path: path.clone(),
            origin: mounted.instance.origin.clone(),
        });
        self.active.push((key, path.clone()));
        let result = self.acquire(
            &mounted.children,
            Some(&path),
            Some(&mounted.instance.origin),
            registry,
        );
        self.active.pop();
        result
    }

    fn snapshot(&mut self) -> Snapshot {
        let mut snapshot = Snapshot::default();
        let bindings = self.bindings.len();
        self.bindings.sort_by_key(|(_, info)| info.precedence);
        for (binding, info) in std::mem::take(&mut self.bindings) {
            (binding.install)(&binding, &mut snapshot, info);
        }
        snapshot.inspection = RegistryInspection {
            factories: self.mounted.len(),
            bindings,
            facets: snapshot.facet_count(),
            items: std::mem::take(&mut self.items).into(),
        };
        snapshot
    }

    fn rollback_order(mut self) -> Vec<Rc<RuntimeInstance>> {
        // Non-strict ordering breaks any cycle so every acquired instance is released.
        let order = self
            .disposal_order(false)
            .expect("non-strict ordering tolerates cycles");
        let created: HashSet<_> = self.created.iter().collect();
        order
            .into_iter()
            .filter(|key| created.contains(key))
            .map(|key| {
                self.mounted
                    .remove(&key)
                    .expect("rollback order tracks acquired instances")
                    .instance
            })
            .collect()
    }

    fn disposal_order(&self, strict: bool) -> Result<Vec<FactoryKey>, RegistryError> {
        let mut before = HashMap::<FactoryKey, Vec<FactoryKey>>::new();
        for key in &self.order {
            let mounted = &self.mounted[key];
            for dependency in &mounted.instance.dependencies {
                before
                    .entry(dependency.definition.key())
                    .or_default()
                    .push(key.clone());
            }
            self.add_children(&mounted.children, before.entry(key.clone()).or_default());
        }
        let mut order = ReleaseOrder {
            draft: self,
            before,
            strict,
            active: Vec::new(),
            complete: HashSet::new(),
            result: Vec::new(),
        };
        for key in self.order.iter().rev() {
            order.visit(key)?;
        }
        Ok(order.result)
    }

    fn add_children(&self, items: &[Extension], before_owner: &mut Vec<FactoryKey>) {
        for item in items {
            match &item.0 {
                ExtensionKind::Factory(factory) => {
                    let key = factory.key();
                    if self.mounted.contains_key(&key)
                        && self
                            .selected
                            .get(&key)
                            .is_some_and(|winner| Rc::ptr_eq(&winner.0, &factory.0))
                    {
                        before_owner.push(key);
                    }
                }
                ExtensionKind::Group(items) => self.add_children(items, before_owner),
                ExtensionKind::Binding(_) => {}
            }
        }
    }
}

struct ReleaseOrder<'a> {
    draft: &'a Draft,
    before: HashMap<FactoryKey, Vec<FactoryKey>>,
    strict: bool,
    active: Vec<FactoryKey>,
    complete: HashSet<FactoryKey>,
    result: Vec<FactoryKey>,
}

impl ReleaseOrder<'_> {
    fn visit(&mut self, key: &FactoryKey) -> Result<(), RegistryError> {
        if self.complete.contains(key) {
            return Ok(());
        }
        if let Some(start) = self.active.iter().position(|ancestor| ancestor == key) {
            if self.strict {
                let origins = self.active[start..]
                    .iter()
                    .chain(std::iter::once(key))
                    .map(|key| self.draft.mounted[key].instance.origin.clone())
                    .collect();
                return Err(RegistryError::LifetimeCycle(origins));
            }
            return Ok(());
        }
        self.active.push(key.clone());
        for earlier in self.before.remove(key).unwrap_or_default() {
            self.visit(&earlier)?;
        }
        self.active.pop();
        self.complete.insert(key.clone());
        self.result.push(key.clone());
        Ok(())
    }
}
