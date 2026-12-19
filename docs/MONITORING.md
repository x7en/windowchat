# Monitoring Guide

This document covers what to monitor in production, log aggregation,
error tracking, uptime checks, and alerting.

## Health Check Endpoint

The server exposes `/healthz`:

```
GET /healthz
→ 200 {"status":"ok","uptime_ms":12345,"entry_loaded":true,"timestamp":"..."}
```

- **200** — server is alive and the entry module loaded.
- **503** — server is shutting down (SIGTERM received), reject traffic.
- No network call to Supabase — intentionally lightweight so it doesn't
  fail during transient DB issues.

Use this for:

- Docker `HEALTHCHECK` (configured in Dockerfile)
- Load balancer health probes
- External uptime monitoring

## Structured Logging

The server emits JSON log lines via `src/lib/logger.ts`:

```json
{"level":"error","event":"send_message_failed","timestamp":"2026-...","roomId":"abc","error":{"name":"Error","message":"..."}}
{"level":"info","event":"server_starting","timestamp":"2026-...","node":"v22.12.0"}
{"level":"info","event":"shutdown_complete","timestamp":"2026-...","signal":"SIGTERM","reason":"drained"}
```

- **stdout** — `info` and `debug` levels
- **stderr** — `error` and `warn` levels
- **Secrets are redacted** — any key matching `/secret|key|token|password/i`
  is replaced with `[REDACTED]`.
- **Production drops `debug` level** — only `info`, `warn`, `error` are
  emitted in production.

### Log Aggregation

Route logs to an aggregation service:

- **Vercel**: Logs are automatically captured in the Vercel dashboard.
  Use Vercel Log Drains to forward to Datadog, Logflare, or similar.
- **Docker**: Use a logging driver:
  ```bash
  docker run --log-driver=json-file --log-opt max-size=10m --log-opt max-file=3 ...
  ```
  Or forward to a log aggregator via `--log-driver=syslog`.
- **PM2**: `pm2 install pm2-logrotate` for log rotation.

### Key Events to Monitor

| Event                        | Level | Action                            |
| ---------------------------- | ----- | --------------------------------- |
| `server_starting`            | info  | Normal startup                    |
| `shutdown_started`           | info  | SIGTERM received                  |
| `shutdown_complete`          | info  | Clean shutdown                    |
| `shutdown_forced`            | warn  | Forced shutdown after 10s timeout |
| `error_tracking_initialized` | info  | Sentry connected                  |
| `error_tracking_disabled`    | warn  | No SENTRY_DSN configured          |
| `unhandled_error`            | error | Any uncaught error                |

## Error Tracking

Set `SENTRY_DSN` (or `ERROR_TRACKING_DSN`) to enable automatic error
reporting via Sentry:

```bash
SENTRY_DSN=https://your-key@sentry.io/your-project
```

When configured:

- All unhandled errors are captured and sent to Sentry.
- Errors are tagged with the app version (`__APP_VERSION__`).
- PII is not sent (`sendDefaultPii: false`).
- 10% of transactions are sampled in production, 100% in development.

When NOT configured (no DSN):

- Errors are still logged via the structured logger.
- No external reporting — check logs manually.

## Uptime Monitoring

Use an external uptime monitoring service to probe `/healthz`:

### Recommended Services

- **UptimeRobot** (free) — checks every 5 minutes
- **Pingdom** — enterprise-grade with SMS alerts
- **Vercel monitoring** — automatic for Vercel deployments
- **GitHub Actions** — can run a scheduled workflow:
  ```yaml
  on:
    schedule:
      - cron: "*/5 * * * *"
  jobs:
    health:
      runs-on: ubuntu-latest
      steps:
        - run: curl -f https://your-domain/healthz || exit 1
  ```

### What to Check

- **`/healthz`** returns 200
- **Homepage** (`/`) returns 200 (catches rendering errors that
  `/healthz` wouldn't)
- **`/sitemap.xml`** returns 200 (catches config errors)

## Alerting

### Alert Triggers

- `/healthz` returns non-200 for 2+ consecutive checks
- Error rate spike (more than 10 errors/minute)
- `shutdown_forced` event (server couldn't drain in time)
- Sentry: new error type (first occurrence)

### Alert Channels

- **Sentry** — email, Slack, Discord webhooks (configure in Sentry project)
- **UptimeRobot** — email, Slack, Discord, Telegram
- **Vercel** — email notifications for deployment failures
- **Custom** — route structured logs to a service with alerting (Datadog,
  Grafana Loki + Alertmanager)

## Graceful Shutdown

The server handles `SIGTERM` and `SIGINT`:

1. New requests are rejected with **503** + `Retry-After: 5`.
2. In-flight requests are tracked and allowed to finish.
3. After all in-flight requests complete (or 10s timeout), the process exits.
4. The structured logger emits `shutdown_started` and `shutdown_complete`.

This ensures zero request loss during deployments when used with a load
balancer that drains traffic before sending SIGTERM.

## Database Monitoring

Monitor these Supabase metrics:

- **Connection pool usage** — if near the limit, consider pgBouncer.
- **Query performance** — slow queries on `messages` table indicate a
  need for indexes (see autopsy items #56–63).
- **Storage size** — track growth; orphan cleanup should keep it bounded.
- **Realtime connections** — monitor concurrent WebSocket connections.

## What's NOT Monitored (Yet)

- **Database backup verification** — no test restores are automated.
- **Dependency vulnerability alerts** — Dependabot opens PRs but doesn't
  alert. Check GitHub Security tab periodically.
- **SSL certificate expiry** — Vercel handles this. For self-hosted, use
  Caddy (auto-renewal) or certbot with monitoring.
