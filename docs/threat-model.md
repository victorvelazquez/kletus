# Threat model

Kletus treats the agent as untrusted: the rules are enforced in a place the
agent cannot change. This file lists the threats that follow from that, what
stops each one, and which tasks build the protection. It is a checklist, not
a description of what works today: most of it is not built yet.

The two tables were taken from the project plan on 18 December 2026. The
task identifiers are the ones the plan uses.

## Threats

A task that closes a row updates its status in its own pull request.

Status is one of `pending` (none of the tasks is done), `partial` (some
are) and `done` (all are).

| Threat                                                      | What stops it                                                                                                     | Tasks                | Status  |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------- | ------- |
| The agent loosens the rules to pass                         | The gate judges with the configuration of the base branch, and every change to those paths is risk level 3        | T2.1, T2.4           | pending |
| The agent weakens tests or disables rules                   | Checks C07 and C08                                                                                                | T1.10, T1.11         | done    |
| A secret reaches the repository                             | Scanning on the developer machine and in CI                                                                       | T1.8, T0.5           | done    |
| A made-up or malicious dependency                           | Check C10                                                                                                         | T1.13                | pending |
| Code in the pull request steals CI credentials              | The job that runs code from the pull request has no credentials                                                   | T2.6                 | pending |
| A check does not run and nobody notices                     | Fail closed: what did not run does not pass                                                                       | T2.2, SA3.4          | pending |
| The agent merges its own work                               | The coordinator does not have the call; the tool or a person merges                                               | SA3.7                | pending |
| The agent pushes straight to the base branch                | In enforce mode, GitHub rejects it. In safeguard mode, the audit detects it                                       | T2.11, T2.12, T0.9   | pending |
| A run reads other repositories or secrets on the machine    | Isolation per run                                                                                                 | SA3.11               | pending |
| Malicious text in a request or in the code steers the agent | Input cleaning, minimum permissions per station, and the gate judges the result no matter what the agent was told | T4.5, T4.4           | pending |
| The agent reports as done something that is not             | "Delivered" requires the change to be merged, and the evidence comes from CI                                      | SA1.5, SA3.6, T2.13  | pending |
| Uncontrolled spending or work                               | Caps, attempts per task, pause and automatic stop                                                                 | SA3.3, SA3.5, SA3.12 | pending |

## Open gaps

| Open gap                                                 | What is missing              | Until then                                                                                                                                                                      |
| -------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Private repositories on a plan without branch protection | Moving to a plan that has it | Those repositories work in safeguard mode, with a ceiling at trust step E1. The first safeguard, the agent without write access, is available if an administrator enables forks |
| Isolation of runs                                        | Building and testing SA3.11  | No run is started automatically                                                                                                                                                 |

The two modes and the four safeguards are described in
[modes.md](modes.md).
