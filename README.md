# Git Pulse Backend

Express backend that:
- Fetches GitHub README + recent issue discussion via Octokit
- Sends curated context to Gemini
- Returns JSON analysis to a frontend client

## Setup

1. Install dependencies:
```bash
npm install
```
2. Create env file:
```bash
cp .env.example .env
```
3. Fill in:
- `GITHUB_TOKEN`
- `GEMINI_API_KEY`

## Run

```bash
npm run dev
```

Server defaults to `http://localhost:5000`.