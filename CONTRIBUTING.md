# Contributing to obsidian-mcp-router

Thanks for considering a contribution. This project is small and opinionated — keep that in mind before opening a large PR.

## Quick orientation

- `src/` — the npm package (MCP server)
- `tests/` — Node `node:test` suite (`npm test`)
- `bin/obsidian-mcp-router.mjs` — CLI entry + `.env` loader
- `commands/` — Claude Code plugin slash commands
- `skills/` — Claude Code plugin skills
- `agents/` — Claude Code parallel sub-agents
- `hooks/` — opt-in hooks for the plugin
- `templates/` — files cloned into bootstrapped vaults (notably `wiki/CLAUDE.md`)
- `scripts/setup-vault.mjs` — vault bootstrap script
- `docs/` — auxiliary docs (auto-enrichment placement, remote vaults, Cloudflare Tunnel, quick-reference PDFs)

## Before you open a PR

1. Run the test suite: `npm test` — the full suite (2253 tests at v0.48.0) must pass with 0 failures. New code should add tests where it makes sense.
2. Update `CHANGELOG.md` under `## [Unreleased]` with a one-line summary of your change.
3. If the change touches the consigne (`templates/wiki/CLAUDE.md`), the slash command catalog (`README.md`), or any user-facing flow, update both EN and FR variants of the docs in lockstep.
4. If the change adds a new MCP tool or env var, document it in:
   - The tool description in `src/index.mjs` `TOOLS` array
   - `bin/obsidian-mcp-router.mjs --help`
   - `README.md` (EN + FR) and the quick-reference pages (`docs/quick-reference-{en,fr}.html`), then **`npm run docs:quick-reference`** to re-render both PDFs and refresh `docs/quick-reference.manifest.json`

   `npm run validate` refuses when a quick-reference page has changed since its PDF was rendered, so "edited the source, forgot the render" fails by name instead of shipping a PDF that contradicts the page. It also pins the artifact counters *in those pages* — they are not free-text: both state the command, tool and skill counts twice, and both sites are guarded — and the **masthead version**, which must equal `package.json`'s.

   `npm run bump` syncs both mastheads for you (only the masthead: the other version each page names is the release that shipped a feature, and stays). Because that edits the pages, their PDFs become stale and `validate` says so — run `npm run docs:quick-reference` before committing the bump. The bump prints this as step 2.

## Release process (for maintainers)

This applies to **non-doc-only commits**:

1. **Code** — write the change, including tests.
2. **Claude Review** — run a code-review pass via the Claude Code `code-reviewer` sub-agent on the staged diff. Triage findings.
3. **Codex audit** — `codex review --commit <sha> --title "v<x.y.z> ..."` on the same surface. Triage.
4. **Apply Critical + Major findings** before push; defer Minors with explicit follow-up.
5. **Private names (optional)** — keep your own list of names and domains in `~/.obsidian-mcp-router/private-names.txt`, one regular expression per line. The `pre-commit` and `pre-push` hooks then refuse a commit or a push that holds one, and `npm run check:private-names` reads every tracked file. The list is never part of the repository. Without a list, the hooks say the check was skipped.
6. **Version + tag** — `npm run bump <x.y.z>` syncs the 5 version files, inserts a CHANGELOG stub, and arms the versioned `.githooks/post-commit` hook (it installs the Git hooks again on every run). Write the real CHANGELOG entry, then commit — the hook auto-tags `v<x.y.z>` on the commit that carries the bump. No manual `git tag` step: forgetting it is what let the repo ship 40 untagged versions between v0.8.2 and v0.47.0.
7. **Publish** — `npm run release` pushes the branch + the tag and creates (or idempotently updates) the GitHub release with notes taken from the version's CHANGELOG entry. It refuses to publish while the CHANGELOG entry still contains the `TODO` stub. `npm run release -- --dry-run` previews without touching anything.

Comments in the code sometimes name a decision or a roadmap by its slug, such as `liaison-workspace-vault-hors-depot`. These are the maintainer's design notes; they are not published, and the comment is meant to stand on its own.

### One history only

This repository started anew at v0.141.0 with a single first commit. The earlier history is under another licence and must not come back here, not even in a branch deleted a minute later.

