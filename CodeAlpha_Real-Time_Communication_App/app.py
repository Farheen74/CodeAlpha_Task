import asyncio
import hmac
import json
import os
import re
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import bcrypt
import jwt
import socketio
from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles


ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT / ".env")

JWT_SECRET = os.getenv("JWT_SECRET", "")
if len(JWT_SECRET) < 32 or JWT_SECRET == "replace-this-with-a-long-random-secret":
    raise RuntimeError("Set JWT_SECRET in .env to a random value of at least 32 characters.")

PORT = int(os.getenv("PORT", "4000"))
DATA_DIR = ROOT / "server" / "data"
USERS_FILE = DATA_DIR / "users.json"
DIST_DIR = ROOT / "dist"
if not (DIST_DIR / "index.html").is_file():
    raise RuntimeError("The built frontend is missing. Restore the dist folder before starting the app.")

origins = {
    origin.strip()
    for origin in os.getenv("CLIENT_ORIGIN", "http://localhost:5173").split(",")
    if origin.strip()
}
origins.add(f"http://localhost:{PORT}")

users: list[dict] = []
users_lock = asyncio.Lock()
authenticated_sockets: dict[str, dict] = {}
socket_rooms: dict[str, str] = {}
room_members: dict[str, set[str]] = {}
room_proofs: dict[str, str] = {}

sio = socketio.AsyncServer(
    async_mode="asgi",
    cors_allowed_origins=sorted(origins),
    max_http_buffer_size=6_000_000,
)
api = FastAPI()


def load_users() -> None:
    global users
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if not USERS_FILE.exists():
        USERS_FILE.write_text("[]\n", encoding="utf-8")
        users = []
        return
    loaded = json.loads(USERS_FILE.read_text(encoding="utf-8"))
    if not isinstance(loaded, list):
        raise RuntimeError("The account store must contain a JSON array.")
    users = loaded


def persist_users() -> None:
    temporary_file = USERS_FILE.with_suffix(".tmp")
    temporary_file.write_text(
        json.dumps(users, indent=2) + "\n",
        encoding="utf-8",
    )
    os.replace(temporary_file, USERS_FILE)


def public_user(user: dict) -> dict:
    return {"id": user["id"], "name": user["name"], "email": user["email"]}


def issue_token(user: dict) -> str:
    expires_at = datetime.now(timezone.utc) + timedelta(hours=12)
    return jwt.encode(
        {"sub": user["id"], "exp": expires_at},
        JWT_SECRET,
        algorithm="HS256",
    )


def user_from_token(token: str) -> dict:
    claims = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
    user = next((item for item in users if item["id"] == claims.get("sub")), None)
    if user is None:
        raise jwt.InvalidTokenError("Account no longer exists.")
    return user


def bearer_token(request: Request) -> str | None:
    authorization = request.headers.get("authorization", "")
    match = re.match(r"^Bearer\s+(.+)$", authorization, re.IGNORECASE)
    return match.group(1).strip() if match else None


async def read_json_object(request: Request) -> dict:
    try:
        value = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        return {}
    return value if isinstance(value, dict) else {}


@api.post("/api/auth/register")
async def register(request: Request):
    payload = await read_json_object(request)
    name = payload.get("name", "")
    email = payload.get("email", "")
    password = payload.get("password", "")
    name = name.strip() if isinstance(name, str) else ""
    email = email.strip().lower() if isinstance(email, str) else ""
    password = password if isinstance(password, str) else ""

    if not 2 <= len(name) <= 48:
        return JSONResponse({"error": "Name must be between 2 and 48 characters."}, status_code=400)
    if len(email) > 254 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        return JSONResponse({"error": "Enter a valid email address."}, status_code=400)
    if not 10 <= len(password) <= 128:
        return JSONResponse({"error": "Use a password between 10 and 128 characters."}, status_code=400)
    if len(password.encode("utf-8")) > 72:
        return JSONResponse(
            {"error": "Passwords must be no more than 72 UTF-8 bytes."},
            status_code=400,
        )

    async with users_lock:
        if any(user["email"] == email for user in users):
            return JSONResponse(
                {"error": "An account with that email already exists."},
                status_code=409,
            )
        password_hash = await asyncio.to_thread(
            bcrypt.hashpw,
            password.encode("utf-8"),
            bcrypt.gensalt(rounds=12),
        )
        user = {
            "id": str(uuid.uuid4()),
            "name": name,
            "email": email,
            "passwordHash": password_hash.decode("ascii"),
        }
        users.append(user)
        try:
            await asyncio.to_thread(persist_users)
        except OSError:
            users.pop()
            raise

    return JSONResponse(
        {"token": issue_token(user), "user": public_user(user)},
        status_code=201,
    )


@api.post("/api/auth/login")
async def login(request: Request):
    payload = await read_json_object(request)
    email = payload.get("email", "")
    password = payload.get("password", "")
    email = email.strip().lower() if isinstance(email, str) else ""
    password = password if isinstance(password, str) else ""
    user = next((item for item in users if item["email"] == email), None)

    password_matches = False
    if user:
        try:
            password_matches = await asyncio.to_thread(
                bcrypt.checkpw,
                password.encode("utf-8"),
                user["passwordHash"].encode("ascii"),
            )
        except (ValueError, KeyError):
            password_matches = False
    if not password_matches:
        return JSONResponse(
            {"error": "Email or password doesn't match."},
            status_code=401,
        )
    return {"token": issue_token(user), "user": public_user(user)}


