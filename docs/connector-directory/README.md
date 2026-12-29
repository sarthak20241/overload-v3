# Listing the Overload connector in Claude and ChatGPT

Server: `https://mcp.tryoverload.app` (the `mcp` edge function behind the
Vercel forwarder in `mcp-proxy/`). Sign-in: Clerk OAuth. Use needs an Overload plan: Connect or Pro.

## Before either submission

1. **Reviewer account.** Make a new Overload account for reviewers only. Do
   not use a real user's account.
   - Sign in with email and password. No email codes, no magic links, no
     Google or Apple, no 2-step login. Check in the Clerk dashboard that this
     user can sign in with only a password.
   - Clerk **Protect -> Sign-in security -> Device Trust must stay off.** When
     it is on, a password sign-in on a new device asks for an email code, and
     reviewers cannot read that inbox. OpenAI rejected 1.0.0 for this
     (rule 1.4, 2026-11-25). Turned off the same day, by the owner's choice.
     **Effect on production:** this is one setting for the whole production
     Clerk app (clerk.tryoverload.app), so no password sign-in gets the
     new-device email code. Google and Apple sign-ins do not change, and
     "Lock accounts after failed sign-ins" and "Prevent user enumeration"
     stay on. A leaked password alone now opens an account. Do not turn it back on
     after approval: both directories reuse this account for later reviews
     and ongoing tests. To turn it on again, first move the demo account to
     the portal's email-code option (OpenAI's own review inbox).
   - Seed: `docs/connector-directory/reviewer-seed.sql`. Open the app once
     with the reviewer account (it needs a profile row), put its Clerk user id
     in place of `__UID__`, then run it on production:
     `supabase db query --linked -f <the edited copy>`. It writes the last 21
     days. Run it again before every resubmit, so "today" and "this week"
     have data. Every row has a fixed
     id (md5 of the day), so a rerun adds only the missing days and makes no
     duplicates.
   - Give it Pro, not Connect: Pro covers every connector tool and the app's
     own coach (the seed sets `user_profiles.tier = 'annual'` with a far
     `tier_expires_at`).
   - Fill it: about 3 weeks of food and workouts, a bench press history, a
     few body weights (the seed writes these), and a live program with
     targets. The seed does not make the program: build one once in the app
     with the reviewer account (Drona's goal flow) and keep it active. The
     plan test case reads it with `get_plan`. Today's account has
     "15-Week Lean Cut to 72 kg", active, 4 phases. Weekly insights come from
     the weekly jobs, not the seed. Every test case below must have data to
     read.
   - Run every test case with this account in Claude and in ChatGPT.
2. **Deploy this branch's `mcp` function** and apply
   `supabase/migrations/20261112130000_mcp_update_workout_old_week.sql`.
3. **Redeploy `mcp-proxy/`** (`vercel deploy --prod` from `mcp-proxy/`) so the
   OpenAI domain check path is forwarded.

## Claude: Connectors Directory

Portal: https://claude.ai/directory/manage -> Submit new -> MCP connector.
Rules: https://claude.com/docs/connectors/building/submission

| Step | What to enter |
|---|---|
| Connection | `https://mcp.tryoverload.app` (one URL for every user) |
| Tools | Syncs by itself. All 26 tools have a title and a read or write hint. |
| Listing name | Overload |
| One-liner (200) | Read and log your Overload food diary, workouts, lifts and body weight from Claude. |
| Description (2000) | Use the `longDescription` text in `openai-plugin/plugin.json`, with "ChatGPT" changed to "Claude". |
| Categories | Health and fitness (plus Productivity if offered) |
| Docs URL | https://tryoverload.app/chatgpt-claude |
| Privacy URL | https://tryoverload.app/privacy.html |
| Support | hello@tryoverload.app |
| Icon | `assets/icon.png` (1024 x 1024) |
| Slug | `overload` (permanent once published) |
| Use cases | Ask about your food, macros, workouts, lift progress and weight; log food and workouts by chat. Users need an Overload account with Connect or Pro. Reads and writes. |
| Authentication | Required. OAuth. Claude uses Clerk's client ID metadata (CIMD), so no client ID or secret is needed. |
| Data handling | Our own API. Yes, it handles personal health data (food, body weight, workouts). No sponsored content. |
| Test & launch | Reviewer account email + password, and the steps: add the connector, sign in, try the 5 prompts below. |

## Claude: plugin directory

The connector above is one listing. The plugin is a second listing that
bundles the same server with a skill (`food-and-training`) that tells Claude
which tool to use and when to ask first. It is the Claude twin of the ChatGPT
plugin below. Their version numbers move separately: ChatGPT's 1.0.3 is only
the navy logo, which the Claude plugin had already.

Folder: `docs/connector-directory/claude-plugin/` (`.claude-plugin/plugin.json`,
`.mcp.json`, `skills/`, `.claude-plugin/icon.png`, `README.md`, `LICENSE`). The
README is the listing's description, and `plugin.json` gives the name, short
description, icon and links. `.mcp.json` points at `https://mcp.tryoverload.app`,
the connector's URL, so someone with both sees one set of tools.

Check locally: `claude plugin validate ./docs/connector-directory/claude-plugin`.

Portal: https://claude.ai/directory/manage -> Submit new -> Plugin bundle.
Rules: https://claude.com/docs/plugins/submit and
https://claude.com/docs/plugins/pre-submission-checklist

| Step | What to enter |
|---|---|
| Repository | `sarthak20241/overload-v3` (public; GitHub must be connected on claude.ai) |
| Plugin path | `docs/connector-directory/claude-plugin` |
| Branch or tag | empty (follows `main`). To validate a branch before merging, put `sarthak20241/overload-v3@<branch>` in Repository instead |
| Validate | Must show no Blocking findings |
| Listing details | Read from `plugin.json` and `README.md`; edit those files to change them |
| Reads or stores personal data | Yes, through the Overload connector: food diary, workouts, body weight, goals and plan. The plugin itself stores nothing |
| Sends data to services other than its declared connectors | No |
| How long data is kept | The plugin keeps none. The Overload account keeps the user's data as the privacy policy says |
| Intended for people under 18 | No |
| Compliance | Contact `hello@tryoverload.app`; the four acknowledgements are the owner's to tick |
| New versions | GitHub push webhook (default); auto-publish as the portal allows |

After it is listed, pair it with the Overload connector listing (same
organization) in the portal.

A new version: raise `version` in `claude-plugin/.claude-plugin/plugin.json`
and merge to `main`. The directory scans each new commit, so there is no zip.

The repository has to stay under 50 MiB as GitHub archives it (about 40 MiB
in Dec 2026) and under 10,000 files, or validation stops. If it grows past
that, move the plugin folder to its own small public repository.

## ChatGPT: plugin directory

Portal: https://platform.openai.com/plugins
Rules: https://developers.openai.com/plugins/deploy/submission

1. Organization settings: verify your identity (individual or business).
2. Upload the package first; the portal makes the draft from it. The zip
   holds one folder (`overload/`) with `plugin.json`, `.codex-plugin/plugin.json`,
   `mcp.json`, `.mcp.json`, `skills/` and `assets/`. `tools_triggered` is a
   string. The plugin category comes from the plugin list (Productivity,
   Developer Tools, ...); it has no health option, and LIFESTYLE (the old
   apps list) is refused.
3. MCPs -> Connect. The portal shows a domain token. Set it, then press verify:
   `supabase secrets set OPENAI_APPS_CHALLENGE=<token>`
   Check: `curl https://mcp.tryoverload.app/.well-known/openai-apps-challenge`
   prints only the token. Then connect and sign in with the reviewer account.
4. Every tool must send readOnlyHint, destructiveHint and openWorldHint as
   explicit booleans (protocol.ts does this). Rescan after a deploy.
5. Add review information: reviewer email + password and sign-in steps (never
   in the zip), and a demo recording URL (required).
6. Submit for review. After approval, press Publish plugin.

The 5 positive and 3 negative test cases (the portal wants exactly that many) are in `openai-plugin/plugin.json`
under `review.test_cases`. Use the same positive prompts for Claude's reviewers.

A new version: bump `version` in `plugin.json`, zip the `overload/` folder
again, then Create draft from ZIP (or Upload new version), MCPs -> Rescan,
Add review information, Submit for review. After approval, press Publish
plugin: until then the public page keeps the old version, logo included.

Make the zip (from the repository root; writes `overload-plugin-<version>.zip`
to the folder you name):
`sh docs/connector-directory/zip-openai-plugin.sh ~/Downloads`

The logo is the app icon (`assets/icon.png`), copied to all four files in
`openai-plugin/assets/`. When the app icon changes, copy it there and to
`claude-plugin/.claude-plugin/icon.png`.
