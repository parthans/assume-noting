<p align="center">
  <img src="app/build/icon.svg" width="96" height="96" alt="">
</p>

<h1 align="center">Assume Noting</h1>

<p align="center">
  Self-hosted meeting notes for Mac. No bot joins the call.<br>
  Transcribes Hindi, English and Marathi on your own computer.
</p>

<p align="center">
  <a href="https://github.com/parthans/assume-noting/releases/latest/download/Assume-Noting-mac-arm64.dmg"><b>Download for Mac (.dmg)</b></a> ·
  <a href="https://github.com/parthans/assume-noting/releases">All releases</a> ·
  <a href="https://github.com/parthans/assume-noting/issues">Report a problem</a>
</p>

## Built on open source

This is a fork of [Lynote NoteTaker](https://github.com/lynote-ai/local-ai-note-taker) by molly554, which is built on Yogurt by Frigade. Both are MIT licensed, and so is this fork. Most of the app is their work.

What this fork changes:

- A new name and warm paper colours.
- Speech models for Hindi with English, and for Marathi, downloadable from Settings.
- A fix for dropped lines when the language changes in the middle of a stretch of speech.
- A fix for Mac notification settings not appearing in this build.
- The transcript is written from the saved audio after the meeting, and can be redone at any time. Words while recording are optional.
- Auto reads Hindi, English and Marathi from the recording, when both voice models are downloaded.
- A notice when a newer version is out. The app asks GitHub for the version number; you can switch it off in Settings.

## Install

You need an Apple Silicon Mac with macOS 14.4 or later and at least 8 GB of memory.

1. Download the `.dmg` and drag Assume Noting into Applications.
2. Open it. macOS blocks it the first time, because the app is not notarized by Apple.
3. Go to **System Settings > Privacy & Security**, scroll down and click **Open Anyway**.

On first run it downloads a speech model (about 0.6 GB) and a notes model (several GB). Recording and notes then run without the internet.

## Voice models

| Model | Used for | Download size | How you get it | Licence |
| --- | --- | --- | --- | --- |
| Whisper large-v3-turbo | Every language without a model below | 0.57 GB | Automatic, first run | MIT |
| Whisper small | Backup, if turbo cannot be verified | 0.19 GB | Automatic, only when needed | MIT |
| [Trelis Hinglish](https://huggingface.co/Trelis/whisper-hinglish-preview) | Hindi, and Hindi mixed with English | 1.08 GB | Settings > Voice models > Download | Apache 2.0 |
| [durgesh10 Marathi](https://huggingface.co/durgesh10/whisper-large-v3-marathi) | Marathi | 1.08 GB | Settings > Voice models > Download | Apache 2.0 |

To use one:

1. Open **Settings > Voice models** and click **Download** next to the language.
2. Under **Settings > Language > Spoken language**, pick **Auto (Hindi and English)**, **हिन्दी** or **मराठी**.
3. Start your next meeting. No restart needed.

**Remove** in the same list frees the space. The Hindi and Marathi files are converted copies of the originals, hosted in [this release](https://github.com/parthans/assume-noting/releases/tag/voice-models-1), and each download is checked against a checksum.

### How well they do

Share of words wrong on 30 public read-aloud clips per language. Lower is better.

| Model | Hindi | Marathi | English |
| --- | --- | --- | --- |
| Whisper large-v3-turbo | 33.2% | 78.0% | 7.3% |
| Trelis Hinglish | 10.1% | 68.8% | 7.3% |
| durgesh10 Marathi | 60.6% | 55.8% | 7.0% |

These are read-aloud clips, not real meetings. Expect worse on a noisy call. Marathi is still weak with every model tried.

## Privacy

- Audio, transcripts and notes are stored and processed on your Mac.
- Nothing is sent out unless you turn on Cloud AI in Settings, which is off by default.
- If you connect an AI app to read your meetings (off by default), whatever it reads goes to that app's provider.
- Tell people before you record them, and follow the law where you are.

## Limits

- Mac installer only, for Apple Silicon. The original project covers Windows and Linux.
- The app does not update itself. Download a new release to update.
- The installer has not been tried on a second Mac yet.
- Notes can get details wrong and the transcript can miss a line. Check before you rely on them.

## Build it yourself

See [docs/building.md](docs/building.md).

## Help improve it

Ideas, bug reports and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[MIT](LICENSE). Bundled software and models keep their own licences: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