@api.get("/api/auth/me")
async def current_user(request: Request):
    token = bearer_token(request)
    if not token:
        return JSONResponse({"error": "Sign in to continue."}, status_code=401)
    try:
        user = user_from_token(token)
    except jwt.InvalidTokenError:
        return JSONResponse(
            {"error": "Your session expired. Please sign in again."},
            status_code=401,
        )
    return {"user": public_user(user)}


@api.get("/api/health")
async def health():
    return {"status": "ok"}


def valid_room(room) -> bool:
    return isinstance(room, str) and re.fullmatch(r"[A-Z0-9-]{4,24}", room) is not None


def valid_proof(proof) -> bool:
    return isinstance(proof, str) and re.fullmatch(r"[A-Za-z0-9_-]{43}", proof) is not None


def active_peers(room: str, exclude: str | None = None) -> list[dict]:
    peers = []
    for sid in room_members.get(room, set()):
        if sid == exclude:
            continue
        user = authenticated_sockets.get(sid)
        if user:
            peers.append({"id": sid, "name": user["name"]})
    return peers


async def leave_current_room(sid: str) -> None:
    room = socket_rooms.pop(sid, None)
    if room is None:
        return
    await sio.emit("peer:left", {"id": sid}, room=room, skip_sid=sid)
    await sio.leave_room(sid, room)
    members = room_members.get(room)
    if members is not None:
        members.discard(sid)
        if not members:
            room_members.pop(room, None)
            room_proofs.pop(room, None)


@sio.event
async def connect(sid, environ, auth):
    token = auth.get("token") if isinstance(auth, dict) else None
    if not isinstance(token, str):
        return False
    try:
        authenticated_sockets[sid] = user_from_token(token)
    except jwt.InvalidTokenError:
        return False
    return True


@sio.on("room:create")
async def create_room(sid, data=None):
    data = data if isinstance(data, dict) else {}
    room, proof = data.get("room"), data.get("proof")
    if not valid_room(room) or not valid_proof(proof):
        return {"error": "Couldn't create a room with that invite."}
    existing_proof = room_proofs.get(room)
    if existing_proof and existing_proof != proof:
        return {"error": "That room code is already in use. Start a new room."}
    room_proofs[room] = proof
    return {"room": room}


@sio.on("room:join")
async def join_room(sid, data=None):
    data = data if isinstance(data, dict) else {}
    room, proof = data.get("room"), data.get("proof")
    if not valid_room(room):
        return {"error": "That room code isn't valid."}
    stored_proof = room_proofs.get(room)
    if not valid_proof(proof) or stored_proof is None or not hmac.compare_digest(stored_proof, proof):
        return {"error": "This invite key is invalid or the room is no longer active."}
    if sid in room_members.get(room, set()):
        return {"room": room, "peers": active_peers(room, exclude=sid)}
    if len(room_members.get(room, set())) >= 8:
        return {"error": "This room has reached its 8-person limit."}

    await leave_current_room(sid)
    peers = active_peers(room)
    await sio.enter_room(sid, room)
    room_members.setdefault(room, set()).add(sid)
    socket_rooms[sid] = room
    await sio.emit(
        "peer:joined",
        {"id": sid, "name": authenticated_sockets[sid]["name"]},
        room=room,
        skip_sid=sid,
    )
    return {"room": room, "peers": peers}


@sio.on("peer:signal")
async def peer_signal(sid, data=None):
    data = data if isinstance(data, dict) else {}
    room = socket_rooms.get(sid)
    recipient = data.get("to")
    if not room or not isinstance(recipient, str):
        return
    if recipient not in room_members.get(room, set()):
        return
    if isinstance(data.get("description"), dict) and isinstance(data["description"].get("type"), str):
        signal = {"from": sid, "description": data["description"]}
    elif isinstance(data.get("candidate"), dict) and isinstance(data["candidate"].get("candidate"), str):
        signal = {"from": sid, "candidate": data["candidate"]}
    else:
        return
    await sio.emit("peer:signal", signal, to=recipient)


for event_name in ("chat:message", "file:share", "board:stroke"):
    async def relay_event(sid, data=None, name=event_name):
        data = data if isinstance(data, dict) else {}
        room = socket_rooms.get(sid)
        payload = data.get("payload")
        if not room or not isinstance(payload, str) or len(payload) > 5_800_000:
            return
        await sio.emit(
            name,
            {
                "payload": payload,
                "sender": {"id": sid, "name": authenticated_sockets[sid]["name"]},
                "sentAt": int(time.time() * 1000),
            },
            room=room,
            skip_sid=sid,
        )

    sio.on(event_name, handler=relay_event)


@sio.on("room:leave")
async def leave_room(sid):
    await leave_current_room(sid)


@sio.event
async def disconnect(sid, reason=None):
    await leave_current_room(sid)
    authenticated_sockets.pop(sid, None)


api.mount("/", StaticFiles(directory=DIST_DIR, html=True), name="frontend")
load_users()
application = socketio.ASGIApp(sio, other_asgi_app=api, socketio_path="socket.io")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(application, host="127.0.0.1", port=PORT)
