# Stage 4: the board

Status: approved in conversation on 2026-12-26 ("build the board as described").

## For what

A native board as a first-class view, so a project's work can be seen and planned in one place. No links to other agents, routines or outside tools.

## Choice

| Option | Good | Bad | Picked |
|---|---|---|---|
| A: typed cards only | Simple | Empty until filled | No |
| B: cards from jobs only | No effort | No planning ahead | No |
| C: both | Plan ahead, jobs appear by themselves | A bit more to build | Yes |

## Behaviour

- Board in the top bar (all projects) and a Board tab on each project.
- Columns: To do, Working, Needs you, Done.
- A card is typed by you, added by the assistant, or made when a job starts in a project (one card per conversation).
- Start begins a job in that project. A finished job goes to Done; a stopped or failed one goes back to To do.
- Mark done and Move to To do move a card by hand. Remove takes a card off the board only; no file or conversation is deleted.
- Project cards show "2 of 4 done". Today shows each project's next task.
- Not included: due dates, priorities, dragging, outside tools.

## How

- Cards live on the project in `projects.json` (`tasks: {id, title, done, sessionId?}`), so removing a project removes them.
- Columns are worked out, not stored: waiting question, then job running, then done flag.
- A started card is matched to its job by title, so no new data travels with the request.
- The assistant gets one tool, `add_board_cards`, which only writes cards.

## Done when

- Works in the browser preview with a real assistant, in the four themes, at 1280 and 375 wide, by keyboard.
- No new test failures.
- You try it and accept it. No package until you say "build it".
