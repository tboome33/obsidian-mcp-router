# 5 · Document conversion

🇫🇷 [Lire cette page en français](05-conversion-de-documents.md)

Knowledge does not always arrive in markdown: it arrives as PDF, Word, Excel, PowerPoint, images, audio. This family of tools converts all of that into clean markdown — the entry step of most ingestion workflows ([sheet 6](06-ingestion-web.en.md) for web sources, [sheet 7](07-wiki-gestion-de-connaissances.en.md) for filing into the wiki).

## The `*_to_markdown` family — local files

**The need.** You have a file on your disk — a course in PDF, a Word report, an Excel workbook, a presentation, a photo of a whiteboard, an audio recording — and you want its content in markdown, readable by you and usable by Claude.

**What it does.** Six tools, one per input format:

| Tool | Input | Particularity |
|---|---|---|
| `pdf_to_markdown` | PDF | Fast text extraction (default route). |
| `docx_to_markdown` | Word | Structure and headings preserved. |
| `xlsx_to_markdown` | Excel | Sheets converted into markdown tables. |
| `pptx_to_markdown` | PowerPoint | One section per slide. |
| `image_to_markdown` | Image | OCR — extracts the visible text. |
| `audio_to_markdown` | Audio | Transcription. |

The conversion is delegated to `markitdown` (Microsoft's open source tool), installed in a local `.venv` by `npm run install-markitdown` (opt-in since v0.56.0). Each tool returns the **markdown text only** — to persist it in a vault, you chain it with `write_file`, which Claude does naturally when you ask to "convert and file it in the vault".

**How to use it.**

> "convert this PDF to markdown", "transcribe this audio and file it in the research vault" — or `/obsidian-router:pdf-to-markdown`

**Good to know.** Prerequisite: **Python 3.10+** on the `PATH`, then `npm run install-markitdown` (creates the `.venv` and installs `markitdown[all]`; if it is missing, the rest of the router works anyway). See the environment variables at the end of the sheet for the overrides.

**On a locked-down Linux server.** On Debian/Ubuntu without the `python3.X-venv` package and without sudo, the system Python does not have `ensurepip` and `python -m venv` fails. `install-markitdown` no longer stops there: if **uv** is present, it installs with `uv tool install "markitdown[all]"` (uv brings its own Python, no admin rights) and gives the `MARKITDOWN_PATH` line to set when the installed `markitdown` is not on the MCP host's `PATH`. Without uv, it **downloads nothing**: it displays the command of the official uv installer, without admin, to be read before running it. pipx is only suggested if it is installed.

## `pdf_to_markdown_docling` — the high-fidelity route for complex PDFs

**The need.** On a PDF with complex tables or multiple columns, fast extraction loses the structure: cells get mixed up, the reading order gets scrambled. For those documents, you want a conversion that **reconstructs** the layout.

**What it does.** Uses [Docling](https://github.com/docling-project/docling) (IBM, MIT) instead of MarkItDown: layout detection + table structure recognition (TableFormer). Clearly higher fidelity on complex documents, for a CPU cost about 10× higher. Figures become `<!-- image -->` markers rather than inlined base64 — the output remains compact text (an illustrated PDF that would weigh ~3 MB in embedded mode comes out at ~15 KB).

**How to use it.**

> "convert this PDF with Docling, it has complex tables" — or `/obsidian-router:pdf-to-markdown-docling`

**Good to know.** **Opt-in**: Docling pulls in torch and model weights (~1.3 GB on Windows/macOS, ~5.5 GB on Linux), so it is not installed by default. Enable it with `OBSIDIAN_ROUTER_ENABLE_DOCLING=1` before `npm install` (or `npm run install-docling` afterwards). Without installation, the tool stays listed and answers with a clear installation instruction. PDF only — Office formats stay on MarkItDown. Simple rule: `pdf_to_markdown` first; Docling when the result reveals broken tables or columns.

## `pdf_to_images` — giving the model eyes

**The need.** Sometimes text is not enough: a diagram, a figure, a meaningful layout. The model needs to be able to **see** the page, not only read its text.

**What it does.** Renders the pages of a local PDF as PNG images, returned as MCP image blocks — Claude looks at them directly. Parameters: `filepath`, `first_page` (default 1), `max_pages` (default 8, cap 30), `scale` (default 2.0 ≈ 144 DPI). Engine: pypdfium2 (Chrome's PDF engine, BSD license) + Pillow.

**How to use it.**

> "look at page 3 of this PDF and describe the diagram", "look at the first 5 pages of this document"

**Good to know.** Each rendered page is an image billed in the model's context: hard caps (number of pages, 12 MB per image, 24 MB in total) bound the cost, and a file beyond the limits is refused **before** being loaded into memory. The dependencies live in the same `.venv-docling` as Docling — if you have enabled Docling, `pdf_to_images` already works; otherwise the tool gives the installation instruction. Modifies no vault.

## `pptx_extract_assets` — keeping the images of a presentation

**The need.** `pptx_to_markdown` reads a presentation faithfully for the text — titles, tables, speaker notes — but it does not render the **images**. In their place, it writes a reference that points to no file: `![logo.png](Picture2.jpg)`. Worse, two different images from two slides can receive the same target, because that name is a shape number within the slide and not an identity, and the extension is made up (a PNG becomes `.jpg`). A presentation ingested with this tool alone therefore leaves dead image links in the vault.

**What it does.** Opens the `.pptx` for what it is — a ZIP archive — with the router's reader, **without Python**, and writes each embedded image into a folder, with the list of the slides that display it. Three rules give the result its value:

- **Slide numbers are display positions**, read in the order of the presentation, that is to say the same numbering as the `<!-- Slide number: N -->` comments that `pptx_to_markdown` produces. Not the number of the `slideN.xml` file, which diverges as soon as slides are reordered. If the presentation has no readable order, the tool falls back to the file numbers **and says so** (`orderSource: "file-number"`).
- **An image used on several slides is written only once**, even if the archive stores it twice: deduplication is done on the content (SHA-256 hash), not on the name. One caveat: a part that the tool did not read (flagged in `skipped`) could have been one more slide for an image already listed.
- **File names are constructed** (`slide<N>-<i>.<ext>`) and the extension comes from the first bytes of the file. No name coming from the archive reaches the disk; unrecognized content is set aside with its reason, never written under a guessed extension.

The result is a manifest: for each image `name`, `path`, `slides`, `bytes`, `ext`, `sha256`, plus `skipped` (what could not be extracted, with the reason).

**How to use it.** Almost always through ingestion, with `--save-assets`:

> "ingest this presentation with its images" — the `wiki-ingest` skill calls `pptx_to_markdown` for the text, `pptx_extract_assets` for the images, removes the dead references and inserts each image under its slide.

**Good to know.**

- **It is a writing tool.** Without `outdir`, the images go to a temporary folder; but ingestion targets `<vault>/wiki/.assets/<slug>/`, that is to say **the inside of a vault**. It is therefore hidden by `OBSIDIAN_ROUTER_READONLY`, and an `outdir` located in a vault is subject to that vault's rules, exactly like `download_page_assets`: a vault not accessible from this workspace is refused, a locked secondary too (without exception), a "soft" secondary asks for `confirmSecondaryWrite`, and a **shared vault** asks for `createOnly: true`. If vault folders are nested, each of them is consulted.
- **`createOnly: true` never overwrites anything.** A re-ingestion finds its own files again: they come back in the manifest with `alreadyPresent: true`, under the same name. A name occupied by other content (an image retouched by hand) is left as it is, and the image goes under a name derived from its hash.
- **Bounds**: 512 MiB per source file (a regular file only), 200 images and 256 MiB written by default (`max_assets`, `max_total_bytes`, never raised beyond), 512 MiB decompressed at most per call (all reads included), 16 MiB per XML part, and 2,000 slides traversed at most. None of them is silent, but they do not all speak in the same place: a source file that is too large or is not a regular file **refuses the call**; an unreadable presentation order makes it go back to file numbers with `orderSource: "file-number"` and its cause in `orderFallbackReason`; everything else leaves an entry in `skipped`. These bounds limit the decompressed bytes, not the peak memory of the process.
- **Known limit**: an image that exists only in a layout or a master (a logo repeated on all the slides) is not a slide image and is not extracted. Likewise, the intact original that Office keeps next to an image retouched by an artistic effect (`hdphoto` relationship) is not extracted — the retouched image, the one that is displayed, is.
- **Where it is allowed to write**: in a registered vault (with that vault's rules, above) or in the system temporary folder — **nowhere else**. An `outdir` outside any vault and outside the temporary folder is refused, and the folder is not created. Same rule for `download_page_assets`.
- **The output folder is "pinned" before the first write.** A first version checked the folder by its path, then wrote through that same path: another program that replaced the folder (or a parent) with a link between the two could redirect the write to a locked vault, or anywhere. Now, the router **holds** the folder before writing, and checks that what it holds is indeed the authorized folder:
  - **on Windows**, it creates a small "probe" in the folder: a `.router-pin-…` subfolder, which it keeps open **exclusively**. As long as it is held, no other program can delete it, nor rename the folder or one of its parents — but everyone can still list the folder itself (Obsidian). The router then asks **Windows itself, from the handle it holds**, where this probe is: the answer must be `<folder>\<probe>`. It is the only answer that a hostile program cannot forge. Two earlier versions answered from paths and were broken in review: one asked two questions ("same object?" then "right place?") and a swap followed by a swap back fooled both; the other relied on a secret file name, which a program watching the diverted folder could learn and imitate. This question asked of the handle goes through a small native module, **koffi** (MIT license) — without it, the router refuses to write on Windows rather than pinning without proof. The comparison is exact, case included (an NTFS folder can distinguish `out` and `OUT`). And pinning requires that the disk **declares itself NTFS**, the only file system on which its guarantees were measured: the same handle tells Windows which file system the probe is on, and any other answer is refused (ReFS, therefore "Dev Drives", included). It is a name, not a certificate — a third-party driver can declare itself NTFS —: the guarantee assumes a trusted driver stack. Measured here: C:, I:, D: and the vaults are NTFS; the Google Drive drive (M:) declares itself FAT32, so an output folder located there is refused on Windows.
  - **What the guarantee covers**: the place where the **bytes** land — never outside the authorized folder, never written through a link. Two **empty** creations outside the folder remain possible and are described here: a probe under an active attack, an empty file at the end of a broken link in the mode without hard links. Not the integrity of the files **inside** this folder against another program that can write there: that one can already write there whatever it wants, under any name. The probe deletes itself on closing. It needs no exclusive access to the folder itself: the root of a vault open in Obsidian, the temporary folder or the working folder of a program can be pinned;
  - **on Linux**, all operations go through the folder's descriptor (`/proc/self/fd/…`): renaming the path afterwards does not change the folder targeted;
  - **on macOS**, Node offers no way to hold a folder: it is checked once, and the race remains open on this system.
- **The guard is applied again on the held folder, before any creation.** Once the closest existing folder is pinned and proven, the confinement guard judges its path **as is**, without resolving it again (a second resolution, made without holding anything, could be diverted by a swap and approve a different folder from the pinned one). Without `outdir`, the new temporary folder is also created through the pinning.
- **No file is written by opening its destination name.** Measured on Windows: an "exclusive" creation on a name where there is a **broken link** creates the file **where the link points**. Each image is therefore first written under an unpredictable temporary name, then put in place by a hard link (which fails if anything at all occupies the name, link included, without creating anything elsewhere) or by a rename (which replaces a link itself, never its target). On a disk that refuses hard links, the "no overwrite" placement creates the file directly under its name, exclusively, and checks before writing a single byte that it is indeed a regular file at that name: nothing is ever overwritten. The only remaining case, on a disk that knows links but not hard links (ReFS), is that a broken link placed at that name can cause an **empty** file to be created where it points — detected, refused, nothing is written there.
- **Under an active attack** that would swap a parent folder during the probe, an empty `.router-pin-…` subfolder can remain where the swap pointed; the probe is then refused and nothing else is created.

## Dependencies and environment variables

The summary of the prerequisites and tuning points of the whole family:

- **Python 3.10+** required for markitdown and Docling. **Nothing is installed
  automatically**: there is no `postinstall` script in the package, and
  the auto-updater does not rerun the installation either. It is a written
  decision — the router imposes a Python installation on no one. The step is
  explicit: `npm run install-markitdown` / `npm run install-docling`.
- Knowing where you stand **without waiting for the first failure**: the full response of
  `list_vaults` (`detail: "full"`) carries a `conversionToolbox` field (`available`, `via`, `path`,
  `verified`, `optedOut`, `toolsAffected`, `toolsDegraded`, `hint`), which the
  `meta-status` skill displays in one line. `verified: false` signals an answer taken
  **on trust** and not measured — a bare command name that `execFile` resolves via the
  `PATH` at call time, or a UNC path that it would be dangerous to `stat` on this
  hot path. Read it as "configured", not "ready". Eight tools stop
  working without markitdown; `youtube_to_markdown` falls back on its
  yt-dlp subtitles, and `git_repo_to_markdown` is not concerned (it goes through
  repomix).
- **yt-dlp is looked for, not assumed.** `conversionToolbox.youtube` says whether yt-dlp
  is `found` or `missing` (`unknown` when the lookup could not run) —
  without executing anything, by a simple lookup on the `PATH` or in `YTDLP_PATH`.
  `toolsDegraded` is now **computed**: it lists `youtube_to_markdown`
  only when yt-dlp is not found, whatever the state of markitdown
  (previously it always listed it). See the yt-dlp section below.
- To stop being offered the markitdown installation: `OBSIDIAN_ROUTER_SKIP_MARKITDOWN=1`.
- Use a system installation rather than the embedded venv: `pipx install "markitdown[all]"` + `MARKITDOWN_PATH=/path/to/markitdown` (same for `DOCLING_PATH`, `PDF_IMAGES_PYTHON`).

| Variable | Role |
|---|---|
| `MD_ALLOWED_PATHS` | List of directories (separated by `:` on POSIX, `;` on Windows) that the conversion tools are allowed to read — and, for `pptx_extract_assets` and `download_page_assets`, where they are allowed to write (except the new temporary folder that `pptx_extract_assets` creates itself when it is not given an `outdir`). For these two tools, it **tightens** a rule that applies anyway: write only in a registered vault or in the system temporary folder. Not defined = any absolute path is allowed for reading; defined = any path outside the list is refused. A path that does not exist yet is judged through its closest existing parent, links resolved: a folder to be created under a link that leaves the list is refused. The sandbox of the family. |
| `MD_SHARE_DIR` | Historical single-directory alias of `MD_ALLOWED_PATHS` (markdownify-mcp compatibility). |
| `MARKITDOWN_PATH` / `DOCLING_PATH` / `PDF_IMAGES_PYTHON` | Explicit paths to the executables when the embedded venvs are not used. |
| `OBSIDIAN_ROUTER_ENABLE_DOCLING` | `1` before install = enables the Docling backend. |
| `OBSIDIAN_ROUTER_SKIP_MARKITDOWN` | `1` = makes `npm run install-markitdown` inoperative (scripted environments) **and** silences the installation suggestion in `list_vaults` / `meta-status`. Strictly the string `"1"`. |
| `YTDLP_PATH` | Explicit path to the yt-dlp executable. |
| `YTDLP_COOKIES` | **Absolute** path to a `cookies.txt` in Netscape format, for an IP that YouTube blocks. yt-dlp receives a private copy: your file is never rewritten. Router environment only (see below). |
| `YTDLP_PROXY` | Proxy URL `http://`, `https://`, `socks4://`, `socks5://` or `socks5h://`, for the same reason. Router environment only. |

### `youtube_to_markdown` and yt-dlp

**Where the transcript comes from.** The router downloads the page itself and gives MarkItDown a **local HTML file**; MarkItDown's YouTube converter therefore never runs on this path, and the page comes back **without** a `### Transcript` section. The transcript comes from **yt-dlp**, only for a real video URL: when the page conversion fails, or when it succeeds without a transcript. If yt-dlp also fails in this second case, the page is still returned, preceded by a warning that gives the reason. A page download that fails now shows its real network cause (timeout, disconnection, DNS…) instead of a mere "fetch failed".

**Installing yt-dlp.** The router does not install it. The instruction recommends `uv tool install "yt-dlp[default,curl-cffi]"` (or `pipx install` with the same package): the `default` extra brings the solver for the JavaScript challenges that YouTube now requires, `curl-cffi` the browser impersonation; a bare `yt-dlp` installs neither. As the JavaScript engine, the router passes yt-dlp the Node binary that runs the router itself (`--js-runtimes node:<path>`, yt-dlp 2025.11.12 and later); an older yt-dlp that refuses the option is relaunched once without it, and the result advises updating it.

**When YouTube blocks the machine.** An HTTP 429 response or "Sign in to confirm you're not a bot" — frequent from a datacenter IP — is diagnosed as a **blocked IP**, not as a video without subtitles. The message points to two variables: `YTDLP_COOKIES` (a `cookies.txt` exported from a browser signed in to YouTube) and `YTDLP_PROXY`. An invalid value is refused with its explanation rather than ignored.

**Why not in the workspace `.env`.** These two variables are read **only from the router's environment** (the MCP server declaration, a launcher, a shell). A workspace's `.env` does not accept them: otherwise a cloned repository could route all your YouTube requests — and the cookies that go with them — through a proxy chosen by its author. It is the same reason that already keeps `YTDLP_PATH` and `HTTPS_PROXY` out of workspace files.

The **URL**-oriented tools (`webpage_to_markdown`, `youtube_to_markdown`, `bing_search_to_markdown`, `git_repo_to_markdown`) belong to the same technical family but serve web ingestion — they are documented in [sheet 6](06-ingestion-web.en.md).
