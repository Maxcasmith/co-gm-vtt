# Co-GM VTT

A virtual tabletop for D&D (2024 rules) with an AI Dungeon Master. It builds the world, narrates, voices the NPCs, runs
combat and keeps track of the story. You can also run the game yourself and switch on only the AI help you want.

You play in a browser. One person hosts the game on their computer, and everyone else opens a link.

> **Alpha.** Expect rough edges. This guide is for running it from source on your own computer.

- [Set it up](#set-it-up)
- [Connect the AI](#connect-the-ai)
- [Play your first game](#play-your-first-game)
- [Play with friends](#play-with-friends)
- [Troubleshooting](#troubleshooting)
- [Find your way around the code](#find-your-way-around-the-code)

## Set it up

You need:

- [Node.js](https://nodejs.org) 22 or newer
- [pnpm](https://pnpm.io/installation) 10
- MySQL 8, or [Docker](https://www.docker.com) to run it in
- An API key from an AI provider, or a local model server (see [Connect the AI](#connect-the-ai))

### 1. Get the code

```sh
git clone https://github.com/Maxcasmith/co-gm-vtt.git
cd co-gm-vtt
pnpm install
```

pnpm skips the setup step of one package, `bcrypt`, and the server can't start without it. Run it by hand:

```sh
npm --prefix node_modules/.pnpm/bcrypt@5.1.1/node_modules/bcrypt run install
```

### 2. Start a database

MySQL holds accounts and licenses. Your games are saved as files in `packages/api/storage/`, not in the database.

With Docker:

```sh
docker run -d --name co-gm-mysql -e MYSQL_ROOT_PASSWORD=change-me -e MYSQL_DATABASE=co_gm_vtt -p 3306:3306 mysql:8.4
```

If you already have MySQL, create an empty database called `co_gm_vtt` instead.

### 3. Add your settings

Create a file at `packages/api/.env`:

```ini
# Any long random text
JWT_SECRET=replace-this-with-a-long-random-string
# Must be exactly 32 characters
TOKEN_ENCRYPTION_KEY=replace-with-exactly-32-letters!

MYSQL_HOST=localhost
MYSQL_PORT=3306
MYSQL_USER=root
MYSQL_PASSWORD=change-me
MYSQL_DATABASE=co_gm_vtt
```

`packages/api/env-example` lists every setting, but don't copy it as it is: it sets `DEPLOY_TARGET=saas`, which turns on
the hosted version, with web logins and paid credits. Leave `DEPLOY_TARGET` out to host your own games.

### 4. Create the tables and unlock the app

```sh
pnpm --filter shared build
pnpm migrate
pnpm seed
```

The app asks for a license when it opens. `pnpm seed` adds a demo one for local use, already marked as redeemed, so typing
it into the unlock screen won't work. Create `packages/api/storage/license.json` with this in it instead:

```json
{ "code": "DEMO-LICENSE-0002" }
```

### 5. Start it

Run these in two terminals:

```sh
pnpm api       # the game server, on port 3001
```

```sh
pnpm client    # the game itself, on port 5173
```

Wait for `api listening on :3001`, then open **http://localhost:5173**. You should see the Campaigns page.

Next time, start the database (`docker start co-gm-mysql`) and run the two commands in this step.

## Connect the AI

1. On the Campaigns page, choose **Admin**. The password is the one for the demo license's account: `password123`.
2. Open **AI Workflows**, then **API Keys**. Paste in your key and save.
3. Check which model each workflow uses, then press **Test Connections**.
4. Press **Save**.

A workflow is a list of AI models and the jobs they do. There are two to start with:

| Workflow | What it does | Starts with |
|---|---|---|
| Story & DM | Narration, quests, recaps | Claude (needs an Anthropic key) |
| Combat & World | World building, encounters, dungeons | OpenAI (needs an OpenAI key) |

**Only have one key?** Change the model in the other workflow to one from your provider. OpenAI, Anthropic, DeepSeek, Kimi
and Qwen all work, and so does any OpenAI-compatible server, including one on your own computer.

Two extras are off until you add a workflow for them:

- **Image:** dungeon tiles, creature portraits and cover art. Without it, games work but look plain.
- **Audio:** the DM's voice. **Browser Speech** is free.

You pay your AI provider for what your games use, so it's worth setting a spending limit with them.

## Play your first game

### 1. Create a game

Choose **+ Create New Game**, then how you'll run it:

- **Full AI:** the Virtual DM builds the world and runs every session. Pick one of:
  - **New Campaign**, a whole world that grows from session to session.
  - **New Dungeon Crawl**, one self-contained dungeon. The best choice for a first try.
- **Co-GM:** you run the table, starting from an empty world.

For a Full AI game, add a few tags that describe what you want, such as `gothic horror` or `four kingdoms at war`. Press
Enter after each one. Then name the game, and set a game password if you want one.

The game is built in the background. The dot beside its name shows how far it's got:

| Dot | Meaning |
|---|---|
| Red | Still being built. You can make characters, but not join yet. |
| Yellow | Ready to play while the rest of the world is finished. |
| Green | Finished. |

### 2. Make a character

In the game's lobby, choose **Create a character** and work through the steps. Not sure what to play? Describe your
character on the **Profile** step, press **Suggest a Build**, pick one, and the app fills in the rest.

**Save the join password you choose.** You need it to play that character, and it can't be recovered.

### 3. Start the session

1. Press **Join** in the lobby.
2. Tap `Space` twice to open the menu.
3. Choose **Start Session**. Only the host sees this, and only on the computer running the game.

### 4. Play

Open the adventure log (`Space`, then `J`) and type what your character says or does:

> I hold my torch up to the carvings. Can I make out what they say?

The DM answers, asks for dice rolls when they're needed, and starts a fight when one breaks out. In combat, take your turn
from the bar on screen: move, attack, cast a spell, then end your turn.

Quickly press `Space`, then a letter:

| Keys | Opens |
|---|---|
| `Space` `Space` | Menu |
| `Space` `J` | Adventure log |
| `Space` `S` | Character sheet |
| `Space` `Q` | Quest log |
| `Space` `N` | Party notes |
| `Space` `M` | World map (campaigns only) |
| `Space` `I` | Every shortcut, plus a searchable rules guide |
| `Esc` | Closes whatever is open |

### 5. Finish up

Open the menu and choose **End Session**. This saves the session's notes, so the DM can recap them next time. Don't just
close the tab.

### Running the game yourself (Co-GM)

In the lobby, pick **Game Master** as your character and use the admin password. From there you build the world, run fights
and talk to the table. Every AI section starts switched off, and you can change them during play. **Tag VDM In** hands the
game to the AI until you tag it back out. [docs/CO-GM.md](docs/CO-GM.md) has the details.

## Play with friends

Everyone on the same home network can join:

1. Find your computer's local IP address (`ipconfig` on Windows, `ifconfig` or `ip addr` on Mac and Linux).
2. Send your friends `http://YOUR-IP:5173`. If you use the lobby's **Copy Link**, swap `localhost` for your IP address.
3. If your firewall asks, allow ports **5173** and **3001** on private networks.
4. Each friend makes their own character and joins with its password.

As host, keep using `localhost` yourself, or you won't be able to start and end sessions.

> **Only do this on a network you trust, and don't open these ports to the internet.** Anyone who can reach port 3001 can
> read your saved AI keys, the demo admin password is public, and traffic isn't encrypted.

## Troubleshooting

| Problem | Fix |
|---|---|
| `Cannot find module ... bcrypt_lib.node` | Run the `bcrypt` command from [step 1](#1-get-the-code). |
| The server stops with an error about `TOKEN_ENCRYPTION_KEY` | It must be exactly 32 characters. |
| "Enter Your License" appears | Check that MySQL is running and `license.json` exists ([step 4](#4-create-the-tables-and-unlock-the-app)). The app deletes that file if the code isn't in the database, so run `pnpm seed` and create it again. |
| "Incorrect password" in Admin | The server's terminal gives the real reason, on a line starting `[admin] login refused`. |
| Port 3306 is already in use | Another MySQL is running. Use it, or start Docker with `-p 3307:3306` and set `MYSQL_PORT=3307`. |
| The game list is empty, or nothing loads | Check that `pnpm api` is still running. |
| "Generation stopped" in the lobby | Usually a missing key or no credit with your provider. Fix that, then press **Retry from where it stopped**. |
| Dungeons and creatures have no art | Add an Image workflow ([Connect the AI](#connect-the-ai)). |
| There's no **Start Session** in the menu | Open the game at `localhost` on the computer that's running it. |

**Back up your games** by copying `packages/api/storage/`. It also holds your AI keys (`config.json`), so don't share it.

## Find your way around the code

| Folder | What it is |
|---|---|
| `packages/api` | Game server: rules, AI, saves and live play |
| `packages/client` | The game and admin pages (React) |
| `packages/shared` | Types and rules used by both |
| `packages/web` | The hosted version's website and accounts |
| `packages/payments` | The hosted version's payments |
| `packages/discord-bot` | Optional bot that writes down your Discord call for the game ([setup](packages/discord-bot/README.md)) |
| `db` | Database tables and starter data |
| `docs` | How the systems work. Start with the [glossary](docs/GLOSSARY.md). |

You only need `api`, `client` and `shared` to play. `pnpm dev` starts everything, including the website and payments.

To work on the app without paying for AI calls, set `LLM_STUB=1` in `packages/api/.env`. No model is contacted, so the DM's
replies are placeholders.
