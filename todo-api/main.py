import asyncio
import json
import os
import random
import time
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from openai import APIConnectionError, APIStatusError, APITimeoutError, OpenAI
from pydantic import ValidationError
from llm.schema import CategoryEnum, TriageRequest, TriageResponse, UrgencyEnum

load_dotenv()

app = FastAPI(title="Task API", version="1.0")

PROMPT_VERSION = "triage-v1"
PROMPT_PATH = Path(__file__).parent / "prompts" / "triage-v1.md"
QUARANTINE_PATH = Path(__file__).parent / "logs" / "quarantine.jsonl"
LLM_TIMEOUT_SECONDS = 30.0
MAX_TRANSIENT_RETRIES = 3

tasks = [
    {"id": 1, "title": "Buy milk", "done": False},
    {"id": 2, "title": "Write README", "done": False},
    {"id": 3, "title": "Push to GitHub", "done": True},
]
next_id = 4


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    errors = exc.errors()
    first_err = errors[0] if errors else {}
    field = ".".join(str(loc) for loc in first_err.get("loc", []) if loc != "body") or "input"
    msg = first_err.get("msg", "Invalid input")
    return JSONResponse(
        status_code=400,
        content={"error": f"Invalid field '{field}': {msg}", "field": field},
    )


@app.get("/", summary="API info")
def root():
    return {
        "name": "Task API",
        "version": "1.0",
        "endpoints": ["/tasks", "/triage"],
    }


@app.get("/health", summary="Health check")
def health():
    return {"status": "ok"}


@app.get("/tasks", summary="List all tasks")
def list_tasks():
    return tasks


@app.get("/tasks/{task_id}", summary="Get a single task")
def get_task(task_id: int):
    for task in tasks:
        if task["id"] == task_id:
            return task
    return JSONResponse(status_code=404, content={"error": f"Task {task_id} not found"})


@app.post("/tasks", summary="Create a new task", status_code=201)
async def create_task(request: Request):
    global next_id
    body = await request.json()
    title = body.get("title")

    if not title or not isinstance(title, str) or not title.strip():
        return JSONResponse(status_code=400, content={"error": "title is required"})

    task = {"id": next_id, "title": title, "done": False}
    tasks.append(task)
    next_id += 1
    return JSONResponse(status_code=201, content=task)


@app.put("/tasks/{task_id}", summary="Update a task")
async def update_task(task_id: int, request: Request):
    body = await request.json()

    if not isinstance(body, dict) or not body:
        return JSONResponse(status_code=400, content={"error": "request body is required"})

    for task in tasks:
        if task["id"] == task_id:
            if "title" in body:
                if not isinstance(body["title"], str) or not body["title"].strip():
                    return JSONResponse(status_code=400, content={"error": "title must be a non-empty string"})
                task["title"] = body["title"]
            if "done" in body:
                if not isinstance(body["done"], bool):
                    return JSONResponse(status_code=400, content={"error": "done must be a boolean"})
                task["done"] = body["done"]
            return task

    return JSONResponse(status_code=404, content={"error": f"Task {task_id} not found"})


@app.delete("/tasks/{task_id}", summary="Delete a task", status_code=204)
def delete_task(task_id: int):
    for i, task in enumerate(tasks):
        if task["id"] == task_id:
            tasks.pop(i)
            return JSONResponse(status_code=204, content=None)
    return JSONResponse(status_code=404, content={"error": f"Task {task_id} not found"})


def extract_json_object(raw_text: str) -> str:
    cleaned = raw_text.strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end != -1 and end > start:
        return cleaned[start : end + 1]
    return cleaned


def log_quarantine(user_text: str, raw_output: str, error_msg: str) -> None:
    QUARANTINE_PATH.parent.mkdir(parents=True, exist_ok=True)
    record = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "prompt_version": PROMPT_VERSION,
        "input": user_text,
        "raw_output": raw_output,
        "error": error_msg,
    }
    with QUARANTINE_PATH.open("a", encoding="utf-8") as f:
        f.write(json.dumps(record) + "\n")


def log_llm_call(model: str, usage, duration_ms: int, repaired: bool) -> None:
    input_tokens = getattr(usage, "prompt_tokens", 0) or 0
    output_tokens = getattr(usage, "completion_tokens", 0) or 0
    log_entry = {
        "event": "llm_call",
        "prompt_version": PROMPT_VERSION,
        "model": model,
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "duration_ms": duration_ms,
        "repaired": repaired,
    }
    print(json.dumps(log_entry), flush=True)


def parse_retry_after(headers) -> float | None:
    if not headers:
        return None
    retry_after = headers.get("retry-after") or headers.get("Retry-After")
    if not retry_after:
        return None
    try:
        return max(0.0, float(retry_after))
    except ValueError:
        try:
            dt = parsedate_to_datetime(retry_after)
            return max(0.0, (dt - datetime.now(timezone.utc)).total_seconds())
        except Exception:
            return None


