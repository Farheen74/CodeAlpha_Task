import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import {
  ArrowDownToLine, ArrowLeft, ArrowRight, AudioLines, Bell, Check, ChevronDown,
  Copy, File, FileText, Link2, LockKeyhole, LogOut, MessageCircle, Mic, MicOff,
  MonitorUp, MoreHorizontal, Paperclip, Plus, Send, ShieldCheck, Sparkles,
  SquarePen, Users, Video, VideoOff, X,
} from "lucide-react";

const api = async (path, token, options = {}) => {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Something went wrong.");
  return result;
};

const bytesToBase64 = (bytes) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};
const base64ToBytes = (value) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const makeRoomKey = () => bytesToBase64(crypto.getRandomValues(new Uint8Array(32)))
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
const makeRoomCode = () => `MEET-${Array.from(crypto.getRandomValues(new Uint8Array(9)), (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase()}`;

async function roomCrypto(key) {
  const raw = base64ToBytes(key.replace(/-/g, "+").replace(/_/g, "/"));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function roomProof(key) {
  const raw = base64ToBytes(key.replace(/-/g, "+").replace(/_/g, "/"));
  return bytesToBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", raw)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function encryptPayload(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const imported = await roomCrypto(key);
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, imported, encoded);
  return `${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(cipher))}`;
}

async function decryptPayload(key, value) {
  const [iv, cipher] = value.split(".");
  const imported = await roomCrypto(key);
  const clear = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(iv) },
    imported,
    base64ToBytes(cipher),
  );
  return JSON.parse(new TextDecoder().decode(clear));
}

function Avatar({ name, small = false }) {
  const initials = name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  return <span className={`avatar ${small ? "avatar-small" : ""}`}>{initials}</span>;
}

function AuthScreen({ onAuth }) {
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const result = await api(`/api/auth/${mode === "register" ? "register" : "login"}`, null, {
        method: "POST",
        body: JSON.stringify(form),
      });
      onAuth(result);
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-glow" />
      <header className="auth-nav"><Brand /><span><LockKeyhole size={15} /> Private by design</span></header>
      <section className="auth-layout">
        <div className="auth-copy">
          <div className="eyebrow"><span className="live-dot" /> YOUR TEAM, IN THE SAME ROOM</div>
          <h1>Make space<br />for <em>good ideas.</em></h1>
          <p>Meet, sketch, share, and make progress together — wherever work takes you.</p>
          <div className="auth-points">
            <span><Video size={16} /> Crystal-clear video</span>
            <span><SquarePen size={16} /> A canvas for every thought</span>
            <span><ShieldCheck size={16} /> Encrypted room sharing</span>
          </div>
          <div className="auth-art" aria-hidden="true">
            <div className="art-tile art-tile-one"><span className="art-orb orb-lilac" /><span className="art-label">Ideas, in motion</span></div>
            <div className="art-tile art-tile-two"><AudioLines size={31} /><span>Connected, naturally.</span></div>
            <div className="art-tile art-tile-three"><div className="mini-avatars"><Avatar name="Mia Chen" small /><Avatar name="Alex Rivera" small /><Avatar name="Sam Lee" small /></div><b>the whole team</b></div>
          </div>
        </div>
        <div className="auth-card">
          <div className="auth-card-heading"><div className="brand-mark"><Sparkles size={19} /></div><div><h2>{mode === "login" ? "Welcome back" : "Find your people"}</h2><p>{mode === "login" ? "Pick up right where you left off." : "Create your account and get together."}</p></div></div>
          <form onSubmit={submit}>
            {mode === "register" && <label>Your name<input autoComplete="name" required minLength="2" maxLength="48" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Jamie Parker" /></label>}
            <label>Email address<input type="email" autoComplete="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="you@company.com" /></label>
            <label>Password<input type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} required minLength={mode === "register" ? 10 : 1} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder={mode === "register" ? "At least 10 characters" : "Your password"} /></label>
            {error && <div className="form-error" role="alert">{error}</div>}
            <button className="button button-primary auth-submit" disabled={busy}>{busy ? "One moment..." : mode === "login" ? "Sign in" : "Create account"} <ArrowRight size={17} /></button>
          </form>
          <p className="auth-switch">{mode === "login" ? "New to Convene?" : "Already have an account?"} <button onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }}>{mode === "login" ? "Create an account" : "Sign in"}</button></p>
          <div className="auth-secure"><ShieldCheck size={15} /> Your meetings are encrypted in transit and in your browser.</div>
        </div>
      </section>
      <footer className="auth-footer"><span>© 2025 Convene Studio</span><span>Made for meaningful work <span className="footer-spark">✳</span></span></footer>
    </main>
  );
}

