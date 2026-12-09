# Exploration: what MicroMentor teaches Tap In about giving context

**Status:** exploration, not a decision. Nothing here changes `docs/plan.md` or an issue until Ali decides.

**Decided (Ali, Dec 9):** idea 1 (host note) folds into #11's plan. Ideas 2 and 7 become one separate brief-page issue. Idea 3 is ruled out.
**Date:** Dec 9, 2026, after Ali's check-in with Tovi.
**Paper:** Nikhita Joshi, Justin Matejka, Fraser Anderson, Tovi Grossman, George Fitzmaurice. 2020. *MicroMentor: Peer-to-Peer Software Help Sessions in Three Minutes or Less.* CHI 2020, Article 103. https://doi.org/10.1145/3313831.3376230. Read in full from the authors' PDF.

## In short

- **MicroMentor splits a help request into two halves:**
  - the asker's own words, kept short (a screen-and-voice recording of up to 16 seconds, or a typed question);
  - context the system attaches by itself (a screenshot, the last 5 commands, the app).
  The context is there so the helper can understand the problem and judge whether they're the one to solve it.
- **Tap In has the second half.** Claude writes the brief from the session. The first half is missing from the brief: it has no place for the host's own words, marked as theirs. That's what Tovi asked for on Dec 9.
  - In a shared session, the host's prompt already shows on the live page as a step, but not on the brief.
  - If sharing only starts with the brief, the prompt isn't sent at all.
- **The authors argue that a bounded, known time cost makes people more willing to ask and to help.** What they measured:
  - 3-minute sessions answered 83% of questions; sessions with no limit answered 92%.
  - Without a limit, askers felt guilty taking the expert's time.
  - A 1-minute limit answered only 39%, because clarifying used up the time.
  - This backs the brief's "decide in under a minute" goal, with a warning not to compress it until clarifying becomes impossible.
- **Two changes would answer Tovi's Dec 9 note most directly:** a host note on the brief (idea 1) and "what Claude just did" on the brief (idea 2).

## What Tovi asked (Ali's self-DM notes)

- **Dec 7:** when a session goes to a designer, team lead or architect, what do they see and how do they get context? Find a good way to give them a digest for the decision they're making. What should be summarized and highlighted? How do we minimize the friction to understand and respond? What happens while Claude waits?
- **Dec 8:** a dashboard to see collaborators and Claude Code sessions, notifications for "my interventions are needed", a visually rich experience for someone coming in, managing several sessions.
- **Dec 9:** for `/ask-teammate`, let the user add a bit of context to what they want to ask. Claude may ask you a question, but there may be something related you want Kerry to know, or you may want to steer the decision brief. Also an accounts feature: each person gets a dashboard where they can create groups and see when someone wants to notify them or share a live session with them. Tovi pointed Ali to this paper during this check-in.

## The paper

### The setup

MicroMentor connects a novice in a complex app (Fusion 360, a 3D design tool) with an expert for a video call of at most 3 minutes. The call has screen sharing, annotation, and handing control to the helper. The design rests on prior work showing three things:

- People prefer asking colleagues "over the shoulder".
- Forum posts often leave out background and screenshots, so they go unanswered or draw clarification requests.
- Experts' time feels expensive, so people avoid asking.

### Formative study (6 people, in person)

| Time limit | Questions | Answered (asker rated 4–5) | Average session |
| --- | ---: | ---: | ---: |
| 1 minute | 13 | 39% | 57 s |
| 3 minutes | 12 | 83% | 136 s |
| No limit | 12 | 92% | 228 s |

- **Asking took little time.** It took askers 16 s on average to ask. With no limit, the questions that got answered averaged 166 s.
- **Limits produced focused questions.** Askers asked focused questions, and helpers preferred those. With no limit, askers drifted into "discussions", side topics and follow-ups.
- **1 minute was too short.** Clarifying questions used up the time, helpers showed only the easiest fix, and askers found it stressful.
- **3 minutes worked.** It wasn't stressful. Askers who didn't get a full answer still had enough to finish on their own.
- **No limit felt "unnecessary"**, or made askers feel guilty about using the helper's time.
- **The right helper matters.** One asker said being paired with the right helper matters more than the length of the session. One helper was tired of answering the same question many times a day.

### The four design guidelines

1. **Bounded time commitment.** Every session ends at 3 minutes. A known end removes ambiguity (the Ellsberg paradox) and guilt, and "quick help" depends on "quick questions".
2. **Lower transaction costs.** Automate every step: attaching materials, finding the helper, starting the session, archiving.
3. **Support easy reuse.** Archive answered questions and make them searchable (after Answer Garden).
4. **Provide context.** Capture as much context as possible automatically and pass it to the helper. This helps askers form targeted questions, and helps the helper understand the problem and judge whether they can resolve it.

