(() => {
  "use strict";

  const $ = (selector) => document.querySelector(selector);
  const state = {
    token: localStorage.getItem("taskflow-token"),
    user: null,
    projects: [],
    project: null,
    members: [],
    tasks: [],
    notifications: [],
    overviewSelected: false,
    socket: null,
    reconnectTimer: null,
    currentTaskId: null,
    busy: false,
  };
  const statusLabels = { todo: "To do", in_progress: "In progress", done: "Done" };
  let toastTimer;

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[char]);
  }

  async function api(path, options = {}) {
    const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    const response = await fetch(`/api${path}`, {
      ...options,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401 && !path.startsWith("/auth/")) signOut(false);
      throw new Error(data.error || "Something went wrong. Please try again.");
    }
    return data;
  }

  function toast(message) {
    const element = $("#toast");
    element.textContent = message;
    element.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove("show"), 2800);
  }

  function setAuthError(message = "") {
    $("#auth-error").textContent = message;
  }

  function setAuthMode(createAccount) {
    $("#auth-form").dataset.mode = createAccount ? "register" : "login";
    $("#name-field").classList.toggle("hidden", !createAccount);
    $("#auth-name").required = createAccount;
    $("#auth-password").autocomplete = createAccount ? "new-password" : "current-password";
    $("#auth-title").textContent = createAccount ? "Make yourself at home" : "Welcome back";
    $("#auth-subtitle").textContent = createAccount
      ? "A little space for your team's next big thing."
      : "Pick up right where your team left off.";
    $("#auth-submit").innerHTML = createAccount
      ? 'Create your account <span>→</span>' : 'Sign in <span>→</span>';
    $("#auth-switch-copy").textContent = createAccount ? "Already have an account?" : "New to Taskflow?";
    $("#auth-switch").textContent = createAccount ? "Sign in" : "Create an account";
    setAuthError();
  }

  function showWorkspace(visible) {
    $("#auth-screen").classList.toggle("hidden", visible);
    $("#app-shell").classList.toggle("hidden", !visible);
  }

  function signOut(showMessage = true) {
    state.token = null;
    state.user = null;
    localStorage.removeItem("taskflow-token");
    if (state.socket) state.socket.close();
    clearTimeout(state.reconnectTimer);
    showWorkspace(false);
    setAuthMode(false);
    if (showMessage) toast("You've signed out. See you soon!");
  }

  function initials(name) {
    return String(name || "?").trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
  }

  function formatDate(value, options = { month: "short", day: "numeric" }) {
    if (!value) return "";
    const date = new Date(`${value.slice(0, 10)}T12:00:00`);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, options);
  }

  function relativeTime(value) {
    const difference = Math.max(0, Date.now() - new Date(value).getTime());
    const minutes = Math.floor(difference / 60000);
    if (minutes < 1) return "Just now";
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return days < 7 ? `${days}d ago` : formatDate(value);
  }

  function setToday() {
    const today = new Date();
    $("#today-label").textContent = today.toLocaleDateString(undefined, {
      weekday: "long", month: "long", day: "numeric",
    }).toUpperCase();
    const hour = today.getHours();
    const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
    $("#page-title").innerHTML = `${greeting} <span class="wave">✦</span>`;
  }

  function renderIdentity() {
    const user = state.user;
    $("#sidebar-user-name").textContent = user.name;
    $("#sidebar-user-email").textContent = user.email;
    $("#sidebar-avatar").textContent = initials(user.name);
    $("#top-avatar").textContent = initials(user.name);
    $("#comment-avatar").textContent = initials(user.name);
  }

  function renderProjects() {
    const container = $("#project-list");
    if (!state.projects.length) {
      container.innerHTML = '<p class="project-list-empty">Your projects will show up here.</p>';
      return;
    }
    container.innerHTML = state.projects.map((project, index) => `
      <button class="project-link ${state.project?.id === project.id ? "active" : ""}" data-project="${escapeHtml(project.id)}">
        <span class="project-bullet project-color-${index % 4}"></span>
        <span>${escapeHtml(project.name)}</span><span class="project-count">${Number(project.task_count) || 0}</span>
      </button>`).join("");
  }

  function renderStats(allTasks) {
    const open = allTasks.filter((task) => task.status !== "done");
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const nextWeek = new Date(today);
    nextWeek.setDate(nextWeek.getDate() + 7);
    const dueSoon = open.filter((task) => {
      if (!task.due_date) return false;
      const due = new Date(`${task.due_date.slice(0, 10)}T00:00:00`);
      return due >= today && due <= nextWeek;
    });
    $("#stat-projects").textContent = state.projects.length;
    $("#stat-open").textContent = open.length;
    $("#stat-due").textContent = dueSoon.length;
    $("#stat-done").textContent = allTasks.filter((task) => task.status === "done").length;
  }

  function renderBoard() {
    const board = $("#board");
    const search = $("#task-search").value.trim().toLowerCase();
    const priority = $("#priority-filter").value;
    const assignee = $("#assignee-filter").value;
    const tasks = state.tasks.filter((task) => {
      const matchesSearch = !search || `${task.title} ${task.description || ""}`.toLowerCase().includes(search);
      return matchesSearch && (!priority || task.priority === priority) &&
        (!assignee || task.assignee_id === assignee);
    });
    $("#task-total").textContent = state.tasks.length;
    const columns = [
      { key: "todo", title: "To do", className: "column-todo" },
      { key: "in_progress", title: "In progress", className: "column-progress" },
      { key: "done", title: "Done", className: "column-done" },
    ];
    board.innerHTML = columns.map((column) => {
      const items = tasks.filter((task) => task.status === column.key);
      return `<section class="board-column ${column.className}" data-status="${column.key}">
        <div class="column-heading"><span class="column-indicator"></span><strong>${column.title}</strong>
          <span class="column-count">${items.length}</span>
          <button class="column-add" data-add-status="${column.key}" aria-label="Add task to ${column.title}" title="Add task">+</button>
        </div>
        <div class="task-list" data-drop-status="${column.key}">
          ${items.length ? items.map(renderTaskCard).join("") : '<div class="empty-column">Drop a task here, or make a fresh start.</div>'}
        </div>
      </section>`;
    }).join("");
    board.classList.toggle("hidden", !state.project);
    $("#project-empty").classList.toggle("hidden", !state.project || state.tasks.length > 0);
  }

  function renderTaskCard(task) {
    const overdue = task.due_date && task.due_date.slice(0, 10) < new Date().toISOString().slice(0, 10) &&
      task.status !== "done";
    return `<article class="task-card" draggable="true" data-task="${escapeHtml(task.id)}">
      <div class="task-tags"><span class="priority-tag priority-${escapeHtml(task.priority)}">${escapeHtml(task.priority)} priority</span>
        ${task.due_date ? `<span class="due-tag ${overdue ? "overdue" : ""}">◷ ${escapeHtml(formatDate(task.due_date))}</span>` : ""}
      </div>
      <h3>${escapeHtml(task.title)}</h3>
      ${task.description ? `<p class="task-description">${escapeHtml(task.description)}</p>` : ""}
      <div class="task-card-footer">
        <div class="task-meta">${task.comment_count ? `<span title="Comments">▤ ${task.comment_count}</span>` : ""}
          <span>${escapeHtml(statusLabels[task.status] || "To do")}</span></div>
        ${task.assignee_name ? `<span class="task-assignee"><span class="avatar avatar-xs avatar-purple">${escapeHtml(initials(task.assignee_name))}</span>${escapeHtml(task.assignee_name.split(" ")[0])}</span>` :
          `<span class="task-drag-hint" title="Unassigned">· · ·</span>`}
      </div>
    </article>`;
  }

  function renderMembers() {
    const avatars = $("#member-avatars");
    avatars.innerHTML = state.members.slice(0, 4).map((member, index) => `
      <span class="avatar member-avatar ${index % 2 ? "" : "avatar-purple"}" title="${escapeHtml(member.name)}">
        ${escapeHtml(initials(member.name))}</span>`).join("") +
      (state.members.length > 4 ? `<span class="member-more">+${state.members.length - 4}</span>` : "");
    const assignee = $("#task-assignee");
    const selected = assignee.value;
    assignee.innerHTML = '<option value="">Unassigned</option>' +
      state.members.map((member) => `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}</option>`).join("");
    if (state.members.some((member) => member.id === selected)) assignee.value = selected;
    const filter = $("#assignee-filter");
    const filterValue = filter.value;
    filter.innerHTML = '<option value="">Anyone</option>' +
      state.members.map((member) => `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}</option>`).join("");
    if (state.members.some((member) => member.id === filterValue)) filter.value = filterValue;
  }

  function renderNotifications() {
    const unread = state.notifications.filter((item) => !item.read_at).length;
    $("#notification-count").textContent = unread > 9 ? "9+" : unread;
    $("#notification-count").classList.toggle("hidden", unread === 0);
    $("#popover-unread").textContent = unread ? `${unread} new` : "You're all caught up";
    const list = $("#notification-list");
    if (!state.notifications.length) {
      list.innerHTML = '<div class="notification-empty">Nothing new right now. Enjoy the quiet.</div>';
      return;
    }
    list.innerHTML = state.notifications.map((item) => `
      <div class="notification-item ${item.read_at ? "" : "unread"}">
        <span class="notification-symbol">✦</span>
        <div class="notification-copy">${escapeHtml(item.message)}
          <time>${escapeHtml(item.project_name || "Your workspace")} · ${escapeHtml(relativeTime(item.created_at))}</time>
        </div>
      </div>`).join("");
  }

  async function refreshProject() {
    if (!state.project) return;
    try {
      const data = await api(`/projects/${encodeURIComponent(state.project.id)}`);
      state.project = data.project;
      state.members = data.members;
      state.tasks = data.tasks;
      $("#breadcrumb-current").textContent = data.project.name;
      $("#board-title").textContent = data.project.name;
      $("#board-description").textContent = data.project.description || "A little progress adds up to something great.";
      $("#board-actions").classList.remove("hidden");
      $("#board-toolbar").classList.remove("hidden");
      $("#overview-stats").classList.remove("hidden");
      $("#overview-empty").classList.add("hidden");
      renderMembers();
      renderProjects();
      renderBoard();
    } catch (error) {
      toast(error.message);
    }
  }

  async function refreshAll() {
    try {
      state.projects = await api("/projects");
      if (state.project && !state.projects.some((item) => item.id === state.project.id)) state.project = null;
      if (!state.project && state.projects.length && !state.overviewSelected) state.project = state.projects[0];
      renderProjects();
      const details = await Promise.all(state.projects.map((project) =>
        api(`/projects/${encodeURIComponent(project.id)}`).catch(() => null)));
      const allTasks = details.filter(Boolean).flatMap((data) => data.tasks);
      renderStats(allTasks);
      $("#overview-empty").classList.toggle("hidden", state.projects.length !== 0 || Boolean(state.project));
      $("#overview-stats").classList.toggle("hidden", state.projects.length === 0);
      if (state.project) await refreshProject();
      else {
        state.members = [];
        state.tasks = [];
        $("#board-title").textContent = "Your projects";
        $("#board-description").textContent = "Pick a project to see what your team is working on.";
        $("#breadcrumb-current").textContent = "Overview";
        $("#board-actions").classList.add("hidden");
        $("#board-toolbar").classList.add("hidden");
        $("#board").classList.add("hidden");
        $("#project-empty").classList.add("hidden");
      }
    } catch (error) {
      toast(error.message);
    }
  }

  async function loadNotifications() {
    try {
      state.notifications = await api("/notifications");
      renderNotifications();
    } catch (error) {
      toast(error.message);
    }
  }

  function setConnection(connected) {
    $("#connection-dot").classList.toggle("connected", connected);
    $("#connection-dot").classList.toggle("disconnected", !connected);
    $("#connection-label").textContent = connected ? "Live updates on" : "Reconnecting";
  }

  function connectSocket() {
    if (!state.token) return;
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(`${protocol}//${location.host}/ws?token=${encodeURIComponent(state.token)}`);
    state.socket = socket;
    socket.addEventListener("open", () => setConnection(true));
    socket.addEventListener("message", (message) => {
      let packet;
      try { packet = JSON.parse(message.data); } catch { return; }
      if (packet.event === "notification") {
        state.notifications.unshift({ ...packet.data, project_name: state.project?.name || "Your project" });
        state.notifications = state.notifications.slice(0, 50);
        renderNotifications();
      } else if (packet.event === "notifications.read") {
        state.notifications = state.notifications.map((item) => ({ ...item, read_at: item.read_at || new Date().toISOString() }));
        renderNotifications();
      } else if (packet.event === "project.created") {
        refreshAll();
      } else {
        refreshAll();
        if (packet.event === "comment.created" && state.currentTaskId === packet.data.task_id) {
          loadComments(state.currentTaskId);
        }
      }
    });
    socket.addEventListener("close", () => {
      setConnection(false);
      if (state.token) {
        clearTimeout(state.reconnectTimer);
        state.reconnectTimer = setTimeout(connectSocket, 2500);
      }
    });
    socket.addEventListener("error", () => socket.close());
  }

  async function enterWorkspace() {
    showWorkspace(true);
    setToday();
    renderIdentity();
    await Promise.all([refreshAll(), loadNotifications()]);
    connectSocket();
  }

  function openProjectDialog() {
    $("#project-error").textContent = "";
    $("#project-form").reset();
    $("#project-dialog").showModal();
    $("#project-name").focus();
  }

  function openTaskDialog(task = null, status = "todo") {
    if (!state.project) return;
    state.currentTaskId = task?.id || null;
    $("#task-form").reset();
    $("#task-error").textContent = "";
    $("#comments-section").classList.toggle("hidden", !task);
    $("#delete-task-button").classList.toggle("hidden", !task);
    $("#task-dialog-eyebrow").textContent = task ? "A LITTLE PROGRESS, TOGETHER" : "A NEW LITTLE MILESTONE";
    $("#task-dialog-title").textContent = task ? "Task details" : "Add a task";
    $("#task-dialog-subtitle").textContent = task ? "The best work happens when everyone is in the loop." : "Every big thing is just a few small things.";
    $("#task-submit").innerHTML = task ? "Save changes <span>→</span>" : "Add task <span>→</span>";
    $("#task-title").value = task?.title || "";
    $("#task-description").value = task?.description || "";
    $("#task-priority").value = task?.priority || "medium";
    $("#task-status").value = task?.status || status;
    $("#task-assignee").value = task?.assignee_id || "";
    $("#task-due").value = task?.due_date?.slice(0, 10) || "";
    $("#comment-list").innerHTML = "";
    $("#comment-count").textContent = "0";
    $("#task-dialog").showModal();
    if (task) loadComments(task.id);
    $("#task-title").focus();
  }

  async function loadComments(taskId) {
    try {
      const comments = await api(`/tasks/${encodeURIComponent(taskId)}/comments`);
      if (state.currentTaskId !== taskId) return;
      $("#comment-count").textContent = comments.length;
      $("#comment-list").innerHTML = comments.length ? comments.map((comment) => `
        <article class="comment"><div class="avatar avatar-small avatar-purple">${escapeHtml(initials(comment.user_name))}</div>
          <div class="comment-body"><div class="comment-meta"><strong>${escapeHtml(comment.user_name)}</strong>
            <time>${escapeHtml(relativeTime(comment.created_at))}</time></div>
            <p>${escapeHtml(comment.content)}</p></div></article>`).join("") :
        '<p class="muted comment-empty">No notes yet. Start the conversation.</p>';
      $("#comment-list").scrollTop = $("#comment-list").scrollHeight;
    } catch (error) {
      toast(error.message);
    }
  }

  async function sendComment() {
    const input = $("#comment-input");
    const content = input.value.trim();
    if (!content || !state.currentTaskId) return;
    try {
      await api(`/tasks/${encodeURIComponent(state.currentTaskId)}/comments`, {
        method: "POST", body: { content },
      });
      input.value = "";
      await loadComments(state.currentTaskId);
      refreshAll();
    } catch (error) {
      toast(error.message);
    }
  }

  async function submitTask(event) {
    event.preventDefault();
    if (state.busy) return;
    state.busy = true;
    const task = {
      title: $("#task-title").value.trim(),
      description: $("#task-description").value.trim(),
      status: $("#task-status").value,
      priority: $("#task-priority").value,
      assignee_id: $("#task-assignee").value || null,
      due_date: $("#task-due").value || null,
    };
    try {
      if (state.currentTaskId) {
        await api(`/tasks/${encodeURIComponent(state.currentTaskId)}`, { method: "PATCH", body: task });
        $("#task-dialog").close();
        toast("Your changes are saved.");
      } else {
        await api("/tasks", {
          method: "POST", body: { ...task, project_id: state.project.id },
        });
        $("#task-dialog").close();
        toast("A fresh task, ready to go.");
      }
      await refreshAll();
    } catch (error) {
      $("#task-error").textContent = error.message;
    } finally {
      state.busy = false;
    }
  }

  async function signInOrRegister(event) {
    event.preventDefault();
    const createAccount = $("#auth-form").dataset.mode === "register";
    const body = {
      email: $("#auth-email").value.trim(),
      password: $("#auth-password").value,
    };
    if (createAccount) body.name = $("#auth-name").value.trim();
    const submit = $("#auth-submit");
    submit.disabled = true;
    submit.textContent = createAccount ? "Creating your account..." : "Signing you in...";
    setAuthError();
    try {
      const result = await api(`/auth/${createAccount ? "register" : "login"}`, { method: "POST", body });
      state.token = result.token;
      state.user = result.user;
      localStorage.setItem("taskflow-token", result.token);
      await enterWorkspace();
    } catch (error) {
      setAuthError(error.message);
    } finally {
      submit.disabled = false;
      submit.innerHTML = createAccount ? 'Create your account <span>→</span>' : 'Sign in <span>→</span>';
    }
  }

  function renderNotificationPopover(open) {
    $("#notification-popover").classList.toggle("hidden", !open);
    if (open) loadNotifications();
  }

  $("#auth-switch").addEventListener("click", () =>
    setAuthMode($("#auth-form").dataset.mode !== "register"));
  $("#auth-form").addEventListener("submit", signInOrRegister);
  $("#create-project-button").addEventListener("click", openProjectDialog);
  $("#sidebar-add-project").addEventListener("click", openProjectDialog);
  $("#empty-create-button").addEventListener("click", openProjectDialog);
  $("#project-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = event.submitter;
    submit.disabled = true;
    try {
      const project = await api("/projects", {
        method: "POST",
        body: { name: $("#project-name").value.trim(), description: $("#project-description").value.trim() },
      });
      state.project = project;
      state.overviewSelected = false;
      $("#project-dialog").close();
      await refreshAll();
      toast("Your new project is ready for its first task.");
    } catch (error) {
      $("#project-error").textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
  $("#task-form").addEventListener("submit", submitTask);
  $("#new-task-button").addEventListener("click", () => openTaskDialog());
  $("#project-empty-add").addEventListener("click", () => openTaskDialog());
  $("#board").addEventListener("click", (event) => {
    const add = event.target.closest("[data-add-status]");
    if (add) {
      openTaskDialog(null, add.dataset.addStatus);
      return;
    }
    const card = event.target.closest("[data-task]");
    if (card) {
      const task = state.tasks.find((item) => item.id === card.dataset.task);
      if (task) openTaskDialog(task);
    }
  });
  $("#board").addEventListener("dragstart", (event) => {
    const card = event.target.closest("[data-task]");
    if (!card) return;
    event.dataTransfer.setData("text/plain", card.dataset.task);
    event.dataTransfer.effectAllowed = "move";
    requestAnimationFrame(() => card.classList.add("dragging"));
  });
  $("#board").addEventListener("dragend", (event) => {
    const card = event.target.closest("[data-task]");
    if (card) card.classList.remove("dragging");
  });
  $("#board").addEventListener("dragover", (event) => {
    if (event.target.closest("[data-drop-status]")) event.preventDefault();
  });
  $("#board").addEventListener("drop", async (event) => {
    const target = event.target.closest("[data-drop-status]");
    const taskId = event.dataTransfer.getData("text/plain");
    if (!target || !taskId) return;
    event.preventDefault();
    const task = state.tasks.find((item) => item.id === taskId);
    if (!task || task.status === target.dataset.dropStatus) return;
    try {
      await api(`/tasks/${encodeURIComponent(taskId)}`, {
        method: "PATCH", body: { status: target.dataset.dropStatus },
      });
      await refreshAll();
      toast(`Moved to ${statusLabels[target.dataset.dropStatus].toLowerCase()}.`);
    } catch (error) {
      toast(error.message);
    }
  });
  $("#delete-task-button").addEventListener("click", async () => {
    if (!state.currentTaskId || !window.confirm("Delete this task and its conversation? This can't be undone.")) return;
    try {
      await api(`/tasks/${encodeURIComponent(state.currentTaskId)}`, { method: "DELETE" });
      $("#task-dialog").close();
      await refreshAll();
      toast("Task deleted.");
    } catch (error) {
      $("#task-error").textContent = error.message;
    }
  });
  $("#project-list").addEventListener("click", async (event) => {
    const link = event.target.closest("[data-project]");
    if (!link) return;
    const project = state.projects.find((item) => item.id === link.dataset.project);
    if (!project) return;
    state.project = project;
    state.overviewSelected = false;
    await refreshProject();
    $("#page-subtitle").textContent = `A little progress adds up to something great.`;
  });
  $("#overview-link").addEventListener("click", async () => {
    state.project = null;
    state.overviewSelected = true;
    await refreshAll();
    $("#page-subtitle").textContent = "Here's what's moving across your workspace.";
  });
  $("#share-button").addEventListener("click", () => {
    $("#share-error").textContent = "";
    $("#share-form").reset();
    $("#share-dialog").showModal();
  });
  $("#tip-invite").addEventListener("click", () => {
    if (!state.project) {
      toast("Open a project first, then invite a teammate.");
      return;
    }
    $("#share-dialog").showModal();
  });
  $("#share-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await api(`/projects/${encodeURIComponent(state.project.id)}/members`, {
        method: "POST", body: { email: $("#share-email").value.trim() },
      });
      $("#share-dialog").close();
      await refreshProject();
      toast("Your teammate is part of the project.");
    } catch (error) {
      $("#share-error").textContent = error.message;
    }
  });
  $("#task-search").addEventListener("input", renderBoard);
  $("#priority-filter").addEventListener("change", renderBoard);
  $("#assignee-filter").addEventListener("change", renderBoard);
  $("#filter-button").addEventListener("click", () => $("#filter-panel").classList.toggle("hidden"));
  $("#clear-filters").addEventListener("click", () => {
    $("#priority-filter").value = "";
    $("#assignee-filter").value = "";
    $("#task-search").value = "";
    renderBoard();
  });
  $("#send-comment").addEventListener("click", sendComment);
  $("#comment-input").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      sendComment();
    }
  });
  $("#notification-button").addEventListener("click", () =>
    renderNotificationPopover($("#notification-popover").classList.contains("hidden")));
  $("#mark-read-button").addEventListener("click", async () => {
    try {
      await api("/notifications/read", { method: "PATCH", body: {} });
      state.notifications = state.notifications.map((item) => ({ ...item, read_at: item.read_at || new Date().toISOString() }));
      renderNotifications();
    } catch (error) {
      toast(error.message);
    }
  });
  $("#signout-button").addEventListener("click", () => signOut());
  document.addEventListener("click", (event) => {
    if (!event.target.closest("#notification-popover, #notification-button")) {
      $("#notification-popover").classList.add("hidden");
    }
    const closeButton = event.target.closest("[data-close]");
    if (closeButton) document.getElementById(closeButton.dataset.close).close();
  });

  async function start() {
    setToday();
    if (!state.token) {
      setAuthMode(false);
      return;
    }
    try {
      state.user = await api("/me");
      await enterWorkspace();
    } catch {
      signOut(false);
    }
  }

  start();
})();
