# Erudite: Technical Documentation

A private, on-device personal advisor. You feed it books, notes and quotes. You describe a situation. It answers using only what you fed it, with citations, and organises your knowledge into a growing "tree" of life areas.

Status: working prototype. Core pipeline (import, search, written answer) confirmed on a laptop and an iPhone. PDF import, the progress interface and the life tree were added afterwards and are **not yet confirmed on a real device** (see section 13).

---

## 1. Goals and constraints

| Requirement | Consequence for the design |
|---|---|
| Privacy first | No servers, accounts or analytics. All user data stays in the phone's browser storage. |
| Free and unlimited | No paid APIs. Open-source models run on the device, so there is no per-question cost. |
| Works with or without internet | After one-time downloads, everything runs offline. |
| Small on the phone | App code is about 50 KB. Models are the main storage cost (about 1.4 GB). |
| iPhone 15, no Mac, no payment | Native iOS needs Xcode on a Mac. A **Progressive Web App (PWA)** installed from Safari avoids both the Mac and the Apple fee. |
| Feels like an Apple app | iOS-style UI: large title, translucent bars, tab bar, grouped lists, system fonts, light and dark mode. |

---

## 2. Architecture overview

Everything runs inside the phone's Safari engine. The only network use is downloading the app and the models once.

```
                         ONE-TIME DOWNLOADS (internet)
   GitHub Pages ──> app files (index.html, sw.js, manifest, icons)
   jsDelivr CDN ──> transformers.js, web-llm (JavaScript libraries)
   cdnjs CDN    ──> pdf.js (PDF reader library)
   Model hosts  ──> embedding model (~25 MB), thinker model (~1 GB)

 ┌───────────────────────────── iPhone (Safari, installed PWA) ──────────────────────────────┐
 │                                                                                           │
 │   UI layer (HTML/CSS/vanilla JS)                                                          │
 │   Ask · Tree · Library · progress card · setup checklist                                  │
 │                │                                                                          │
 │   ┌────────────┴─────────────── Logic layer (one ES module) ──────────────────────────┐   │
 │   │  Importer ──> Chunker ──> Embedder ──> Store                                      │   │
 │   │  (txt/md/PDF)  (passages)  (384-d vectors)  (IndexedDB)                           │   │
 │   │                                                │                                  │   │
 │   │  Question ──> Embedder ──> Retriever ──────────┘                                  │   │
 │   │                           (cosine, top 4)                                         │   │
 │   │                                │                                                  │   │
 │   │                         Prompt builder ──> Thinker (local LLM) ──> cited answer   │   │
 │   │                                                                                   │   │
 │   │  Life tree: Store vectors ──> compare with topic prototypes ──> branches          │   │
 │   └───────────────────────────────────────────────────────────────────────────────────┘   │
 │                                                                                           │
 │   Service worker: caches the app shell and library code so it opens offline               │
 │   Browser storage: IndexedDB (library) · Cache API (models) · localStorage (small flags)  │
 └───────────────────────────────────────────────────────────────────────────────────────────┘
```

The pattern is **RAG (retrieval-augmented generation)**. The books supply the knowledge. The language model only explains the retrieved passages. This is why a small model is acceptable.

---

## 3. Technology stack

| Layer | Choice | Notes |
|---|---|---|
| App type | PWA (Progressive Web App) | Installed through Safari, Share, Add to Home Screen. Runs full-screen. |
| Language | HTML, CSS, vanilla JavaScript (ES modules) | No framework, no build step. |
| Hosting | GitHub Pages (free) | Serves static files only. Holds code, never user data. |
| Persistent data | IndexedDB | Database `erudite`, object store `chunks`. |
| Embeddings | `Xenova/all-MiniLM-L6-v2`, 8-bit quantised (q8) | 384-dimensional vectors, about 25 MB. |
| Embeddings runtime | transformers.js `@huggingface/transformers@3.5.0` | ONNX Runtime Web (WebAssembly). |
| Thinker (primary) | `Qwen2.5-1.5B-Instruct-q4f16_1-MLC` | 4-bit, about 1 GB. Runs on the GPU through WebGPU. |
| Thinker runtime | WebLLM `@mlc-ai/web-llm@0.2.78` | Needs WebGPU (Safari on iOS 26 or later). |
| Thinker (fallback) | `onnx-community/Qwen2.5-0.5B-Instruct`, q4 | About 400 MB. Runs on the CPU through transformers.js. Used when WebGPU is unavailable or fails. |
| PDF reading | pdf.js `3.11.174` from cdnjs | Worker script is fetched and run as a Blob URL. |
| Offline | Service worker `sw.js` | Cache-first with background refresh. |
| Typography | System fonts (`-apple-system` and `ui-serif`) | No web fonts, so nothing to download. |
| Libraries are version-pinned | Exact versions in the URLs | Avoids surprise changes. |

