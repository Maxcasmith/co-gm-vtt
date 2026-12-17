# Discord bot

Records a game's Discord call, writing down each player's words as their hero (and the GM's as the Game Master), and
hands the transcript to the game at session end, where session triage turns it into notes. It runs on your own
machine; speech to text is whisper.cpp, also on your machine. How it fits the game: `docs/CO-GM.md` "Discord bot".

## 1. Make the Discord app

1. In the Discord Developer Portal, create a New Application. Copy its **Application ID** into `DISCORD_APP_ID`.
2. Under **Bot**, reset and copy the token into `DISCORD_TOKEN`. Keep it secret: anyone with it can run your bot.
3. Under **OAuth2 › URL Generator**, tick the scopes `bot` and `applications.commands`, and the bot permissions
   **View Channels**, **Send Messages**, **Connect** and **Speak**. Open the URL it makes and add the bot to your server.

## 2. Speech to text

Download a whisper.cpp release for your system and a model file (`ggml-base.en.bin` is a good start; `small.en` reads
better and is slower). Set `WHISPER_CLI` to the path of its `whisper-cli` program and `WHISPER_MODEL` to the model
file's path.

## 3. Link the game

In the game, open **Discord Bot** (the game menu, or in a co-GM game the Chronicle window, in Context) and press **Make Bot Key**. Copy the
game id into `GAME_ID` and the key into `BOT_KEY`. Set `API_URL` to the game's API (`http://localhost:3001` when the
game runs on this machine).

Copy `.env.example` to `.env` and fill it in, then:

```
pnpm install
pnpm --filter discord-bot register
pnpm --filter discord-bot start
```

`register` is needed once, to add the `/setup` command.

## 4. Set up who is who

In your Discord server, run `/setup` (people with Manage Server can). Pick the voice channel the bot joins, then each
person on the call and who they play. Only people set up here are recorded.

## Playing

Start the session in the game as usual. The bot joins the voice channel, says it's recording and for whom, and sends
what each person says to the game every 10 minutes (only when something new was said). End the session in the game:
the bot leaves, sends the last of it, then END OF SCRIPT. While that's on its way, each line is also kept in
`recordings/<game>/<session>.jsonl` on this machine; the file is removed once the game has END, and kept if it doesn't.

What the game does next (aggregating the transcript, triage, removing the files) is the game's: `docs/CO-GM.md`
"Discord bot". With the API in development, those steps run only by hand: `pnpm --filter api voice list <game>`.
