# Trabajar un issue de rstack

El flujo es el de las skills de este mismo repo. Acá va solo lo propio de rstack; qué significa cada clave está en [`perfil.md`](../skills/issue-worker/perfil.md).

## Perfil rstack

| Clave | Valor |
|---|---|
| dueño | `ram4-dev` |
| preparar | `npm install --no-save fast-check@4.5.3` · si tocás la factory: `node factory/ci/blood.mjs instalar`, que baja el compilador fijado |
| verificar | Siempre: `node scripts/check-docs.mjs && node --disable-warning=ExperimentalWarning --test skills/*/scripts/test/*.test.ts && node --test hooks/test/*.test.mjs scripts/test/*.test.mjs` · si tocás `factory/`, `adapters/`, `protocol/`, `.github/workflows/factory.yml` o este archivo, además: `node factory/ci/blood.mjs verificar` |
| verificar formal | Modelos en Blood, con `verify`: `node factory/ci/blood.mjs formal` · cuando el cambio toca estados, concurrencia, reintentos o idempotencia de `factory/`. Tiene que cerrar la exploración entera: una cortada por un límite, o salteada, no vale. `verificar` ya la incluye |
| merge | El Captain, con permiso permanente del dueño: con `PASS` de un verifier independiente sobre el HEAD actual y todos los checks en verde, `gh pr merge <PR> --squash --match-head-commit <SHA>`. Lo que `CONTRIBUTING.md` lista como enforcement, incluido `.github/workflows/`, lo mergea solo el dueño, nunca un agente. Las PRs de RStack Factory van a `factory/v1`; pasar esa rama a `main` lo decide el dueño, porque publica |
| prohibido | Pushear a `main`, `factory/v1`, `vps-live` o un tag · `node scripts/release.mjs` con `--publicar`, `--volver` o `--confirmar` · `gh workflow run`, `enable` o `disable` · correr `vps/sync.sh`, `vps/sync-bootstrap.sh` o un `scripts/*-setup.mjs` contra una máquina o un servicio de verdad · instalar en un Pi en uso · tests con red o con modelos reales · subir la versión de Blood dentro de otra PR |
| riesgo alto | El enforcement que lista `CONTRIBUTING.md` · la publicación (`scripts/release.mjs`, `vps/`) · permisos, credenciales y firma AEL · en la factory: el contrato, el journal, los gates, quién tiene la autoridad de un repo y la versión de Blood |