### The system

- **Asking:**
  - A screen-and-voice recording of up to 16 s, transcribed automatically, or a typed question with an automatic screenshot. Typing exists because some people don't want to record themselves.
  - The last 5 commands the asker used are attached automatically.
- **Matching:**
  - A "match score" built from command history, stated expertise, time since the helper's last session, past sessions with this asker, average rating, and stated skills compared with the request's topic.
  - The best match is notified first, then the next one every 10 s until someone accepts.
- **Receiving:**
  - The helper gets a notification with Accept, Decline or Remind, or browses an "Answer" tab of open requests.
  - Each request shows the topic, the asker, the app, the recording or screenshot, the helper's match score, and a "Top Match" badge.
  - Each helper picks a notification setting: All, Top match only, or None.
- **Session:**
  - The asker is warned 5 s before the call starts.
  - A shared screen and webcam, annotation, and giving control to the helper.
  - A countdown that turns red at 30 s and flashes at 10 s.
- **After:**
  - Both people rate the session.
  - An asker who gives 3 stars or less can re-send the request to the other helpers in one click; the helper who got the low rating isn't notified this time.
  - Sessions are archived with a clickable transcript.

### Lab evaluation (12 people)

- **Data:** 40 sessions; 28 analysed, because 12 were lost to technical errors.
- **Timing:** a request was accepted in 28 s on average (7–91 s), and the session lasted 131 s.
- **Satisfaction:** askers rated 23 of 27 sessions 4 or 5 stars (85%).
- **Askers preferred it to searching online.** One said that online, "finding the solution to your exact case is a matter of luck".
- **Matching was switched off in this study,** so the match score is a design idea, not a tested result.

### The authors' own limits and future work

- **Small, lab-only studies** with one app.
- **May not generalize to programming tools.** The authors warn that the 3-minute limit and command capture may not carry over to them.
- **Notifications:** push notifications may be too intrusive; detecting breaks may work better.
- **Privacy:** consider an anonymous mode.
- **Future ideas:**
  - a "buddy" who is first in line for a person's requests;
  - letting users weight the matching factors;
  - a "premium" request with more time;
  - using the questions to improve the software.

## What carries over to Tap In

**Labels:** what the paper *found* is marked as a finding. Everything about Tap In is our analogy, untested.

**Status:** **built** means it's already in Tap In, **gap** means it's missing, and **later** means it belongs to a later issue.

