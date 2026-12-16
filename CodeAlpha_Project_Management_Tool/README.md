# Taskflow

Taskflow is a lightweight, real-time project management app for teams. Create shared project boards, assign and organize tasks, talk in task threads, and get notified when work moves forward.

## Features

- Email and password sign-up/sign-in with salted PBKDF2 password hashing and signed, expiring authentication tokens.
- Shared projects with member invitations and project-level access checks.
- Kanban boards with To do, In progress, and Done columns.
- Task descriptions, priorities, due dates, assignees, search, filters, and drag-and-drop status changes.
- Task conversations, activity notifications, and live project updates over authenticated WebSockets.
- Responsive interface for desktop, tablet, and mobile.
- SQLite persistence and no third-party runtime dependencies.

## Requirements

- Python 3.10 or later (uses only the Python standard library).

## Run locally

Open this project folder in VS Code, then choose **Terminal → New Terminal**. In the PowerShell terminal, run:

```powershell run
$env:PORT = "8001"
python server.py
```

Keep the terminal open while using the app. Open [http://localhost:8001](http://localhost:8001), create an account, and create a project. To stop the server, press **Ctrl+C** in the terminal.

Make sure the terminal is in the project directory (the directory containing `server.py`). If it opened elsewhere, change to your local project folder first:

```powershell
cd "C:\path\to\CodeAlpha_Project_Management_Tool"
```

Port `8001` is used here because `8000` may already serve another local app. If `8001` is also in use, select an available port:

```powershell
$env:PORT = "8080"
python server.py
```

Then open `http://localhost:8080`. Always use the URL for the port printed in the terminal.

The SQLite database is created automatically as `taskflow.db`. To store it elsewhere:

```powershell
$env:TASKFLOW_DB = "C:\data\taskflow.db"
python server.py
```

Set a stable, private signing secret before deploying. Without one, the app generates a temporary secret at startup and existing sessions will expire when the process restarts:

```powershell
$env:TASKFLOW_SECRET = "replace-with-a-long-random-secret"
python server.py
```

Use HTTPS and a production-ready reverse proxy when exposing the app publicly. Keep the database and signing secret out of source control. The included `.gitignore` excludes local state and secrets.

## Invite teammates

Teammates create their own Taskflow accounts first. Open a project, choose **Share**, and enter the email address associated with their account. Project membership controls access to the board, tasks, and conversations.

## Run tests

```powershell
python -m unittest discover -s tests -v
```

The tests use temporary databases and an ephemeral local server; they do not modify your application database.

## Project layout

```text
.
├── server.py              # HTTP API, SQLite storage, auth, and WebSocket broadcasts
├── static/
│   ├── index.html         # App interface
│   ├── styles.css         # Responsive styling
│   ├── app.js             # UI, API client, and live updates
│   └── favicon.svg
├── tests/
│   └── test_server.py     # API and WebSocket integration tests
├── .gitignore
└── README.md
```

## API overview

All API routes are served from the same origin. After registration or sign-in, send the returned token as `Authorization: Bearer <token>`.

| Method | Route | Description |
| --- | --- | --- |
| `POST` | `/api/auth/register` | Create an account |
| `POST` | `/api/auth/login` | Sign in |
| `GET` | `/api/me` | Get the signed-in user |
| `GET`, `POST` | `/api/projects` | List or create projects |
| `GET` | `/api/projects/{id}` | Get a project, members, and tasks |
| `POST` | `/api/projects/{id}/members` | Add an existing user by email |
| `POST` | `/api/tasks` | Create a task |
| `PATCH`, `DELETE` | `/api/tasks/{id}` | Update or remove a task |
| `GET`, `POST` | `/api/tasks/{id}/comments` | Read or add task comments |
| `GET` | `/api/notifications` | List notifications |
| `PATCH` | `/api/notifications/read` | Mark notifications as read |

The WebSocket endpoint is `/ws?token=<signed-token>`. Connections receive events only for projects the authenticated user belongs to, along with notifications addressed to that user.