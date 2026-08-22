# Browser localStorage inventory (Phase 4)

Status: **migrated to server-side SQLite** — keys below are legacy migration/backup only.

| Key | Type | Read | Write | Component | Default when absent |
|-----|------|------|-------|-----------|---------------------|
| `ce-v4-swvxx-pct` | string | `lib/app-state-client.ts` (legacy import only) | `writeLegacyBrowserBackup()` after server save | Capital view (via server) | `""` |
| `ce-v3-swvxx-pct` | string | `readLegacyBrowserState()` fallback | none | Capital view (legacy import only) | ignored when v4 key present |
| `ce-v4-positions` | `PortfolioPosition[]` JSON | legacy import / backup | backup after server save | Conviction view | `[]` |
| `ce-v4-manual-evidence` | `ManualEvidenceEntry[]` JSON | legacy import / backup | backup after server save | Data view | `[]` |
| `ce-v4-legacy-migrated-at` | ISO timestamp string | `hasLocalLegacyMigrationMarker()` | `markLegacyBrowserMigrated()` | Dashboard mount | no migration attempted from browser |

## Authoritative persistence

Server-side SQLite table `application_state` (key/value JSON) via:

- `GET /api/app-state`
- `PATCH /api/app-state`
- `POST /api/app-state/migrate`

Canonical database: `/home/q/Documents/Data/conviction-engine-v4/db/conviction.sqlite`

Migration version marker (server): `_meta.legacy_browser_migration_version = ce-v4-localstorage-1`

Legacy keys may be removed in a future cleanup phase after migration has been verified across browsers.
