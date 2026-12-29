# StudioX

A local AI video editor. Edit by text, and have Claude fix what you point at.

## What it does

- **Edit:** cut words from the transcript, remove filler and pauses, add zooms and reframe for shorts
- **Reference:** compare your edit to a video you like and get a score out of 100 with fixes
- **Captions:** 35 animated caption styles
- **Claude:** connect over MCP, pin a note on the video, and Claude makes the edit

It runs on your own machine with no cloud and no API keys.

## Run it

Needs Node 20+, ffmpeg and uv.

```bash
npm install && npm run build
npx tsx src/cli.ts ~/Desktop/recording.mp4
claude mcp add studiox -- node "$PWD/dist/cli.js" mcp
```

The editor core is based on cutroom. Its full docs are in [docs/DETAILS.md](docs/DETAILS.md), the architecture is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and the bundled engines are listed in [engines/UPSTREAM.md](engines/UPSTREAM.md).

**Stack:** TypeScript, ffmpeg, Whisper, MCP · MIT license
