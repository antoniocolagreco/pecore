# Tasks planner: scope

*   **Status:** idea, on hold. The planner issues carry the `idea` label and wait until a real job runs end to end.
*   **Purpose:** keep the original idea and what is settled, so the design does not spiral. The work itself lives in the GitHub issues listed below; new design goes into an issue, not here.

## The idea

*   A project chooses **one issue tracker at creation**: internal, GitHub, GitLab, Jira or Linear. Trackers never coexist in a project.
*   The tracker item is the planning entity. In the app it is always a **Task** with a provider reference.
*   A Task is created from the UI, from chat, or from the external tracker. It can exist without a Job, and many Tasks can wait.
*   A Task has **at most one active Job**, an execution attempt. The JobRequest is generated at launch from the Task and the user input and stored in the Job.
*   The Task owns the planning state, branch name and PR; the Job owns the attempt's workdir, commits and logs.
*   Tracker updates are recipe-driven: a node decides whether to comment, close or change the item. No implicit synchronisation.
*   UI: a tree of Tasks and a Task detail page.

## Settled

*   One tracker per project; the internal tracker needs no account and is built first.
*   Task is planning; Job is execution. A new attempt is a new Job with a new id. A Job can be paused and resumed, never restarted into another attempt.
*   Branch and workdir names are task-scoped: one of each per Task.
*   Chat is one way to create a Task, not the only one.
*   Task revision numbers are not needed; `updatedAt` or a content hash only if a case requires it.
*   No migrations: changing a schema resets local data.

## Open questions

*   Task states: `open` and `closed`, or a workflow (`todo`, `doing`, `done`)?
*   Does `succeeded` mean the recipe ended or the PR merged? With a wait-for-merge node it can mean merged.
*   A new Job after `succeeded` or `rejected`: allowed when no Job is active, or only after `terminated`?
*   Workdir ownership across attempts: the Task's, or handed to the current Job?

## Issues

| Step | Issue |
|---|---|
| One tracker per project, with the internal provider | #56 |
| Tracker port with capability flags | #59 |
| Task entity, storage and API | #58 |
| Tasks tree and detail pages | #60 |
| One active Job per Task, created from it | #61 |
| Task tools for the Project Manager and Assistant | #63 |
| New job states: queued, running, waiting, paused, error, succeeded, rejected, terminated | #62 |
| Recover an error job with the current recipe, keeping its work | #65 |
| Task-scoped branch and workdir across attempts | #64 |
| GitHub, Jira, GitLab and Linear adapters | #67, #68, #69, #70 |

Suggested order: the internal planner (#56, #58, #60, #61), then the job lifecycle (#62, #65), chat (#63), branches across attempts (#64), external trackers (#59, #67 to #70).

## Not now

Comments, attachments and activity on internal Tasks; switching a project's tracker; importing existing external items; two-way comment sync; several active Jobs per Task or several trackers per project; boards, assignees, priorities, milestones and due dates; Task notifications; auto-merge; cross-project parents; Task export; full parity with GitHub or Jira.
