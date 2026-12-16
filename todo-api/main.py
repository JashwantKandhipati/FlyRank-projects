import json
import os
from pathlib import Path
from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from openai import OpenAI
from llm.schema import CategoryEnum, TriageRequest, TriageResponse, UrgencyEnum
from datetime import datetime, timezone
from pydantic import ValidationError

PROMPT_VERSION = "triage-v1"
QUARANTINE_PATH = Path(__file__).parent / "logs" / "quarantine.jsonl"

load_dotenv()

app = FastAPI(title="Task API", version="1.0")

PROMPT_PATH = Path(__file__).parent / "prompts" / "triage-v1.md"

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


@app.post("/triage", response_model=TriageResponse, summary="Classify a support message")
async def triage_message(payload: TriageRequest):
    if os.getenv("LLM_STUB") == "1":
        return TriageResponse(
            category=CategoryEnum.bug,
            urgency=UrgencyEnum.high,
            confidence=0.95,
            reason="Stubbed response: message reports a service issue.",
        )

    system_prompt = PROMPT_PATH.read_text(encoding="utf-8")
    client = OpenAI(
        base_url=os.environ["LLM_BASE_URL"],
        api_key=os.environ["LLM_API_KEY"],
    )

    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": json.dumps({"text": payload.text})},
    ]

    # Attempt 1
    completion = client.chat.completions.create(
        model=os.environ["LLM_MODEL"],
        temperature=0.1,
        messages=messages,
    )
    raw_text = completion.choices[0].message.content or ""

    try:
        return TriageResponse.model_validate_json(extract_json_object(raw_text))
    except (ValidationError, ValueError) as first_err:
        # Repair retry — once and only once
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
        repair_completion = client.chat.completions.create(
            model=os.environ["LLM_MODEL"],
            temperature=0.0,
            messages=repair_messages,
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