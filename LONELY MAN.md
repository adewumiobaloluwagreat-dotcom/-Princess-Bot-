# LONELY MAN bot — API keys and setup notes

Optional providers used by the bot's AI, image, movie, audio, and media commands.

## AI environment variables

- `GROQ_API_KEY` — enables AI chat, coding, summarization, rewriting, explanation, and vision commands.
- `POLLINATIONS_API_KEY` — enables supported image generation commands.

Optional model overrides:

- `GROQ_MODEL` — chat model; defaults to `llama-3.3-70b-versatile`.
- `GROQ_VISION_MODEL` — vision model override.
- `POLLINATIONS_IMAGE_MODEL` — image model override.

Get keys from the providers' official dashboards. Check current plans, limits, and credits before use.

## Optional search providers

- `OMDB_API_KEY` — movie information/search.
- `AUDD_API_TOKEN` — audio-track recognition.
- `PIXABAY_API_KEY` — Pixabay image search.

Other public-data commands may be rate-limited or temporarily unavailable. Local ePhoto graphics use Sharp and do not require a separate ePhoto API.

After changing deployment environment variables, restart or redeploy the service.

**Do not put real API keys, WhatsApp auth/session files, or passwords in this public repository.**
