# Capacity Planning Guide

This document covers scaling considerations as WindowChat grows.

## Current Architecture

- **Single Node server** (Nitro `node-server` or Vercel serverless)
- **Supabase Postgres** (managed, shared infrastructure)
- **Supabase Storage** (S3-backed object storage)
- **Supabase Realtime** (WebSocket connections, managed)

No caching layer, no CDN, no background job queue. All requests are
synchronous.

## Scaling Limits

### Concurrent Users (Current)

- **Supabase Free tier**: ~100 concurrent connections, 500 MB DB, 1 GB storage
- **Supabase Pro tier**: ~200+ concurrent connections, 8 GB DB, 100 GB storage
- **Realtime**: Free tier allows ~200 concurrent subscriptions; Pro allows
  more.

### Message Volume

- The `messages` table has no partitioning (autopsy item #77). At
  ~10,000 messages per room and 50+ active rooms, queries will slow.
- **Recommendation**: Partition by `created_at` month once the table
  exceeds 100K rows.

### Storage

- 10 MB per file upload limit.
- Orphaned storage objects accumulate if deletions fail midway.
- **Recommendation**: Run `purgeOrphanData()` weekly from the POLARIS
  dashboard.

## Scaling Strategies

### Vertical Scaling (First Step)

- Upgrade Supabase plan (Free → Pro → Team → Enterprise).
- Upgrade the server instance (more CPU/RAM).
- This handles 10× growth with no code changes.

### Horizontal Scaling (When Needed)

- Deploy multiple server instances behind a load balancer.
- The server is stateless (no in-memory sessions) — safe to scale
  horizontally.
- Use sticky sessions if Supabase Realtime connection pooling becomes an
  issue.

### Database

- **Connection pooling**: Configure Supavisor/pgBouncer if connection
  limits are hit.
- **Read replicas**: Supabase Pro supports read replicas for read-heavy
  workloads (metrics, room lists).
- **Partitioning**: Partition the `messages` table by month once it grows.
- **Indexes**: Add missing indexes (autopsy items #56–63) to prevent slow
  queries.

### Caching (Future)

- No caching layer exists. Consider:
  - **Redis** for session/profile caching
  - **Edge caching** for static assets (fonts, icons, CSS)
  - **Vercel Edge Network** (automatic for Vercel deployments)

### Realtime Scaling

- Each open chat room maintains 1-2 Supabase Realtime subscriptions.
- **Current limit**: ~200 concurrent subscriptions on free tier.
- **Scaling**: Upgrade Supabase plan. For >1000 concurrent users,
  consider a dedicated realtime server (Socket.io, Pusher).

### Storage Scaling

- Supabase Storage is S3-backed — scales automatically.
- **Concern**: Cleanup of orphaned objects is manual. Automate with a
  scheduled job.

## Monitoring for Capacity

Track these metrics to anticipate scaling needs:

- **Supabase connection count** — alerts at 80% of limit
- **Database size** — alerts at 80% of plan limit
- **Storage size** — alerts at 80% of plan limit
- **Realtime connections** — alerts at 80% of limit
- **Response time p95** — alerts if > 500ms
- **Memory usage** — alerts if > 80% of available

## Cost Estimation

### Small (1–50 users, 1–5 rooms)

- Supabase Free tier: $0
- Vercel Free tier: $0
- **Total: $0/month**

### Medium (50–500 users, 5–50 rooms)

- Supabase Pro: $25/month
- Vercel Pro: $20/month
- **Total: ~$45/month**

### Large (500–5000 users, 50–500 rooms)

- Supabase Team: $599/month
- Vercel Pro/Enterprise: $20–100+/month
- Sentry (error tracking): $26+/month
- **Total: ~$650–750/month**

### Enterprise (5000+ users)

- Supabase Enterprise: Custom pricing
- Dedicated infrastructure: Varies
- **Total: Custom**
