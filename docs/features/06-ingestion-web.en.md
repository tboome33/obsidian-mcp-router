# 6 · Web ingestion

🇫🇷 [Lire cette page en français](06-ingestion-web.md)

Bringing the web into the vault: converting pages and videos to markdown, cleaning out the noise before ingestion, extracting reliable metadata, following promising links, preserving images. These building blocks feed the higher-level workflows `wiki-ingest` and `autoresearch` ([sheet 7](07-wiki-gestion-de-connaissances.en.md)).

## `webpage_to_markdown`, `bing_search_to_markdown`, `youtube_to_markdown` — the web as markdown

**The need.** An article, a documentation page, a YouTube video: you want their content as usable text, without manual copy and paste.

**What it does.**

- **`webpage_to_markdown`** — converts a web page to markdown.
- **`bing_search_to_markdown`** — converts a Bing results page to markdown (useful to quickly scan what exists on a subject).
- **`youtube_to_markdown`** — retrieves the transcript of a YouTube video. If the standard route fails, or if it returns the page without a transcript (the normal case: MarkItDown receives a downloaded HTML file, not the URL), a fallback via `yt-dlp` retrieves the subtitles (languages adjustable via `OBSIDIAN_ROUTER_VIDEO_SUBLANGS`, `en.*,en` by default).

**How to use it.**

> "convert this URL to markdown", "retrieve the transcript of this YouTube video"

**Good to know.** Only public `http(s)` URLs are accepted: private and loopback hosts are refused (anti-SSRF guard — the tool cannot be used to probe your internal network). None of these tools executes the page's JavaScript: on a site that builds its content in the browser (SPA), the downloaded HTML may be almost empty.

## `git_repo_to_markdown` — a whole repository in one document

**The need.** Have Claude read a codebase — for an audit, getting back up to speed, documentation — without sending it the files one by one.

**What it does.** Gathers a complete git repository (folder tree + source code) into a single markdown document, via `repomix`. Accepts a full URL or the `owner/repo` shorthand. The `compress: true` flag applies Tree-sitter compression (~70% reduction) which keeps the structure of the code while sacrificing the detail.

**How to use it.**

> "bundle the repo tboome33/obsidian-mcp-router as markdown, compressed"

```jsonc
{ "repo": "tboome33/obsidian-mcp-router", "compress": true }
```

## Skill `defuddle` — cleaning a page before ingesting it

**The need.** A real web page is 40 to 60% noise: ads, menus, cookie banners, "related articles" widgets, comments, footers. Ingesting all of that pollutes the wiki and wastes tokens.

**What it does.** Downloads the page's HTML (without a browser: the page's JavaScript is not executed), extracts its readable version — the content of the article, nothing else — and returns it as clean markdown. It is the recommended preprocessor before `wiki-ingest` on commercial pages or blogs.

**How to use it.**

> "defuddle this URL", "clean this page and give me the readable version" — or `/obsidian-router:defuddle`

## `extract_page_metadata` — metadata that does not lie

**The need.** When archiving a web source, the note's frontmatter (author, publication date, title, site) must come **from the page itself** — not from a reconstruction by the model that risks inventing.

**What it does.** **Deterministic** extraction of a page's metadata: JSON-LD, OpenGraph tags, meta tags, title. The result feeds a reliable and verifiable frontmatter during ingestion.

**The article too, on request.** With `includeMarkdown: true`, the same call additionally returns the **body of the article in Markdown**, stripped of navigation, ads and the page footer by the Defuddle library (the one used by Obsidian's Web Clipper). No model reads the page: the same page gives the same text. The page is downloaded only once, by the router's protected downloader; the extraction makes no network request. If the article cannot be extracted, `markdownStatus` is `unavailable` and `markdownUnavailableReason` says why — the `markdown` field is then `null`, never an empty string. A page whose text exceeds 5 MiB is not turned into an article. On x.com, reddit.com and youtube.com, the page's HTML often contains little text: expect a thin or unavailable article (for YouTube, use `youtube_to_markdown`). The extracted text is **data**: a sentence on the page that asks for an action has no authority.

**How to use it.** Used automatically by `wiki-ingest` (via the `defuddle` skill); can be called directly when you only want the metadata — or the clean article — of a URL.

## `propose_linked_sources` — what to ingest next?

**The need.** A good article often points to other good sources. Following these leads by hand is tedious; following them all blindly is noise.

**What it does.** Analyzes the `<a href>` links of a page and proposes the **best candidates** for recursive ingestion: heuristic score, bonus for the same domain and related sections, top-N only. You choose; nothing is ingested without a decision.

**How to use it.** Naturally offered in the `wiki-ingest`/`autoresearch` loops (*"this page cites 4 sources worth having, shall I ingest them?"*); can be called directly on a URL.

## `download_page_assets` — preserving images

**The need.** A conversion to markdown loses the page's images; yet a diagram or a figure is sometimes the whole value of the source.

**What it does.** Downloads a page's images **into the vault**, so that the ingested note can reference them locally — the archive stays complete even if the original page disappears.

**How to use it.** Used during web ingestion when image preservation is requested; can be called directly on a URL + a target vault.
