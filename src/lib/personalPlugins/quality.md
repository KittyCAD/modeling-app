# Plugin authoring checks

Studio checks source without running it. Only an explicit preview starts the controller and view. The preview executor observes interactions. Builder checks the controls that Studio actually renders.

```mermaid
flowchart TD
    A[Plugin source] --> B[Language server]
    A --> C[Plugin executor]
    C --> D[Isolated preview]
    D --> E[Plugin Builder]
    B -->|Static diagnostics| F[Plugin diagnostics]
    C -->|Runtime diagnostics| F
    E -->|Design diagnostics| F
    F --> G[Text Editor]
    F --> H[Builder checks]
    F --> I[ZooKeeper]
    F --> J[Core plugin CI]
```

The diagram shows the intended consumers. Each uses the findings it can verify in its own context. A source finding has a document range. A rendered finding belongs to the current preview and can disappear on the next interaction. Discard results when their source revision changes.

## Trust and ownership

[Studio owns the rules](quality.ts). Suggestions never confer permissions. Studio checks the installed snapshot and its grants even when the author ignores all diagnostics. A plugin that can inspect geometry locally must never gain the ability to transmit it as a consequence. Keep geometry, runtime values, exception text and screenshots out of automated feedback. See [Keeping design data local](../../dev-docs/adr/0002-personal-contributions-and-authority.md#keeping-design-data-local).

A personal plugin can choose its own appearance. Reserve fixed colors for meaningful content such as physical materials. Let Studio style controls. Test with a narrow Area, both themes and keyboard focus.
