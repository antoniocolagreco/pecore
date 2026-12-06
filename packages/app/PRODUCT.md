# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

PE/CORE uses a web renderer in an Electron desktop app for Linux and macOS.

## Users

The primary user is a software developer working independently who delegates several changes in parallel. They hand off a bug, feature or ticket, then return to see what needs their attention and what was delivered.

## Product Purpose

PE/CORE turns a request into one or more jobs. Each job follows a workflow and can deliver a pull request, merge request, pushed branch or local commit. The user can see the outcome, inspect the checks and logs, and act when a job needs them.

## Positioning

A single workflow can combine agents from different harnesses with command steps, human reviews and Git delivery steps. The engine runs the workflow locally and controls step order, retries and limits. Each harness uses its own login.

## Operating Context

Users start work from project chat or a tracker issue, monitor jobs in parallel and review results in the app. A project can work with a Git remote or deliver entirely locally. Closing the window keeps jobs running in the tray.

## Capabilities and Constraints

- The desktop UI exposes the full workflow, from project setup and workflow editing to job logs and delivery.
- First launch discovers existing harness logins. Each tool keeps its own credentials.
- Jobs retain the workflow, prompts and scripts they started with. Template edits apply to later jobs.
- Jobs show what blocks them and can resume when a temporary limit clears.
- Delivery can open or update a pull request or merge request. A human decides whether to merge it.
- The UI is in English and fits a 1024 × 720 window.

## Product Principles

- Put items requiring a decision within easy reach and show completed outcomes from recorded job data.
- Let the user define checks and reviews in the workflow. A confirmation applies to the change the user saw.
- Reuse existing logins and give new projects usable defaults.
- Make it easy to inspect a job's current step, wait reason or attempt log.

## Accessibility & Inclusion

Text meets a minimum contrast ratio of 4.5:1 and a minimum size of 14 px in the desktop app.
