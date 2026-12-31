# Personal plugin contributions and authority are independent

Personal plugins must be able to contribute tools, layout areas, executors, and
editor modes without implicitly obtaining access to design data or authority to
change it. Registering a contribution grants no data access or privileged action;
trusted host adapters mediate operations using separately declared and granted
permissions, so adding a contribution point cannot silently broaden a plugin's
authority.

An installation inherently owns its ordinary settings namespace. Declaring fields
describes values within that existing authority; it grants no access to application
settings, other installations, design data, or permission grants. Settings values
must remain separate from permission approvals, even when a plugin presents a
setting with a name resembling a privileged capability.

Bind resource authority to explicit host-issued handles, such as one document in
one project opening or one model view and execution. Selecting another project or
view must never redirect an existing handle to the newly active resource. An
operation must reject a handle that has been revoked or whose resource lifetime
has ended; execution-bound authority must also reject a superseded execution.

Keep personal plugin code in a runtime without ambient browser, filesystem, network, or
application-service access. A restricted SDK in the application's own JavaScript
realm would leave independent routes to those capabilities. Any future network
access must therefore be an explicit host operation checked against a scoped
grant, including redirect destinations and the authority of the requesting
installation.

The prototype demonstrates this boundary with QuickJS and a notification grant.
Scoped resource handles and a network broker remain unimplemented. Installation
identity, activation preference, and permission grants are distinct concepts;
starting an installed plugin must not itself approve additional authority.

## Keeping design data local

A plugin granted access to proprietary model geometry can render and manipulate that geometry locally without gaining the ability to transmit it elsewhere.

Treat derived data the same way. A laser planner can reveal a confidential
part through its outlines, dimensions or even a series of drawing commands.
Apply the rule to every component that receives those values.

### Proposed editor architecture

```mermaid
flowchart TB
    subgraph Studio["Zoo Design Studio · trusted"]
        Workspace["Workspace and Area management"]
        Review["Installation and permission review"]
        Broker["Plugin API broker"]
        Model["Modeling and execution"]
        Files["File operations"]
    end
    subgraph Plugin["Personal plugin · untrusted"]
        UI["React, CSS, SVG, Canvas, WebGL"]
        Components["Zoo UI components"]
        Logic["Plugin logic"]
        Worker["Background computation and WASM"]
        UI --- Components
        UI --- Logic
        Logic --- Worker
    end
    Workspace -->|Hosts isolated UI| UI
    Logic <-->|Typed messages| Broker
    Review --> Broker
    Broker --> Model
    Broker --> Files
```

The diagram shows ownership. The choice of UI runtime remains open. Today
[QuickJS tests](../../lib/personalPlugins/runtime.test.ts) check that command
plugins lack common browser and host APIs. They cannot establish confinement
for a future web UI, worker or geometry API.

### Before exposing design data

1. Test a useful local operation with a synthetic part. Verify that the plugin
   can display and transform it while Studio denies unapproved transmission.
2. Observe outbound traffic from each supported host. Exercise requests,
   asset loads, navigation, and workers. Check indirect paths through logs,
   crash reports, synced settings, links and calls to other plugins. A second
   plugin with network access must never become a relay.
3. Require a separate user decision for an export. Studio owns the destination
   picker and limits the operation to the output the user chose to save.
4. Revoke access during a running job. Verify that pending replies cannot
   deliver more data and that closing the session releases workers and buffers.

If a host cannot enforce the boundary, withhold design data on that host.