async def call_with_retry(client: OpenAI, model: str, messages: list[dict], temperature: float, repaired: bool):
    for attempt in range(MAX_TRANSIENT_RETRIES + 1):
        start_time = time.perf_counter()
        try:
            completion = client.chat.completions.create(
                model=model,
                temperature=temperature,
                messages=messages,
            )
            duration_ms = int((time.perf_counter() - start_time) * 1000)
            log_llm_call(model, completion.usage, duration_ms, repaired)
            return completion
        except APITimeoutError:
            duration_ms = int((time.perf_counter() - start_time) * 1000)
            print(json.dumps({"event": "llm_retry", "reason": "timeout", "attempt": attempt + 1, "duration_ms": duration_ms}), flush=True)
            if attempt == MAX_TRANSIENT_RETRIES:
                raise
            await asyncio.sleep((2**attempt) + random.uniform(0.1, 0.5))
        except APIConnectionError:
            if attempt == MAX_TRANSIENT_RETRIES:
                raise
            await asyncio.sleep((2**attempt) + random.uniform(0.1, 0.5))
        except APIStatusError as exc:
            status = exc.status_code
            # Never retry client/auth errors (400, 401, 403, etc.)
            if status in (400, 401, 403) or status < 429:
                raise
            # Retry only 429 or 5xx
            if status == 429 or status >= 500:
                if attempt == MAX_TRANSIENT_RETRIES:
                    raise
                wait_seconds = None
                if status == 429 and exc.response is not None:
                    wait_seconds = parse_retry_after(exc.response.headers)
                if wait_seconds is None:
                    wait_seconds = (2**attempt) + random.uniform(0.1, 0.5)
                print(json.dumps({"event": "llm_retry", "reason": f"http_{status}", "attempt": attempt + 1, "wait_s": round(wait_seconds, 2)}), flush=True)
                await asyncio.sleep(wait_seconds)
            else:
                raise


@app.post("/triage", response_model=TriageResponse, summary="Classify a support message")
async def triage_message(payload: TriageRequest):
    # Kill switch: skip model entirely and return deterministic fallback
    if os.getenv("LLM_ENABLED", "true").strip().lower() == "false":
        return TriageResponse(
            category=CategoryEnum.other,
            urgency=UrgencyEnum.normal,
            confidence=0.0,
            reason="Triage model disabled via kill switch; routed to manual queue.",
        )

    if os.getenv("LLM_STUB") == "1":
        return TriageResponse(
            category=CategoryEnum.bug,
            urgency=UrgencyEnum.high,
            confidence=0.95,
            reason="Stubbed response: message reports a service issue.",
        )

    system_prompt = PROMPT_PATH.read_text(encoding="utf-8")
    model_name = os.environ["LLM_MODEL"]

    # Explicit 30s timeout and max_retries=0 so our custom retry policy controls retries
    client = OpenAI(
        base_url=os.environ["LLM_BASE_URL"],
        api_key=os.environ["LLM_API_KEY"],
        timeout=LLM_TIMEOUT_SECONDS,
        max_retries=0,
    )

    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": json.dumps({"text": payload.text})},
    ]

    try:
        completion = await call_with_retry(client, model_name, messages, temperature=0.1, repaired=False)
    except APITimeoutError:
        return JSONResponse(
            status_code=504,
            content={"error": f"Upstream LLM timed out after {LLM_TIMEOUT_SECONDS}s."},
        )
    except APIStatusError as exc:
        status = exc.status_code if exc.status_code in (400, 401, 403, 429) else 502
        return JSONResponse(
            status_code=status,
            content={"error": f"Upstream LLM provider error (HTTP {exc.status_code})."},
        )

    raw_text = completion.choices[0].message.content or ""

    try:
        return TriageResponse.model_validate_json(extract_json_object(raw_text))
    except (ValidationError, ValueError) as first_err:
        repair_messages = messages + [
            {"role": "assistant", "content": raw_text},
            {
                "role": "user",
                "content": (
                    f"Your previous answer was rejected for this reason: {first_err}\n"
                    "Return ONLY corrected JSON matching the required schema."
                ),
            },
        ]
        try:
            repair_completion = await call_with_retry(
                client, model_name, repair_messages, temperature=0.0, repaired=True
            )
        except APITimeoutError:
            return JSONResponse(
                status_code=504,
                content={"error": f"Upstream LLM repair call timed out after {LLM_TIMEOUT_SECONDS}s."},
            )
        except APIStatusError as exc:
            status = exc.status_code if exc.status_code in (400, 401, 403, 429) else 502
            return JSONResponse(
                status_code=status,
                content={"error": f"Upstream LLM provider error during repair (HTTP {exc.status_code})."},
            )

        repaired_text = repair_completion.choices[0].message.content or ""

        try:
            return TriageResponse.model_validate_json(extract_json_object(repaired_text))
        except (ValidationError, ValueError) as second_err:
            log_quarantine(payload.text, repaired_text, str(second_err))
            return JSONResponse(
                status_code=422,
                content={
                    "error": "Model output failed schema validation after repair retry.",
                    "prompt_version": PROMPT_VERSION,
                },
            )