# Stage 3 handover, 26 December 2026

Built, checked in a browser preview, reviewed once, and fixed. Committed on branch `nimble`; not pushed, not packaged.

## Still needs you
- Open the three files in `.superpowers/sdd/2026-12-25-stage-3-plan/word-check/` in Microsoft Word. Report any repair message.
- Try it on your own files. The preview uses a scripted stand-in, not a real assistant.

## Not fixed (small)
- a name near 120 characters loses .docx when polished (projects.ts writeNewFile)
- matching another document can leave two default paragraph styles (designs.ts)
- if the original changes while designs show, Make new designs appears only after reopening (polish-offer.tsx)
- the larger design view does not say it shows only the beginning
- at 375 px the two top-bar icons overlap in a conversation (from stage 2)

## Left out of the review's scope
- Spacing and taste of the six designs: for you to judge.
- Word's editing restrictions and signatures are not checked before editing.
- `.docm` and `.dotx` files do not open in Nimble.
- A change made in Word in the split second during a save could be overwritten.
- Undoing a whole job also undoes your later hand edits (as the dialogue says).
- PDFs have no headers or footers. Theme pictures are not copied when matching a document (untested).

## Decisions I made, with the cost if wrong
- (all) no commits; the user has not authorised them, so each task ends with a test log instead — cost if wrong: no per-task restore points
- (all) work in place on branch nimble, not a new worktree — stage 2 is uncommitted and would be missing there — cost if wrong: none known
- (part 1) encrypted parts give the damaged-or-password message, oversize files say "This document is too large to open." — plan named no wording — cost if wrong: wording only
- (part 1) deleting an Office file through a patch is still allowed — it writes no text — cost if wrong: none known, existing permission rules apply
- (part 2) deleting a paragraph Nimble cannot edit is refused too, like a text change — half a field or tracked change would damage the file — cost: do it in Word
- (part 2) a paragraph between two tables, or holding a section break, is emptied, not removed — removal merges tables or page setups — cost: an empty line
- (part 2) a Subtitle counts as Subheading; cells also report how many columns they span — cost: none known
- (part 3) matching a document also reads fonts set by hand, not only its styles — many letters are formatted by hand — cost if wrong: an odd font is picked up
- (part 3) tables without lines are treated as layout and stay without lines; heading rows are detected from short, filled first rows — cost: a missing or extra heading line
- (part 3) Heading 3 to 9 and contents styles keep their own style, restyled, so depth is not lost — cost: none known
- (part 4) the page view reads its look from the file (appearanceOf) instead of being passed a Look, so page, preview and PDF cannot differ — cost: none known
- (part 4) blocks also carry the list number Word shows (1.1, a.), since wrong clause numbers would mislead — cost: none known
- (part 4) savePdf also takes page size and margin
- (part 5) a read-only change (job started or finished, file opened elsewhere) also sends document_changed, so the page unlocks by itself — cost if wrong: one extra refresh
- (part 5) "file open elsewhere" also recognises the LibreOffice lock file — cost: none known
- (part 5) added document_pages for showing PDF pages (needed by Task 9) — cost: none known
- (part 6) words an edit leaves in place keep their own colour, size and links (keepLooks) — cost: none known
- (part 6) after an insert or delete the tool asks for a fresh read, as paragraph numbers have moved — cost: one extra read
- (part 6) planning-only conversations get no tools that write — cost: none known
- (part 6) offer_designs also takes rebuilt_from so Nimble can compare a rebuilt PDF
- (part 7) the page sits in its own frame (iframe), not a shadow root — selection inside a shadow root is unreliable in the Mac web view; the frame isolates styles just as well — cost if wrong: none known
- (part 7) the page sends words, bold, italic and links; the sidecar works out colours and sizes (keepLooks) — paragraph pieces go stale while typing — cost: a word retyped inside a coloured part takes the colour before it
- (part 7) a paragraph holding a picture cannot be typed in here, so the picture cannot be deleted by accident — cost: edit that caption in Word
- (part 7) pasted lines become plain paragraphs; pasted bold and italic are dropped (test text beats the decisions text) — cost: re-apply bold
- (part 7) button says "Open in your app", as Nimble cannot tell whether Word is installed — cost: wording only
- (part 7) in a conversation, documents open from the job receipt; step rows are not links, as sdk/packages/ui must not change — cost: older jobs need the project page
- (part 7) DESIGNS, READ_ONLY and joinNames moved to sidecar/documents/shared.ts, which the screens can import — cost: none known
- (part 8) choosing and previews also refuse while a job runs in the project — cost: wait for the job to end
- (part 8) the larger view shows the first 40 paragraphs, not the whole file — three full copies of a long file are slow — cost: choose, then see it all; the offer stays
- (part 8) designs need a project; elsewhere the assistant points to Polish on Today — cost: one more step in a plain folder
- (part 8) with several files, the first Word, PDF or text file is polished and the rest join the project (for Match another document) — cost: one file per request
- (part 8) Polish may start with a file alone, no message — the request box used to insist on words
- (part 8) list numbers count as words of the rebuilt file, as a PDF prints them; a difference of only a hyphen between letters is not listed — cost: such a change goes unmentioned
- (part 9) text and Markdown files also open in Nimble with Make a Word copy, as the design's table says — cost: one more press to reach the usual app
- (part 10) the crushed layout seen first came from hand-built test fixtures (no column widths, no list indent), not from restyling — confirmed by adding them; fixtures left as they are — cost: a real file lacking both would look the same before and after restyling
- (review) hidden text is left off the page and PDF, kept in the file, and named — cost: to see it, open in Word
- (review) Make a Word copy warns that pictures, headers and footnotes may not carry over, rather than detecting which were lost — cost: warns even when nothing was
- (review) struck, raised, lowered and underlined words are shown but cannot be set in Nimble — cost: use Word
