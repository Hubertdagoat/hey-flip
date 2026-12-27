<p align="center"><img src="assets/demo.webp" alt="Hey Flip demo" width="420"></p>

<p align="center"><img src="assets/flip.png" alt="Flip" width="180"></p>

# Hey Flip

**The automated, screen-aware Windows AI desktop sidekick built for real answers, not just timers and weather.**

Most voice assistants stop at "what's the weather" and "set a timer." **Hey Flip goes further.** Say *"Hey Flip"* and ask about what's actually on your screen. Flip sees it, thinks it through with **Claude** or **Grok API** after you turn one on under **API Selection**, searches the **live web** and **X (Twitter)** when the question needs it, and speaks the answer back to you, hands-free. It's a small spider that sits on top of your desktop, listens for its name, and does the legwork for you.

- 🕷️ **Screen-aware.** Flip screenshots the monitor you name (or the one your mouse is on) and answers about what's there: an error message, a chart, a tweet, a settings page.
- 🔎 **Real research, live sources.** When a question needs current information, Flip searches the web, and with a Grok / xAI key it can search live posts on X too. It names its source in a few spoken words.
- 🎙️ **Fully hands-free.** Wake it with **"Hey Flip"**, talk, and it answers out loud. Say **"Stop"** or **"Done"** to cut the voice off.
- ⚡ **One wake phrase.** Say **Hey Flip** and ask. Flip picks a quick answer or a deeper search on its own.
- 🔊 **Natural voices.** Grok / xAI voice when available, optional ElevenLabs voices, and a free local Kokoro voice that runs on your PC.
- 🖥️ **Multi-monitor ready.** Target any screen by name, or block monitors Flip shouldn't see.

> **Platform:** Windows 10/11, 64-bit (x64). Built with Electron.

---

## API Keys

You add your keys in Flip's startup window (the orange paperclip button next to each field opens that provider's official key page). They're **saved locally on your PC**. If you run from source, you can also put them in a `.env` file (copy `.env.example`).

| Key | Status | Where to get it | What it does |
| --- | --- | --- | --- |
| **Grok / xAI API key** (`XAI_API_KEY`) | **Required for Grok API and Flip's voice** | [console.x.ai](https://console.x.ai/) | Used for **voice and Grok chat**. Turn on **Grok API** under API Selection to answer with Grok. The same key also unlocks **X search** on Claude and **Flip's best voice**. |
| **Claude API key** (`ANTHROPIC_API_KEY`) | **Required for Claude** | [console.anthropic.com/settings/keys](https://console.anthropic.com/settings/keys) | Used when you turn on **Claude** under API Selection. Claude reads your question and screenshot, decides when to search, and writes the answer. |
| **ElevenLabs API key** (`ELEVENLABS_API_KEY`) | **Optional** | [elevenlabs.io/app/settings/api-keys](https://elevenlabs.io/app/settings/api-keys) | Optional ElevenLabs voices. |
| **Discord Webhook** | **Optional** | Your Discord channel → Edit Channel → Integrations → Webhooks | Posts each finished question and answer to your Discord channel. |

**Grok / xAI API key: Required for voice, and for Grok answers.** This is an **xAI API key**. Both API Selection toggles start off. Turn on **Grok API** and pick a model (`grok-4.3` is the default and uses reasoning effort `none`). The xAI key is still needed for voice when Claude is answering. API usage is billed by xAI.

**Claude API key: Required only when Claude is on.** This is an **Anthropic Console API key** from the Anthropic Console, **not** a Claude.ai subscription login. API usage is billed by Anthropic.

**ElevenLabs API key: Optional.** Adds ElevenLabs voices. Without a Grok key, ElevenLabs is used if it's set; otherwise Flip speaks with Kokoro.

> Never commit your `.env` file or share your keys. `.env` and `settings.json` are in `.gitignore`.

---

## Quick Start

### Requirements

- Windows 10/11, 64-bit (x64)
- [Node.js](https://nodejs.org/) 20 or newer
- A microphone
- A Grok / xAI API key for voice (see [API Keys](#api-keys)), plus a Claude key if you turn Claude on

### Run from source

```powershell
git clone https://github.com/Hubertdagoat/hey-flip.git
cd hey-flip
npm install
npm start
```

The first `npm install` downloads Electron, which is large and can take a few minutes. On first launch, Flip's startup window opens: paste your keys, pick your microphone and audio output, then click **Start**. The first launch also downloads the speech and hearing models once.

### Build the Windows installer

```powershell
npm run build:win
```

This creates the NSIS installer `Flip-Setup-<version>.exe` in `dist/`. The installer doesn't contain any `settings.json` or `.env`, so each person adds their own keys on first launch.

### Tests

```powershell
npm test
```

---

## Voice Commands

These match **View Voice Commands** in Flip's startup window.

| Say… | What it does |
| --- | --- |
| **Hey Flip** | Wake Flip and ask a question. Flip picks a quick answer or a deeper search on its own. |
| **Never mind** | Cancel the question before it is sent. |
| **Stop** or **Done** | Stop the voice that is speaking. |

**X Search** *(needs the Grok / xAI key)*: Say "search on X", "check X", "on X", or mention Twitter or tweets. Leave the tweet on screen, or name the @handle, and ask who the account is and what's happening around the post. Flip names a notable account and, if you ask for context on a reply or quote-tweet, looks up the original post. For the best live results, name the topic, person, or @handle, or ask what people on X are saying right now. Flip checks posts from about the last 12 hours.

**Monitor Targeting:** Keep your mouse on the monitor you're asking about, or name the monitor in your question (for example, "on monitor 1" or "on monitor 2"). You can also say "all monitors".

---

## The Startup Window

- **API keys:** Claude (required), ElevenLabs (optional), Grok / xAI (optional, recommended), Discord Webhook (optional, with a **Test** button).
- **Microphone** and **Audio Output** pickers in the header.
- **Preferences:** Start with Windows, Voice Speed.
- **View Voice Commands** and **View Monitor Choices** (with **Identify Screens** to flash each monitor's number).
- **Controls:** Minimize / Unminimize, Close, Start.

Flip lives in the system tray too, with Pause/Resume, Start with Windows, Listen for Hey Flip, Voice, Bring Flip here, Settings, and Quit.

## Privacy

Screenshots, mic audio, question history, and logs are stored on your PC under `%LOCALAPPDATA%\Flip`. When you ask a question, that question and the screenshot taken at that moment are sent to Claude (and searches go to the web / X search provider). Flip's background captures are not sent to Claude.

## For developers

`AGENTS.md` maps each feature to its files.
