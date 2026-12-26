# Stage 2 design: home and projects

Status: waiting for approval. Nothing here has been built.
Approved look: `dist/mockups/home-and-projects.html` (mock-up, sample content).

## What it is for

Nimble is the first app a non-developer opens in the working day: an estate agent, a broker, a musician. Stage 2 makes three things true:

1. Opening Nimble shows what needs you and what you were doing.
2. A project keeps its goal, files and background together, so you explain things once.
3. Nothing on the everyday screens needs technical knowledge to understand.

It has failed if someone meets a word like "MCP" or "checkpoint" in everyday use, if a question disappears before they answer it, or if Nimble claims something it did not do.

## What you will see

### Top bar
Nimble, **Today** (with a count of what needs you), **Projects**, History, Settings, theme colours.

### Today
- Greeting plus one plain statement: "Two things need you." or "Nothing is waiting on you."
- One panel: Research, Plan, Create, Analyse, Polish, joined to the request box. A job changes the prompt and offers three example requests. Nothing is sent until you press Start.
- The existing request box is reused, so voice, attachments and the choice of assistant keep working.
- A project picker, starting on "No project" each time. It also offers "Choose a folder".
- **Needs you:** every waiting question or permission, from any conversation, answered in place.
- **Continue:** running jobs first, then the latest conversations, with their project names. Five at most.
- With no projects or conversations, the first-day version appears, with the particle orb.

### Projects
- Cards show the name, goal, whether it needs you, and when it was last used.
- Creating one asks for a name and "What does finished look like?". Nimble makes a folder in `Documents/Nimble`, or you choose an existing folder.
- "Remove from Nimble" removes the card and what Nimble remembers. It never deletes the folder or files.
- A project whose folder has moved says so and offers "Find the folder".

### A project
- Goal, its waiting questions, the request box, and its conversations.
- **Documents** are files Nimble made here. **Your files** are everything else. Both show newest first and open in the normal app for that file.
- Dropping a file adds a copy to the project folder and attaches it to the request. An existing file is never overwritten.
- **What Nimble remembers:** short lines you add and remove. They apply to new conversations; one already open keeps what it started with.

### While a job runs
- One plain line per action: "Read Survey.pdf", "Changed Listing.docx", "Looked at rightmove.co.uk". Technical detail stays behind a click.
- At the end, a receipt: files read, made, changed and deleted, plus estimated cost when the AI service reports one. No made-up zeros: unknown cost is left out.
- **Undo changes** puts the project folder back to how it was before that job and keeps the conversation. **Bring the changes back** reverses that. Both first say that other changes made in the folder since then are affected too.
- Where undo is not possible, the receipt says so and why.

### Fewer interruptions
Today Nimble asks before every file change. The proposal:

| Action | Today | Stage 2 |
|---|---|---|
| Read files, search the folder | Runs | Runs |
| Create or change a file inside a project, with undo ready | Asks | **Runs, and appears on the receipt** |
| The same outside a project, or where undo is not ready | Asks | Asks |
| Hidden files, or files that instruct the assistant | Asks | Asks |
| Open a web page, run a command, use an added tool | Asks | Asks, with "Allow for this conversation" for web pages only |

Each project has a switch, "Ask before every change", off by default. Commands always ask, because they can reach beyond the folder.

### Settings
Hidden: Import, Routines, Another computer, Hooks. Their code stays, so this is reversible. Routines stays visible if any exist, because hidden routines would keep running unseen; "Another computer" stays visible if one is set up. "MCP" becomes "Added tools"; the open standard underneath is unchanged. Wording such as "CLI environment" and `fetch_web_content` is replaced.

## Where this differs from the mock-up

| Mock-up | Stage 2 | Why |
|---|---|---|
| Change an answer afterwards | Not offered | The assistant acts on it at once. You correct it in the conversation. |
| Evidence boxes beside a question | Facts and sources written in the question | The engine sends only a question and choices. Nimble will instruct the assistant to include the facts; it cannot guarantee it. |
| Board, progress bars, "Next" task | Stage 4 | No real tasks exist to count yet. |
| Page pictures of documents | File name, type and date | Page previews belong to stage 3. |

## Problems found that this must fix

1. **Questions expire after five minutes.** The job then carries on or stops without you. They will wait for as long as Nimble is open.
2. **Questions vanish when Nimble closes.** Nimble will save the question. After reopening it shows "Asked before Nimble closed", and answering continues the conversation with your reply.
3. **Only the open conversation shows its questions.** Today needs them from all conversations.
4. **Permission requests show raw technical data.** They will be a sentence, with details behind a click.
5. **Undo also rewinds the conversation, and its safety copy has no button.** The receipt's undo changes files only.

## Approaches considered

| Choice | Options | Decision |
|---|---|---|
| Home and project screens | A: separate new screens with a second request box. B: new layouts around the existing one. | **B.** A second box would duplicate voice, attachments and assistant choice. |
| Where project details live | A: hidden files in your folder. B: Nimble's own data folder. | **B.** Your folders stay clean, and a shared folder does not share what Nimble remembers. Cost: moving to another computer means re-entering them. |
| Remembered lines | A: the assistant writes its own. B: you write them. | **B** for now. You always know what is in there, and it stays short, which saves tokens. |
| Permission | A: ask every time. B: run inside a project when undo is ready. C: allow everything. | **B, recommended.** It matches "human only where judgement is needed" without risking what cannot be undone. |

## Limits kept from today
- Undo does not cover the home folder, or folders over 500 MB or 10,000 files. Folders that developers already track with Git keep their present rewind; the new Undo button is not shown there.
- Attachments and dropped files: 24 MB in total per request.

## Not in stage 2
Document viewing and editing, Word/PDF export, the board, built-in workflows, web search for more services, and any link to other agents, routines or cron jobs.

## Finished means
- Every row above works in the browser preview with a real assistant connected, in all four themes, at 1280 and 375 pixels wide, by keyboard alone.
- Text contrast is measured, not estimated: 4.5:1 for body text.
- Existing tests show no new failures.
- You try it in the preview and accept it. A new app is packaged only after you say "build it".

## Left to the builder
File layout, component names, and how lists refresh, provided nothing here changes.
