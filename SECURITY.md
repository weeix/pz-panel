# Security

## Report a problem

Use [Report a vulnerability](https://github.com/weeix/pz-panel/security/advisories/new). Only the maintainer can see it. Please do not open a public issue.

Fixes go into the latest release only. To hear about them, choose **Watch**, **Custom**, **Releases** and **Security alerts** on this repository.

## If a secret leaks

Replace the one that leaked:

| Secret | What someone can do with it | How to replace it |
| --- | --- | --- |
| `DISCORD_BOT_TOKEN` | Post as the bot, and change its commands | Discord Developer Portal, **Bot**, **Reset Token**. Save the new one in Cloudflare |
| `DISCORD_CLIENT_SECRET` | Make a sign-in for the panel as anyone, including the admin | Discord Developer Portal, **OAuth2**, **Reset Secret**. Save the new one in Cloudflare. This also signs everyone out |
| `OCI_KEY` | Start, stop and restart the VM | In Oracle Cloud, delete every API key of the `pz-panel` user, because the thief may have added one. Create a new key pair on `/setup`, put the new public key in the stack and apply it again. Save the new `OCI_KEY` and `OCI_ACCESS` in Cloudflare |
| `WATCH_TOKEN` | Report a false player count, which can shut the VM down if you turned that on | Save a new one in Cloudflare, then run the watcher's install command again |

`OCI_ACCESS` only says which user, key and VM to use. It is useless without `OCI_KEY`.