| # | Idea | From the paper | Status |
| --- | --- | --- | --- |
| 1 | Host note on the brief, in the host's words | the asker's own short explanation | gap |
| 2 | "What Claude just did" on the brief | the last 5 commands, attached automatically | gap |
| 3 | Say what answering costs ("about 30 s") | known time cost → more commitment | ruled out (Ali, Dec 9) |
| 4 | Don't over-compress; keep a way to clarify | 1-minute limit: clarifying used up the time | built (note, live session); asking back is later |
| 5 | "Not mine, pass it on" | Decline; re-send to others after a low rating | later (#25, #19) |
| 6 | My open briefs and when to notify me | Answer tab, Top Match badge, All / Top match only / None | later (Tovi's dashboard) |
| 7 | Fill in "decided so far" from answered briefs | reuse, Answer Garden | gap |

### 1. Host note on the brief

Tovi's Dec 9 note holds two different asks:

- **Steer the brief.** Planned in #11 (in progress): `/ask-teammate <who and/or what>` passes the arguments to Claude, which writes the brief.
- **Tell the teammate something related, in the host's own words.** The brief can't carry this today:
  - `ask_teammate`'s schema (`plugin/scripts/brief.mjs`) has no field for it, and `prepareAsk` drops anything outside the schema;
  - the brief page (`web/src/pages/brief/Brief.tsx`) shows only Claude's text;
  - in a shared session the host's prompt does reach the live page as a step (`stepFor` in `plugin/scripts/steps.mjs`), but the teammate would have to go looking for it, and it isn't sent if sharing only starts with the brief.

This is MicroMentor's first half. The suggestion:

- **Show the host's words exactly as typed,** marked as theirs ("From Ali: …") and kept apart from Claude's text. Cap them at about 280 characters, the length limit the paper points to (Twitter's) as its model for short asks.
- **Take the words from the hook, not from a tool argument.**
  - The UserPromptSubmit hook already sees `/tap-in:ask-teammate` before the skill runs, and #11's plan (in progress) records its `prompt_id` there to mark `source = 'host'`.
  - The hook could keep the command's text too, and `mcp.mjs` would attach it.
  - Then Claude can't reword it, and it's verifiably the host's.
- **What it would touch:**
  - the brief's fields;
  - redaction, the same way as every other field;
  - a new limit in `docs/data-model.md`;
  - the brief page.
- **Privacy:** it's sent only with the brief, from a command the host typed. When the call starts sharing, the host's permission prompt also comes first. In an already-shared session with the default `ask_prompt: start` there's no prompt, but the host's own command is the consent, and their prompt is already sent as a step anyway.
- **It reopens #11's plan,** which lists no open questions. Alternatively it could be a follow-up issue.

**Open:** should the note work only through `/ask-teammate`, or also when Claude calls `ask_teammate` on its own? The permission prompt is yes or no, so the host can't type a note there.

### 2. "What Claude just did" on the brief

MicroMentor attaches the last 5 commands so the helper sees what led to the question. Tap In's counterpart is the last few steps before the ask ("Reading `src/signup.tsx`", "Running `npm test`").

- They're already on the server for a shared session, and the `/d/` link already opens the whole session, so nothing new leaves the laptop.
- The brief would show them folded. Today it offers only "Open the live session".

### 3. Say what answering costs

The paper's argument (the Ellsberg paradox, estimated read times) is that knowing exactly how long something takes makes people more willing to commit to it. For example, "1 decision · about 30 s to read" in the text the host passes on and in the brief's header. This is our analogy; the paper tested a call limit, not a reading estimate.

### 4. Don't over-compress; keep a way to clarify

The paper's 1-minute result is a warning: compress too far and clarifying takes all the time.

- **Already built:** the brief's limits refuse rather than cut, the answer has a note, and "Open the live session" gives the whole picture.
- **Missing:** a way for the teammate to ask a question back. That's stretch goal 3 in `docs/plan.md` (AI summary and reviewer Q&A).

### 5. "Not mine, pass it on"

A MicroMentor helper can decline. A poor rating re-sends the request to the other helpers, skipping the one who got it. A Tap In teammate can only answer.

- A "not mine" action, perhaps naming who it belongs to, fits role routing (#25) and the deadline fallback (#19).
- The paper didn't test matching (it was switched off), so treat this as a design idea.

### 6. Tovi's dashboard

MicroMentor's "Answer" tab, "Top Match" badge and notification setting are a close precedent for Tovi's Dec 8 and Dec 9 notes:

- a page of briefs waiting for me ("my interventions are needed");
- a setting for when Tap In should notify me.

The authors themselves call push notifications possibly too intrusive. This belongs with the accounts feature, not #11.

### 7. Fill in "decided so far"

Claude writes `context.decisions_so_far` itself. Answered Tap In decisions, with who answered, are already in the database. The brief could list the session's earlier answered decisions automatically, which is the paper's reuse guideline applied within one session.

## Where the analogy breaks

- **Synchronous vs asynchronous.** MicroMentor is a live call; Tap In is one tap, with Claude carrying on meanwhile. The 3-minute numbers measure a call, not reading a brief.
- **Teaching vs deciding.** MicroMentor's helper teaches a novice. Tap In's teammate has the authority to decide; they aren't there to teach.
- **Writing the request.** In MicroMentor the asker frames the question. In Tap In, Claude frames it. That's exactly why the host's own words (idea 1) are the missing half.
- **Evidence.** The studies are small (6 and 12 people), run in a lab, with one 3D app. The authors warn the findings may not carry over to programming tools.

## Open questions for Ali

1. ~~Should the host note (idea 1) go into #11?~~ Yes (Ali, Dec 9).
2. ~~Should ideas 2, 3 and 7 go into a brief-page issue?~~ 2 and 7 do; 3 is ruled out (Ali, Dec 9).
3. Should idea 6 shape the accounts and dashboard issue Tovi asked for?

## Further reading (cited by the paper, not yet read)

- **Codeon** (Chen et al., CHI '17): developers describe a problem in plain language inside the IDE, and relevant code context is attached automatically. Closest to Claude Code.
- **Towards providing on-demand expert support for software developers** (Chen, Oney, Lasecki, CHI '16): what context remote helpers need.
- **IP-QAT** (Matejka, Grossman, Fitzmaurice, UIST '11): in-app questions and answers, with the asker's commands and screenshots attached.
- **Understanding triggers for clarification requests** (Hudson et al., VL/HCC '15): which missing details make helpers ask back.
- **Over the shoulder learning** (Twidale, CSCW 2005); **Consultants and apprentices** (Berlin and Jeffries, CSCW '92): how people avoid taking an expert's time.
