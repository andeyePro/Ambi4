# Deploying Ambi4

Two environments, both Cloudflare Workers static assets, both built from this
repository by branch:

| Branch | Worker | URL | What it is |
|---|---|---|---|
| `dev` | `ambi4-dev` | https://mcdev.ambi4.work | staging — push freely |
| `main` | `ambi4` | https://ambi4.work | **production — pushing IS the deploy** |

## The gate

**Pushing `main` publishes to the live site immediately. There is no separate
release step, no approval queue and no staging promotion.** Treat a push to
`main` as the act of publishing, because that is what it is.

The standing rule, set by the owner on 2026-07-28 after v0.0.41 reached
production unreviewed:

1. Push the change to `dev`.
2. Look at https://mcdev.ambi4.work yourself if you can (see
   `docs/rendering-host.md` — an agent working in a container can, and should).
3. Ask the owner to hard-refresh mcdev, naming **what to look at**, not just
   "please check". "Hard refresh mcdev, check the dials open a spread when
   dragged sideways" is the shape.
4. Push `main` only on an explicit go.

The order matters and was got backwards once: the owner was being asked to run
the *staging* deploy by hand while production was being pushed autonomously.
Staging is the cheap one. Production is the one that needs a human.

### When the gate does not apply

Never, for a change that reaches the site. Documentation-only commits that
cannot alter the built page are still pushed to `dev` first, because the cost
of doing so is nothing.

## Before pushing anything

```
export PATH=~/.claude/toolchains/bin:$PATH   # Node >= 22.12 (Astro 7)
npm run build && node tests/all.mjs          # every Node suite; non-zero if any is red
tests/sweep-drives.sh                        # every browser drive, on the Mac test account
```

`tests/all.mjs` finds the suites itself (a list in a doc cannot fail, and two
suites once sat red for weeks because nothing ran them). Two of them matter
most: `page-boot` is the blank-page gate — the generator has shipped blank twice, and
neither time did `astro build` complain. `audio-reference` answers "does this
change how existing presets sound"; if it reports drift, either the change was
not meant to touch the sound, or the regenerated baseline belongs in the same
commit with a sentence saying why.

For a change to layout or to a dial, also run the rendered checks in
`docs/rendering-host.md`. A screenshot is enough to notice that something looks
wrong and useless for proving it is right.

## The manual pass

`docs/TESTING.md` is the ~15-minute human release test. Run it before a version
that changes anything a person touches.

## Deploying by hand

Cloudflare builds from the branch, so an ordinary `git push` is the whole
deploy. The direct route exists for when the git integration is not the thing
you want to exercise:

```
PUBLIC_AMBI4_ENV=dev npm run build && npx wrangler deploy --env dev
npm run build && npx wrangler deploy --env ""
```

The empty `--env ""` is deliberate: with several environments defined in
`wrangler.jsonc`, omitting the flag makes wrangler guess, and it warns about
exactly that.

## Taking a preset down

The preset terms promise that a maker who asks can have their preset removed.
The request comes through the contact form. **The owner decides each one**:
nothing is removed by a message arriving, because anyone could ask for somebody
else's preset to go. Once he has, one command does the rest:

```
node scripts/takedown.mjs <reference>
```

The reference (four groups of four, like `K7QM-2XPD-9RTA-HV4C`) is what the page
showed the maker when they pressed Submit. It is random, it is in the message
they sent, and only its hash is published, so quoting it is the evidence that
the preset is theirs. Add `--check` to see which preset it is before deciding.

The command takes the preset out of the list, the gallery, its page and the test
tables, makes its address say "This preset was removed at its maker's request",
builds the site, checks the build no longer holds it, and commits. If the build
fails or still holds it, everything is put back. The record it leaves
(`src/data/removed-presets.json`) is the address and the day, never a name or
who asked, and a preset on that list is not built even if it is put back in the
data. It also names any other file that mentions the preset, for a person to
look at.

**It does not push.** The preset is on the live site until the commit is
deployed, by the gate above. If `dev` is not ready to go live, run the command
on a branch taken from `origin/main`, deploy that, then merge it into `dev`.

If the maker has lost the reference, or sent the preset as copied JSON, which
has none, and the owner is sure it is theirs, name the preset instead:

```
node scripts/takedown.mjs "<name or address>" --without-reference
```

A name that could mean two presets is refused, with the addresses to choose
between. The command removes presets only. What it cannot undo, the terms say:
copies people have saved or shared, and genres and presets made from several
people's work. A share link that holds only changes to a removed preset says so
when it opens. The old version also stays in this repository's git history.

**When publishing a submitted preset**, tie it to its submission in the same
commit, or its maker's reference will not find it:

```
node scripts/takedown.mjs --stamp <slug> <reference>
```

## Node version — and the silent way a deploy goes stale

Astro 7 refuses to build on anything below Node 22.12, and **a failed
Cloudflare build does not take the site down — it leaves the previous deploy
serving**, so the only symptom is a stale version string in the footer.
`.nvmrc` names the major (`22`) and deliberately not an exact patch: the
builder resolves the newest 22.x it has, whereas an exact pin fails outright
whenever the build image cannot supply that precise patch (this happened:
`22.23.2` — the newest 22.x in existence at the time — was pinned by the
Astro 7 migration, and mcdev sat on v0.0.85 through every push that
followed). If mcdev ever goes stale
again: check the Worker's build log in the Cloudflare dashboard, and if it is
the node version, set `NODE_VERSION=22` in the Worker's build settings —
both are dashboard-side and owner-only; the container has no Cloudflare
credential and its firewall blocks the API.

## Version numbers

The number follows Apple's year (owner's ruling, 2026-12-20): 27 until Apple's
autumn 2027 release, then 28. Updates are 27.1 and 27.2, bug-fix releases
27.1.1, and beta builds "27.0 beta 1", "27.0 beta 2" and so on, one per build
sent to mcdev. The first full release is 27.1. Everything up to 0.0.319 used
the old 0.0.x count.

`package.json` has to hold semver, so "27.0 beta 1" is written `27.0.0-beta.1`
there (and in both places in `package-lock.json`); `src/scripts/version.js`
turns it into the words a person reads, and `tests/version-smoke.mjs` holds the
two together. The Beta label by the version shows exactly while the version
says `-beta.N`, so leaving beta is a version change and nothing else.

While Ambi4 is in beta every change goes to mcdev and then to ambi4.work on the
owner's go. Once it leaves beta, major interface changes that are not bug fixes
wait for one annual release in early to mid October; fixes ship all year.

The page prints the version at the top of the screen and again in the footer,
with the build code (date, commit, environment) under it. Bump it in the same
commit as the change it names, so the footer of a deployed build always
identifies what is running.

## Caching and first load

`public/_headers` is copied into the build and read by Cloudflare: everything
under `/_astro/` is named after its contents, so it is cached for good; the
pages themselves are checked on every visit. The build also writes a
`modulepreload` link into the generator's head for each module the boot waits
for (`BOOT_MODULES` in `astro.config.mjs`), so they download beside the page
script rather than after it. `tests/site-head-smoke.mjs` holds the list to the
page's own.
