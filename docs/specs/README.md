# Versioned implementation references

These documents describe the implemented 0.5 release line. They are conditional
compatibility references, not the current development queue.

| Reference set | Use |
|---|---|
| [RC2 close transaction](0.5.0-rc2/HADARA%20Task%20Close%20Transaction%20Specification.md) | Historical transaction contract used for the current file backend |
| [RC3 document routing](0.5.0-rc3/00_Init_V1_Document_Routing_Authority.md) | Init v1 static routing authority |
| [RC3 delegated lifecycle](0.5.0-rc3/01_RC3_Read_Routing_and_Delegated_Lifecycle.md) | Read routing and delegated task-work contract |
| [RC3 readiness](0.5.0-rc3/02_RC3_Release_Readiness.md) | Historical RC3 release acceptance scope |
| [RC6 lifecycle/evidence hardening](0.5.0-rc6/00_TERMINAL_LIFECYCLE_EVIDENCE_AND_CLOSE_CURRENTNESS_HARDENING.md) | Implemented semantic evidence and close-currentness constraints |
| [RC6 release identity](0.5.0-rc6/01_RELEASE_IDENTITY_AND_RETAINED_ARTIFACT_PUBLICATION_HARDENING.md) | Artifact identity, publication lineage, and retained-byte contract |

The new storage program starts with [D-0018](../DECISIONS.md) and the
[DB capsule store design](../design/DB_CAPSULE_STORE.md). Its execution order is
[Development slices](../DEVELOPMENT_SLICES.md). Older program lines live in the
[archive](../archive/README.md).

Do not use a versioned proposal's unfinished wording as the current implementation
status. Consult the current contracts and source, or its implementing capsule.
