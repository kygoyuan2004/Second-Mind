<h1 align="center"><img src="site/favicon.svg" width="28" height="28" alt=""> Second Mind</h1>

<p align="center"><strong>Ask your notes. Check the source.</strong><br><sub>Self-hosted AI for Obsidian · Claude Agent SDK</sub></p>

<p align="center">
  <a href="https://kygoyuan2004.github.io/Second-Mind/en/">Site</a>
  · <a href="https://kygoyuan2004.github.io/Second-Mind/en/try/">Try it</a>
  · <a href="https://kygoyuan2004.github.io/Second-Mind/assets/videos/full-tour.mp4">Tour 2:48</a>
  · <a href="https://kygoyuan2004.github.io/Second-Mind/en/download/">Download</a>
  · <a href="README.md">中文</a>
</p>

<p align="center">
  <a href="https://kygoyuan2004.github.io/Second-Mind/en/#demos">
    <picture>
      <source media="(max-width: 600px)" srcset="docs/assets/videos/review-en.jpg">
      <img src="docs/assets/preview/second-mind-source.png" width="900" alt="Check a Qwen4-Max answer about the 1 ms deadline against the cited lines">
    </picture>
  </a>
</p>

**“My P99 latency is 1.451 ms. Does that mean only 1% of requests miss a 1 ms deadline?”**

No. Qwen4-Max searched 50 technical note excerpts and cited the note on percentiles. The second citation opens line 15. The 99th percentile tells us that 99% of requests took at most **1.451 ms**. To measure misses at **1 ms**, count the requests that took longer.

The next question uses a sample of 1,000 requests. If 37 took longer than 1 ms, the miss rate was **37 ÷ 1,000 = 3.7%**.