function Brand() {
  return <div className="brand"><div className="brand-mark"><Sparkles size={18} /></div><span>convene<span className="brand-period">.</span></span></div>;
}

function Dashboard({ user, onJoin, onSignOut, roomCode, setRoomCode, roomKey, setRoomKey }) {
  const [copied, setCopied] = useState(false);

  async function createRoom() {
    const code = makeRoomCode();
    const key = makeRoomKey();
    setRoomCode(code);
    setRoomKey(key);
    const invite = `${location.origin}/#room=${code}&key=${encodeURIComponent(key)}`;
    try {
      await navigator.clipboard.writeText(invite);
      setCopied(true);
      setTimeout(() => setCopied(false), 2400);
    } catch {
      // The room can still be started if clipboard access is unavailable.
    }
    onJoin(code, key, true);
  }

  useEffect(() => {
    const invite = new URLSearchParams(location.hash.slice(1));
    if (invite.get("room") && invite.get("key")) {
      setRoomCode(invite.get("room").toUpperCase());
      setRoomKey(invite.get("key"));
    }
  }, [setRoomCode, setRoomKey]);

  return (
    <main className="dashboard-page">
      <header className="topbar"><Brand /><nav><a className="nav-active" href="#home">Home</a><a href="#features">How it works</a><a href="#security">Security</a></nav><div className="topbar-user"><button className="icon-button notification-button" aria-label="Notifications"><Bell size={18} /><i /></button><span className="topbar-divider" /><Avatar name={user.name} small /><span className="topbar-name">{user.name.split(" ")[0]}</span><button className="icon-button signout-button" onClick={onSignOut} title="Sign out"><LogOut size={17} /></button></div></header>
      <section className="dashboard-hero">
        <div className="hero-content">
          <div className="eyebrow"><span className="live-dot" /> YOUR SPACE TO CONNECT</div>
          <h1>Good things happen<br />when we <em>get together.</em></h1>
          <p>Start a room or jump into the conversation.<br />Your next great idea is just around the corner.</p>
          <div className="hero-actions"><button className="button button-primary" onClick={createRoom}><Plus size={18} /> Start a new room <ArrowRight size={16} /></button><span className="hero-or">or</span><div className="join-inline"><input aria-label="Room code" placeholder="Room code" value={roomCode} onChange={(e) => setRoomCode(e.target.value.toUpperCase())} /><input type="password" aria-label="Room invite key" placeholder="Invite key" value={roomKey} onChange={(e) => setRoomKey(e.target.value)} /><button className="button button-quiet" onClick={() => onJoin(roomCode, roomKey)} disabled={!roomCode.trim()}>Join <ArrowRight size={16} /></button></div></div>
          <p className={`invite-hint ${copied ? "invite-copied" : ""}`}><ShieldCheck size={14} /> {copied ? "Invite link copied — share it with your team." : "Your room invite includes a private encryption key."}</p>
        </div>
        <div className="hero-visual" aria-hidden="true">
          <div className="visual-orbit orbit-a" /><div className="visual-orbit orbit-b" />
          <div className="visual-card visual-main"><div className="visual-person person-one"><div className="person-face">MC</div><span>Mia Chen</span></div><div className="visual-person person-two"><div className="person-face">AR</div><span>Alex Rivera</span></div><div className="call-pill"><span className="live-dot" /> team sync <span>08:42</span></div><div className="floating-note"><span>✦</span> Love this direction!</div><div className="visual-controls"><i /><i /><i /><b><Mic size={14} /></b><b><Video size={14} /></b></div></div>
          <div className="visual-tag tag-top"><span className="tag-spark">✳</span> real conversations</div><div className="visual-tag tag-bottom"><LockKeyhole size={13} /> end-to-end feeling</div>
        </div>
      </section>
      <section className="dashboard-features" id="features">
        <div className="section-title"><div><div className="eyebrow">EVERYTHING IN ONE PLACE</div><h2>More than just a meeting.</h2></div><span>Less switching. More making.</span></div>
        <div className="feature-grid">
          <Feature icon={<Video />} number="01" title="Face to face" text="Natural, low-latency video that makes distance feel a little smaller." tone="mint" />
          <Feature icon={<SquarePen />} number="02" title="Think out loud" text="A shared whiteboard for sketches, plans, and happy accidents." tone="lilac" />
          <Feature icon={<Paperclip />} number="03" title="Pass it around" text="Share files and notes without leaving the room." tone="peach" />
          <Feature icon={<ShieldCheck />} number="04" title="Privacy, built in" text="Your shared messages and files are encrypted before they leave your browser." tone="blue" />
        </div>
      </section>
      <footer className="dashboard-footer"><Brand /><span>Made for meaningful work <span className="footer-spark">✳</span></span><span>Secure by default · Built for humans</span></footer>
    </main>
  );
}

