# Convene

**A little room for big ideas.** Convene is a video meeting and collaboration app with a Python backend. Meet face to face, share a screen, chat, exchange files, and sketch together.

## Features

- Multi-person WebRTC audio and video calls for up to eight people per room.
- Screen sharing during a call.
- Room chat and file sharing (files up to 3 MB).
- Shared whiteboard with real-time drawing.
- Account registration and sign-in with bcrypt password hashes and 12-hour JWTs.
- AES-GCM encryption in the browser for room messages, files, and whiteboard strokes.

## Run the app — no Node.js required

### Requirements

- Python 3.10 or newer
- A modern browser with WebRTC and Web Crypto support

### Install Python dependencies

From the project directory, create and activate a virtual environment.

**Windows PowerShell:**

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
```

**macOS/Linux:**

```bash
python3 -m venv .venv
source .venv/bin/activate
```

Install the backend dependencies:

```bash
python -m pip install -r requirements.txt
```

Create `.env` from the template. In Windows PowerShell, use `Copy-Item .env.example .env`; on macOS/Linux, use `cp .env.example .env`.

Set `JWT_SECRET` in `.env` to a unique random value of at least 32 characters. Generate one with Python:

```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

### Start

On Windows, the quickest option is to double-click `run.bat` (or run `.\run.bat` in PowerShell). It creates the Python virtual environment, installs the requirements on first run, creates `.env` with a random signing secret if needed, and launches the app.

Leave the terminal window open while using the app. Press **Ctrl+C** in that window to stop the server. Do not start a second copy while one is already running.

On any platform, once dependencies and `.env` are set up:

```bash
python app.py
```

Open [http://localhost:4000](http://localhost:4000), create an account, and select **Start a new room**. Share the complete private invite link with the people you want to join; the room code by itself is not enough.

The Python ASGI server serves the prebuilt frontend in `dist/` and the API/Socket.IO backend on port `4000` by default. Configure `PORT` and `CLIENT_ORIGIN` in `.env` if needed. The frontend source is in `src/`; rebuilding that source is optional and requires the separate Vite toolchain, but is not needed to install, run, or use the app.

## How it works

- **Backend:** FastAPI and Python Socket.IO run together as an ASGI application.
- **Media:** browsers exchange WebRTC audio/video directly. Socket.IO handles authenticated signaling and room events.
- **Room privacy:** each room has a random 256-bit key carried in the invite link fragment. The server validates a SHA-256 commitment to the key, not the key itself. The browser encrypts messages, files, and whiteboard strokes with AES-GCM before relay.
- **Accounts:** bcrypt password hashes and signed JWTs; accounts are stored in `server/data/users.json`, created on first start.
- **Passwords:** 10–128 characters, up to 72 UTF-8 bytes (the bcrypt input limit).

## Security and deployment notes

- Keep invite links private: anyone with the full link can access the room while it is active.
- WebRTC media is protected by DTLS-SRTP. Use HTTPS in production to protect sign-in, signaling, and invites in transit.
- This is a learning/demo project, not a hardened production service. Before production, use a managed database, add rate limiting and monitoring, review account/session storage, and arrange appropriate backups and retention.
- The default WebRTC configuration uses a public STUN server. Some networks require a TURN relay. Set up a trusted TURN provider and HTTPS for production.
- Room keys are held in server memory, so restarting the server ends active rooms.
- Google Fonts are loaded by the browser from Google Fonts.

## Project structure

```text
.
├── app.py              Python API, authentication, and Socket.IO server
├── requirements.txt    Python runtime dependencies
├── dist/               Prebuilt browser app served by Python
├── src/                React frontend source
├── server/data/        Local account store (created at runtime)
├── .env.example        Configuration template
└── package.json        Optional frontend rebuild tooling only
```

## Troubleshooting

- **Python dependency errors:** activate the project virtual environment and run `python -m pip install -r requirements.txt` again.
- **Port 4000 is already in use (`WinError 10048`):** another copy of Convene or another app is already using the port. Open [http://localhost:4000](http://localhost:4000) if Convene is already running. Otherwise, stop the other server with **Ctrl+C** before starting Convene again.
- **pip upgrade notice:** this is informational and does not prevent the app from running.
- **Missing frontend:** make sure the `dist/` folder and its `assets/` files are present.
- **Camera or microphone unavailable:** allow browser permissions. Camera access generally requires `localhost` or HTTPS.
- **Participants cannot connect:** allow WebRTC traffic through the network or configure a TURN relay.
- **Invite expired or invalid:** create a new room and share its new invite link.
