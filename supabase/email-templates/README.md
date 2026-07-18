# Kerala28 branded auth emails

Branded replacements for Supabase's generic default auth emails. Two independent
improvements — do them in order; the first is the big visual win with zero infra.

Palette: backwater green `#0d4233`, zari gold `#d9a62e`, kasavu cream `#faf7ef`.
The templates are email-client-safe: table layout, inline styles, a bulletproof
(VML) button for Outlook, and a plain-text link fallback. No external images, so
nothing breaks when a client blocks image loading — the "Kerala28" wordmark is
styled text.

## Part 1 — Brand the templates (do this now, free)

Supabase Dashboard → your project (`kerala28`) → **Authentication → Emails**.
For each template below, set the **Subject** and paste the matching HTML file's
contents into the message body, then **Save**.

| Template (dashboard tab) | Subject | File |
|---|---|---|
| Confirm signup | `Confirm your Kerala28 account` | `confirm-signup.html` |
| Reset Password | `Reset your Kerala28 password` | `reset-password.html` |
| Change Email Address | `Confirm your new Kerala28 email` | `change-email.html` |

Notes:
- **Confirm signup** is the one Kerala28 sends today (a guest adds an email to
  upgrade to an account). Reset/Change are included for when those flows ship.
- The templates use Supabase's built-in variables (`{{ .ConfirmationURL }}`,
  `{{ .Email }}`, `{{ .NewEmail }}`, `{{ .SiteURL }}`) — leave them as-is.
- After saving, use the dashboard's **Send test email** (or trigger a real
  upgrade with a throwaway address) to confirm rendering in your own inbox.

**Applying via API instead of clicking:** the same templates can be set with the
Supabase Management API — `PATCH https://api.supabase.com/v1/projects/ltpsgndxoyqoojrrqmer/config/auth`
with `mailer_subjects_*` and `mailer_templates_*_content` fields, using a
personal access token (Account → Access Tokens). Hand me a token and I'll script it.

## Part 2 — Send from `kerala28.com` (optional, better deliverability)

Part 1 keeps the generic `...@supabase.io` **sender**. To send from
`noreply@kerala28.com` (looks legit, far less likely to land in spam), point
Supabase at a custom SMTP provider. Recommended: **Resend** (free tier ~3k
emails/mo, pairs cleanly with Cloudflare).

Owner steps (the parts only you can do):
1. Create a **Resend** account and add the domain `kerala28.com`. Resend shows a
   set of DNS records (an SPF `TXT`, a DKIM `TXT`/`CNAME`, and an optional DMARC
   `TXT`). **Send me those exact records** — I'll add them to the Cloudflare zone
   (we control it) and confirm verification.
2. In Resend, create an **SMTP** credential (host `smtp.resend.com`, port 465/587,
   user `resend`, password = your API key).
3. Supabase Dashboard → **Project Settings → Authentication → SMTP Settings** →
   enable custom SMTP and fill in: sender email `noreply@kerala28.com`, sender
   name `Kerala28`, the Resend host/port/user/password above. Save.
4. Send a test — it should now arrive from `Kerala28 <noreply@kerala28.com>`.

Once the domain is verified and SMTP is on, the Part 1 templates are sent from
your domain automatically — no template change needed.

## Status
- [x] Templates authored (this folder).
- [ ] Part 1 applied in the dashboard (owner, or via Management API token).
- [ ] Part 2 custom sender (owner: Resend + SMTP; me: Cloudflare DNS).
