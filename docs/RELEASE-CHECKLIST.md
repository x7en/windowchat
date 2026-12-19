# To do: until the final merge

Everything verified so far, and everything left. Tick as you go.

**Verified working on https://windowchat.vercel.app** (real, not assumed):

- [x] Two separate users (Chrome + incognito) in one room
- [x] Text both directions, live, no refresh
- [x] Read receipts ("Seen")
- [x] Photo upload + display
- [x] Voice recording, encrypted, plays back
- [x] Snapshot (camera)
- [x] 7 encrypted objects in the private bucket
- [x] Encryption on, key per room, held only by the browser
- [x] Database built fresh in Mumbai, 5 tables, RLS enforced

---

## A. Your tasks (only you can do these)

### A1. Paste the service-role key — 5 min

Needed by exactly three buttons: **Clear all messages**, **Delete room**, and the
site-admin room removal. Without it those fail with a "missing variable" error;
everything else works.

1. supabase.com → project **windowchat** → ⚙️ Project Settings → **API Keys**
2. **Secret keys** → `default` → ⋯ → Reveal → copy
3. vercel.com → project **windowchat** → Settings → Environment Variables
4. Add `SUPABASE_SERVICE_ROLE_KEY`, value = the secret, **Production** only
5. Deployments → newest → ⋯ → **Redeploy**

Do not paste that value into chat, a screenshot, or a file in this repo.

### A2. Test the three buttons afterwards — 2 min

In incognito: **Clear all messages**, then **Delete room**. Both should work
silently instead of showing an error. Do this last so you don't wipe your test
data before you're done looking at it.

### A3. Decide: is `windowchat.vercel.app` the address, or a custom domain?

- Keep it → nothing to do.
- Custom domain → tell me the name and I'll wire DNS; you'll change 2 records at
  your registrar.

---

## B. My tasks (tell me to go, in this order)

- [ ] **B1. Teardown of test data.** Your database has a `mic-test` room with 8
      messages and 7 files. Say the word and I'll remove it cleanly (storage
      objects first, then rows) so you start with an empty app.
- [ ] **B2. Failure-path review.** I've only proven the happy path. I want to
      confirm what a person sees when: the room key is missing on a new device,
      a file is over 10 MB, someone joins a room that was deleted, and a
      non-owner tries Clear/Delete. Each should show a readable message, not a
      crash or a blank screen.
- [ ] **B3. Open the pull request** `arena/2d0660eb-windowchat` → `main`.
      Small, reviewable, with the commit list and what was tested.
- [ ] **B4. After you merge:** confirm the production deployment came from `main`
      and serves the same build, then set Vercel's Production Branch to `main`
      (it already is) and verify an automatic deploy.

---

## C. The merge itself — what to expect

`main` today is the old Lovable-era code. It has none of this work: no new
baseline, no Vercel preset, no security upgrade, no bug fixes. So the PR is not
cosmetic — merging is the step that makes your repo's default branch the real
app.

**Order matters:**

1. B1 teardown (optional)
2. B2 failure-path review
3. B3 PR opened
4. **You click Merge on GitHub** ← important, see below
5. B4 verify

### Why you must be the one to click Merge

Vercel refused to build my commits: `COMMIT_AUTHOR_REQUIRED`. On Hobby it only
deploys commits it can match to you. When _you_ merge on GitHub, the merge commit
is authored by you — so it deploys automatically.

That gives us a clean workflow that never blocks again:

```
I push to arena/2d0660eb-windowchat
   → you open the PR and hit Merge
      → merge commit authored by you → Vercel deploys it
```

If you'd rather not click merge every time, the alternative is adding
`agent@arena.ai` to your Vercel account's secondary emails so my commits deploy
directly. Your call — I won't add my own identity to your account.

---

## D. Definition of done

- [ ] `main` contains all the work, PR merged
- [ ] Production deploy comes from `main`, not a side branch
- [ ] Service-role key set; the three admin buttons work
- [ ] Two-browser test passes on the `main` build (not just the branch build)
- [ ] A push to `main` deploys without anyone touching the Vercel dashboard
- [ ] `docs/GO-LIVE-GUIDE.md` still accurate

## E. Deliberately NOT in this merge

Nothing here blocks launch. Listed so they don't get lost:

- Custom domain (A3), favicon/social image, analytics
- Donation link — needs your payout route (Pakistan can't use Stripe/PayPal)
- Speech-to-text, message editing/deletion per message, group avatars
- Mobile layout: the Win98 window is very letterboxed on a phone
- Backup automation; the free Supabase project sleeping after ~7 idle days
- Retiring the old Lovable project (only after you're happy for a week)
