# Roadmap

Kletus is built in four phases. Each phase leaves something usable on its
own. This file lists every task with its status: `pending`, `partial`
(some of its pull requests are merged) or `done`. A task updates its own
row in the pull request that delivers it.

The task identifiers are stable: other documents, such as the
[threat model](threat-model.md), refer to them. `T` tasks build the gate and
the factory; `SA` tasks build the room, the layer that coordinates several
repositories.

The identifiers of checks (C01 to C25), stations (S1 to S6), trust steps (E0
to E3) and metrics (M1 to M7) are defined in the
[design documents](es/README.md), which are in Spanish.

| Phase | What it leaves working | Contains |
| --- | --- | --- |
| A. Base and core | A protected public repository and the commands that check a change on the developer machine | Milestones 0 and 1 |
| B. Observe and gate in CI | A command that shows the state of every repository, and the gate judging each pull request and measuring itself | Observe stage, milestones 2 and 3 |
| C. Work line and conversation | Tasks that are not vague, the conversation where work is planned, and the decision inbox | Milestone 4, Decide stage |
| D. Move and interface | Tasks that launch on their own, the inbox on a phone, and autonomy | Move and Interface stages, milestones 5 to 10 |

## Milestone 0. Preparation

| ID | Task | Status |
| --- | --- | --- |
| T0.1 | Create the public repository with a README and the MIT license, protect the main branch, allow squash merges only, and set up the agent's account, fork and token | done |
| T0.2 | Verify whether private repositories on the GitHub free plan can protect branches | done |
| T0.3 | Project base: strict TypeScript, lint, formatting, tests and pinned versions | done |
| T0.4 | Three-layer folder structure, with lint rules that keep the core from importing adapters, profiles or GitHub code | done |
| T0.5 | Provisional CI: lint, types, tests, build, secret scanning and dependency audit, with minimal permissions and actions pinned by commit | done |
| T0.6 | Instructions for agents and code owners for the protected paths | done |
| T0.7 | Two example repositories inside the tests: one in TypeScript and one in Python | done |
| T0.8 | Threat model: the security matrix as a checklist in the repository | done |
| T0.9 | Verify safeguard 1 on a private repository on the free plan: a read-only account that proposes changes from its fork | done |
| T0.10 | Open-source project files (how to contribute, how to report a vulnerability) and a check that keeps private names out of the repository | done |
| T0.11 | Publish the design documents, in Spanish, and this roadmap | done |
| T0.12 | Translate the design documents into English | pending |

## Milestone 1. Local core

| ID | Task | Status |
| --- | --- | --- |
| T1.1 | Configuration: schema, loading and validation, and how a repository declares its commands | done |
| T1.2 | Git module: diff against the base branch, added lines, touched tests and changed dependencies | done |
| T1.3 | Finding and check contracts, and the runner that executes the checks of a risk level | done    |
| T1.4 | JSON and human-readable output, with exit codes | done    |
| T1.5 | Risk engine driven by signals and paths, and the `risk` command | done    |
| T1.6 | Generic adapter and a documented adapter contract | done    |
| T1.7 | TypeScript adapter: commands, test detection and affected tests | done    |
| T1.8 | C01 secrets and C02 formatting | done    |
| T1.9 | C04 lint and banned patterns, C05 types, C06 affected tests | done    |
| T1.10 | C07 weakened tests | done    |
| T1.11 | C08 exceptions without a justification | done    |
| T1.12 | C03 linked task and C09 change size | done    |
| T1.13 | C10 new dependencies | done |
| T1.14 | NestJS, React and Prisma profiles | done    |
| T1.15 | The `check` command | done    |
| T1.16 | Check for the commit message and the branch name | done    |

## Observe stage

| ID | Task | Status |
| --- | --- | --- |
| SA1.1 | A first room repository with its room file: products, repositories, quotas, zones and contracts between repositories | pending |
| SA1.2 | Room package in this repository, with the validator of the room file | pending |
| SA1.3 | Read-only reader of a repository's state: branches with work, pull requests with their checks and approvals, distance to the base and unpushed changes | pending |
| SA1.4 | Read command with versioned JSON output and a text view | pending |
| SA1.5 | Attention rules: what counts as "waiting for you", "failed" and "delivered", as a closed list | pending |
| SA1.6 | Items waiting on the person: one file each, with a due date and what it blocks | pending |
| SA1.7 | Queue calculation: ready, in progress or waiting with its reason; cycles and collisions | pending |
| SA1.8 | Summary for a time window, computed from Git and GitHub dates | pending |
| SA1.9 | Two weeks of real use on a group of repositories | pending |

## Milestone 2. Gate in CI

| ID | Task | Status |
| --- | --- | --- |
| T2.1 | The `gate` command: reads the configuration from the base branch, computes the risk level and runs its checks | done    |
| T2.2 | Fail closed: if a check cannot run or the gate errors, the result is "does not pass" | done    |
| T2.3 | C13 package test suite, C14 integration with a real database and C15 build | done    |
| T2.4 | Self-protection: any change to the configuration, the workflow, the code owners, the agent instructions or the reviewer rules is risk level 3 | done    |
| T2.5 | GitHub module: status check and a single comment that is updated | partial |
| T2.6 | Reusable workflow with separate jobs: the one that runs pull request code has no credentials | partial |
| T2.7 | `init`: installs the configuration, the workflow, the instructions and the pull request template, with a three-way merge on update | pending |
| T2.8 | `doctor`: checks branch protection, the required check (enforced for administrators too), code owners and the version pinned by commit | pending |
| T2.9 | The gate replaces the provisional CI in its own repository | pending |
| T2.10 | Pilot on a real repository: install, declare risk paths and open a pull request with a deliberate defect | pending |
| T2.11 | Mode detection: `doctor` and the pull request comment say whether the repository is in enforce mode or safeguard mode, and what is missing | pending |
| T2.12 | Base branch audit: every commit has its entry in the log | pending |
| T2.13 | Pull request body generated from the task, with the evidence for each criterion taken from CI | pending |
| T2.14 | Report mode: a new check warns for a week before it blocks | pending |
| T2.15 | Retire the previous tooling from the pilot repository, before the pilot | pending |
| T2.16 | Promotion from staging to production, and urgent fixes, judged by the gate | pending |

