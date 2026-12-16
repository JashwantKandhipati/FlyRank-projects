# AI Decision Flow (React Flow + Inngest + Gemini)

A visual AI workflow builder where each node evaluates a binary prompt (`YES` / `NO`) using Gemini and executes step-by-step via Inngest.

## Features
- **Visual Flow Editor**: Add/delete nodes, edit AI prompts inline, and connect distinct `YES` (green) and `NO` (red) branches.
- **Inngest Step Execution**: Each node runs as an isolated, retryable `step.run()` with dynamic graph traversal and cycle detection.
- **Live Visual Feedback**: Active nodes display status badges, traversed edges animate in real time, and step-by-step logs stream into the sidebar.
- **Persistence & Portability**: Auto-saves graph state to `localStorage` and supports JSON export/import.

## Setup
1. `npm install`
2. Add `GEMINI_API_KEY` to `.env.local`
3. Run `npm run dev` and `npx inngest-cli@latest dev -u http://localhost:3000/api/inngest`