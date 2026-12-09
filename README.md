# Hydroxide

Local AI chat for your desktop browser.

## Run

Requires Node.js 22.12+.

```sh
git clone https://github.com/itsgeodev/hydroxide.git
cd hydroxide
npm ci
npm run build
npm start
```

Open [http://127.0.0.1:3001](http://127.0.0.1:3001).

In **Settings & connections → Providers**, add a provider and import its models. Select a model above the chat.

## Features

- Streaming replies and concurrent chats
- OpenAI, Anthropic, and compatible endpoints including Ollama
- Image generation and optional Tavily or Exa web search
- Local chat history and workspace backups

## Voice input

Choose a speech-to-text provider under **Settings → Voice**. Presets include OpenAI Transcriptions, ElevenLabs, Groq, Mistral, Deepgram, AssemblyAI, Azure Speech, and Google Cloud Speech-to-Text. **Custom OpenAI-compatible** accepts a full transcription URL and supports local endpoints in the account-free app. Hosted and Android accounts share Voice settings and use public HTTPS endpoints.

To transcribe with a chat model, choose **Audio-capable chat model** and enter the full OpenAI-compatible `/chat/completions` URL, the model ID, and an API key if your provider requires one. The model must accept WAV audio input and return text.

Press the microphone in the chat composer and speak for up to 58 seconds. **Send** transcribes your clip and submits the text as a chat message. Press **Stop** to transcribe into the draft for review, or **Discard recording** to clear the clip. Allow microphone access when your browser or Android asks.

## Android assistant

On Android, Hydroxide can be your default assistant. Open **Settings & connections → Voice → Android assistant** and choose **Set Hydroxide as assistant**. Then hold the power button or use your phone's assistant gesture.

Hydroxide opens a panel at the bottom of the screen. Talk into it and pause. Hydroxide waits through short pauses, stops when you have finished, transcribes the question with your Voice provider, and sends it to the selected chat model. The answer streams into the panel. Choose the model in the panel header. Swipe the top edge up, or tap the Hydroxide mark, to continue in the full app.

You can also type a question in the panel when voice is off.

## Local Agent

Click **chat** in the Hydroxide wordmark and select **Agent**. Open a workspace to work inside a local folder, or start a conversation outside a workspace with **Full Access**. Full Access enables the native terminal and access to files under your operating-system permissions. Both modes run with Hydroxide's normal Node.js installation.

Each Agent conversation saves its own model. Choose an enabled chat model with tool-calling support and select an approval mode.

- **Ask me** prompts for commands and edits.
- **Approve for me** screens commands and edits with the separate model selected in **Agent settings**. It sends the proposed commands and diffs to that model's provider. Risky, broad, or uncertain actions require your approval.
- **Don’t ask me** automatically approves actions for the selected workspace.

Hydroxide saves Agent sessions in its own local history. Previous Agent conversations are copied into that history on first access. Agent is available on loopback in the local edition.

Agent can read several files together and review a sequence of terminal commands as one batch. Terminal batches run in order and stop on the first failure by default.

Turn on **Web search** in the Agent composer to let Agent search and read pages using your saved Tavily or Exa connection.

## Remote Agent

The local app opens in local mode. To use an account, open **Settings → Agent → Connect an account**. Then choose **Connect this computer** and give it a name. Keep Hydroxide running on the computer.

On hosted Hydroxide, Android, or another connected computer, sign in to the same account. In Agent, use **Device to run on** to pick a computer. Remote tasks use the account’s enabled models and the selected computer’s workspaces and history. Use **Ask me** or **Approve for me** to review actions remotely. Enable remote **Don’t ask me** in Agent settings on the computer if you want remote runs to proceed without per-action approval. Enable remote Full Access during setup if you want to open conversations outside a workspace on that computer.

## Local models from another device

Local model servers such as Ollama can stay on the computer that runs them while you chat from hosted Hydroxide, Android, or another computer.

1. On the computer, open Hydroxide locally and choose **Settings → Agent → Remote devices → Connect this computer**.
2. On any signed-in Hydroxide, add a provider with the local address, for example `http://127.0.0.1:11434/v1`.
3. Import models. In the provider settings, choose the computer under **Computer for this local provider**, or leave **Any connected computer**.

Hydroxide Cloud sends the chat request to that computer over the account device relay. The computer calls its local model server and streams the reply back. The computer must stay connected and signed in. Voice transcription and image generation still need a public HTTPS endpoint.

## Why it was built

- I couldn't find a real working all-API aggregator that actually looks good AND is compatible with every AI API format out there.
- I built this with the goal of finally having a easy way to test and use both local and cloud AI APIs in one place.
