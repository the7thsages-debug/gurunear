const $ = (id) => document.getElementById(id);
const EMPTY = {
  profile: null,
  plan: null,
  lessons: {},
  progress: { done: {}, xp: 0, streak: 0, lastDay: "" }
};

function readSession() {
  try {
    const value = JSON.parse(localStorage.getItem("session"));
    return value?.token && value?.user?._id ? value : null;
  } catch {
    return null;
  }
}

const session = readSession();
if (!session) {
  document.body.hidden = true;
  window.location.replace("index.html");
}

let state = structuredClone(EMPTY);
let activeView = "daily";

async function apiRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${session.token}`);
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const localStaticServer = location.port === "5500" &&
      ["localhost", "127.0.0.1"].includes(location.hostname);
    const apiUrl = localStaticServer ? `http://${location.hostname}:5000${path}` : path;
    const response = await fetch(apiUrl, {
      ...options,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      credentials: "same-origin",
      signal: controller.signal
    });
    if (response.status === 401) {
      localStorage.removeItem("session");
      window.location.replace("index.html");
      throw new Error("Your session expired. Please sign in again.");
    }
    const text = await response.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); }
      catch {
        if (response.ok) throw new Error(`GuruNear returned an invalid response (HTTP ${response.status}).`);
      }
    }
    if (!response.ok) {
      const fallbacks = {
        401: "Your session expired. Please sign in again.",
        429: "Too many requests or the free AI quota is used up. Please wait and try again.",
        503: "The study planner is temporarily unavailable. Check the database or AI service and try again."
      };
      throw new Error(data?.message || fallbacks[response.status] || `GuruNear request failed (HTTP ${response.status}).`);
    }
    return data;
  } catch (error) {
    if (error.name === "AbortError") throw new Error("The request timed out. Please try again.");
    if (error instanceof TypeError) {
      const localStaticServer = location.port === "5500" &&
        ["localhost", "127.0.0.1"].includes(location.hostname);
      throw new Error(localStaticServer
        ? "Could not reach GuruNear API on port 5000. Start the server and check its database connection."
        : "Could not reach GuruNear. Check your internet connection and try again.");
    }
    if (error instanceof Error && error.message) throw error;
    throw new Error("Could not reach GuruNear. Check your connection and try again.");
  } finally {
    clearTimeout(timeout);
  }
}