[Check the citations and change the numbers](https://kygoyuan2004.github.io/Second-Mind/en/#demos) · [Read both answers and their sources](docs/assets/videos/answers-en.md) · [Watch the 45-second demo](https://kygoyuan2004.github.io/Second-Mind/assets/videos/review-en.mp4)

## Quick start

This repository uses the **Claude Agent SDK** with **Anthropic Messages**. For a local OpenAI-compatible model or a native macOS installer, see the [Pi Agent comparison](https://github.com/kygoyuan2004/Second_Mind_PIAGENT_OPTIMIZE/blob/main/README.en.md#comparison).

| Goal | Where to start |
| --- | --- |
| Try it in a browser | [Replay a recorded Q&A](https://kygoyuan2004.github.io/Second-Mind/en/try/) with [three sample notes (ZIP)](https://kygoyuan2004.github.io/Second-Mind/assets/second-mind-demo-en.zip). Click a citation, view the next turn and export the result. No account or API key required. |
| Install a desktop release | [v0.5.1](https://github.com/kygoyuan2004/Second-Mind/releases/tag/v0.5.1) for Windows x64 and Linux x64 (AppImage and deb). |
| Open the new workspace | Choose a local Vault. The sidebar switches between Q&A, diary and video notes. Pick a template above the input or pair another device from the top bar. |
| Host a web workspace | [Use Docker](#docker-web) with the default host port `8787`. |

### Run the latest source

Install Git and Node.js (`^22.22.0 || >=24.8.0`). Run these commands in a new directory.

```sh
git clone https://github.com/kygoyuan2004/Second-Mind.git
cd Second-Mind
npm ci
npm run demo:review
```

Use the URL and temporary credentials printed in the terminal. The demo replays two turns about slow responses to long prompts, using three sample notes. It makes no model calls. Press `Ctrl+C` to remove the temporary Vault. [Walkthrough](docs/review-workflow.md#english)

**To ask your own questions**, run the web app below or start the desktop app. Add a compatible model in **Settings** (配置管理), test the connection and save. Keyword search is available before you connect a model. [Model setup](docs/configuration.md)

<a name="ask-your-first-question-from-source"></a>

<details>
<summary>Start a local web server with the public RAG notes</summary>

After cloning and running `npm ci` as shown above, use a fresh checkout with no existing `.env` or `vault`.

**1. Prepare the demo Vault.** On Linux, macOS or Git Bash, copy the three public notes into the private `vault` directory.

```sh
cp .env.example .env
mkdir -p vault/.obsidian
cp -R examples/demo-vault/. vault/
```

<details>
<summary>Windows PowerShell commands</summary>

```powershell
Copy-Item .env.example .env
New-Item -ItemType Directory -Force vault/.obsidian | Out-Null
Copy-Item examples/demo-vault/* vault/ -Recurse
```

</details>

**2. Set up login and start the server.** Edit `.env` and set `ADMIN_PASSWORD` (at least 12 characters) and `SESSION_SECRET` (at least 32 characters). The first command below generates a random session secret. The default account is `admin`. Open `http://127.0.0.1:8787` or set a different `PORT` in `.env`.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
npm start
```

**3. Ask and verify.** Sign in, open model settings (配置管理), add a compatible model, test the connection and save. In Knowledge Q&A (知识问答), ask **“According to my RAG note, when should I use keyword search and when should I use vector search?”** Open the citation and compare it with the *Hybrid retrieval* section in `Learning/RAG.md`. Keyword retrieval works immediately. You can enable semantic indexing separately. [Model and index settings](docs/configuration.md)

</details>

**Desktop development** · On a system set up for Electron, run `npm run desktop:dev` after `npm ci`. Choose the sample Vault or open your own. Linux requires a functioning Chromium sandbox. If your system blocks Electron, use the local web app or Docker. [Desktop guide](desktop/README.md)

<a name="docker-web"></a>

### Self-host with Docker

Install Git and start Docker Engine with Compose v2 on Linux, or Docker Desktop with Linux containers on macOS or Windows. From the cloned repository, run the installer for your platform.

```sh
# Linux / macOS
./install.sh
```

```powershell
# Windows PowerShell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Choose a Vault, port (default `8787`) and administrator password. The desktop app can also connect to an existing HTTPS workspace. Linux uses the system keyring for saved desktop credentials. [Linux](docs/quickstart-linux.md) · [macOS](docs/quickstart-macos.md) · [Windows](docs/quickstart-windows.md) · [Deployment and backups](docs/deployment.md)

## Features

| Watch | How it works |
| --- | --- |
| Check an answer<br>[45 sec](https://kygoyuan2004.github.io/Second-Mind/assets/videos/review-en.mp4) | Search by keyword, meaning or both. Open the highlighted passage, read the surrounding lines and save the exchange with its sources. |
| Build your own review<br>[36 sec](https://kygoyuan2004.github.io/Second-Mind/assets/videos/demo-citation.mp4) | Collect a passage, mark it as a key idea, completed, in progress, planned or unsorted. Add your interpretation and next step. Export the cards before leaving. |
| Review a week with AI<br>[27 sec](https://kygoyuan2004.github.io/Second-Mind/assets/videos/demo-review.mp4) | Choose a date range. Check which notes the model read and which tasks are still plans. |
| Plan tomorrow<br>[31 sec](https://kygoyuan2004.github.io/Second-Mind/assets/videos/demo-draft-schedule.mp4) | Select the items you want to schedule and confirm the draft. |
| Write twice in one day<br>[44 sec](https://kygoyuan2004.github.io/Second-Mind/assets/videos/demo-writing.mp4) | Capture a reading note, then add an evening reflection below your morning entry. Open the saved Markdown to check both. |
| Study a video<br>[38 sec](https://kygoyuan2004.github.io/Second-Mind/assets/videos/demo-video-notes.mp4) | Check a formula against a timestamped frame before saving a Markdown draft. Frame analysis requires an image-capable model. |

[Nine chapters with English captions](https://kygoyuan2004.github.io/Second-Mind/en/#hero) · [20-second preview](https://kygoyuan2004.github.io/Second-Mind/assets/videos/quick-look.mp4) · [Learning reviews](docs/learning-review.md)

## Choose a template and keep writing

[Try the template editor](https://kygoyuan2004.github.io/Second-Mind/templates/). Start with one of six extra examples in Chinese, rename or reorder sections in your own language, and download the `.md` file. Open it in the template picker. Edits stay in the browser, so download your template before closing the page.

The desktop workspace has six built-in templates each for **Notes** (随心记) and **Diary** (日记). Open **Templates** (模板) at the top of the Q&A workspace or above the input in either writing mode. It remembers your choice for each mode and Vault. Choose **自己写** to start from a blank outline or edit your text without a model or **AI 整理** to request a draft.

- **Personal templates** — Pick a local `.md` file for this page, or keep templates in `daily_doc/随心草稿/模板/` and `daily_doc/日记/模板/`. Existing `模板 1.md` files still work.
- **Multiple entries per day** — If the date already has a diary, edit only the addition. Expand the read-only original and confirm the append. If another device saved first, reload the original, keep your edits and confirm again.

## Find words inside a screenshot

[Try searching two sample slides](https://kygoyuan2004.github.io/Second-Mind/en/#image-search) · [Watch a 24-second desktop recording](https://kygoyuan2004.github.io/Second-Mind/assets/videos/slide-search.mp4)

If you remember just a few words, type them in **搜原文** and select **按线索找图**. With no model connected, type the question in the main input first and select **搜原文** in the lower right. Check up to six images against the originals on the host. Paired search also shows matching text and line numbers. The agent can try related words and reopen a note to verify a passage.

Search for the slide title in **搜原文** and open the image hit to check the original, note and line. The host indexes text in local Markdown and Obsidian embeds with an offline OCR worker. The first scan takes time. Expand **图片文字** for progress. The assistant can cite matching excerpts. If you remember the note but not the words in a slide, ask it to compare adjacent images in that note. Local suggestions appear separately from citations. To analyze a diagram, open the image on the desktop, choose **加入提问** and send the attachment to an image-capable model. External AI providers may receive these excerpts when you ask a question. Check technical symbols, diagrams and handwriting against the image. [Coverage, cache and privacy](docs/image-search.md)

If several slides show similar numbers, ask the agent to list the subject, conditions, value and source for each. Open the cited slides and compare the units. A model can find both images and still mix up their values.

## Keep writing on your phone

1. **On the host**, choose a Vault, open **Connect device** (连接设备), select the network and generate an invitation. Keep the app running.
2. **On the same trusted network**, scan the QR code or open the displayed address in a browser and enter the six-digit pairing code.
3. **On the host**, check that the numbers match before approving. Search is read-only by default. Grant **Writing & media** (我的设备 · 写作与媒体) only to a trusted device. It can select templates, dictate or upload a recording, and preview and save diary entries, plans and notes directly to the shared Vault. On a LAN page without browser microphone access, choose a recording instead.
4. **Allow AI** (允许使用 AI) lets the device choose an approved model and reasoning effort without entering an API key. With both grants, host media tools and an image-capable model, the device can upload a video or paste a supported public video link and review frames before saving.

An unused invitation expires after five minutes. Once approved, the connection has no session timer, idle timeout or question quota. Either side can disconnect. One guest can connect at a time. Model calls use the host’s account.

[Writing, media and pairing demos](https://kygoyuan2004.github.io/Second-Mind/en/#devices) · [Pairing and permissions in Chinese](docs/device-link.md)

<a name="actual-application-screenshots"></a>

## Screenshots

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/assets/preview/second-mind-execution.png"><img src="docs/assets/preview/second-mind-execution.png" width="420" alt="Inspect the search and reading log"></a><br>
      Inspect the search and reading log
    </td>
    <td width="50%" valign="top">
      <a href="docs/assets/preview/second-mind-plan.png"><img src="docs/assets/preview/second-mind-plan.png" width="420" alt="Choose two items for tomorrow"></a><br>
      Choose two items for tomorrow
    </td>
  </tr>
</table>

<details>
<summary>See more screenshots</summary>

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/assets/preview/second-mind-provider-config.png"><img src="docs/assets/preview/second-mind-provider-config.png" width="420" alt="Test the model connection"></a><br>
      Test the model connection
    </td>
    <td width="50%" valign="top">
      <a href="docs/assets/preview/second-mind-diary.png"><img src="docs/assets/preview/second-mind-diary.png" width="420" alt="Review the morning entry before appending"></a><br>
      Review the morning entry before appending
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="docs/assets/preview/second-mind-schedule.png"><img src="docs/assets/preview/second-mind-schedule.png" width="420" alt="Adjust the schedule"></a><br>
      Adjust the schedule
    </td>
    <td width="50%" valign="top">
      <a href="docs/assets/preview/second-mind-qa.png"><img src="docs/assets/preview/second-mind-qa.png" width="420" alt="Inspect answer citations"></a><br>
      Inspect answer citations
    </td>
  </tr>
</table>

<p align="center"><a href="docs/assets/preview/second-mind-mobile.png"><img src="docs/assets/preview/second-mind-mobile.png" width="295" alt="Mobile layout"></a></p>

</details>

## Architecture and boundaries

- **Vaults.** One trusted administrator can register multiple Vaults. Each has its own indexes, conversations and drafts. Search and Q&A read the selected Vault. The app waits for confirmation before writing a draft.
- **Model providers.** External providers receive your question, conversation context, submitted attachments and passages read by tools. A remote embedding service can receive all eligible chunks in the selected Vault. Web search can send search terms and URLs to the search provider.
- **Limits.** There is no question quota. A single normal question can use up to 20 model steps and 10 minutes. Deep mode allows up to 50 steps and 30 minutes, with up to two read-only subagents. Provider billing and rate limits still apply.

The Claude Agent SDK uses private per-Vault state. Its subprocess receives a temporary local token. The server holds the provider key. The host’s `~/.claude` settings stay separate. [Data flow](docs/data-flow.md) · [Security](docs/security.md)

<details>
<summary>Runtime, verified connections and upgrades</summary>

The app pins `@anthropic-ai/claude-agent-sdk@0.3.247`. Two-turn Q&A was verified on demo notes with Bailian, DeepSeek, Kimi and a custom DeepSeek Messages endpoint. Check other endpoints individually. Changing the model, effort or web setting in the host workspace starts a new conversation.

The [v0.2.1 archive](https://github.com/kygoyuan2004/Second-Mind/tree/v0.2.1/archive/pi) preserves the old executor. Upgrading keeps prior conversations, drafts and state. The SDK creates its own state. [Migration guide](docs/claude-sdk-migration.md) · [Platform test results](docs/desktop-web-release.md)

[![Selected Vault, read-only tools, model requests and draft approval](docs/assets/second-mind-workflow.svg)](docs/assets/second-mind-workflow.svg)

</details>

<a name="development"></a>

## Development and docs

| Document | What it covers |
| --- | --- |
| [Architecture and source map](docs/architecture.md) | Trace the HTTP / SSE service to the SDK, retrieval tools, state storage and write logic. |
| [Configuration](docs/configuration.md) | Connect a model, check credentials, enable web search and build or activate a Vault’s semantic index. |
| [HTTP / SSE API](docs/api.md) | Authentication, streaming task events, draft confirmation and error responses. |
| [Learning reviews](docs/learning-review.md) | How the agent fixes a date range, finds evidence and reports coverage. |
| [SDK migration and validation](docs/claude-sdk-migration.md) | Changes from the previous runtime, tested platforms and known limits. |
| [Deployment and rollback](docs/deployment.md) | Install and update Docker instances, back up the Vault and state, and restore them separately. |
| [Vault synchronization](docs/sync.md) | Set up an independent sync process or Obsidian Headless, handle write conflicts and manage backups. |

Run checks in the repository after `npm ci`.

```sh
npm run verify
npm run site:check
```

[![Tests](https://github.com/kygoyuan2004/Second-Mind/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/kygoyuan2004/Second-Mind/actions/workflows/ci.yml) [![Pages](https://github.com/kygoyuan2004/Second-Mind/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/kygoyuan2004/Second-Mind/actions/workflows/pages.yml)

[Releases](https://github.com/kygoyuan2004/Second-Mind/releases) · [Contributing](CONTRIBUTING.md) · [Report a security issue](SECURITY.md) · [Changelog](CHANGELOG.md) · [MIT](LICENSE)