---

## 4. Files

| File | Purpose |
|---|---|
| `index.html` | The entire app: markup, styles and the JavaScript module. |
| `sw.js` | Service worker. Cache name is versioned (`erudite-v5` at the time of writing). |
| `manifest.webmanifest` | PWA identity: name, icons, standalone display. |
| `icon-180.png`, `icon-512.png` | Home screen icons (180 is the iOS touch icon). |

Deployment: upload the files to the root of a public GitHub repository, enable Pages from the `main` branch, open the URL in Safari, and add it to the Home Screen. Publishing an update means uploading changed files and reopening the app twice, because the service worker serves the cached version first.

---

## 5. Data model

IndexedDB database `erudite`, version 1, object store `chunks` with auto-increment key `id`.

```
{ id,          // auto number
  book,        // title string (also the "source" shown in citations)
  n,           // passage number within the book
  page,        // PDF page number (absent for pasted or .txt/.md text)
  text,        // passage text, about 800 characters
  vec }        // Float32Array(384), normalised embedding
```

There is no separate books table. A "book" is the set of chunks sharing a `book` string.

Small flags in `localStorage` (`e_embed`, `e_think`) remember that the models were downloaded once, so the app can warm them up on launch and word the progress messages correctly.

The library backup is a JSON export of the chunks with vectors converted to plain arrays.

---

## 6. Pipelines

### 6.1 Ingestion

1. **Input:** a `.txt`, `.md` or `.pdf` file, or pasted text.
2. **PDF only:** pdf.js reads each page's text items. Line breaks are rebuilt and hyphenated line endings are joined. Each passage keeps its page number. If the whole PDF yields almost no text (under 200 characters), it is treated as scanned images and rejected with a clear message, because reading it needs OCR, which is not implemented.
3. **Chunking:** text is split on blank lines, then paragraphs are merged until a passage reaches about 800 characters. Paragraphs over 900 characters are cut at a sentence boundary near 800 characters.
4. **Duplicate check:** passages whose exact text already exists in the library are skipped.
5. **Embedding:** passages are embedded in batches of 16 (mean pooling, normalised). Each batch is written to IndexedDB immediately, so a crash or cancel keeps the progress.
6. **Progress:** PDF work is split into step 1 (reading pages, 0 to 40 percent) and step 2 (indexing, 40 to 100 percent), with an estimated time remaining and a Cancel button.

### 6.2 Answering a question

1. The question is embedded with the same model.
2. **Retrieval:** a brute-force dot product against every stored vector (vectors are normalised, so this equals cosine similarity). Results are sorted, exact-duplicate passages are removed, the top 4 are kept, and any with similarity of 0.25 or less are dropped.
3. If nothing passes the threshold, the app says the library does not seem to cover the question. It does not guess.
4. The retrieved passages are shown first, each labelled `[n] Book, page X` (or `passage N`).
5. **Generation:** the passages are numbered into a prompt. The system prompt tells the model to answer only from the passages, cite them like `[1]`, say so plainly when they do not address the question, stay concise, and follow a structure (what the books say, where they differ, one principle, one action), and never invent quotes.
6. Text streams into the screen token by token.

| Setting | WebGPU thinker | Fallback thinker |
|---|---|---|
| Sampling | temperature 0.3 | greedy (no sampling) |
| Length limit | 450 tokens | 350 tokens |

### 6.3 The life tree

The idea: the same meaning vectors used for search can also tell which part of life a passage speaks to. No extra model or internet is needed.

