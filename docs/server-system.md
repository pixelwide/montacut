# Server system default

When Montacut needs server features, use the Factory-managed Oracle product-capsule system by default. See [the management guide](../../../factory/docs/server-system.md) when working in the standard factory workspace. This product remains independently runnable; it must not import Factory at runtime.

Selected backend: none. A server-free scaffold adds no network dependency. For a new web/mobile product needing a server at creation, select --backend api or --backend realtime. For an existing product, adapt the reviewed server recipe inside its repository without rerunning scaffold over existing files. The desktop scaffold does not generate a backend; add a separately reviewed product-local capsule when needed.

Keep service/Compose namespace asf-montacut, deployment directory /opt/asf-montacut, DB/roles, credentials, networks, volumes and backups product-specific. Reuse Oracle infrastructure, never another product's database or admin secret. Start with the existing capsule-inspect/capsule-prepare commands from the Factory checkout; these inspect metadata and do not deploy.

Before public use, implement and verify product authentication/authorization, exact Host/Origin handling, bounded work, migration/runtime-role separation, readiness, consistent backup/fresh restore and restart persistence. Review image IDs, all required Compose profiles, resource limits and exact new hostname routing. Record actual deployment/backup evidence. New DNS, public exposure, credentials, migrations and production changes require the product's deployment authorization; generation grants none.