function Feature({ icon, number, title, text, tone }) {
  return <article className="feature-card"><div className={`feature-icon ${tone}`}>{icon}</div><span className="feature-number">{number}</span><h3>{title}</h3><p>{text}</p></article>;
}

function VideoTile({ name, stream, muted, local, videoOff }) {
  const videoRef = useRef(null);
  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream || null;
  }, [stream]);
  return (
    <div className={`video-tile ${local ? "local-tile" : ""}`}>
      {stream && !videoOff ? <video ref={videoRef} autoPlay playsInline muted={muted} /> : <div className="video-placeholder"><Avatar name={name} /></div>}
      <div className="tile-gradient" /><div className="tile-name"><Avatar name={name} small /><span>{name}{local ? " (you)" : ""}</span>{local && <span className="you-badge">YOU</span>}</div>
      {!local && <div className="tile-audio"><AudioLines size={15} /></div>}
      {local && <div className="tile-quality"><span /> HD</div>}
    </div>
  );
}

function Whiteboard({ socket, roomKey, warning }) {
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const path = useRef([]);
  const [color, setColor] = useState("#a78bfa");

  const drawPath = useCallback((points, strokeColor) => {
    const canvas = canvasRef.current;
    if (!canvas || points.length < 2) return;
    const context = canvas.getContext("2d");
    const rect = canvas.getBoundingClientRect();
    context.strokeStyle = strokeColor;
    context.lineWidth = 3;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(points[0].x * canvas.width, points[0].y * canvas.height);
    for (const point of points.slice(1)) context.lineTo(point.x * canvas.width, point.y * canvas.height);
    context.stroke();
  }, []);

  useEffect(() => {
    if (!socket) return;
    const onStroke = async ({ payload }) => {
      try {
        const stroke = await decryptPayload(roomKey, payload);
        drawPath(stroke.points, stroke.color);
      } catch {
        warning("A whiteboard update couldn't be decrypted. Check that you joined with the right invite.");
      }
    };
    socket.on("board:stroke", onStroke);
    return () => socket.off("board:stroke", onStroke);
  }, [socket, roomKey, drawPath, warning]);

  function pointFromEvent(event) {
    const rect = canvasRef.current.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
  }
  function start(event) {
    drawing.current = true;
    path.current = [pointFromEvent(event)];
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event) {
    if (!drawing.current) return;
    path.current.push(pointFromEvent(event));
    if (path.current.length > 1) drawPath(path.current.slice(-2), color);
  }
  async function stop() {
    if (!drawing.current) return;
    drawing.current = false;
    if (path.current.length > 1) {
      try { socket.emit("board:stroke", { payload: await encryptPayload(roomKey, { points: path.current, color }) }); }
      catch { warning("Couldn't encrypt the whiteboard update."); }
    }
  }
  function clearBoard() {
    const canvas = canvasRef.current;
    if (canvas) canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
    path.current = [];
  }

  return <div className="board-panel"><div className="board-toolbar"><div><span className="panel-kicker">SHARED SPACE</span><h2>Whiteboard</h2></div><div className="board-tools"><span>Pen</span>{["#a78bfa", "#81d8c3", "#f6a17b", "#f3ca72"].map((item) => <button key={item} className={`color-dot ${color === item ? "selected" : ""}`} style={{ "--dot": item }} onClick={() => setColor(item)} aria-label={`Use ${item}`} />)}<span className="tool-divider" /><button className="clear-board" onClick={clearBoard}>Clear</button></div></div><div className="canvas-wrap"><canvas ref={canvasRef} width="1200" height="760" onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop} /><div className="canvas-tip"><Sparkles size={14} /> Start sketching — everyone in the room can see it</div></div></div>;
}

