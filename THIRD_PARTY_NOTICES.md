# Third-party notices

Assume Noting is a fork of Lynote NoteTaker by molly554, which is built on Yogurt by Frigade. All are MIT licensed (see [LICENSE](LICENSE)). It and includes or uses third-party software under its own licences.

- Licence texts for bundled and statically linked code are in [app/resources/licenses](app/resources/licenses). Installers ship them in a `licenses` folder.
  - Fonts: Inter, Noto Sans SC and Playfair Display (OFL).
  - UI: Base UI, Motion, Hugeicons, and `@animate-ui/react` (MIT + Commons Clause, not covered by this project's MIT licence).
  - Speech: whisper.cpp / ggml, Silero VAD, cpp-httplib, nlohmann/json.
  - Audio recorders: libopus and the `ogg` crate (BSD-3-Clause).
  - Windows and Linux: the NVIDIA CUDA runtime inside node-llama-cpp's CUDA backends, and the web2 word list.
- The app's JavaScript dependencies are listed in `LICENSES.txt`, generated at build time next to the renderer bundle (`out/renderer`) and the main-process bundle (`out/main`).

## Models

Assume Noting doesn't ship any models in this repo or the installer. It downloads them, and each keeps its own terms:

- Gemma 4 (E2B, E4B, 26B A4B), Qwen3 1.7B and gpt-oss (20B, 120B): Apache-2.0.
- Whisper (speech to text) and Silero VAD (voice detection): MIT.
- Optional Hindi with English model: Trelis/whisper-hinglish-preview, Apache-2.0. Optional Marathi model: durgesh10/whisper-large-v3-marathi, Apache-2.0. Both are served from this fork's releases, converted to whisper.cpp format and quantized (see [app/scripts/indian-models.md](app/scripts/indian-models.md)).
- EmbeddingGemma 300M: provided under and subject to the [Gemma Terms of Use](https://ai.google.dev/gemma/terms).