1. **Taxonomy:** 9 branches and 26 topics (leaves), defined in code:
   Mind and Productivity (focus, habits, time, learning), Money and Wealth (saving, investing, business, career), Relationships (communication, love and family, influence, leadership), Health and Body (fitness, nutrition and sleep, stress), Philosophy and Inner Life (stoicism, meaning, mindfulness), Law and Society (law, politics, history), Fiction and Stories (stories, poetry), Science and Technology (science, technology), Creativity and Craft.
2. **Prototypes:** each topic has a one-sentence description. These 26 sentences are embedded once per session.
3. **Classification:** each stored passage vector is compared with all 26 prototypes. The best match wins if its similarity is at least 0.2. Otherwise the passage is "unsorted". For the Stories topic only, passages with quoted dialogue or phrases like "she said" get a +0.12 boost, since fiction is hard to detect by topic words alone.
4. **Statistics:** counts per topic, per branch and per book, cached in memory and cleared whenever the library changes.
5. **Rendering:** an SVG tree. Branches exist only for areas with content, so the tree grows as books are added. Branch length and thickness scale with passage count, topics appear as nodes, and a draw-in animation plays. Tapping a branch shows its topics, its share of the library and which books feed it.
6. **Use in answering:** "Ask within this branch" restricts retrieval to that branch's passages. Unscoped questions also show the detected topic in the sources heading.
7. **Library view:** each book shows chips for its top areas (for example "Mind 62%").

---

## 7. Interface system

| Element | How it works |
|---|---|
| Progress card | One function `busy(title, detail, percent, options)` shows the task, a detail line, a progress bar (or an animated indeterminate bar) and a percentage. `idle()` hides it. Every long task reports through it. |
| Setup checklist | Three rows (Library, Search, Thinker) with done, loading or to-do states, and a "Get everything ready" button that downloads both models up front. |
| Warm-up | On launch only the small search model is loaded in the background. The large thinker loads on the first question, because loading both at launch ran the iPhone out of memory. |
| Self-protection | Crash flags in localStorage detect a memory crash and start in safe mode. A failed thinker load steps down through 4 model sizes. If the thinker dies mid-session it is unloaded and retried once. Passages under 60 characters (page numbers and similar) are discarded. |
| Screen wake lock | Long tasks request the browser's Wake Lock so the screen does not sleep during imports and downloads. |
| Connection badge | Online or Offline, from the browser's online and offline events. |
| Storage panel | Shows approximate space used and whether the browser granted persistent storage (`navigator.storage.persist()`). |
| Layout | Large title, translucent bars with backdrop blur, bottom tab bar (Ask, Tree, Library), grouped lists, safe-area insets for the notch and home bar. |
| Theming | Light and dark colours through CSS variables and `prefers-color-scheme`. Reduced-motion is respected. |
| Safety in rendering | User text is inserted with `textContent`, not as HTML. |

---

## 8. Offline behaviour

- **App shell:** the service worker precaches `index.html`, the manifest and icons. Other same-origin and CDN responses are cached as they are fetched, then refreshed in the background.
- **Models:** the model hosts are deliberately skipped by the service worker. transformers.js and WebLLM store model files themselves in browser storage.
- **Result:** after the first full online session (app, libraries, both models, PDF library), the app works in airplane mode. The PDF library only loads when you first import a PDF, so do that once online.
- **Cache updates:** the cache name changes with each release (`erudite-v1` to `v5`), and old caches are deleted on activation.

---

## 9. Privacy and security model