function Meeting({ user, token, room, roomKey, createRoom, onLeave }) {
  const [socket, setSocket] = useState(null);
  const [localStream, setLocalStream] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [muted, setMuted] = useState(false);
  const [videoOff, setVideoOff] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [tab, setTab] = useState("chat");
  const [boardOpen, setBoardOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [files, setFiles] = useState([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [inviteCopied, setInviteCopied] = useState(false);
  const peers = useRef(new Map());
  const pendingCandidates = useRef(new Map());
  const screenStream = useRef(null);
  const localRef = useRef(null);
  const messageEnd = useRef(null);
  const socketRef = useRef(null);
  const warning = useCallback((text) => {
    setToast(text);
    setTimeout(() => setToast(""), 3800);
  }, []);

  useEffect(() => {
    let active = true;
    let connection;
    let stream;
    localRef.current = null;
    setLocalStream(null);
    const mediaPromise = navigator.mediaDevices?.getUserMedia({ audio: true, video: true })
      .catch(() => {
        if (active) warning("Camera or microphone permission was denied. You can still join and listen.");
        return null;
      }) || Promise.resolve(null);
    if (!navigator.mediaDevices?.getUserMedia) warning("Camera and microphone access isn't available in this browser.");
    Promise.resolve(mediaPromise).then((result) => {
      if (!active || !result) { result?.getTracks().forEach((track) => track.stop()); return; }
      stream = result;
      localRef.current = result;
      setLocalStream(result);
      peers.current.forEach((pc) => {
        for (const track of result.getTracks()) {
          if (!pc.getSenders().some((sender) => sender.track?.kind === track.kind)) {
            pc.addTrack(track, result);
          }
        }
      });
    });

    connection = io({ auth: { token } });
    socketRef.current = connection;
    setSocket(connection);
    connection.on("connect", () => {
      roomProof(roomKey).then((proof) => {
        const join = () => connection.emit("room:join", { room, proof }, (result) => {
          if (result?.error) { warning(result.error); onLeave(); return; }
          setParticipants(result.peers.map((peer) => ({ ...peer, stream: null })));
          Promise.resolve(mediaPromise).then((media) => {
            if (!media) return;
            for (const peer of result.peers) createOffer(peer.id, media, connection);
          });
        });
        if (createRoom) {
          connection.emit("room:create", { room, proof }, (result) => {
            if (result?.error) { warning(result.error); onLeave(); return; }
            join();
          });
        } else {
          join();
        }
      }).catch(() => {
        warning("Couldn't prepare the private room key.");
        onLeave();
      });
    });
    connection.on("connect_error", () => warning("Couldn't connect securely. Please sign in again."));
    connection.on("peer:joined", ({ id, name }) => {
      setParticipants((current) => current.some((peer) => peer.id === id) ? current : [...current, { id, name, stream: null }]);
    });
    connection.on("peer:left", ({ id }) => {
      peers.current.get(id)?.close();
      peers.current.delete(id);
      pendingCandidates.current.delete(id);
      setParticipants((current) => current.filter((peer) => peer.id !== id));
    });
    connection.on("peer:signal", async ({ from, description, candidate }) => {
      let pc = peers.current.get(from);
      if (!pc) pc = makePeer(from, connection);
      try {
        if (description) {
          if (description.type === "offer") await mediaPromise;
          await pc.setRemoteDescription(description);
          const candidates = pendingCandidates.current.get(from) || [];
          pendingCandidates.current.delete(from);
          for (const item of candidates) await pc.addIceCandidate(item);
          if (description.type === "offer") {
            if (localRef.current) localRef.current.getTracks().forEach((track) => pc.addTrack(track, localRef.current));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            connection.emit("peer:signal", { to: from, description: pc.localDescription });
          }
        }
        if (candidate) {
          if (pc.remoteDescription) {
            await pc.addIceCandidate(candidate);
          } else {
            const queued = pendingCandidates.current.get(from) || [];
            queued.push(candidate);
            pendingCandidates.current.set(from, queued);
          }
        }
      } catch {
        warning("A participant connection needs to be retried.");
      }
    });
    connection.on("chat:message", async (entry) => {
      try {
        const content = await decryptPayload(roomKey, entry.payload);
        setMessages((current) => [...current, { ...content, id: `${entry.sender.id}-${entry.sentAt}`, sender: entry.sender.name, own: false }]);
      } catch { warning("A message couldn't be decrypted. Check that you joined with the right invite."); }
    });
    connection.on("file:share", async (entry) => {
      try {
        const file = await decryptPayload(roomKey, entry.payload);
        setFiles((current) => [{ ...file, id: `${entry.sender.id}-${entry.sentAt}`, sender: entry.sender.name }, ...current]);
      } catch { warning("A shared file couldn't be decrypted. Check that you joined with the right invite."); }
    });
    return () => {
      active = false;
      connection.emit("room:leave");
      connection.disconnect();
      peers.current.forEach((peer) => peer.close());
      peers.current.clear();
      pendingCandidates.current.clear();
      stream?.getTracks().forEach((track) => track.stop());
      screenStream.current?.getTracks().forEach((track) => track.stop());
      clearInterval(window.__meetingClock);
      if (localRef.current === stream) localRef.current = null;
    };

    function makePeer(id, currentSocket) {
      const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
      peers.current.set(id, pc);
      if (localRef.current) localRef.current.getTracks().forEach((track) => pc.addTrack(track, localRef.current));
      pc.onicecandidate = (event) => {
        if (event.candidate) currentSocket.emit("peer:signal", { to: id, candidate: event.candidate });
      };
      pc.ontrack = (event) => {
        setParticipants((current) => current.map((peer) => peer.id === id ? { ...peer, stream: event.streams[0] } : peer));
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed") warning("A video connection failed. Check your network and try rejoining.");
      };
      return pc;
    }
    async function createOffer(id, media, currentSocket) {
      const pc = makePeer(id, currentSocket);
      if (!localRef.current) media.getTracks().forEach((track) => pc.addTrack(track, media));
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        currentSocket.emit("peer:signal", { to: id, description: pc.localDescription });
      } catch { warning("Couldn't start a video connection."); }
    }
  }, [token, room, roomKey, createRoom, onLeave, warning]);

  useEffect(() => {
    messageEnd.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function sendMessage(event) {
    event?.preventDefault();
    const text = message.trim();
    if (!text || !socketRef.current) return;
    setMessage("");
    const content = { text, time: new Date().toISOString() };
    try {
      const payload = await encryptPayload(roomKey, content);
      socketRef.current.emit("chat:message", { payload });
      setMessages((current) => [...current, { ...content, id: crypto.randomUUID(), sender: user.name, own: true }]);
    } catch { warning("Couldn't encrypt that message."); }
  }

  async function shareFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) { warning("Files must be 3 MB or smaller."); return; }
    setBusy(true);
    try {
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error("Couldn't read that file."));
        reader.readAsDataURL(file);
      });
      const payload = await encryptPayload(roomKey, { name: file.name, type: file.type || "application/octet-stream", data, size: file.size });
      socketRef.current.emit("file:share", { payload });
      setFiles((current) => [{ name: file.name, type: file.type, data, size: file.size, sender: user.name, id: crypto.randomUUID() }, ...current]);
    } catch (error) { warning(error.message || "Couldn't share that file."); }
    finally { setBusy(false); }
  }

  async function toggleScreenShare() {
    try {
      if (sharing) {
        const cameraTrack = localRef.current?.getVideoTracks()[0];
        peers.current.forEach((pc) => {
          const sender = pc.getSenders().find((item) => item.track?.kind === "video");
          if (sender && cameraTrack) sender.replaceTrack(cameraTrack);
        });
        screenStream.current?.getTracks().forEach((track) => track.stop());
        screenStream.current = null;
        setSharing(false);
        return;
      }
      const capture = await navigator.mediaDevices.getDisplayMedia({ video: true });
      screenStream.current = capture;
      const screenTrack = capture.getVideoTracks()[0];
      peers.current.forEach((pc) => {
        const sender = pc.getSenders().find((item) => item.track?.kind === "video");
        if (sender) sender.replaceTrack(screenTrack);
      });
      screenTrack.onended = () => {
        const cameraTrack = localRef.current?.getVideoTracks()[0];
        peers.current.forEach((pc) => {
          const sender = pc.getSenders().find((item) => item.track?.kind === "video");
          if (sender && cameraTrack) sender.replaceTrack(cameraTrack);
        });
        screenStream.current?.getTracks().forEach((track) => track.stop());
        screenStream.current = null;
        setSharing(false);
      };
      setSharing(true);
    } catch (error) {
      if (error.name !== "NotAllowedError") warning("Screen sharing isn't available right now.");
    }
  }

  async function copyInvite() {
    const url = `${location.origin}/#room=${room}&key=${encodeURIComponent(roomKey)}`;
    try {
      await navigator.clipboard.writeText(url);
      setInviteCopied(true);
      setTimeout(() => setInviteCopied(false), 2200);
    } catch { warning("Couldn't access the clipboard. Copy the invite from your browser address bar."); }
  }

  function toggleMute() {
    const next = !muted;
    localStream?.getAudioTracks().forEach((track) => { track.enabled = !next; });
    setMuted(next);
  }
  function toggleVideo() {
    const next = !videoOff;
    localStream?.getVideoTracks().forEach((track) => { track.enabled = !next; });
    setVideoOff(next);
  }
  function downloadFile(file) {
    const link = document.createElement("a");
    link.href = file.data;
    link.download = file.name;
    link.click();
  }

  return (
    <main className="meeting-page">
      <header className="meeting-topbar"><div className="meeting-brand"><button className="back-button" onClick={onLeave} aria-label="Leave meeting"><ArrowLeft size={18} /></button><Brand /><span className="meeting-divider" /><span className="meeting-room-name">Team brainstorm</span><button className="room-code-chip" onClick={copyInvite}><span className="live-dot" /> {room} <Copy size={13} /></button></div><div className="meeting-top-right"><span className="encrypted-label"><LockKeyhole size={14} /> Encrypted room</span><button className="button button-invite" onClick={copyInvite}>{inviteCopied ? <Check size={16} /> : <Link2 size={16} />}{inviteCopied ? "Copied" : "Invite people"}</button><button className="icon-button" aria-label="Meeting options"><MoreHorizontal size={19} /></button></div></header>
      <div className="meeting-body">
        <section className="meeting-main">
          <div className="meeting-heading"><div><div className="eyebrow"><span className="live-dot" /> LIVE ROOM <span className="meeting-time">{new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span></div><h1>A little room for <em>big ideas.</em></h1></div><button className="people-count"><Users size={15} /> {participants.length + 1} here <ChevronDown size={14} /></button></div>
          {boardOpen ? <Whiteboard socket={socket} roomKey={roomKey} warning={warning} /> : (
            <div className={`video-grid ${participants.length === 0 ? "video-grid-empty" : ""}`}>
              <VideoTile name={user.name} stream={localStream} muted local videoOff={videoOff} />
              {participants.map((participant) => <VideoTile key={participant.id} name={participant.name} stream={participant.stream} />)}
              {participants.length === 0 && <div className="waiting-card"><div className="waiting-orbit"><Users size={23} /></div><h3>Your room is ready.</h3><p>Send your invite and let the good ideas in.</p><button className="button button-quiet" onClick={copyInvite}><Copy size={15} /> Copy invite link</button></div>}
              <div className="media-status"><span className={!muted ? "status-on" : ""}><Mic size={13} /></span><span className={!videoOff ? "status-on" : ""}><Video size={13} /></span></div>
            </div>
          )}
          <div className="meeting-controls">
            <div className="control-group"><button className={`call-control ${muted ? "control-muted" : ""}`} onClick={toggleMute} aria-label={muted ? "Turn microphone on" : "Mute microphone"}>{muted ? <MicOff size={19} /> : <Mic size={19} />}<span>{muted ? "Unmute" : "Mute"}</span></button><button className={`call-control ${videoOff ? "control-muted" : ""}`} onClick={toggleVideo} aria-label={videoOff ? "Turn camera on" : "Turn camera off"}>{videoOff ? <VideoOff size={19} /> : <Video size={19} />}<span>{videoOff ? "Start video" : "Stop video"}</span></button><button className={`call-control ${sharing ? "control-selected" : ""}`} onClick={toggleScreenShare}><MonitorUp size={19} /><span>{sharing ? "Stop sharing" : "Share screen"}</span></button><button className={`call-control ${boardOpen ? "control-selected" : ""}`} onClick={() => setBoardOpen(!boardOpen)}><SquarePen size={19} /><span>{boardOpen ? "Video grid" : "Whiteboard"}</span></button></div>
            <button className="leave-button" onClick={onLeave}><span>Leave room</span><ArrowRight size={16} /></button>
          </div>
        </section>
        <aside className="side-panel">
          <div className="panel-tabs"><button className={tab === "chat" ? "tab-active" : ""} onClick={() => setTab("chat")}><MessageCircle size={16} /> Chat <span>{messages.length || ""}</span></button><button className={tab === "files" ? "tab-active" : ""} onClick={() => setTab("files")}><Paperclip size={16} /> Files <span>{files.length || ""}</span></button></div>
          {tab === "chat" && <><div className="chat-intro"><div className="chat-lock"><LockKeyhole size={15} /></div><div><b>Room chat</b><span>Messages are encrypted in your browser.</span></div></div><div className="message-list">{messages.length === 0 ? <div className="chat-empty"><div className="chat-empty-icon"><MessageCircle size={22} /></div><b>Make the first move.</b><p>Say hello, share a thought, get things going.</p><span>✦</span></div> : messages.map((entry) => <div key={entry.id} className={`message ${entry.own ? "message-own" : ""}`}><Avatar name={entry.sender} small /><div className="message-content"><div className="message-meta"><b>{entry.own ? "You" : entry.sender}</b><span>{new Date(entry.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span></div><div className="message-bubble">{entry.text}</div></div></div>)}<div ref={messageEnd} /></div><form className="message-composer" onSubmit={sendMessage}><div className="composer-box"><textarea value={message} onChange={(e) => setMessage(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); } }} placeholder="Write a message..." rows="1" /><div className="composer-actions"><span><LockKeyhole size={12} /> Encrypted</span><button className="send-button" type="submit" disabled={!message.trim()} aria-label="Send message"><Send size={15} /></button></div></div><span className="composer-hint">Press <kbd>Enter</kbd> to send · <kbd>Shift + Enter</kbd> for a new line</span></form></>}
          {tab === "files" && <div className="files-panel"><div className="files-heading"><div><span className="panel-kicker">ROOM SHARES</span><h2>Shared files</h2></div><label className="upload-button"><Plus size={16} /> Add file<input type="file" onChange={shareFile} disabled={busy} /></label></div><p className="files-subtitle">Files are encrypted before sharing · up to 3 MB</p>{files.length === 0 ? <div className="files-empty"><div><FileText size={23} /></div><b>Nothing shared yet.</b><span>Drop a file in the room to get started.</span><label className="button button-quiet"><Paperclip size={15} /> Choose a file<input type="file" onChange={shareFile} disabled={busy} /></label></div> : <div className="file-list">{files.map((file) => <article key={file.id} className="file-item"><div className="file-icon"><File size={18} /></div><div className="file-details"><b title={file.name}>{file.name}</b><span>{formatBytes(file.size)} · {file.sender}</span></div><button className="icon-button" onClick={() => downloadFile(file)} aria-label={`Download ${file.name}`}><ArrowDownToLine size={17} /></button></article>)}</div>}</div>}
          <div className="panel-footer"><ShieldCheck size={14} /> Private to this room <span>·</span> Protected with AES-GCM</div>
        </aside>
      </div>
      {toast && <div className="toast" role="status">{toast}<button onClick={() => setToast("")} aria-label="Dismiss"><X size={14} /></button></div>}
    </main>
  );
}