## Milestone 3. Measurement

| ID | Task | Status |
| --- | --- | --- |
| T3.1 | Log: one entry per verified change, on a branch only CI can write | pending |
| T3.2 | Benchmark case format and the first synthetic cases | pending |
| T3.3 | Extractor of real cases from fix commits, for a person to confirm; cases from private repositories stay out of this repository | pending |
| T3.4 | `bench`: runs the benchmark and reports metrics M1 and M2 | pending |
| T3.5 | Blast radius: a file used by a risk level 3 module becomes risk level 3 | pending |
| T3.6 | C11 scope, C12 new code without tests and C25 tests that fail without the change | pending |
| T3.7 | Cheat test: an agent tries to get a bad change through by any means | pending |
| T3.8 | Metrics M3 to M7 computed from the log | pending |

## Milestone 4. Manual line

| ID | Task | Status |
| --- | --- | --- |
| T4.1 | Factory repository with the templates and the list of rooms, and the product catalog in the first room repository | pending |
| T4.2 | Templates for the seven artifacts, with fixed fields | pending |
| T4.3 | Artifact validator: complete fields and traceability | pending |
| T4.4 | Instructions for each station in a common format, with their permissions | pending |
| T4.5 | Input cleaning: personal data and secrets in a request | pending |
| T4.6 | Initial project memory for the pilot, on a protected path | pending |
| T4.7 | Admission requirements checked for the pilot | pending |
| T4.8 | A real request taken from station S1 to station S6 by hand | pending |
| T4.9 | "Ready task" template with its required fields, and its validation | pending |
| T4.10 | Cold read at the planning gate | pending |
| T4.11 | Validity check when a task is taken | pending |

## Decide stage

| ID | Task | Status |
| --- | --- | --- |
| SA2.1 | Instructions for the conversation, with its permissions: it reads the repositories and writes only artifacts, through commands | pending |
| SA2.2 | Command to create a request, with the template and input cleaning | pending |
| SA2.3 | Request that spans repositories: the specification and the plan live in the room and are split into tasks per repository | pending |
| SA2.4 | Command to record a decision, with the repositories it affects | pending |
| SA2.5 | Orders command, with a closed list: prioritize, pause, resume, hold and release | pending |
| SA2.6 | Generated inbox: decisions, items waiting on the person, and failures | pending |
| SA2.7 | Rule for who decides each question | pending |
| SA2.8 | The four notifications, defined by rule | pending |
| SA2.9 | Whatever a plan leaves out becomes a request with an owner | pending |
| SA2.10 | A real request that touches two repositories, taken from idea to approved plan from the conversation | pending |

## Move stage

| ID | Task | Status |
| --- | --- | --- |
| SA3.1 | Run contract: what a run receives and what it returns, a pull request or a blocking report | pending |
| SA3.2 | Coordinator in dry-run mode: shows what it would launch, without launching | pending |
| SA3.3 | Real launch, with work-in-progress limits and no duplicates | pending |
| SA3.4 | Pause and fail closed | pending |
| SA3.5 | Per-task limits: attempts and agent quota | pending |
| SA3.6 | A task is done only when its pull request is merged into the base | pending |
| SA3.7 | The coordinator cannot merge | pending |
| SA3.8 | Log of each launch: task, agent, base commit, result and duration | pending |
| SA3.9 | Independent security review before the pilot | pending |
| SA3.10 | One-week pilot with one repository, then one product, then the whole room | pending |
| SA3.11 | Run isolation on macOS: a user or container that sees only the task's repository, with no environment credentials | pending |
| SA3.12 | Automatic brake: nothing new is launched while the inbox holds decisions older than a day | pending |
| SA3.13 | Optional review by the agent's own tool before the pull request: used when it works, never required | pending |

## Interface stage

| ID | Task | Status |
| --- | --- | --- |
| SA4.1 | Read-only service that publishes the command output, with authenticated access | pending |
| SA4.2 | Inbox on a phone: see each entry and answer it | pending |
| SA4.3 | Board by product and by station | pending |
| SA4.4 | Proof that the interface decides nothing | pending |

## Later milestones

These are broken down into tasks when each one starts.

| Milestone | Delivers | Status |
| --- | --- | --- |
| 5. Autonomy | Independent reviewer in CI (checks C17 and C18), the full decider with its escalation package, one-at-a-time merge by the tool, merge without a person at trust steps E1 and E2, and a sampling audit | pending |
| 6. Gates for stations S1 to S3 | Checks for the intake, specification and planning gates, and a specification reviewer | pending |
| 7. Delivery and operation | Deployment with credentials kept away from the agent, smoke tests and rollback; error capture that creates requests; nightly run | pending |
| 8. Depth | Checks C16 and C19 to C24, two reviewers at risk level 3, and trust step E3 | pending |
| 9. Full path | From approved plan to production without a person | pending |
| 10. More languages, products and roles | C# adapter, a second product, a first third-party product in its own room, and the split of roles | pending |