- Books, notes, vectors and questions are never sent anywhere. All processing is local.
- Network requests that do happen: the app files from GitHub Pages; JavaScript libraries from jsDelivr and cdnjs; model files from the model hosts (to my understanding, Hugging Face for the weights, and a GitHub raw file for WebLLM's compiled model runtime). These downloads are generic and carry no personal content, but those hosts can see that your device requested them.
- The GitHub repository is public, but contains only code.
- Libraries are pinned to exact versions. Scripts load from third-party CDNs, so the app trusts those hosts. For a stricter setup, the libraries could be copied into the repository and served locally.
- **Not implemented:** app lock (Face ID or passcode), encryption of the stored library. Anyone who can open your unlocked phone and the app can read your library.
- iOS may clear web app storage if the phone is low on space. The backup export exists for this reason.

---

## 10. Why these choices (and what was rejected)

| Option considered | Verdict |
|---|---|
| Native iOS app (SwiftUI) | Best polish, but needs a Mac, and a free account makes apps expire every 7 days. Rejected. |
| Cloud AI (Claude, Gemini and similar) | Best answers, but breaks privacy and is not free or unlimited. Rejected as the main path. |
| Home server on the old laptop | The laptop (Core i3, 8 GB, hard disk) is too slow to run a useful model. Rejected. |
| Spare Redmi phone as server | Too little RAM, and battery risk. Rejected. |
| On-device model in a PWA | Meets every constraint. Chosen. |
| Mac mini M1 as a private home server | Future upgrade if answers feel too shallow. The thinker is a swappable function, so it could be added without a rewrite. |

---

## 11. Performance and scale

- **Search** is a linear scan of all vectors. This is fast for thousands of passages. A 100-book library (roughly 30,000 passages) is manageable but each question currently reloads all vectors from IndexedDB. Keeping them in memory would improve this.
- **Memory:** Safari limits page memory, which is why the thinker is capped at about 1.5B parameters.
- **Rough sizes:** app about 50 KB; search model about 25 MB; thinker about 1 GB (fallback about 400 MB); each passage costs about 1.5 KB of vector plus its text.
- **Quality:** a 1.5B model explains passages well but reasons less deeply than large cloud models. Retrieval quality matters most, which is why a curated library beats a huge one.

---

## 12. Dependencies and pinned versions

| Dependency | Version | Source |
|---|---|---|
| transformers.js | 3.5.0 | jsDelivr |
| WebLLM | 0.2.78 | jsDelivr |
| pdf.js | 3.11.174 | cdnjs |
| Embedding model | Xenova/all-MiniLM-L6-v2 (q8) | Model host |
| Thinker model | Qwen2.5-1.5B-Instruct-q4f16_1-MLC | Model host |
| Fallback model | onnx-community/Qwen2.5-0.5B-Instruct (q4) | Model host |

---

## 13. Known limitations and unverified items

**Verified so far:** app hosting, install, text import, duplicate handling, meaning-based retrieval, and a written answer using the fallback thinker on a laptop. The interface was seen on the iPhone up to the first import.

**Not yet verified on a device:**
- The 1.5B WebGPU thinker on the iPhone (iOS 27.2), including speed, heat and memory.
- PDF import on the phone, and real-book indexing time.
- The progress card and setup checklist after the interface rewrite.
- The life tree.

**Tree caveats:**
- Thresholds (0.2 for sorting, +0.12 for dialogue) are initial guesses and need tuning with real books.
- A book is judged by passage content, so a mixed book spreads across several branches.
- There is no way yet to correct a wrong classification manually.
- The taxonomy is fixed in code. Branches cannot be renamed or added by the user yet.

**General:**
- No scanned-PDF support (no OCR) and no EPUB support.
- No app lock, no widgets, no Share Sheet capture (not possible in a PWA).
- Plain text has no pages, so those citations use passage numbers.
- Retrieval uses meaning only. It has no keyword search, so exact names or rare terms can be missed.
- Answers cite passages but the 1.5B model can still paraphrase loosely. The cited passages are always shown for checking.

---

## 13b. Suggested next steps

1. Test everything on the iPhone and tune the tree thresholds on real books.
2. Manual correction of branch assignments, and user-defined branches.
3. Learning layer: principle cards, daily passage, life journal, spaced review.
4. Better retrieval: hybrid keyword and meaning search, and a second step that checks the answer against its sources.
5. Branch-level summaries and "where authors disagree" views.
6. App lock, and EPUB and OCR import.
7. Optional stronger thinker on a home machine, used when reachable.

---

## 14. Glossary

- **PWA:** a website installed like an app, with offline support.
- **RAG:** retrieve relevant text first, then let a language model write an answer from it.
- **Embedding:** a list of numbers capturing the meaning of text, so similar meanings are close together.
- **Cosine similarity:** a score of how close two embeddings are.
- **Chunk or passage:** a piece of a book, about 800 characters.
- **WebGPU:** browser access to the phone's graphics chip, used to run the model quickly.
- **Quantisation (q4, q8):** shrinking a model by storing its numbers with fewer bits, trading a little quality for much less memory.
- **IndexedDB:** the browser's built-in database, private to the app.
- **Service worker:** a background script that caches files so the app works offline.
