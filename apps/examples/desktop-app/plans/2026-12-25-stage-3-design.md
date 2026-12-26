# Stage 3 design: Documents and Polish

Status: waiting for approval. Nothing here has been built.
Builds on: `2026-12-24-stage-2-design.md`. Same glass look, themes and wording rules.

## What it is for

A non-developer should be able to open a document in Nimble, change it by typing or by asking, make it look professional, and send it, without opening another app.

It has failed if Nimble changes a word nobody asked it to change, damages a file, hides something it cannot show, or produces a file that will not open in Word.

## The main decision: what a Nimble document is

I previously recommended Nimble's own pages, exported to Word and PDF. Tests on 25 December changed that recommendation.

| Option | Good | Bad |
|---|---|---|
| **A. The Word file is the document (recommended)** | One file. Pictures, tables and unusual parts stay in it. Restyling cannot change words, because Nimble only changes the styling. Opens in Word, Pages and Google Docs. | Nimble can edit text, headings, lists and table cells, not every Word feature |
| B. Nimble's own pages, exported | Most design freedom | Two copies to keep in step. A dropped Word file is rebuilt, so pictures and layout can be lost |
| C. A full Word editor added to Nimble | Most complete editing | A large outside component, with a paid licence or obligations to publish code |

Evidence, from throwaway tests on this Mac:
- One Word file restyled two ways: every word identical, picture and table kept.
- A four-page PDF made in two seconds with only what macOS includes.
- **A fault that exists today:** when the assistant writes a Word file directly, Nimble saves plain text with a Word name. The file is broken. Stage 3 fixes this first.

## What you will see

### Opening a document
- Click a Word file on a project page, on a receipt or in a conversation. It opens as a white page beside the conversation, and the request box stays in reach. On a narrow window it fills the screen, with Back.
- The bar above the page has the name, **Design**, **Save as PDF** and **Open in Word** (or your usual app).
- If a file has parts Nimble cannot show, such as text boxes, charts, headers or footers, a line says so: "This document also has a header and 2 text boxes. They are kept, but not shown here."
- Saving such a file as a PDF asks first, because the PDF would leave those parts out: "The PDF will not include the header. Save anyway, or open in Word?"

### Changing it yourself
- Click and type. Bold, italic, and one menu: Title, Heading, Subheading, Text, Bullets, Numbers, Quote.
- It saves by itself and says "Saved". Undo and redo work until you close the document.
- Some paragraphs cannot be edited safely, for example those with tracked changes. They are marked "Edit this part in Word".
- While Nimble is working in that project, the page is read-only, so you cannot overwrite each other.
- If the file changes elsewhere, Nimble shows the new version and never saves over it. If Word has it open, Nimble says so and stays read-only.

### Changing it by asking
- Ask in the request box: "Shorten the second section".
- Or select some text and press **Ask about this**. The passage goes with your request.
- The assistant sends back only the paragraphs it changed, not the whole document. That is quicker and uses less of your AI allowance.
- Changed paragraphs are marked until your next request. The stage 2 receipt and Undo work as before.

### Polish
1. Press Polish, add a file and press Start. With no project chosen, Nimble says before you start: "Nimble will keep this in a new project called Smith contract."
2. The assistant decides what each paragraph is (title, heading, list) and which three designs suit the material. It does not rewrite anything.
3. Nimble shows your document in three designs, side by side, using your real pages. One is marked "Suggested", with a short reason.
4. Choose one. Nimble saves "Smith contract (polished).docx" beside the original. **The original is never touched.**
5. Change your mind later with **Design**. That uses no AI.

Wording changes come after you choose, as an ordinary request on the new file. If you ask for both at once, Nimble shows the designs first and says so.

### Designs
Six to start, each for a kind of material:

| Design | For | Feel |
|---|---|---|
| Letter | Letters, notices | Quiet serif, generous margins |
| Report | Reports, proposals | Clear hierarchy, ruled tables |
| Listing | Property, products | Large title, room for pictures |
| Briefing | Market notes, summaries | Compact, scannable |
| Agreement | Contracts, terms | Plain, numbered, formal |
| Studio | Creative work | Confident type, strong contrast |

- Each has four accent colours, checked for contrast on white and in print.
- Only fonts found on both Mac and Windows are used, so the file looks the same for the person who receives it.
- **Match another document:** choose one of your own Word files and Nimble uses its look. This makes "Match our usual letter style" real.

### Other files

| File | In stage 3 |
|---|---|
| Word (.docx) | View, edit, polish, save as PDF |
| Older Word, RTF, OpenDocument, text, Markdown | "Make a Word copy", then everything above. The original stays. |
| PDF | View pages. Polish rebuilds it as a Word file, so Nimble compares the words with the original and lists any difference. |
| Excel, PowerPoint, pictures | Page picture on the card; open in your usual app |

Project cards for documents show a picture of the first page.

## Kept safe
- Before any save Nimble checks that the file is still the one it opened. It writes a new copy fully, then swaps it in, so a crash cannot leave half a file.
- The assistant's normal text tool will refuse Word, Excel, PowerPoint and PDF files.
- Stage 2's permission rules apply unchanged: changes inside a project run without asking only when Undo can put them back.
- Document text is shown as text only. Nothing inside a file can run, load from the internet or follow a link by itself.

## Approaches considered

| Choice | Options | Decision |
|---|---|---|
| Where the page appears | A: its own screen. B: beside the conversation. | **B.** You see the change as you ask for it. |
| Who applies a design | A: the assistant writes styling. B: the assistant names each paragraph's role, Nimble applies the design. | **B.** Same quality every time, no words changed, and three designs cost one request. |
| PDF | A: add a component. B: use macOS. | **B.** Nothing to install. PDFs from Nimble are Mac only until another system is supported. |
| Outside components | Add an editor and Word library, or write only what is needed | **Write what is needed.** No new components, so no licences and a smaller app. |

## Not in stage 3
- Polishing PowerPoint and Excel. Your brief includes presentations, so slides should follow as their own piece of work once Word is right. Spreadsheets belong to data analysis in stage 5.
- Tracked changes, comments, headers and footers, page numbers in PDFs, inserting pictures, two people editing at once.
- Reading scanned pages. Nimble says when a file is a scan.

## Finished means
- Everything above works in the browser preview, in all four themes, at 1280 and 375 pixels wide, and by keyboard alone.
- A set of test files (letter, contract with numbering, listing with pictures, long report, tracked changes, text boxes, damaged, password protected) is opened, edited and polished with every word accounted for.
- Results open correctly in Pages, which I can check, and without a repair message in Microsoft Word. **Word is not on this Mac, so that check needs you or someone with Word.**
- You accept the preview. Packaging still needs "build it".

## Your decisions
1. **The Word file is the document** (option A), replacing my earlier recommendation.
2. **Slides wait** for a separate piece of work after this stage.

## Left to the builder
File layout, component names, exact spacing in each design, and how the panel slides in, provided nothing here changes.