function formatBytes(bytes) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem("convene.token"));
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(Boolean(localStorage.getItem("convene.token")));
  const [roomCode, setRoomCode] = useState("");
  const [roomKey, setRoomKey] = useState("");
  const [meeting, setMeeting] = useState(false);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [error, setError] = useState("");
  const finishLeave = useCallback(() => setMeeting(false), []);

  useEffect(() => {
    if (!token) { setLoading(false); return; }
    let cancelled = false;
    api("/api/auth/me", token).then(({ user: current }) => {
      if (!cancelled) setUser(current);
    }).catch(() => {
      localStorage.removeItem("convene.token");
      if (!cancelled) { setToken(null); setUser(null); }
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [token]);

  function completeAuth(result) {
    localStorage.setItem("convene.token", result.token);
    setToken(result.token);
    setUser(result.user);
  }
  function signOut() {
    localStorage.removeItem("convene.token");
    setToken(null);
    setUser(null);
    setMeeting(false);
  }
  function enterRoom(code, key, create = false) {
    const normalized = code.trim().toUpperCase();
    if (!/^[A-Z0-9-]{4,24}$/.test(normalized)) { setError("Enter a valid room code."); return; }
    if (!key || key.length < 20) { setError("Use the full invite link to securely join this room."); return; }
    setError("");
    setRoomCode(normalized);
    setRoomKey(key);
    setCreatingRoom(create);
    setMeeting(true);
  }

  if (loading) return <div className="loading-screen"><Brand /><span className="loading-spinner" /></div>;
  if (!user || !token) return <AuthScreen onAuth={completeAuth} />;
  if (meeting) return <Meeting user={user} token={token} room={roomCode} roomKey={roomKey} createRoom={creatingRoom} onLeave={finishLeave} />;
  return <><Dashboard user={user} onJoin={enterRoom} onSignOut={signOut} roomCode={roomCode} setRoomCode={setRoomCode} roomKey={roomKey} setRoomKey={setRoomKey} />{error && <div className="toast dashboard-toast" role="alert">{error}<button onClick={() => setError("")} aria-label="Dismiss"><X size={14} /></button></div>}</>;
}
