# Workspaces and people

EA Meet is invite-only. The **owner** (the first account) creates workspaces. Each workspace has
its own name, picture, people, admins, channels, groups, direct messages and meetings. People
see only the workspaces they're added to, and only the people who share one with them.

A new server starts with one workspace called **Elite Advisors**. Rename it in
*Settings → Workspace*.

## The first account

- **A fresh start:** made on the server with `create-owner`
  ([SERVER-SETUP.md](SERVER-SETUP.md), step 10). It is the owner and the admin of the
  first workspace.
- **Moving from the old system:** the owner and everyone else come over with the data
  ([MOVING-FROM-SUPABASE.md](MOVING-FROM-SUPABASE.md)).

## Adding people

*Settings → Workspace → Add people*. Someone new gets an invite email and chooses their
own name and password. Someone who already has an account is simply added. There is no
public sign-up page. More about the emails: [SIGN-IN.md](SIGN-IN.md).

## Who can do what

| | Owner | Workspace admin | Member |
|---|---|---|---|
| Create workspaces | Yes | No | No |
| Rename / set the picture | In workspaces they admin | Yes | No |
| Add or remove people, change roles | In workspaces they admin | Yes | No |
| Create channels | In workspaces they admin | Yes | No |
| Create groups, DMs, meetings | Yes | Yes | Yes |
| Change own password and profile | Yes | Yes | Yes |

These rules are enforced by the database itself (`server/db/migrations/`), not only by
the app's buttons: every request runs as the signed-in person, and the database refuses
what that person may not see or change.