function normalizeState(saved) {
  if (!saved?.plan?.weeks || !saved?.profile) return structuredClone(EMPTY);
  return {
    profile: saved.profile,
    plan: saved.plan,
    lessons: saved.lessons || {},
    progress: {
      done: saved.progress?.done && typeof saved.progress.done === "object" ? saved.progress.done : {},
      xp: Number.isInteger(saved.progress?.xp) ? saved.progress.xp : 0,
      streak: Number.isInteger(saved.progress?.streak) ? saved.progress.streak : 0,
      lastDay: typeof saved.progress?.lastDay === "string" ? saved.progress.lastDay : ""
    }
  };
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(id) {
  $("setupView").hidden = id !== "setup";
  $("planView").hidden = id !== "plan";
  $("stats").hidden = id !== "plan";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function busy(on, message) {
  $("loader").hidden = !on;
  if (message) $("loaderText").textContent = message;
}

function sessionKey(weekIndex, dayIndex) {
  return `${weekIndex}-${dayIndex}`;
}

async function saveState() {
  const result = await apiRequest("/api/planner/plan", { method: "PUT", body: state });
  state = normalizeState(result.state);
}

function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function allSessions() {
  return state.plan.weeks.flatMap((week, weekIndex) =>
    week.days.map((day, dayIndex) => ({ week, weekIndex, day, dayIndex, key: sessionKey(weekIndex, dayIndex) }))
  );
}

function renderSession(item) {
  const { weekIndex, dayIndex, day, key } = item;
  const card = element("article", `session${state.progress.done[key] ? " done" : ""}`);
  card.append(element("div", "session-title", day.title));
  card.append(element("div", "session-meta", `${day.subject || "Study"} • ${day.date || ""} • ${day.minutes} min • ${day.type || "study"}`));
  const actions = element("div", "session-actions");
  const complete = element("button", "complete-btn", state.progress.done[key] ? "✓" : "");
  complete.type = "button";
  complete.title = state.progress.done[key] ? "Mark incomplete" : "Mark completed";
  complete.addEventListener("click", () => toggleComplete(weekIndex, dayIndex));
  const reschedule = element("button", "reschedule-btn", "Reschedule");
  reschedule.type = "button";
  reschedule.addEventListener("click", () => rescheduleSession(weekIndex, dayIndex));
  actions.append(complete, reschedule);
  card.append(actions);
  return card;
}

async function toggleComplete(weekIndex, dayIndex) {
  const key = sessionKey(weekIndex, dayIndex);
  const wasDone = Boolean(state.progress.done[key]);
  if (wasDone) delete state.progress.done[key];
  else state.progress.done[key] = true;

  if (!wasDone) {
    state.progress.xp += 10;
    const today = localDate();
    if (state.progress.lastDay !== today) {
      const yesterday = localDate(new Date(Date.now() - 86400000));
      state.progress.streak = state.progress.lastDay === yesterday ? state.progress.streak + 1 : 1;
      state.progress.lastDay = today;
    }
  }
  try {
    await saveState();
    renderPlan();
  } catch (error) {
    await initialize();
    $("statusMessage").textContent = error instanceof Error ? error.message : "Could not save your progress.";
  }
}

async function rescheduleSession(weekIndex, dayIndex) {
  const day = state.plan.weeks[weekIndex].days[dayIndex];
  const date = window.prompt("Move this session to a date (YYYY-MM-DD):", day.date || "");
  if (!date) return;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(new Date(`${date}T00:00:00`).getTime())) {
    window.alert("Enter a valid date in YYYY-MM-DD format.");
    return;
  }
  if (state.profile.deadline && date > state.profile.deadline) {
    window.alert("The rescheduled date cannot be after the examination deadline.");
    return;
  }
  day.date = date;
  try {
    await saveState();
    renderPlan();
  } catch (error) {
    window.alert(error instanceof Error ? error.message : "Could not reschedule this session.");
  }
}

function renderPlan() {
  const sessions = allSessions();
  const completed = sessions.filter((item) => state.progress.done[item.key]).length;
  $("planTitle").textContent = state.plan.title || "Your study plan";
  $("planSummary").textContent = state.plan.summary || "";
  $("streak").textContent = state.progress.streak;
  $("xp").textContent = state.progress.xp;
  $("overallBar").style.width = `${sessions.length ? Math.round(completed / sessions.length * 100) : 0}%`;
  $("overallText").textContent = `${completed} of ${sessions.length} sessions complete`;
  const schedule = $("schedule");
  schedule.replaceChildren();

  if (activeView === "daily") {
    const dates = [...new Set(sessions.map((item) => item.day.date).filter(Boolean))];
    dates.forEach((date) => {
      const card = element("section", "day-card");
      card.append(element("h2", "", date));
      const grid = element("div", "day-grid");
      sessions.filter((item) => item.day.date === date).forEach((item) => grid.append(renderSession(item)));
      card.append(grid);
      schedule.append(card);
    });
  } else if (activeView === "weekly") {
    state.plan.weeks.forEach((week, weekIndex) => {
      const card = element("section", "week-card");
      card.append(element("h2", "", `Week ${week.week}: ${week.focus || ""}`));
      const grid = element("div", "day-grid");
      week.days.forEach((day, dayIndex) => grid.append(renderSession({ week, weekIndex, day, dayIndex, key: sessionKey(weekIndex, dayIndex) })));
      card.append(grid);
      schedule.append(card);
    });
  } else {
    const groups = new Map();
    sessions.forEach((item) => {
      const name = item.day.subject || "General";
      const group = groups.get(name) || { total: 0, done: 0, minutes: 0 };
      group.total++;
      group.minutes += Number(item.day.minutes) || 0;
      if (state.progress.done[item.key]) group.done++;
      groups.set(name, group);
    });
    groups.forEach((group, name) => {
      const card = element("section", "subject-card");
      card.append(element("h2", "", name));
      card.append(element("p", "small", `${group.done} of ${group.total} sessions complete • ${group.minutes} minutes planned`));
      const bar = element("div", "subject-bar");
      const fill = element("div");
      fill.style.width = `${group.total ? Math.round(group.done / group.total * 100) : 0}%`;
      bar.append(fill);
      card.append(bar);
      schedule.append(card);
    });
  }
  show("plan");
}

function fillFromProfile(profile) {
  if (!profile) return;
  const form = $("planForm");
  ["goal", "level", "subjects", "hard", "minutes", "progress", "revision", "lang", "board", "deadline"].forEach((name) => {
    if (profile[name] !== undefined && form.elements[name]) form.elements[name].value = profile[name];
  });
  if (Array.isArray(profile.availableDays)) {
    form.querySelectorAll("[name=availableDays]").forEach((checkbox) => {
      checkbox.checked = profile.availableDays.includes(checkbox.value);
    });
  }
}

$("planForm").addEventListener("submit", async (event) => {
  event.preventEvent?.();
  event.preventDefault();
  $("setupError").hidden = true;
  const data = new FormData(event.currentTarget);
  const profile = Object.fromEntries([...data.entries()].filter(([key]) => key !== "availableDays"));
  profile.minutes = Number(profile.minutes);
  profile.progress = Number(profile.progress);
  profile.revision = Number(profile.revision);
  profile.availableDays = data.getAll("availableDays");
  if (!profile.availableDays.length) {
    $("setupError").textContent = "Choose at least one available study day.";
    $("setupError").hidden = false;
    return;
  }
  $("buildBtn").disabled = true;
  busy(true, "Generating a balanced study schedule…");
  try {
    const result = await apiRequest("/api/planner/generate", { method: "POST", body: { profile } });
    state = {
      profile,
      plan: result.plan,
      lessons: {},
      progress: { done: {}, xp: 0, streak: 0, lastDay: "" }
    };
    await saveState();
    renderPlan();
  } catch (error) {
    $("setupError").textContent = error instanceof Error ? error.message : "Could not generate the study plan.";
    $("setupError").hidden = false;
  } finally {
    busy(false);
    $("buildBtn").disabled = false;
  }
});

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    activeView = tab.dataset.view;
    document.querySelectorAll(".tab").forEach((item) => item.classList.toggle("active", item === tab));
    renderPlan();
  });
});