- **Before a push**, the versioned `pre-push` hook refuses anything that does not start from the same first commit as the remote. Enable the hooks once per clone, with `npm run hooks:install`: it copies the push hook out of the working folder, so that it stays in place when you check out an older version. A clone where this was never run is not protected. Never run `npm run bump` from a version before v0.141.0 in this clone: it turns the installed hooks off. If that happened, run `npm run hooks:install` again. `git push --no-verify` skips the hook: do not use it.
- **After a push**, the `single history` workflow reads every branch and tag. It runs on pushes from branches that have the workflow, and on a schedule, about every six hours, for the others. It is an alarm, not a barrier: the commits are already on GitHub when it runs. It does not see a branch deleted before its next run. GitHub turns the schedule off after 60 days without activity: turn it on again from the Actions tab.
- **On GitHub**, `main` must refuse forced pushes and deletion. An old `main` forced over this one would remove the workflow, and the alarm with it.
- **If the alarm rings**, make the repository private first, then find which clone sent the branch and correct its address. Deleting the branch is not enough: GitHub keeps the commits reachable by their identifier. Ask GitHub support to remove them before making the repository public again.

Both checks read the history, not the content: old files copied into a new commit are not seen.

For doc-only commits (README, comment-only edits, plugin manifest version bumps with no behavior change), the audit cycle is optional but encouraged for catching factual drift.

## Code style

- ESM Node 20.19.0+. No CommonJS, no transpilation step.
- Prefer 2-space indent, single quotes, trailing commas.
- Comments explain *why*, not *what*. The codebase already follows this — please match.
- Async / await over `.then()`. No callbacks.
- No new dependencies without a clear case in the PR description. The current footprint is `@modelcontextprotocol/sdk` + `undici` only.
- **Never type a unicode escape for a control character — build it.** Write
  `const SEP = String.fromCharCode(0);`, not `'\u0000'`. An escape typed through an
  editing tool can land in the file as the literal byte, and a raw control byte is
  invisible to every reader, makes `grep` classify the file as binary (so review and
  search quietly lose it), and can be dropped or transformed by anything that
  round-trips the text. This is not hypothetical: three of them reached a helper on
  2026-09-14 with every test green, correctly, because a raw NUL and
  `String.fromCharCode(0)` are the same character. The behaviour was right; three
  bytes of source were unreviewable. `tests/source-control-bytes.test.mjs` now
  refuses new ones.

## Testing

```bash
npm test
```

Tests are pure Node (`node:test` + `node:assert`) — no external services, no fixtures-as-files, no test runner config. They pass on Linux + Windows in CI (see `.github/workflows/test.yml`).

If you add Windows-specific path logic, please add a regression test that exercises both POSIX and Windows codepaths (use `process.platform` to gate, see existing `samePath` tests).

### If `source-control-bytes` fails

That suite enumerates the repository — tracked files plus anything added but not yet
committed — and fails on any C0 control byte other than tab, LF and CR, plus DEL. When
it names one of your files:

1. **Build the character instead of escaping it** (see Code style above). If the control
   character is what a fixture is *testing* — a hostile registry key, an ANSI escape in a
   variable name — keep it, but construct it and say so in a comment. A reader can then
   see what is under test, which a raw byte never allows.
2. **Only if a raw byte is genuinely required**, add the file to `ALLOWED_FILES` with a
   reason. The key must be spelled exactly as `git ls-files` prints the path — no leading
   `./`, no empty or `..` component, forward slashes — because the scan looks entries up
   by exact string, and a spelling git never produces exempts nothing while looking like
   it does. The suite refuses a stale entry: an exemption over a file that is gone, clean
   again, never read by this check, reached through a symlink, or absent from what git
   lists is an error, not a pass.

What it deliberately does **not** cover, so you know when a finding is out of its scope:
C1 controls (U+0080–U+009F), U+FEFF and the bidirectional overrides (U+202A–U+202E) are a
different question wanting their own check. It reads the working tree, which in CI *is*
the commit; locally, a byte staged behind a clean unstaged edit is caught by CI rather
than at commit time. And an untracked `.gitignore` can hide a new file from the local
run — CI clones the commit, where it does not exist.

## Issue reports

Use the issue templates in [`.github/ISSUE_TEMPLATE/`](./.github/ISSUE_TEMPLATE/). Include:

- Router version (`obsidian-mcp-router --version`)
- Plugin version (the marketplace entry in `~/.claude/settings.json`)
- Node version
- OS
- Minimal repro
- Stderr output from the router (start it with `obsidian-mcp-router` directly to see logs)

## License

The project is under [PolyForm Shield 1.0.0](./LICENSE), with an [additional permission](./LICENSE-COMMERCIAL.md).

By submitting a contribution, you confirm that you have the right to submit it. You keep your copyright, and you grant the maintainer (tboome33) a perpetual, worldwide, non-exclusive, royalty-free and irrevocable copyright and patent licence to use, change, distribute and sublicense your contribution, under these terms or any others, including in KivesHub and other commercial products.
