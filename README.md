# pz-panel

[ภาษาไทย](README.th.md)

Start your Project Zomboid server from Discord or a web page. Once everyone has left, the panel can tell you or shut the VM down itself, so you don't pay for a server nobody is using.

<img src="docs/panel.png" alt="Left, a Discord room: the bot shuts the VM down after 30 empty minutes, Robin uses /pz start the next day, and five minutes later the server is ready. Right, the panel's web page on a phone: a table radio named Muldraugh Nights, its dial showing 3 of 8 players, with the address and port to join" width="880">

- `/pz status` and `/pz start` in Discord, and the same on a web page with Discord sign-in
- Messages in your room when the server is ready, when it has been empty for 30 minutes, when the game stops answering, and when the VM is off
- Several Discord servers can share one game server. You choose the room and the role for each
- Optional: shut the VM down after 30 empty minutes. This is off until you turn it on
- English and Thai

> [!WARNING]
> **This tool turns on a machine that can cost money.** Oracle bills a paid VM for every hour it is on, and everyone with the role you choose can start it. The panel does not limit spending. Set a budget alert in Oracle Cloud.

This is an unofficial fan project. It is not made, endorsed or supported by The Indie Stone, Discord, Cloudflare or Oracle.

## What you need

- A Project Zomboid server that already works on an **Oracle Cloud** VM with **Linux**, systemd and Python 3. The game must start by itself when the VM starts, because the panel only turns the VM on
- An Oracle Cloud account that may create users and policies
- A Cloudflare account. The free plan is enough, and you do not need a domain
- A Discord account, and a server where you may add bots

Other clouds and other games are not supported.

## Install

1. Press the button. Cloudflare copies this repository to your GitHub or GitLab account and deploys it.

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/weeix/pz-panel)

   If Cloudflare asks you to connect GitHub or GitLab first, press the button again afterwards. The right form lets you name a new repository; a list of your existing ones is the wrong page. Making the new repository private is fine.

2. Open the address of your new Worker, such as `https://pz-panel.your-name.workers.dev`. It shows a guide with four steps and tests each one for you.

Finish step 1 in one go. Until you sign in at the end of it, anyone who finds the address can see which steps are done, though never the values you saved.

<details>
<summary>Install from a terminal instead</summary>

```sh
git clone https://github.com/weeix/pz-panel && cd pz-panel
npm ci
npx wrangler deploy
```

Then open the address that Wrangler prints and follow the guide. You can save the values with `npx wrangler secret put NAME`.

</details>

### The values you save

All five are Cloudflare **secrets**. The guide shows where each one comes from.

| Name | What it is |
| --- | --- |
| `DISCORD_BOT_TOKEN` | Token of your Discord bot |
| `DISCORD_CLIENT_SECRET` | Client secret of the same Discord application |
| `OCI_KEY` | Private key of the panel's Oracle user |
| `OCI_ACCESS` | One line made by the Oracle stack: which user, key, region and VM |
| `WATCH_TOKEN` | Shared by the panel and the watcher on the VM |

The server's name, address, port and language are set on the panel's `/admin` page.

## Shutting down an empty server

On `/admin` you can choose **Shut down the VM** for a server that has been empty for 30 minutes. Test it by hand first:

1. Run `sudo shutdown -h now` on the VM.
2. Start it again with `/pz start`.
3. Join, and check that the world is as you left it.

The panel asks Oracle for a soft stop, which tells Linux to shut down. Oracle cuts the power if that takes longer than 15 minutes. If your game does not save when Linux stops it, players lose progress.

When the game does not answer, the panel treats the player count as unknown, not as zero, and never shuts the VM down because of it.

## How it works

- **Worker** (`src/`): the web page, the Discord commands and the calls to Oracle.
- **Watcher** (`public/watcher/`): a small script on the VM. Every minute it asks the game how many people are playing and tells the Worker. It opens no ports.
- **Oracle stack** (`terraform/`): creates a user that can see, start, stop and restart one VM, and nothing else.

### Security

- Tokens and keys are only in Cloudflare secrets. The Worker's own storage holds settings and the latest player count.
- The key pair is made in your browser. The private half goes only where you paste it.
- The admin is the owner of the Discord application. For an application owned by a team, it is the team's owner.
- Someone who loses the role or leaves the Discord server can no longer start the VM. On the web page they can still see the status until their sign-in ends, at most 24 hours later. Choosing another role for that Discord server ends it at once.
- Anyone can find the bot's invite link and add it to their own Discord server, but it does nothing there until you set that server up on `/admin`. If only you add the bot, you can prevent this in the Discord Developer Portal: set **Install Link** to **None** on the **Installation** page, then turn off **Public Bot** on the **Bot** page.

## Change the address

To use your own domain, add it to the Worker in Cloudflare under **Settings**, **Domains & Routes**, and turn on **Always Use HTTPS** for the domain under **SSL/TLS**, **Edge Certificates**. That setting covers every subdomain, so first check that nothing else on the domain still needs `http://`. Then open `/setup` at the new address, add the new redirect from step 1, sign in, and press **Connect /pz to this panel**. Run the command from step 3 again.

## Update

Copy the files of the new version into your copy of the repository and push. Your secrets and settings stay. If the watcher changed, run the command from step 3 again and press Enter when it asks for the token.

## Uninstall

1. On the VM:

   ```sh
   sudo systemctl disable --now pz-watch.timer
   sudo rm /etc/systemd/system/pz-watch.{service,timer} /usr/local/lib/pz-watch.py /etc/pz-watch.env
   sudo systemctl daemon-reload
   ```

2. In Oracle Cloud, open **Resource Manager**, **Stacks**, your stack. Run **Destroy**, wait until it succeeds, then delete the stack. This removes the user, its key, the group and the policy. Your VM is not touched.
3. In Cloudflare, delete the Worker. Its secrets and settings go with it.
4. In the Discord Developer Portal, delete the application.
5. Delete your copy of the repository.

## Development

```sh
npm ci
npm test
```

The tests run the real Worker locally with fake Discord and Oracle services, and the real watcher against a fake game server. You need Node.js 22 and Python 3.

## License

[MIT](LICENSE)
