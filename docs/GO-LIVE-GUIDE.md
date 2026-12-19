# Your WindowChat is LIVE 🎉

Open this on your phone right now:

## 👉 https://windowchat.vercel.app

That is your chat app. Your own copy. Nobody else's.

---

## What just happened (the short version)

Think of WindowChat like a **restaurant**:

| Piece                  | What it is                 | Who runs it  |
| ---------------------- | -------------------------- | ------------ |
| 🍽️ The dining room     | The website people see     | **Vercel**   |
| 🧊 The fridge + pantry | Messages, photos, accounts | **Supabase** |
| 📖 The recipe book     | The code                   | **GitHub**   |

You need all three. You now have all three. Free.

---

## Step 1 — Sit in your own restaurant (2 minutes)

Do this on your phone:

1. Tap the link above. You'll see **"Choose your screen name"**.
2. Type a name, pick an emoji picture. Tap **Continue**.
3. Tap **Create a room** (or whatever the button says). Give it a name.
4. You're in! Type "hello" and send it.

**If you see your own message appear → everything works.** 🎉

### Now test it like a real chat

5. Open the **same link** on a _second_ device (laptop, another phone, or a private/incognito tab).
6. Make a second name there.
7. Copy the **room code** from device 1, join with it on device 2.
8. Type from each side. Messages should appear on the other side **without refreshing**.
9. Send a photo. Send a voice note.
10. Refresh the page. Your messages should still be there.

If all ten work, WindowChat is genuinely done. If any step fails, tell me **which step number** and I'll fix it.

---

## Step 2 — One thing only you can do (5 minutes)

Right now **one feature is broken**: deleting a room, and clearing all messages.
Everything else works.

Why? The app needs a "master key" to do those two things. The master key is a
secret. I am **not allowed** to see it or copy it. So you'll paste it in yourself.

### Do this:

1. Go to **supabase.com** → open project **windowchat**
2. Left sidebar → ⚙️ **Project Settings**
3. Click **API Keys**
4. Scroll to **Secret keys** — you saw this screen already (the one with the
   `default` key and a copy button)
5. Tap **⋯** next to `default` → **Reveal** / **Copy** (it may ask you to confirm)
6. Now go to **vercel.com** → project **windowchat** → **Settings** → **Environment Variables**
7. Click **Add New**
   - **Key:** `SUPABASE_SERVICE_ROLE_KEY`
   - **Value:** paste the secret you copied
   - **Environments:** tick **Production** only
8. Click **Save**
9. Go to the **Deployments** tab → newest one → **⋯** → **Redeploy**

That's it. Room deletion now works.

> ⚠️ Never paste that secret into a chat, an email, or a screenshot. It is the
> master key to your whole database. If you ever leak it, go back to that same
> Secret keys screen and delete it — I'll make you a new one.

---

## Step 3 — Your app should not die when you push code (5 minutes)

Right now the app was built from a **side branch**, not from `main`.
That means if you edit code later, **nothing will automatically update.**

Two ways to fix it. Pick **one**:

### Option A — The clean way (I recommend this)

Say "make a pull request" and I'll open one. You tap **Merge** on GitHub.
From then on, every push updates the live site automatically. ✅

### Option B — The lazy way

In Vercel → Settings → Git → change **Production Branch** to
`arena/2d0660eb-windowchat`.

Works, but `main` stays empty and confusing. Don't choose this.

---

## The 5 things that will break it (and the fix)

| 😱 Problem                                     | Why                                               | Fix                                                                                                                            |
| ---------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Site loads but nobody can chat                 | Supabase paused itself                            | Go to Supabase dashboard → **Restore project**. Free projects sleep after ~7 days of no activity. Data is safe.                |
| "Cannot read message" but room exists          | Your browser forgot its encryption key            | Encryption keys live only in that browser. Clearing your browser data = losing access to old rooms. **This cannot be undone.** |
| I change my Supabase project                   | The URL is baked in at build time                 | Change `VITE_SUPABASE_URL` in Vercel, then **Redeploy**.                                                                       |
| Someone shares a screenshot of your secret key | It's a master key                                 | Supabase → API Keys → delete it. Tell me, I'll wire up a new one.                                                              |
| Deployment says "Blocked"                      | Vercel won't build a commit it can't match to you | Ping me. It needs one empty commit from your account.                                                                          |

---

## What's actually left

- [x] Code cleaned up, no longer tied to the old host
- [x] Database built fresh in Mumbai
- [x] Passwords/policies tested
- [x] Deployed and loading on the internet
- [x] Login page redirects pointed at the new address
- [ ] **You test it** ← do Step 1
- [ ] **You paste the master key** ← do Step 2
- [ ] Merge to `main` ← do Step 3
- [ ] Optional: custom domain (like `windowchat.yourname.com`)
- [ ] Optional: a donation button

---

## 💛 About donations (when you get there)

You said you're not commercial and you'd accept donations. Two honest warnings:

1. **Vercel's free plan doesn't officially allow commercial use.** A plain
   donation link is usually fine, but nobody guarantees it — and I found no
   written exception. Don't put ads or paid tiers there on the free plan.
2. **Getting money out of Pakistan is the hard part.** Stripe and PayPal both
   refuse Pakistan-based businesses. Ko-fi and Buy Me a Coffee pay out _through_
   Stripe or PayPal, so they don't help. Realistic options: **Payoneer**,
   local **Raast / JazzCash**, or a foreign account.

Tell me which route you pick and I'll add just that one link. Nothing else.

---

## The one sentence to remember

**Your messages are encrypted with a key that lives only in your browser.**
That's why it's private — and why there's no "forgot password" that can save you.
Don't clear your browser data if you care about old rooms.
