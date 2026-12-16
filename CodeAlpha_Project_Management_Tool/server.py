#!/usr/bin/env python3
"""A small, dependency-free collaborative project management server."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import socket
import sqlite3
import struct
import threading
import time
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse


ROOT = Path(__file__).resolve().parent
STATIC_DIR = ROOT / "static"
DB_PATH = Path(os.environ.get("TASKFLOW_DB", ROOT / "taskflow.db"))
_configured_secret = os.environ.get("TASKFLOW_SECRET")
SECRET = _configured_secret.encode() if _configured_secret else secrets.token_bytes(32)
CLIENTS: dict[socket.socket, dict] = {}
CLIENTS_LOCK = threading.Lock()
STATUSES = {"todo", "in_progress", "done"}
PRIORITIES = {"low", "medium", "high"}


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class ClosingConnection(sqlite3.Connection):
    def __exit__(self, exc_type, exc_value, traceback):
        try:
            return super().__exit__(exc_type, exc_value, traceback)
        finally:
            self.close()


def connect_db() -> sqlite3.Connection:
    connection = sqlite3.connect(DB_PATH, timeout=10, factory=ClosingConnection)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def init_db() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with connect_db() as db:
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL, created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS projects (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
                owner_id TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS project_members (
                project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                role TEXT NOT NULL DEFAULT 'member',
                PRIMARY KEY (project_id, user_id)
            );
            CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'todo', priority TEXT NOT NULL DEFAULT 'medium',
                assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
                created_by TEXT NOT NULL REFERENCES users(id), due_date TEXT,
                created_at TEXT NOT NULL, updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS comments (
                id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
                user_id TEXT NOT NULL REFERENCES users(id), content TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS notifications (
                id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
                actor_id TEXT NOT NULL REFERENCES users(id), message TEXT NOT NULL,
                created_at TEXT NOT NULL, read_at TEXT
            );
            CREATE INDEX IF NOT EXISTS tasks_project_idx ON tasks(project_id);
            CREATE INDEX IF NOT EXISTS comments_task_idx ON comments(task_id);
            CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications(user_id, created_at);
            """
        )


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def issue_token(user_id: str) -> str:
    payload = _b64(json.dumps({"sub": user_id, "exp": int(time.time()) + 60 * 60 * 24 * 14}).encode())
    signature = _b64(hmac.new(SECRET, payload.encode(), hashlib.sha256).digest())
    return payload + "." + signature


def token_user(token: str) -> str | None:
    try:
        payload, signature = token.split(".", 1)
        expected = _b64(hmac.new(SECRET, payload.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(signature, expected):
            return None
        decoded = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        if decoded["exp"] < time.time():
            return None
        return decoded["sub"]
    except (ValueError, KeyError, TypeError, json.JSONDecodeError):
        return None


def hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 310_000)
    return _b64(salt) + "$" + _b64(digest)


def verify_password(password: str, stored: str) -> bool:
    try:
        salt_text, digest_text = stored.split("$", 1)
        salt = base64.urlsafe_b64decode(salt_text + "=" * (-len(salt_text) % 4))
        expected = base64.urlsafe_b64decode(digest_text + "=" * (-len(digest_text) % 4))
        actual = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 310_000)
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


def public_user(row: sqlite3.Row | dict) -> dict:
    return {"id": row["id"], "name": row["name"], "email": row["email"]}


def frame(payload: bytes, opcode: int = 1) -> bytes:
    length = len(payload)
    header = bytearray([0x80 | opcode])
    if length < 126:
        header.append(length)
    elif length < 65536:
        header.append(126)
        header.extend(struct.pack("!H", length))
    else:
        header.append(127)
        header.extend(struct.pack("!Q", length))
    return bytes(header) + payload


def emit(event: str, data: dict, project_id: str | None = None, user_id: str | None = None) -> None:
    packet = frame(json.dumps({"event": event, "data": data}, separators=(",", ":")).encode())
    stale = []
    with CLIENTS_LOCK:
        for sock, client in CLIENTS.items():
            if project_id and project_id not in client["projects"]:
                continue
            if user_id and user_id != client["user_id"]:
                continue
            try:
                sock.sendall(packet)
            except OSError:
                stale.append(sock)
        for sock in stale:
            CLIENTS.pop(sock, None)


