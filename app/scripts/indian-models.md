# Hindi, English and Marathi speech models

Two Whisper large-v3 fine-tunes, converted to whisper.cpp's format and shrunk to q5_0 (1.08 GB each). They go in the app's `models/asr` folder under these names (`src/main/asr/languageModel.ts`):

| File | From (Hugging Face) | Licence | Used for |
|---|---|---|---|
| `ggml-hinglish-q5_0.bin` | Trelis `whisper-hinglish-preview` | Apache 2.0 | Auto, Hindi |
| `ggml-marathi-q5_0.bin` | durgesh10 `whisper-large-v3-marathi` | Apache 2.0 | Marathi |

To make one again: `models/convert-h5-to-ggml.py` from whisper.cpp, then `whisper-quantize <in> <out> q5_0`. The Hinglish model has one extra token (`<|mixedcode|>`, 51866), which has to be cut from the vocabulary and the embedding first: whisper.cpp reads the vocabulary's size to find its special tokens.

Without these files the app listens with its standard model.
