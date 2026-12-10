# Erudite: Test Report

Tested by running the real app (`index.html`, `sw.js`) in headless Chromium at iPhone 15 size (393 x 852, touch, light and dark mode), driving it like a user. Real browser features were used: IndexedDB, service worker, offline mode, file upload, downloads, and the real pdf.js 3.11.174 reading real PDFs.

**Result: 83 of 83 checks passed** (after the fixes listed below).

| Suite | Checks | What it covers |
|---|---|---|
| 1. Import | 13 | App loads without errors; service worker; text import; duplicate skipping; page-number junk dropped; 384-d vectors; real PDF with page numbers; scanned PDF rejected with a clear message |
| 2. Ask and thinker | 15 | Short answer when the thinker fails (your iPhone case); relevance and citation; error reason shown; one-character question refused; on-phone thinker streaming; thinker dying once then recovering; no-GPU path; first model failing then a smaller one loading |
| 3. Deep mode | 24 | Key required; Test connection and model list; settings saved; advisor answer shown; reasoning tokens hidden; at most 8 passages and 3 per book sent; page numbers in citations; key sent only as a header; follow-up memory; New chat; 401, 429 and empty-answer fallbacks; offline fallback |
| 4. Tree, backup, offline, recovery | 22 | Empty tree; branches grow; tapping branches; fiction detected; book chips; Ask within a branch; backup export and restore; app opens offline from cache; memory-crash safe mode; smaller-model switch; basic-thinker disable; progress card; time estimate; Cancel keeps what was read |
| 5. Regression | 9 | Progress card never vanishes during import; phases and percentage; stuck-load warning after 90 seconds; Stop restarts cleanly |

## Bugs found by testing and fixed
1. The progress card disappeared for several seconds after the search model loaded, while a book was still being indexed.
2. "1 passages" grammar.
3. Deep answers were a plain block of text. They now show labelled sections.
4. The setup checklist pushed a 1 GB download even when Deep mode was on.
5. The book title field placeholder was cut off on a phone.

Earlier rounds also fixed: duplicate passages, page numbers returned as results, memory crash at launch, repeated thinker retries, and stale cached versions.

## What could NOT be tested here
These need your iPhone:
- **Real search quality.** The sandbox cannot download the real embedding model, so a simple stand-in was used. Retrieval relevance and the tree's sorting thresholds (0.25 and 0.2) must be checked with real books.
- **The on-phone thinker (WebGPU).** Whether the 1.5B or 0.5B model fits in your iPhone's memory is unknown. The recovery paths are tested, the model itself is not.
- **The real Groq service.** A simulated service was used. Real streaming, the model name, rate limits, and whether Groq allows calls from a browser (CORS) are unconfirmed. **Test connection** in the app checks this in a few seconds.
- **Real iOS Safari behaviour,** including Home Screen installation and storage clearing.
