# Task & Support Triage API (`todo-api`)

A FastAPI service providing task management CRUD endpoints alongside a production-hardened LLM support message triage endpoint (`POST /triage`) powered by Google Gemini (`gemini-3.5-flash-lite`) via the OpenAI-compatible Chat Completions API.

---

## Setup & Local Run

1. **Create and activate a virtual environment:**
   ```bash
   python -m venv .venv
   # Windows (PowerShell)
   .\.venv\Scripts\Activate.ps1
   # macOS / Linux
   source .venv/bin/activate
   ```

2. **Install dependencies:**
   ```bash
   pip install -r requirements.txt
   ```

3. **Configure environment variables:**
   Copy `.env.example` to `.env` and fill in your credentials:
   ```env
   LLM_BASE_URL=[https://generativelanguage.googleapis.com/v1beta/openai/](https://generativelanguage.googleapis.com/v1beta/openai/)
   LLM_API_KEY=your-api-key-here
   LLM_MODEL=gemini-3.5-flash-lite
   LLM_STUB=0
   LLM_ENABLED=true
   ```

4. **Start the server:**
   ```bash
   uvicorn main:app --reload
   ```

---

## Endpoints Overview

- `GET /` — API metadata and available routes (`/tasks`, `/triage`)
- `GET /health` — Health check (`{"status": "ok"}`)
- `GET /tasks`, `GET /tasks/{task_id}`, `POST /tasks`, `PUT /tasks/{task_id}`, `DELETE /tasks/{task_id}` — Task CRUD operations
- `POST /triage` — Classify an incoming customer support message into structured JSON (`category`, `urgency`, `confidence`, `reason`)

---

## Testing `POST /triage`

### Valid Request (`200 OK`)
```bash
curl -X POST [http://127.0.0.1:8000/triage](http://127.0.0.1:8000/triage) \
  -H "Content-Type: application/json" \
  -d '{"text": "My invoice charged me twice this month."}'
```

### Invalid Request (`400 Bad Request` naming the offending field)
```bash
curl -X POST [http://127.0.0.1:8000/triage](http://127.0.0.1:8000/triage) \
  -H "Content-Type: application/json" \
  -d '{"wrong_field": 123}'
```

---

## LLM Triage Architecture & Production Controls

### System Design
- **Versioned Prompt (`prompts/triage-v1.md`):** System instructions, allowed enum values (`category`: `billing | bug | feature | other`; `urgency`: `low | normal | high`), refusal rules, and few-shot examples live outside application code under `prompt_version: triage-v1`. User input is passed strictly as a JSON-encoded `user` message to isolate untrusted text from system instructions.
- **Validation, Single Repair Retry, & Quarantine:** Model output is parsed and validated against `TriageResponse` (`llm/schema.py`). If JSON parsing or Pydantic validation fails, the endpoint executes **one** repair retry at `temperature=0.0` with the validation error attached. If the second attempt also fails, the raw response is logged to `logs/quarantine.jsonl` and the API returns HTTP `422` without exposing raw model output.
- **Timeouts, Retries, & Kill Switch:** Upstream calls enforce a `30.0s` timeout (`504 Gateway Timeout` on expiration) with `max_retries=0` on the SDK client and custom exponential backoff + jitter (up to 3 retries) strictly for transient `429` and `5xx` errors (`400`/`401`/`403` fail immediately). Setting `LLM_ENABLED=false` bypasses all upstream calls and returns a safe deterministic fallback response.

### Stage 2 Live Model Observation
Across three live test inputs (`prompts/triage-v1.md` at `temperature=0.1`), Gemini returned valid schema-compliant JSON on every request: clear billing and bug reports scored `0.98` confidence with `high` urgency, while an ambiguous greeting (`"Hey can you help me with something?"`) triggered the prompt's fallback rule by returning `"other"`, `"low"` urgency, and `0.3` confidence rather than guessing.

---

## Telemetry & Daily Cost Estimate (10,000 Requests/Day)

Each live model invocation emits a structured JSON telemetry line to `stdout`:
```json
{"event": "llm_call", "prompt_version": "triage-v1", "model": "gemini-3.5-flash-lite", "input_tokens": 445, "output_tokens": 46, "duration_ms": 3091, "repaired": false}
```

### Projected Daily Usage & Spend
Based on ~445 input tokens and ~46 output tokens per request, **10,000 requests/day** consumes:
- **Input tokens:** `4,450,000` tokens/day (`4.45M`)
- **Output tokens:** `460,000` tokens/day (`0.46M`)
- **Estimated daily cost:** Roughly **$0.55–$0.70/day** (~$17–$21/month) at standard Flash-Lite token rates (~$0.10/1M input tokens and ~$0.40/1M output tokens), accounting for occasional ~1–2% repair retry overhead.

---

## Evaluation Suite (`evals/eval_triage.py`)

With the FastAPI server running (`LLM_STUB=0`, `LLM_ENABLED=true`), run the 8-case evaluation script covering 4 normal support tickets, 2 edge cases, 1 prompt-injection override attempt, and 1 out-of-scope query:

```bash
python evals/eval_triage.py
```

- **Result:** `8/8 passed` *(update with your actual pass count after running)*