def join_project(user_id: str, project_id: str) -> None:
    with CLIENTS_LOCK:
        for client in CLIENTS.values():
            if client["user_id"] == user_id:
                client["projects"].add(project_id)


def add_notification(db: sqlite3.Connection, user_id: str, project_id: str,
                     task_id: str | None, actor_id: str, message: str) -> dict:
    item = {
        "id": uuid.uuid4().hex, "user_id": user_id, "project_id": project_id,
        "task_id": task_id, "actor_id": actor_id, "message": message, "created_at": now(),
    }
    db.execute(
        "INSERT INTO notifications (id,user_id,project_id,task_id,actor_id,message,created_at) "
        "VALUES (:id,:user_id,:project_id,:task_id,:actor_id,:message,:created_at)", item
    )
    emit("notification", item, user_id=user_id)
    return item


class APIError(Exception):
    def __init__(self, status: int, message: str):
        self.status = status
        self.message = message


class Handler(BaseHTTPRequestHandler):
    server_version = "Taskflow/1.0"

    def log_message(self, fmt: str, *args) -> None:
        if os.environ.get("TASKFLOW_LOG"):
            super().log_message(fmt, *args)

    def send_json(self, status: int, data: dict | list) -> None:
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length < 0 or length > 1_000_000:
                raise APIError(413, "Request body is too large.")
            value = json.loads(self.rfile.read(length) or b"{}")
            if not isinstance(value, dict):
                raise APIError(400, "Expected a JSON object.")
            return value
        except (ValueError, json.JSONDecodeError):
            raise APIError(400, "Invalid JSON request.")

    def auth_user(self, db: sqlite3.Connection) -> sqlite3.Row:
        header = self.headers.get("Authorization", "")
        user_id = token_user(header[7:]) if header.startswith("Bearer ") else None
        user = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone() if user_id else None
        if not user:
            raise APIError(401, "Please sign in to continue.")
        return user

    @staticmethod
    def require_project(db: sqlite3.Connection, project_id: str, user_id: str) -> sqlite3.Row:
        project = db.execute(
            "SELECT p.* FROM projects p JOIN project_members m ON m.project_id=p.id "
            "WHERE p.id=? AND m.user_id=?", (project_id, user_id)
        ).fetchone()
        if not project:
            raise APIError(404, "Project not found.")
        return project

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/ws" and self.headers.get("Upgrade", "").lower() == "websocket":
            self.handle_websocket(parsed)
            return
        if parsed.path.startswith("/api/"):
            self.handle_api("GET", parsed.path, {})
            return
        self.serve_static(parsed.path)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        self.handle_api("POST", parsed.path, self.read_json())

    def do_PATCH(self) -> None:
        parsed = urlparse(self.path)
        self.handle_api("PATCH", parsed.path, self.read_json())

    def do_DELETE(self) -> None:
        self.handle_api("DELETE", urlparse(self.path).path, {})

    def serve_static(self, request_path: str) -> None:
        name = "index.html" if request_path in ("/", "") else unquote(request_path).lstrip("/")
        path = (STATIC_DIR / name).resolve()
        if STATIC_DIR.resolve() not in path.parents or not path.is_file():
            self.send_error(404)
            return
        body = path.read_bytes()
        content_type = {
            ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
            ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml",
        }.get(path.suffix, "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_api(self, method: str, path: str, body: dict) -> None:
        try:
            result, status = self.dispatch(method, path, body)
            self.send_json(status, result)
        except APIError as error:
            self.send_json(error.status, {"error": error.message})
        except sqlite3.IntegrityError:
            self.send_json(409, {"error": "That email or project membership already exists."})
        except (sqlite3.Error, OSError) as error:
            print("Request failed:", error)
            self.send_json(500, {"error": "The request could not be completed."})

    def dispatch(self, method: str, path: str, body: dict) -> tuple[dict | list, int]:
        with connect_db() as db:
            if path == "/api/auth/register" and method == "POST":
                name = str(body.get("name", "")).strip()
                email = str(body.get("email", "")).strip().lower()
                password = str(body.get("password", ""))
                if len(name) < 2 or len(name) > 60:
                    raise APIError(400, "Name must be between 2 and 60 characters.")
                if len(email) > 254 or "@" not in email:
                    raise APIError(400, "Enter a valid email address.")
                if len(password) < 8 or len(password) > 128:
                    raise APIError(400, "Password must be at least 8 characters.")
                user_id = uuid.uuid4().hex
                db.execute(
                    "INSERT INTO users (id,name,email,password_hash,created_at) VALUES (?,?,?,?,?)",
                    (user_id, name, email, hash_password(password), now())
                )
                user = db.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
                return {"token": issue_token(user_id), "user": public_user(user)}, 201

            if path == "/api/auth/login" and method == "POST":
                email = str(body.get("email", "")).strip().lower()
                user = db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
                if not user or not verify_password(str(body.get("password", "")), user["password_hash"]):
                    raise APIError(401, "Email or password is incorrect.")
                return {"token": issue_token(user["id"]), "user": public_user(user)}, 200

            user = self.auth_user(db)
            uid = user["id"]
            if path == "/api/me" and method == "GET":
                return public_user(user), 200

            if path == "/api/projects" and method == "GET":
                projects = db.execute(
                    "SELECT p.*, (SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id) task_count "
                    "FROM projects p JOIN project_members m ON m.project_id=p.id "
                    "WHERE m.user_id=? ORDER BY p.created_at DESC", (uid,)
                ).fetchall()
                return [dict(row) for row in projects], 200

            if path == "/api/projects" and method == "POST":
                name = str(body.get("name", "")).strip()
                description = str(body.get("description", "")).strip()
                if not name or len(name) > 100 or len(description) > 1000:
                    raise APIError(400, "A project name is required (100 characters maximum).")
                project_id = uuid.uuid4().hex
                db.execute(
                    "INSERT INTO projects (id,name,description,owner_id,created_at) VALUES (?,?,?,?,?)",
                    (project_id, name, description, uid, now())
                )
                db.execute("INSERT INTO project_members (project_id,user_id,role) VALUES (?,?,?)",
                           (project_id, uid, "owner"))
                project = dict(db.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone())
                emit("project.created", project, user_id=uid)
                return project, 201

            pieces = path.strip("/").split("/")
            if len(pieces) >= 3 and pieces[1] == "projects":
                project_id = pieces[2]
                project = self.require_project(db, project_id, uid)
                if len(pieces) == 3 and method == "GET":
                    members = db.execute(
                        "SELECT u.id,u.name,u.email,m.role FROM users u JOIN project_members m "
                        "ON m.user_id=u.id WHERE m.project_id=? ORDER BY u.name", (project_id,)
                    ).fetchall()
                    tasks = db.execute(
                        "SELECT t.*,u.name assignee_name,c.name creator_name,"
                        "(SELECT COUNT(*) FROM comments cm WHERE cm.task_id=t.id) comment_count "
                        "FROM tasks t LEFT JOIN users u ON u.id=t.assignee_id "
                        "JOIN users c ON c.id=t.created_by WHERE t.project_id=? "
                        "ORDER BY t.created_at", (project_id,)
                    ).fetchall()
                    return {"project": dict(project), "members": [dict(m) for m in members],
                            "tasks": [dict(t) for t in tasks]}, 200
                if len(pieces) == 4 and pieces[3] == "members" and method == "POST":
                    email = str(body.get("email", "")).strip().lower()
                    member = db.execute("SELECT id FROM users WHERE email=?", (email,)).fetchone()
                    if not member:
                        raise APIError(404, "No Taskflow account uses that email yet.")
                    if member["id"] == uid:
                        raise APIError(400, "You are already a member of this project.")
                    db.execute("INSERT INTO project_members (project_id,user_id) VALUES (?,?)",
                               (project_id, member["id"]))
                    join_project(member["id"], project_id)
                    actor = public_user(user)
                    add_notification(db, member["id"], project_id, None, uid,
                                     actor["name"] + " added you to " + project["name"] + ".")
                    emit("member.added", {"user_id": member["id"], "name": email}, project_id)
                    return {"ok": True}, 201

            if path == "/api/tasks" and method == "POST":
                project_id = str(body.get("project_id", ""))
                project = self.require_project(db, project_id, uid)
                title = str(body.get("title", "")).strip()
                assignee_id = body.get("assignee_id") or None
                if not title or len(title) > 160:
                    raise APIError(400, "Task title is required (160 characters maximum).")
                if assignee_id and not db.execute(
                    "SELECT 1 FROM project_members WHERE project_id=? AND user_id=?",
                    (project_id, assignee_id)
                ).fetchone():
                    raise APIError(400, "Choose a member of this project as the assignee.")
                priority = body.get("priority", "medium")
                status = body.get("status", "todo")
                if priority not in PRIORITIES or status not in STATUSES:
                    raise APIError(400, "Invalid task priority or status.")
                task_id, stamp = uuid.uuid4().hex, now()
                db.execute(
                    "INSERT INTO tasks (id,project_id,title,description,status,priority,assignee_id,"
                    "created_by,due_date,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                    (task_id, project_id, title, str(body.get("description", ""))[:2000],
                     status, priority, assignee_id, uid, body.get("due_date") or None, stamp, stamp)
                )
                task = dict(db.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone())
                if assignee_id and assignee_id != uid:
                    add_notification(db, assignee_id, project_id, task_id, uid,
                                     user["name"] + " assigned you \"" + title + "\".")
                emit("task.created", task, project_id)
                return task, 201

            if len(pieces) == 3 and pieces[0] == "api" and pieces[1] == "tasks":
                task = db.execute("SELECT * FROM tasks WHERE id=?", (pieces[2],)).fetchone()
                if not task:
                    raise APIError(404, "Task not found.")
                self.require_project(db, task["project_id"], uid)
                if method == "PATCH":
                    allowed = {"title", "description", "status", "priority", "assignee_id", "due_date"}
                    updates = {key: value for key, value in body.items() if key in allowed}
                    if not updates:
                        raise APIError(400, "There are no task changes to save.")
                    if "title" in updates:
                        updates["title"] = str(updates["title"]).strip()
                        if not updates["title"] or len(updates["title"]) > 160:
                            raise APIError(400, "Task title is required (160 characters maximum).")
                    if "status" in updates and updates["status"] not in STATUSES:
                        raise APIError(400, "Invalid task status.")
                    if "priority" in updates and updates["priority"] not in PRIORITIES:
                        raise APIError(400, "Invalid task priority.")
                    if "assignee_id" in updates and updates["assignee_id"] and not db.execute(
                        "SELECT 1 FROM project_members WHERE project_id=? AND user_id=?",
                        (task["project_id"], updates["assignee_id"])
                    ).fetchone():
                        raise APIError(400, "Choose a member of this project as the assignee.")
                    updates["updated_at"] = now()
                    assignments = ", ".join(key + "=?" for key in updates)
                    db.execute("UPDATE tasks SET " + assignments + " WHERE id=?",
                               list(updates.values()) + [task["id"]])
                    changed = dict(db.execute("SELECT * FROM tasks WHERE id=?", (task["id"],)).fetchone())
                    if updates.get("assignee_id") and updates["assignee_id"] != uid and \
                            updates["assignee_id"] != task["assignee_id"]:
                        add_notification(db, updates["assignee_id"], task["project_id"], task["id"],
                                         uid, user["name"] + " assigned you \"" + changed["title"] + "\".")
                    emit("task.updated", changed, task["project_id"])
                    return changed, 200
                if method == "DELETE":
                    db.execute("DELETE FROM tasks WHERE id=?", (task["id"],))
                    emit("task.deleted", {"id": task["id"]}, task["project_id"])
                    return {"ok": True}, 200

            if len(pieces) == 4 and pieces[0] == "api" and pieces[1] == "tasks" \
                    and pieces[3] == "comments":
                task = db.execute("SELECT * FROM tasks WHERE id=?", (pieces[2],)).fetchone()
                if not task:
                    raise APIError(404, "Task not found.")
                self.require_project(db, task["project_id"], uid)
                if method == "GET":
                    comments = db.execute(
                        "SELECT c.*,u.name user_name FROM comments c JOIN users u ON u.id=c.user_id "
                        "WHERE c.task_id=? ORDER BY c.created_at", (task["id"],)
                    ).fetchall()
                    return [dict(comment) for comment in comments], 200
                if method == "POST":
                    content = str(body.get("content", "")).strip()
                    if not content or len(content) > 2000:
                        raise APIError(400, "Comment must be between 1 and 2,000 characters.")
                    comment = {
                        "id": uuid.uuid4().hex, "task_id": task["id"], "user_id": uid,
                        "user_name": user["name"], "content": content, "created_at": now(),
                    }
                    db.execute(
                        "INSERT INTO comments (id,task_id,user_id,content,created_at) VALUES (?,?,?,?,?)",
                        (comment["id"], task["id"], uid, content, comment["created_at"])
                    )
                    members = db.execute(
                        "SELECT user_id FROM project_members WHERE project_id=? AND user_id!=?",
                        (task["project_id"], uid)
                    ).fetchall()
                    for member in members:
                        add_notification(db, member["user_id"], task["project_id"], task["id"], uid,
                                         user["name"] + " commented on \"" + task["title"] + "\".")
                    emit("comment.created", comment, task["project_id"])
                    return comment, 201

            if path == "/api/notifications" and method == "GET":
                items = db.execute(
                    "SELECT n.*,p.name project_name,u.name actor_name FROM notifications n "
                    "JOIN projects p ON p.id=n.project_id JOIN users u ON u.id=n.actor_id "
                    "WHERE n.user_id=? ORDER BY n.created_at DESC LIMIT 50", (uid,)
                ).fetchall()
                return [dict(item) for item in items], 200

            if path == "/api/notifications/read" and method == "PATCH":
                db.execute("UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL",
                           (now(), uid))
                emit("notifications.read", {}, user_id=uid)
                return {"ok": True}, 200

        raise APIError(404, "That endpoint was not found.")

    def handle_websocket(self, parsed) -> None:
        query = parse_qs(parsed.query)
        user_id = token_user(query.get("token", [""])[0])
        key = self.headers.get("Sec-WebSocket-Key")
        if not user_id or not key or self.headers.get("Sec-WebSocket-Version") != "13":
            self.send_error(401)
            return
        with connect_db() as db:
            if not db.execute("SELECT 1 FROM users WHERE id=?", (user_id,)).fetchone():
                self.send_error(401)
                return
            project_ids = {row["project_id"] for row in db.execute(
                "SELECT project_id FROM project_members WHERE user_id=?", (user_id,)
            )}
        accept = base64.b64encode(hashlib.sha1(
            (key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()
        ).digest()).decode()
        self.send_response(101, "Switching Protocols")
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        self.end_headers()
        self.wfile.flush()
        sock = self.connection
        with CLIENTS_LOCK:
            CLIENTS[sock] = {"user_id": user_id, "projects": project_ids}
        try:
            while True:
                first = sock.recv(2)
                if len(first) != 2:
                    break
                opcode, length = first[0] & 0x0F, first[1] & 0x7F
                if length == 126:
                    length = struct.unpack("!H", self._recv_exact(sock, 2))[0]
                elif length == 127:
                    length = struct.unpack("!Q", self._recv_exact(sock, 8))[0]
                if length > 1_000_000:
                    break
                mask = self._recv_exact(sock, 4) if first[1] & 0x80 else b""
                payload = self._recv_exact(sock, length)
                if mask:
                    payload = bytes(byte ^ mask[index % 4] for index, byte in enumerate(payload))
                if opcode == 8:
                    break
                if opcode == 9:
                    sock.sendall(frame(payload, 10))
        except (OSError, ConnectionError):
            pass
        finally:
            with CLIENTS_LOCK:
                CLIENTS.pop(sock, None)

    @staticmethod
    def _recv_exact(sock: socket.socket, count: int) -> bytes:
        result = bytearray()
        while len(result) < count:
            chunk = sock.recv(count - len(result))
            if not chunk:
                raise ConnectionError("WebSocket connection closed.")
            result.extend(chunk)
        return bytes(result)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main() -> None:
    init_db()
    port = int(os.environ.get("PORT", "8000"))
    server = Server(("0.0.0.0", port), Handler)
    print("Taskflow is running at http://localhost:" + str(port))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Taskflow.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