$("editPlanBtn").addEventListener("click", () => {
  fillFromProfile(state.profile);
  show("setup");
});
$("regenerateBtn").addEventListener("click", () => {
  fillFromProfile(state.profile);
  show("setup");
});
$("resetBtn").addEventListener("click", async () => {
  if (!window.confirm("Clear your saved study plan?")) return;
  try {
    await apiRequest("/api/planner/plan", { method: "DELETE" });
    state = structuredClone(EMPTY);
    $("planForm").reset();
    show("setup");
  } catch (error) {
    window.alert(error instanceof Error ? error.message : "Could not clear the plan.");
  }
});
$("logoutBtn").addEventListener("click", () => {
  localStorage.removeItem("session");
  window.location.replace("index.html");
});

async function initialize() {
  try {
    const [status, saved] = await Promise.all([
      apiRequest("/api/planner/status"),
      apiRequest("/api/planner/plan")
    ]);
    state = normalizeState(saved?.state);
    $("statusMessage").textContent = status?.aiEnabled
      ? "Your study plan is saved securely to your account."
      : "AI is optional; core planning uses a fast local scheduler.";
    if (state.plan) renderPlan();
    else show("setup");
  } catch (error) {
    $("statusMessage").textContent = error instanceof Error ? error.message : "Could not connect to the study planner.";
    $("setupError").textContent = "Could not load the saved plan. Check the backend connection and try again.";
    $("setupError").hidden = false;
    show("setup");
  }
}

if (session) initialize();
