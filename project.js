import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAnalytics } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-analytics.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

// ---------- Firebase Initialization ----------
const firebaseConfig = {
  apiKey: "AIzaSyDmCmLkP4pkp-a4IWKiAGuqUwTSCUwHfwc",
  authDomain: "vocablab-465ae.firebaseapp.com",
  projectId: "vocablab-465ae",
  storageBucket: "vocablab-465ae.firebasestorage.app",
  messagingSenderId: "26763183132",
  appId: "1:26763183132:web:b54bbb8bbb6f5a634d4bd9",
  measurementId: "G-KK71JT869M"
};

const app = initializeApp(firebaseConfig);
try {
  getAnalytics(app);
} catch (_) {
  // Ignore analytics errors in restricted/offline environments
}
const auth = getAuth(app);
const db = getFirestore(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

let currentUser = null;
let isSyncingFromCloud = false;

// Configure PDF.js worker
if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
}

// ---------- Storage Keys & Constants ----------
const STORAGE_KEY = "vocablab_files_v1";
const SETTINGS_KEY = "vocablab_settings_v2";
const SESSION_KEY = "vocablab_daily_session_v3";

const DIFFICULTY_DAYS = {
  easy: 5,
  medium: 3,
  hard: 1
};

const FALLBACK_DISTRACTORS = [
  "proficient",
  "ambiguous",
  "unpretentious",
  "ephemeral",
  "pragmatic",
  "conspicuous",
  "benevolent",
  "meticulous",
  "superficial",
  "resilient",
  "candid",
  "arbitrary"
];

let state = {
  files: [],
  settings: {
    dailyLimit: 15
  },
  // Daily queue locked for the current local date.
  // New words are ALWAYS picked randomly from all checked files (existing & newly uploaded).
  // Step 1 uses `items` in fixed order; Steps 2, 3, and 4 each use independent random sequences in `stepOrders`.
  dailySession: {
    date: "",
    checkedSignature: "",
    randomPicked: true,
    items: [], // [{ fileId, wordId, source: "mistake" | "due" | "new" }]
    stepOrders: { 2: [], 3: [], 4: [] }
  },
  currentStep: 1,
  currentIndex: 0,
  isFlipped: false,
  isEnriching: false,
  stopEnrichRequested: false,
  writeResults: {}, // { [wordId]: { answered, correct, userInput, showHint } }
  satResults: {} // { [wordId]: { answered, selected, correct, options } }
};

// ---------- DOM Elements ----------
const googleSignInBtn = document.getElementById("googleSignInBtn");
const userProfileEl = document.getElementById("userProfile");
const userNameEl = document.getElementById("userName");
const userEmailEl = document.getElementById("userEmail");
const signOutBtn = document.getElementById("signOutBtn");
const authStatusEl = document.getElementById("authStatus");

const uploadBox = document.getElementById("uploadBox");
const pdfUpload = document.getElementById("pdfUpload");
const uploadStatusEl = document.getElementById("uploadStatus");
const loadDemoBtn = document.getElementById("loadDemoBtn");
const fileListEl = document.getElementById("fileList");
const selectedCountEl = document.getElementById("selectedCount");
const dailyLimitInput = document.getElementById("dailyLimitInput");
const applyDailyLimitBtn = document.getElementById("applyDailyLimitBtn");
const shuffleQueueBtn = document.getElementById("shuffleQueueBtn");
const queueBreakdownEl = document.getElementById("queueBreakdown");
const writeStatsEl = document.getElementById("writeStats");
const satStatsEl = document.getElementById("satStats");
const tomorrowCountEl = document.getElementById("tomorrowCount");
const enrichBtn = document.getElementById("enrichBtn");
const enrichAllBtn = document.getElementById("enrichAllBtn");
const enrichStatusEl = document.getElementById("enrichStatus");
const studyStageEl = document.getElementById("studyStage");
const progressBarFill = document.getElementById("progressBarFill");
const progressText = document.getElementById("progressText");
const stepTabs = document.querySelectorAll(".step-tab");

// ---------- Auth & Firestore Sync ----------
function setAuthStatus(msg, isError = false) {
  if (!authStatusEl) return;
  authStatusEl.style.color = isError ? "var(--danger)" : "var(--primary)";
  authStatusEl.textContent = msg;
}

function createDefaultUserData() {
  return {
    files: [],
    settings: {
      dailyLimit: 15
    },
    dailySession: {
      date: getLocalDateStr(0),
      checkedSignature: "",
      randomPicked: true,
      items: [],
      stepOrders: { 2: [], 3: [], 4: [] }
    },
    writeResults: {},
    satResults: {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

async function signInWithGoogle() {
  try {
    setAuthStatus("Opening Google sign-in...");
    await signInWithPopup(auth, googleProvider);
  } catch (error) {
    console.error("Google Sign-In failed:", error);
    setAuthStatus(`Sign-in failed: ${error.message}`, true);
  }
}

async function signOutUser() {
  try {
    await signOut(auth);
    setAuthStatus("Signed out. Using local storage.");
  } catch (error) {
    console.error("Sign-Out failed:", error);
    setAuthStatus(`Sign-out failed: ${error.message}`, true);
  }
}

async function saveUserData(uid) {
  if (!uid || isSyncingFromCloud) return;
  try {
    const userRef = doc(db, "users", uid);
    await setDoc(
      userRef,
      {
        files: state.files,
        settings: state.settings,
        dailySession: state.dailySession,
        writeResults: state.writeResults,
        satResults: state.satResults,
        updatedAt: new Date().toISOString()
      },
      { merge: true }
    );
  } catch (error) {
    console.error("Firestore save failed:", error);
    setAuthStatus("Cloud sync failed. Changes saved locally.", true);
  }
}

async function loadOrCreateUserData(uid) {
  if (!uid) return { data: createDefaultUserData(), created: false };

  try {
    const userRef = doc(db, "users", uid);
    const snapshot = await getDoc(userRef);

    if (snapshot.exists()) {
      return { data: snapshot.data(), created: false };
    }

    // Document does not exist -> create a default blank starting point in Firestore
    const defaultData = createDefaultUserData();
    await setDoc(userRef, defaultData);
    return { data: defaultData, created: true };
  } catch (error) {
    console.error("Firestore load/create failed:", error);
    setAuthStatus("Could not reach cloud storage. Starting with blank profile.", true);
    return { data: createDefaultUserData(), created: false };
  }
}

function updateAuthUI(user) {
  if (user) {
    googleSignInBtn?.classList.add("hidden");
    userProfileEl?.classList.remove("hidden");
    if (userNameEl) userNameEl.textContent = user.displayName || "Signed In";
    if (userEmailEl) userEmailEl.textContent = user.email || "";
  } else {
    googleSignInBtn?.classList.remove("hidden");
    userProfileEl?.classList.add("hidden");
    if (userNameEl) userNameEl.textContent = "";
    if (userEmailEl) userEmailEl.textContent = "";
  }
}

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  updateAuthUI(user);

  if (user) {
    setAuthStatus("Syncing your account...");
    const { data: cloudData, created } = await loadOrCreateUserData(user.uid);

    isSyncingFromCloud = true;
    try {
      state.files = Array.isArray(cloudData.files) ? cloudData.files : [];
      state.files.forEach((f) => {
        if (Array.isArray(f.words)) f.words.forEach(ensureSrs);
      });

      state.settings.dailyLimit =
        cloudData.settings && Number.isInteger(cloudData.settings.dailyLimit)
          ? cloudData.settings.dailyLimit
          : 15;
      if (dailyLimitInput) dailyLimitInput.value = state.settings.dailyLimit;

      // If an older cloud session wasn't marked randomPicked, rebalance unstudied words randomly
      const needsRandomMigration = !cloudData.dailySession?.randomPicked;

      if (cloudData.dailySession?.date === getLocalDateStr(0)) {
        state.dailySession = {
          ...cloudData.dailySession,
          randomPicked: true,
          stepOrders: cloudData.dailySession.stepOrders || { 2: [], 3: [], 4: [] }
        };
        state.writeResults = cloudData.writeResults || {};
        state.satResults = cloudData.satResults || {};
      } else {
        state.dailySession = {
          date: getLocalDateStr(0),
          checkedSignature: "",
          randomPicked: true,
          items: [],
          stepOrders: { 2: [], 3: [], 4: [] }
        };
        state.writeResults = {};
        state.satResults = {};
      }

      state.currentIndex = 0;
      state.isFlipped = false;

      syncDailySession({ rebalanceNew: needsRandomMigration });
      renderAll();
      setAuthStatus(created ? "New cloud profile created." : "Cloud data loaded.");
    } finally {
      isSyncingFromCloud = false;
    }

    // Persist migrated random session if needed
    if (cloudData && !cloudData.dailySession?.randomPicked) {
      saveUserData(user.uid);
    }
  }
});

// ---------- Local Calendar Date Helpers ----------
function getLocalDateStr(offsetDays = 0) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDueLabel(dueDate) {
  if (!dueDate) return "Not scheduled yet";
  const today = getLocalDateStr(0);
  const tomorrow = getLocalDateStr(1);
  if (dueDate === today) return "Due today";
  if (dueDate === tomorrow) return "Next review: Tomorrow";
  if (dueDate < today) return "Overdue review";

  const t1 = new Date(today + "T00:00:00");
  const t2 = new Date(dueDate + "T00:00:00");
  const diffDays = Math.round((t2 - t1) / 86400000);
  return `Next review: in ${diffDays} days (${dueDate})`;
}

// ---------- SRS Data Model & Scheduling ----------
function ensureSrs(word) {
  if (!word.srs || typeof word.srs !== "object") {
    word.srs = {
      dueDate: null,
      lastStudiedDate: null,
      difficulty: null, // "easy" | "medium" | "hard" | null
      mistakeOnDate: null, // "YYYY-MM-DD" of most recent mistake
      isMistakeReview: false,
      writeAttempts: 0,
      writeCorrect: 0,
      satAttempts: 0,
      satCorrect: 0
    };
  }
  return word.srs;
}

function updateWordSchedule(word, { forceMistakeToday = false } = {}) {
  const srs = ensureSrs(word);
  const today = getLocalDateStr(0);
  const tomorrow = getLocalDateStr(1);

  srs.lastStudiedDate = today;

  if (forceMistakeToday) {
    srs.mistakeOnDate = today;
    srs.isMistakeReview = true;
    srs.dueDate = tomorrow;
    return;
  }

  // Rule: If user got the word wrong today in Step 3 or Step 4, ALWAYS show tomorrow regardless of difficulty level
  if (srs.mistakeOnDate === today) {
    srs.isMistakeReview = true;
    srs.dueDate = tomorrow;
    return;
  }

  // No mistake today -> schedule according to difficulty rating (Easy: 5d, Medium: 3d, Hard: 1d)
  srs.isMistakeReview = false;
  const days = DIFFICULTY_DAYS[srs.difficulty] || 3;
  srs.dueDate = getLocalDateStr(days);
}

// ---------- Initialization & Persistence ----------
function init() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    const parsed = saved ? JSON.parse(saved) : [];
    state.files = Array.isArray(parsed) ? parsed : [];
    state.files.forEach((f) => {
      if (Array.isArray(f.words)) f.words.forEach(ensureSrs);
    });
  } catch (e) {
    state.files = [];
  }

  try {
    const savedSettings = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    if (Number.isInteger(savedSettings.dailyLimit) && savedSettings.dailyLimit >= 1) {
      state.settings.dailyLimit = savedSettings.dailyLimit;
    }
  } catch (e) {}

  try {
    const savedSession = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (savedSession && savedSession.date === getLocalDateStr(0) && Array.isArray(savedSession.items)) {
      state.dailySession = {
        ...savedSession,
        randomPicked: Boolean(savedSession.randomPicked),
        stepOrders: savedSession.stepOrders || { 2: [], 3: [], 4: [] }
      };
    }
  } catch (e) {}

  if (dailyLimitInput) dailyLimitInput.value = state.settings.dailyLimit;

  bindEvents();
  syncDailySession({ rebalanceNew: !state.dailySession.randomPicked });
  renderAll();
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.files));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
    localStorage.setItem(SESSION_KEY, JSON.stringify(state.dailySession));
  } catch (err) {
    console.warn("Could not save to localStorage:", err);
    setUploadStatus("File loaded, but browser storage is full. Remove unused files to save.", true);
  }

  // Sync progress to Firestore if a user is signed in
  if (currentUser && !isSyncingFromCloud) {
    saveUserData(currentUser.uid);
  }
}

function findWordRef(fileId, wordId) {
  const file = state.files.find((f) => f.id === fileId);
  return file?.words.find((w) => w.id === wordId) || null;
}

function getAllCheckedFileWords() {
  return state.files
    .filter((f) => f && f.checked && Array.isArray(f.words))
    .flatMap((f) => f.words.map((w) => ({ ...w, srs: ensureSrs(w), fileName: f.name, fileId: f.id })));
}

// ---------- Daily Queue Builder (Global Random Word Picking + Independent Step 2/3/4 Randomization) ----------
function getCheckedSignature() {
  return state.files
    .filter((f) => f && f.checked)
    .map((f) => f.id)
    .sort()
    .join("|");
}

function buildIndependentStepOrders(items) {
  return {
    2: smartShuffleItems(items),
    3: smartShuffleItems(items),
    4: smartShuffleItems(items)
  };
}

function hasValidStepOrders(stepOrders, items) {
  if (!stepOrders) return false;
  const expectedKeys = new Set(items.map((it) => `${it.fileId}::${it.wordId}`));
  for (const step of [2, 3, 4]) {
    const arr = stepOrders[step];
    if (!Array.isArray(arr) || arr.length !== items.length) return false;
    for (const it of arr) {
      if (!expectedKeys.has(`${it.fileId}::${it.wordId}`)) return false;
    }
  }
  return true;
}

function syncDailySession({ forceReshuffle = false, rebalanceNew = false } = {}) {
  const today = getLocalDateStr(0);
  const checkedSig = getCheckedSignature();
  const checkedFileIds = new Set(state.files.filter((f) => f.checked).map((f) => f.id));

  const isNewDay = state.dailySession.date !== today;
  const filesChanged = state.dailySession.checkedSignature !== checkedSig;

  if (isNewDay) {
    state.dailySession = {
      date: today,
      checkedSignature: checkedSig,
      randomPicked: true,
      items: [],
      stepOrders: { 2: [], 3: [], 4: [] }
    };
    state.writeResults = {};
    state.satResults = {};
  }

  // 1. Keep valid items from currently checked files
  let existingItems = (state.dailySession.items || []).filter((item) => {
    if (!checkedFileIds.has(item.fileId)) return false;
    return Boolean(findWordRef(item.fileId, item.wordId));
  });

  // When checked files change (including any newly uploaded PDF) or rebalancing is requested,
  // drop unstudied "new" items so daily words are randomly picked across ALL checked files
  if (filesChanged || rebalanceNew) {
    existingItems = existingItems.filter((item) => {
      if (item.source !== "new") return true;
      const w = findWordRef(item.fileId, item.wordId);
      const srs = ensureSrs(w);
      return srs.lastStudiedDate === today;
    });
  }

  const inSessionKeys = new Set(existingItems.map((it) => `${it.fileId}::${it.wordId}`));

  // 2. Collect ALL due words, previous-day mistakes, and unstudied words from ALL checked files
  const dueToAdd = [];
  const newCandidates = [];

  for (const file of state.files) {
    if (!file.checked || !Array.isArray(file.words)) continue;
    for (const w of file.words) {
      const srs = ensureSrs(w);
      const key = `${file.id}::${w.id}`;
      if (inSessionKeys.has(key)) continue;

      if (srs.dueDate && srs.dueDate <= today) {
        dueToAdd.push({
          fileId: file.id,
          wordId: w.id,
          source: srs.isMistakeReview ? "mistake" : "due"
        });
      } else if (!srs.dueDate && !srs.lastStudiedDate) {
        newCandidates.push({
          fileId: file.id,
          wordId: w.id,
          source: "new"
        });
      }
    }
  }

  // 3. Respect adjustable dailyLimit for new words (default 15), picking RANDOMLY across every checked PDF
  const limit = Math.max(1, Number(state.settings.dailyLimit) || 15);
  const currentNewItems = existingItems.filter((it) => it.source === "new");

  if (currentNewItems.length > limit) {
    let excess = currentNewItems.length - limit;
    for (let i = existingItems.length - 1; i >= 0 && excess > 0; i--) {
      const it = existingItems[i];
      if (it.source !== "new") continue;
      const w = findWordRef(it.fileId, it.wordId);
      if (ensureSrs(w).lastStudiedDate !== today) {
        existingItems.splice(i, 1);
        excess--;
      }
    }
  }

  const remainingNewSlots = Math.max(0, limit - existingItems.filter((it) => it.source === "new").length);
  const pickedNew = smartShuffleItems(newCandidates).slice(0, remainingNewSlots);

  // Mix newly added due reviews and randomly picked new words together; Step 1 keeps this order fixed for today
  const newlyAdded = smartShuffleItems([...dueToAdd, ...pickedNew]);
  const combined = [...existingItems, ...newlyAdded];

  // Steps 2, 3, and 4 each get their own completely independent random sequence
  const needsNewStepOrders =
    forceReshuffle ||
    isNewDay ||
    filesChanged ||
    dueToAdd.length > 0 ||
    pickedNew.length > 0 ||
    !hasValidStepOrders(state.dailySession.stepOrders, combined);

  const stepOrders = needsNewStepOrders
    ? buildIndependentStepOrders(combined)
    : state.dailySession.stepOrders;

  state.dailySession = {
    date: today,
    checkedSignature: checkedSig,
    randomPicked: true,
    items: combined,
    stepOrders
  };

  if (state.currentIndex >= combined.length) {
    state.currentIndex = 0;
  }

  saveState();
}

// Randomly shuffles items while preventing consecutive words that start with the same letter
function smartShuffleItems(items) {
  const pool = shuffleArray(items);
  const result = [];

  while (pool.length) {
    const prevLetter = result.length
      ? (findWordRef(result[result.length - 1].fileId, result[result.length - 1].wordId)?.word?.[0] || "").toLowerCase()
      : "";

    let pickIdx = pool.findIndex((it) => {
      const letter = (findWordRef(it.fileId, it.wordId)?.word?.[0] || "").toLowerCase();
      return letter !== prevLetter;
    });

    if (pickIdx === -1) pickIdx = 0;
    result.push(pool.splice(pickIdx, 1)[0]);
  }

  return result;
}

// Returns today's active words in the order for the given step (Step 1 fixed; Steps 2, 3, 4 independently randomized)
function getActiveWords(step = state.currentStep) {
  const sourceList =
    step === 1
      ? state.dailySession.items || []
      : state.dailySession.stepOrders?.[step] || state.dailySession.items || [];

  const result = [];
  for (const item of sourceList) {
    const file = state.files.find((f) => f.id === item.fileId && f.checked);
    const word = file?.words.find((w) => w.id === item.wordId);
    if (word) {
      result.push({
        ...word,
        srs: ensureSrs(word),
        fileName: file.name,
        fileId: file.id,
        queueSource: item.source
      });
    }
  }
  return result;
}

function addExtraPracticeWords(count = 10) {
  const inSession = new Set(state.dailySession.items.map((it) => `${it.fileId}::${it.wordId}`));
  const candidates = [];

  for (const file of state.files) {
    if (!file.checked) continue;
    for (const w of file.words) {
      const key = `${file.id}::${w.id}`;
      if (!inSession.has(key)) {
        candidates.push({ fileId: file.id, wordId: w.id, source: "due" });
      }
    }
  }

  if (!candidates.length) return;
  const picked = smartShuffleItems(candidates).slice(0, count);
  state.dailySession.items = [...state.dailySession.items, ...picked];
  state.dailySession.stepOrders = buildIndependentStepOrders(state.dailySession.items);
  state.currentIndex = 0;
  saveState();
  renderAll();
}

// ---------- Event Listeners ----------
function bindEvents() {
  googleSignInBtn?.addEventListener("click", signInWithGoogle);
  signOutBtn?.addEventListener("click", signOutUser);

  if (uploadBox && pdfUpload) {
    uploadBox.addEventListener("click", () => {
      pdfUpload.value = "";
      pdfUpload.click();
    });

    uploadBox.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        pdfUpload.value = "";
        pdfUpload.click();
      }
    });

    uploadBox.addEventListener("dragover", (e) => {
      e.preventDefault();
      uploadBox.style.borderColor = "var(--primary)";
      uploadBox.style.background = "var(--primary-soft)";
    });

    uploadBox.addEventListener("dragleave", () => {
      uploadBox.style.borderColor = "";
      uploadBox.style.background = "";
    });

    uploadBox.addEventListener("drop", (e) => {
      e.preventDefault();
      uploadBox.style.borderColor = "";
      uploadBox.style.background = "";
      const dropped = Array.from(e.dataTransfer?.files || []);
      if (dropped.length) processUploadedFiles(dropped);
    });

    pdfUpload.addEventListener("change", (e) => {
      const selected = Array.from(e.target.files || []);
      if (selected.length) processUploadedFiles(selected);
    });
  }

  loadDemoBtn?.addEventListener("click", loadSampleDeck);

  const applyDailyGoal = () => {
    const val = Math.max(1, Math.min(250, parseInt(dailyLimitInput.value, 10) || 15));
    dailyLimitInput.value = val;
    state.settings.dailyLimit = val;
    syncDailySession();
    renderAll();
    setStatus(`Daily new words set to ${val}.`);
  };

  applyDailyLimitBtn?.addEventListener("click", applyDailyGoal);
  dailyLimitInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") applyDailyGoal();
  });

  shuffleQueueBtn?.addEventListener("click", () => {
    syncDailySession({ forceReshuffle: true });
    state.currentIndex = 0;
    state.isFlipped = false;
    renderAll();
    setStatus("Independently reshuffled Steps 2, 3, and 4 (Step 1 stays fixed).");
  });

  enrichBtn?.addEventListener("click", () => {
    if (state.isEnriching) {
      state.stopEnrichRequested = true;
      setStatus("Stopping after current word...");
    } else {
      enrichSelectedWords({ scope: "today" });
    }
  });

  enrichAllBtn?.addEventListener("click", () => {
    if (state.isEnriching) {
      state.stopEnrichRequested = true;
      setStatus("Stopping after current word...");
    } else {
      enrichSelectedWords({ scope: "all" });
    }
  });

  stepTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      switchStep(Number(tab.dataset.step));
    });
  });

  document.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;

    if (state.currentStep === 2 && e.code === "Space") {
      e.preventDefault();
      state.isFlipped = !state.isFlipped;
      renderStudyStage();
    } else if (e.key === "ArrowRight") {
      nextCard();
    } else if (e.key === "ArrowLeft") {
      prevCard();
    }
  });
}

function setStatus(msg, isError = false) {
  if (!enrichStatusEl) return;
  enrichStatusEl.style.color = isError ? "var(--danger)" : "var(--primary)";
  enrichStatusEl.textContent = msg;
}

function setUploadStatus(msg, isError = false) {
  if (!uploadStatusEl) return;
  uploadStatusEl.style.color = isError ? "var(--danger)" : "var(--primary)";
  uploadStatusEl.textContent = msg;
}

// ---------- Sample SAT Deck ----------
function loadSampleDeck() {
  if (state.files.some((f) => f.name === "Sample_SAT_Words.pdf")) {
    setUploadStatus("Sample file is already loaded.");
    return;
  }

  const demoFile = {
    id: "demo-" + Date.now(),
    name: "Sample_SAT_Words.pdf",
    checked: true,
    words: [
      {
        id: "w1",
        word: "dogmatic",
        pos: "a",
        ipa: "/dɔːɡˈmæt.ɪk/",
        definition: "Inclined to lay down principles as incontrovertibly true without considering other perspectives.",
        turkish: "dogmatik, bağnaz, katı kurallı",
        example: "Rather than adopting a dogmatic approach to curriculum design, the professor encouraged students to challenge established theories with new evidence.",
        satPassage:
          "Rejecting the premise that the literary magazine Ebony and Topaz (1927) should present a unified vision of Black American identity, editor Charles S. Johnson fostered his contributors’ diverse perspectives by promoting their authorial autonomy. Johnson’s self-effacement diverged from the editorial stances of W.E.B. Du Bois and Alain Locke, whose decisions for their publications were more ______.",
        satDistractors: ["proficient", "ambiguous", "unpretentious"]
      },
      {
        id: "w2",
        word: "ephemeral",
        pos: "a",
        ipa: "/ɪˈfem.ər.əl/",
        definition: "Lasting for a very short time; transitory.",
        turkish: "kısa ömürlü, geçici",
        example: "Desert wildflowers are ephemeral, blooming brilliantly after rare rainfall before withering away within a few days.",
        satPassage:
          "Unlike marble monuments designed to endure for millennia, the sand mandalas created by Tibetan monks are intentionally ______, swept away shortly after completion to symbolize the impermanence of material life.",
        satDistractors: ["perpetual", "lucrative", "meticulous"]
      },
      {
        id: "w3",
        word: "pragmatic",
        pos: "a",
        ipa: "/præɡˈmæt.ɪk/",
        definition: "Dealing with things sensibly and realistically based on practical rather than theoretical considerations.",
        turkish: "pragmatik, gerçekçi, faydacı",
        example: "Facing a tight budget, the city council chose a pragmatic transit upgrade—adding express bus lanes—instead of an experimental monorail.",
        satPassage:
          "While early urban theorists envisioned utopian garden cities built from scratch, later planners adopted a more ______ strategy, retrofitting existing rail corridors and vacant lots to solve immediate housing shortages.",
        satDistractors: ["whimsical", "clandestine", "ambiguous"]
      },
      {
        id: "w4",
        word: "abate",
        pos: "v",
        ipa: "/əˈbeɪt/",
        definition: "to decrease in strength or intensity",
        turkish: "azalmak, dinmek, hafiflemek",
        example: "The rescue team waited at the harbor for the gale-force winds to abate before launching the lifeboats into open water.",
        satPassage:
          "Although coastal residents braced for days of flooding, meteorologists noted that the hurricane's winds began to ______ rapidly once the system moved over cooler inland waters.",
        satDistractors: ["accrue", "escalate", "abhor"]
      },
      {
        id: "w5",
        word: "ubiquitous",
        pos: "a",
        ipa: "/juːˈbɪk.wɪ.təs/",
        definition: "Present, appearing, or found everywhere.",
        turkish: "her yerde bulunan, yaygın",
        example: "Once a luxury reserved for corporate executives, smartphones have become ubiquitous across almost every age group and profession.",
        satPassage:
          "Because microplastics have been detected in Arctic ice cores, deep-sea trenches, and rural rainwater, environmental scientists now classify the synthetic particles as virtually ______ across Earth's ecosystems.",
        satDistractors: ["scarce", "obsolete", "unpretentious"]
      }
    ].map((w) => ({ ...w, srs: ensureSrs(w) }))
  };

  state.files.push(demoFile);
  syncDailySession({ rebalanceNew: true });
  state.currentIndex = 0;
  renderAll();
  setUploadStatus("Loaded Sample SAT File (5 words).");
}

// ---------- Column-Aware PDF & TXT Parsing ("Words" left, "Meanings" right) ----------
async function processUploadedFiles(uploadedFiles) {
  let addedAny = false;

  for (const file of uploadedFiles) {
    try {
      setUploadStatus(`Reading ${file.name}...`);
      const isPdf =
        file.name.toLowerCase().endsWith(".pdf") || file.type === "application/pdf";

      const words = isPdf
        ? await extractWordsFromPDF(file)
        : parseVocabularyText(await file.text());

      if (!words.length) {
        setUploadStatus(
          `No word-meaning pairs detected in ${file.name}. Make sure the PDF contains selectable text with "Words" on the left and "Meanings" on the right.`,
          true
        );
        continue;
      }

      state.files.push({
        id: "file-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
        name: file.name,
        checked: true,
        words
      });
      addedAny = true;

      const preview = words.slice(0, 3).map((w) => w.word).join(", ");
      setUploadStatus(
        `Added ${file.name} (${words.length} words: ${preview}${words.length > 3 ? "..." : ""}).`
      );
    } catch (err) {
      console.error(err);
      setUploadStatus(`Could not read ${file.name}: ${err.message}`, true);
    }
  }

  if (pdfUpload) pdfUpload.value = "";
  if (addedAny) {
    syncDailySession({ rebalanceNew: true });
    state.currentIndex = 0;
    state.isFlipped = false;
    renderAll();
  }
}

async function extractWordsFromPDF(file) {
  if (!window.pdfjsLib) {
    throw new Error("PDF.js library did not load. Check your internet connection and refresh.");
  }

  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;

  const allVisualLines = [];
  const allFontSizes = [];
  let pageWidth = 612;

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    pageWidth = page.getViewport({ scale: 1 }).width || pageWidth;
    const content = await page.getTextContent();

    const items = content.items
      .filter((it) => it.str && it.str.trim())
      .map((it) => {
        const fontSize = Math.hypot(it.transform[0], it.transform[1]) || 12;
        allFontSizes.push(fontSize);
        const x = it.transform[4];
        const y = it.transform[5];
        const width = it.width > 0 ? it.width : it.str.length * fontSize * 0.5;
        return { str: it.str, x, y, width, fontSize };
      });

    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const pageLines = [];
    for (const item of items) {
      let line = pageLines.find((l) => Math.abs(l.y - item.y) <= 4);
      if (!line) {
        line = { y: item.y, items: [] };
        pageLines.push(line);
      }
      line.items.push(item);
    }

    pageLines.sort((a, b) => b.y - a.y);

    for (const line of pageLines) {
      line.items.sort((a, b) => a.x - b.x);
      const chunks = [];

      for (const item of line.items) {
        const prev = chunks[chunks.length - 1];
        if (!prev) {
          chunks.push({
            x: item.x,
            endX: item.x + item.width,
            text: item.str.trim(),
            fontSize: item.fontSize
          });
          continue;
        }

        const gap = item.x - prev.endX;
        const mergeThreshold = Math.max(16, item.fontSize * 1.6);

        if (gap < mergeThreshold) {
          const needsSpace = gap > item.fontSize * 0.15 && !prev.text.endsWith(" ");
          prev.text += (needsSpace ? " " : "") + item.str.trim();
          prev.endX = Math.max(prev.endX, item.x + item.width);
          prev.fontSize = Math.max(prev.fontSize, item.fontSize);
        } else {
          chunks.push({
            x: item.x,
            endX: item.x + item.width,
            text: item.str.trim(),
            fontSize: item.fontSize
          });
        }
      }

      if (chunks.length) {
        allVisualLines.push({
          pageNum,
          y: line.y,
          maxFontSize: Math.max(...chunks.map((c) => c.fontSize)),
          chunks
        });
      }
    }
  }

  const medianFontSize = computeMedian(allFontSizes) || 12;

  // 1. Primary detection: look for explicit "Words" (left) and "Meanings" (right) column titles
  let headerLineIndex = -1;
  let headerSplitX = null;

  for (let i = 0; i < allVisualLines.length; i++) {
    const chunks = allVisualLines[i].chunks;
    const wordsChunk = chunks.find((c) => /^words?:?$/i.test(c.text.trim()));
    const meaningsChunk = chunks.find((c) => /^meanings?:?$/i.test(c.text.trim()));

    if (wordsChunk && meaningsChunk && meaningsChunk.x > wordsChunk.x) {
      headerLineIndex = i;
      headerSplitX =
        meaningsChunk.x - 14 > wordsChunk.endX
          ? meaningsChunk.x - 14
          : (wordsChunk.endX + meaningsChunk.x) / 2;
      break;
    }
  }

  if (headerSplitX !== null) {
    const linesAfterHeader = allVisualLines.slice(headerLineIndex + 1);
    const headerColumnWords = parseTwoColumnLines(linesAfterHeader, headerSplitX, medianFontSize);
    if (headerColumnWords.length) return headerColumnWords;
  }

  // 2. Fallback detection: infer 2-column split from horizontal gaps
  const candidateDefXs = [];

  for (const line of allVisualLines) {
    const fullText = line.chunks.map((c) => c.text).join(" ");
    if (isBoilerplateLine(fullText)) continue;
    if (line.maxFontSize > medianFontSize * 1.35) continue;

    const contentChunks = line.chunks.filter(
      (c, idx) => !(idx === 0 && /^\d+[\.\)]?$/.test(c.text))
    );
    if (contentChunks.length < 2) continue;

    let bestGap = 0;
    let rightStartX = null;
    for (let i = 0; i < contentChunks.length - 1; i++) {
      const gap = contentChunks[i + 1].x - contentChunks[i].endX;
      if (gap > bestGap) {
        bestGap = gap;
        rightStartX = contentChunks[i + 1].x;
      }
    }

    if (bestGap >= Math.max(20, pageWidth * 0.04) && rightStartX !== null) {
      candidateDefXs.push(rightStartX);
    }
  }

  if (candidateDefXs.length >= 2) {
    const defColX = computeMedian(candidateDefXs);
    const splitX = defColX - 18;
    const columnWords = parseTwoColumnLines(allVisualLines, splitX, medianFontSize);
    if (columnWords.length) return columnWords;
  }

  const fallbackText = allVisualLines
    .map((l) => l.chunks.map((c) => c.text).join("  "))
    .join("\n");
  return parseVocabularyText(fallbackText);
}

function parseTwoColumnLines(visualLines, splitX, medianFontSize) {
  const splitRows = [];

  for (const line of visualLines) {
    const fullText = line.chunks.map((c) => c.text).join(" ").trim();
    if (!fullText || isBoilerplateLine(fullText)) continue;
    if (line.maxFontSize > medianFontSize * 1.35) continue;

    const leftChunks = line.chunks.filter((c) => c.x < splitX);
    const rightChunks = line.chunks.filter((c) => c.x >= splitX);

    const rawLeft = leftChunks.map((c) => c.text).join(" ").trim();
    const rawRight = rightChunks.map((c) => c.text).join(" ").trim();

    if (!rawLeft && !rawRight) continue;

    const rowNumMatch = rawLeft.match(/^(\d+)[\.\)]\s*(.*)$/);
    const hasRowNum = Boolean(rowNumMatch);
    const leftText = rowNumMatch ? rowNumMatch[2].trim() : rawLeft;

    if (
      /^(word|term|vocabulary)s?:?$/i.test(leftText) &&
      /^(definition|meaning|translation)s?:?$/i.test(rawRight)
    ) {
      continue;
    }

    splitRows.push({ hasRowNum, leftText, rightText: rawRight });
  }

  const twoColCount = splitRows.filter((r) => r.leftText && r.rightText).length;
  const numberedCount = splitRows.filter((r) => r.hasRowNum).length;
  const usesRowNumbers = twoColCount > 0 && numberedCount >= Math.max(2, twoColCount * 0.4);

  const rawEntries = [];
  let currentEntry = null;

  for (const row of splitRows) {
    if (usesRowNumbers) {
      if (row.hasRowNum) {
        currentEntry = { rawWord: row.leftText, definition: row.rightText };
        rawEntries.push(currentEntry);
      } else if (currentEntry) {
        if (row.leftText) {
          currentEntry.rawWord = appendContinuationText(currentEntry.rawWord, row.leftText);
        }
        if (row.rightText) {
          currentEntry.definition = appendContinuationText(currentEntry.definition, row.rightText);
        }
      }
    } else {
      if (row.leftText && row.rightText) {
        currentEntry = { rawWord: row.leftText, definition: row.rightText };
        rawEntries.push(currentEntry);
      } else if (!row.leftText && row.rightText && currentEntry) {
        currentEntry.definition = appendContinuationText(currentEntry.definition, row.rightText);
      } else if (row.leftText && !row.rightText && currentEntry && !currentEntry.definition) {
        currentEntry.rawWord = appendContinuationText(currentEntry.rawWord, row.leftText);
      }
    }
  }

  return finalizeParsedEntries(rawEntries);
}

function parseVocabularyText(rawText) {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !isBoilerplateLine(l));

  const rawEntries = [];
  const delimiterRegex =
    /^(?:\d+[\.\)]\s*|[•\-*]\s*)?([A-Za-z][A-Za-z' -]{0,40}?(?:\s*\([a-zA-Z.,\/\s]{1,12}\))?)\s*(?:[:\-–—]|\t|\s{2,})\s*(.+)$/;

  for (const line of lines) {
    if (/^words?\s+(?:meanings?|definitions?)$/i.test(line)) continue;
    const match = line.match(delimiterRegex);
    if (match) {
      rawEntries.push({ rawWord: match[1].trim(), definition: match[2].trim() });
    } else if (rawEntries.length && !/^\d+[\.\)]/.test(line)) {
      const last = rawEntries[rawEntries.length - 1];
      last.definition = appendContinuationText(last.definition, line);
    }
  }

  return finalizeParsedEntries(rawEntries);
}

function finalizeParsedEntries(rawEntries) {
  const words = [];
  const seen = new Set();

  for (const entry of rawEntries) {
    const { word, pos } = splitWordAndPos(entry.rawWord || "");
    const definition = (entry.definition || "").replace(/\s+/g, " ").trim();

    if (!word || definition.length < 2) continue;
    if (word.split(/\s+/).length > 5) continue;

    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const obj = {
      id: "w-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
      word,
      pos,
      ipa: "",
      definition,
      turkish: "",
      example: "",
      satPassage: "",
      satDistractors: []
    };
    ensureSrs(obj);
    words.push(obj);
  }

  return words;
}

function splitWordAndPos(rawWord) {
  const cleaned = rawWord.replace(/^(?:\d+[\.\)]\s*|[•\-*]\s*)/, "").replace(/\s+/g, " ").trim();
  const match = cleaned.match(/^(.*?)\s*\(([a-zA-Z.,\/\s]{1,12})\)\s*$/);
  if (match && match[1].trim()) {
    return {
      word: match[1].trim(),
      pos: match[2].trim()
    };
  }
  return { word: cleaned, pos: "" };
}

function appendContinuationText(existing, addition) {
  if (!existing) return addition.trim();
  const left = existing.trim();
  const right = addition.trim();
  if (/[A-Za-z]-$/.test(left) && /^[a-z]/.test(right)) {
    return left.slice(0, -1) + right;
  }
  return `${left} ${right}`;
}

function isBoilerplateLine(text) {
  const t = text.trim();
  return (
    /study online at|https?:\/\/|quizlet\.com/i.test(t) ||
    /^(?:page\s*)?\d+(?:\s*(?:of|\/)\s*\d+)?$/i.test(t)
  );
}

function computeMedian(nums) {
  if (!nums.length) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// ---------- Google Translate (Turkish) + Free Dictionary + Contextual Example Builder ----------
function normalizePos(pos = "") {
  const key = String(pos || "").toLowerCase().replace(/\./g, "").trim();
  const map = {
    v: "verb",
    verb: "verb",
    n: "noun",
    noun: "noun",
    a: "adjective",
    adj: "adjective",
    adjective: "adjective",
    adv: "adverb",
    adverb: "adverb"
  };
  return map[key] || "";
}

async function fetchGoogleTranslateTurkish(word, pos = "") {
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=tr&dt=t&dt=bd&q=" +
    encodeURIComponent(word);

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Google Translate returned status ${res.status}`);
  }

  const data = await res.json();
  const desiredPos = normalizePos(pos);

  if (Array.isArray(data[1]) && data[1].length) {
    let matchedGroup = desiredPos
      ? data[1].find((group) => String(group[0] || "").toLowerCase() === desiredPos)
      : null;

    if (!matchedGroup) matchedGroup = data[1][0];

    if (matchedGroup && Array.isArray(matchedGroup[1]) && matchedGroup[1].length) {
      return matchedGroup[1].slice(0, 3).join(", ");
    }
  }

  if (Array.isArray(data[0])) {
    const primary = data[0]
      .map((seg) => (Array.isArray(seg) ? seg[0] : ""))
      .join("")
      .trim();
    if (primary) return primary;
  }

  return "";
}

// Pick the most context-rich example sentence from Free Dictionary API results
function pickBestDictionaryExample(entry, word, pos) {
  const desiredPos = normalizePos(pos);
  const wordRegex = new RegExp(`\\b${escapeRegex(word)}\\w*\\b`, "i");
  const candidates = [];

  for (const meaning of entry?.meanings || []) {
    const meaningPos = normalizePos(meaning.partOfSpeech || "");
    const posMatches = desiredPos && meaningPos === desiredPos;

    for (const def of meaning.definitions || []) {
      if (!def.example) continue;
      const ex = def.example.trim();
      const wordCount = ex.split(/\s+/).length;

      // Skip very short fragments that don't give real context
      if (wordCount < 6) continue;

      let score = Math.min(wordCount, 24);
      if (posMatches) score += 15;
      if (wordRegex.test(ex)) score += 10;
      if (/[.!?]$/.test(ex)) score += 4;
      if (/,|;|—|because|although|while|when|after|before|despite/i.test(ex)) score += 8;

      candidates.push({ text: ex, score });
    }
  }

  if (!candidates.length) return "";
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].text;
}

// Build a natural, context-clue sentence when the dictionary has no strong example
function buildContextualExample(word, pos, definition) {
  const normPos = normalizePos(pos);
  const cleanDef = String(definition || "")
    .replace(/\.$/, "")
    .replace(/^(to\s+|a\s+|an\s+|the\s+)/i, "")
    .trim();

  const lowerDef = cleanDef ? cleanDef[0].toLowerCase() + cleanDef.slice(1) : "";

  if (normPos === "noun") {
    return `Recent studies often highlight the ${word} observed in this field, pointing directly to ${lowerDef} as a defining factor.`;
  }

  if (normPos === "verb") {
    return `Under mounting pressure, the committee had to ${word}—in effect, to ${lowerDef}—before the final deadline arrived.`;
  }

  if (normPos === "adjective") {
    return `Observers described the outcome as notably ${word}, reflecting a pattern that was clearly ${lowerDef}.`;
  }

  if (normPos === "adverb") {
    return `She responded ${word} throughout the debate, acting in a way that was unmistakably ${lowerDef}.`;
  }

  return `Researchers analyzing the case emphasized the role of ${word}, noting how ${lowerDef} shaped the final result.`;
}

async function enrichSelectedWords({ scope = "today", singleTarget = null } = {}) {
  const targets = [];

  if (singleTarget) {
    targets.push(singleTarget);
  } else if (scope === "today") {
    for (const item of state.dailySession.items || []) {
      const ref = findWordRef(item.fileId, item.wordId);
      if (ref && (!ref.ipa || !ref.turkish || !ref.example || !ref.satPassage)) {
        targets.push(ref);
      }
    }
  } else {
    state.files
      .filter((f) => f.checked)
      .forEach((f) => {
        f.words.forEach((w) => {
          if (!w.ipa || !w.turkish || !w.example || !w.satPassage) {
            targets.push(w);
          }
        });
      });
  }

  if (!targets.length) {
    setStatus(
      scope === "today"
        ? "All of today's words are already enriched!"
        : "All words in selected files are already enriched!"
    );
    return;
  }

  state.isEnriching = true;
  state.stopEnrichRequested = false;
  enrichBtn.textContent = "Stop Enriching";
  if (enrichAllBtn) enrichAllBtn.disabled = true;

  try {
    await enrichWithGoogleTranslateAndDictionary(targets);

    saveState();
    renderStudyStage();
    setStatus(
      state.stopEnrichRequested
        ? "Stopped. Progress so far has been saved."
        : `Done! Enriched ${targets.length} word(s).`
    );
  } catch (err) {
    console.error(err);
    saveState();
    setStatus(`Enrichment error: ${err.message}`, true);
  } finally {
    state.isEnriching = false;
    state.stopEnrichRequested = false;
    enrichBtn.textContent = "Enrich Today's Words";
    if (enrichAllBtn) enrichAllBtn.disabled = false;
  }
}

async function enrichWithGoogleTranslateAndDictionary(words) {
  for (let i = 0; i < words.length; i++) {
    if (state.stopEnrichRequested) break;
    const w = words[i];
    setStatus(`Translating & fetching context (${i + 1}/${words.length}): ${w.word}`);

    if (!w.turkish) {
      try {
        w.turkish = await fetchGoogleTranslateTurkish(w.word, w.pos);
      } catch (err) {
        console.warn(`Google Translate failed for "${w.word}":`, err);
      }
    }

    const lookupCandidates = [w.word];
    if (w.word.includes(" ")) lookupCandidates.push(w.word.split(/\s+/)[0]);

    for (const candidate of lookupCandidates) {
      if (w.ipa && w.example) break;
      try {
        const dictRes = await fetch(
          `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(candidate)}`
        );
        if (dictRes.ok) {
          const dictData = await dictRes.json();
          const entry = dictData[0];

          if (!w.ipa) {
            w.ipa =
              entry?.phonetic ||
              entry?.phonetics?.find((p) => p.text)?.text ||
              "";
          }

          if (!w.example) {
            const bestExample = pickBestDictionaryExample(entry, w.word, w.pos);
            if (bestExample) {
              w.example = bestExample;
            }
          }
        }
      } catch (_) {}
    }

    if (!w.ipa) w.ipa = `/${w.word}/`;

    if (!w.example) {
      w.example = buildContextualExample(w.word, w.pos, w.definition);
    }

    if (!w.satPassage) {
      const wordRegex = new RegExp(`\\b${escapeRegex(w.word)}\\w*\\b`, "i");
      if (wordRegex.test(w.example)) {
        w.satPassage = w.example.replace(wordRegex, "______");
      } else {
        w.satPassage = `Critics noted that the phenomenon—best described as ${w.definition
          .replace(/\.$/, "")
          .toLowerCase()}—was best captured by the word ______.`;
      }
    }

    saveState();
    if (i === 0 || (i + 1) % 3 === 0 || words.length === 1) {
      renderStudyStage();
    }

    if (words.length > 1 && i < words.length - 1) {
      await sleep(300);
    }
  }
}

// ---------- Sidebar Rendering (Files + Progress Stats) ----------
function renderAll() {
  renderFileList();
  renderProgressStats();
  renderStudyStage();
}

function renderFileList() {
  const activeWords = getActiveWords(1);
  selectedCountEl.textContent = `${activeWords.length} today`;

  if (!state.files.length) {
    fileListEl.innerHTML = `<p class="muted-text">No files uploaded yet.</p>`;
    return;
  }

  fileListEl.innerHTML = state.files
    .map(
      (file) => `
      <div class="file-item">
        <label>
          <input type="checkbox" data-file-id="${escapeHtml(file.id)}" ${file.checked ? "checked" : ""} />
          <div class="file-meta">
            <span class="file-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span>
            <span class="file-count">${file.words.length} total words</span>
          </div>
        </label>
        <button class="delete-file-btn" data-delete-id="${escapeHtml(file.id)}" title="Remove file" type="button">✕</button>
      </div>
    `
    )
    .join("");

  fileListEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    cb.addEventListener("change", () => {
      const target = state.files.find((f) => f.id === cb.dataset.fileId);
      if (target) target.checked = cb.checked;
      syncDailySession({ rebalanceNew: true });
      state.currentIndex = 0;
      state.isFlipped = false;
      renderAll();
    });
  });

  fileListEl.querySelectorAll(".delete-file-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.files = state.files.filter((f) => f.id !== btn.dataset.deleteId);
      syncDailySession({ rebalanceNew: true });
      state.currentIndex = 0;
      state.isFlipped = false;
      renderAll();
    });
  });
}

function renderProgressStats() {
  const activeWords = getActiveWords(1);
  const newCount = activeWords.filter((w) => w.queueSource === "new").length;
  const mistakeCount = activeWords.filter((w) => w.queueSource === "mistake").length;
  const dueCount = activeWords.filter((w) => w.queueSource === "due").length;

  if (queueBreakdownEl) {
    queueBreakdownEl.textContent = `${newCount} new + ${mistakeCount} mistakes + ${dueCount} due`;
  }

  const writeVals = Object.values(state.writeResults).filter((r) => r.answered);
  const writeCorrect = writeVals.filter((r) => r.correct).length;
  if (writeStatsEl) writeStatsEl.textContent = `${writeCorrect} / ${writeVals.length}`;

  const satVals = Object.values(state.satResults).filter((r) => r.answered);
  const satCorrect = satVals.filter((r) => r.correct).length;
  if (satStatsEl) satStatsEl.textContent = `${satCorrect} / ${satVals.length}`;

  const tomorrow = getLocalDateStr(1);
  const allChecked = getAllCheckedFileWords();
  const tomorrowWords = allChecked.filter((w) => w.srs.dueDate === tomorrow);
  if (tomorrowCountEl) {
    tomorrowCountEl.textContent = `${tomorrowWords.length} word${tomorrowWords.length === 1 ? "" : "s"}`;
  }
}

// ---------- Navigation & Step Management ----------
function switchStep(step) {
  state.currentStep = step;
  state.currentIndex = 0;
  state.isFlipped = false;

  stepTabs.forEach((tab) => {
    tab.classList.toggle("active", Number(tab.dataset.step) === step);
  });

  renderStudyStage();
}

function nextCard() {
  const words = getActiveWords();
  if (!words.length) return;
  if (state.currentIndex < words.length - 1) {
    state.currentIndex++;
    state.isFlipped = false;
    renderStudyStage();
  } else if (state.currentStep < 4) {
    switchStep(state.currentStep + 1);
  }
}

function prevCard() {
  if (state.currentIndex > 0) {
    state.currentIndex--;
    state.isFlipped = false;
    renderStudyStage();
  }
}

// ---------- Main Study Stage Renderer ----------
function renderCardMetaBar(w) {
  let badgeClass = "new";
  let badgeText = "New Today";
  if (w.queueSource === "mistake") {
    badgeClass = "mistake";
    badgeText = "Mistake Review";
  } else if (w.queueSource === "due") {
    badgeClass = "due";
    badgeText = "Scheduled Review";
  }

  return `
    <div class="card-meta-bar">
      <span class="queue-pill ${badgeClass}">${badgeText}</span>
      <span class="schedule-pill">${escapeHtml(formatDueLabel(w.srs.dueDate))}</span>
    </div>
  `;
}

function renderStudyStage() {
  const words = getActiveWords();
  const allCheckedWords = getAllCheckedFileWords();

  if (!words.length) {
    progressBarFill.style.width = "0%";
    progressText.textContent = "0 / 0";

    if (allCheckedWords.length > 0) {
      const nextDue = allCheckedWords
        .map((w) => w.srs.dueDate)
        .filter(Boolean)
        .sort()[0];

      studyStageEl.innerHTML = `
        <div class="study-card empty-state">
          <h3>You're all caught up for today!</h3>
          <p class="muted-text">
            No new or due words left in your selected file(s).
            ${nextDue ? `Next scheduled review: <strong>${escapeHtml(nextDue)}</strong>.` : ""}
          </p>
          <button id="practiceAheadBtn" class="btn btn-primary" type="button">
            Practice 10 Extra Words Ahead of Schedule
          </button>
        </div>
      `;
      document.getElementById("practiceAheadBtn")?.addEventListener("click", () => {
        addExtraPracticeWords(10);
      });
    } else {
      studyStageEl.innerHTML = `
        <div class="study-card empty-state">
          <h3>No words selected</h3>
          <p class="muted-text">Upload a PDF on the left (or click "Load Sample SAT File") and tick at least one file to start studying.</p>
        </div>
      `;
    }
    return;
  }

  if (state.currentIndex >= words.length) state.currentIndex = 0;
  const wordObj = words[state.currentIndex];

  const pct = ((state.currentIndex + 1) / words.length) * 100;
  progressBarFill.style.width = `${pct}%`;
  progressText.textContent = `${state.currentIndex + 1} / ${words.length}`;

  if (state.currentStep === 1) renderStep1(wordObj, words.length);
  else if (state.currentStep === 2) renderStep2(wordObj, words.length);
  else if (state.currentStep === 3) renderStep3(wordObj, words.length);
  else if (state.currentStep === 4) renderStep4(wordObj, words, allCheckedWords);
}

// STEP 1: Introduce the word (Fixed order once today's random words are picked)
function renderStep1(w, total) {
  const needsEnrich = !w.ipa || !w.turkish || !w.example;
  const ipa = w.ipa || "(Click 'Fetch Translation & Details' below)";
  const turkish = w.turkish || "Not translated yet — click the button above or 'Enrich Today's Words'";
  const example = w.example
    ? highlightTargetWord(w.example, w.word)
    : "No example sentence yet.";

  studyStageEl.innerHTML = `
    ${renderCardMetaBar(w)}
    <article class="study-card">
      <div class="word-header">
        <div class="word-title-row">
          <h2 class="word-title">${escapeHtml(w.word)}</h2>
          ${w.pos ? `<span class="pos-pill">(${escapeHtml(w.pos)})</span>` : ""}
          <button id="speakBtn" class="speak-btn" title="Pronounce word" type="button">🔊</button>
        </div>
        <div class="word-ipa">${escapeHtml(ipa)}</div>
        ${
          needsEnrich
            ? `<button id="enrichSingleBtn" class="btn btn-secondary" style="margin-top:12px;" type="button">Fetch Turkish Translation &amp; Details</button>`
            : ""
        }
      </div>

      <div class="card-section">
        <div class="section-label">Meaning (From File)</div>
        <p class="definition-text">${escapeHtml(w.definition)}</p>
      </div>

      <div class="card-section">
        <div class="section-label">Turkish Translation</div>
        <div class="turkish-text">${escapeHtml(turkish)}</div>
      </div>

      <div class="card-section">
        <div class="section-label">Example Sentence</div>
        <p class="example-text">${example}</p>
      </div>
    </article>

    ${renderNavBar(total, "Proceed to Step 2: Flashcards →")}
  `;

  document.getElementById("speakBtn")?.addEventListener("click", () => speakWord(w.word));
  document.getElementById("enrichSingleBtn")?.addEventListener("click", () => {
    const ref = findWordRef(w.fileId, w.id);
    if (ref && !state.isEnriching) enrichSelectedWords({ singleTarget: ref });
  });
  bindNavButtons();
}

// STEP 2: Flashcards + 3-Level Difficulty Rating (Independently randomized)
function renderStep2(w, total) {
  const turkish = w.turkish || "Not translated yet — click 'Enrich Today's Words'";
  const example = w.example
    ? highlightTargetWord(w.example, w.word)
    : "No example sentence yet.";

  const today = getLocalDateStr(0);
  const hadMistakeToday = w.srs.mistakeOnDate === today;
  const currentDiff = w.srs.difficulty;

  studyStageEl.innerHTML = `
    ${renderCardMetaBar(w)}
    <div class="flashcard-scene" id="flashcardScene">
      <div class="flashcard ${state.isFlipped ? "is-flipped" : ""}">
        <div class="flashcard-face flashcard-front">
          <div class="section-label">Word</div>
          <div class="word-title-row">
            <h2 class="word-title">${escapeHtml(w.word)}</h2>
            ${w.pos ? `<span class="pos-pill">(${escapeHtml(w.pos)})</span>` : ""}
          </div>
          ${w.ipa ? `<div class="word-ipa">${escapeHtml(w.ipa)}</div>` : ""}
          <p class="flip-hint">Click card or press Space to flip</p>
        </div>

        <div class="flashcard-face flashcard-back">
          <div class="card-section">
            <div class="section-label">English Meaning</div>
            <p class="definition-text">${escapeHtml(w.definition)}</p>
          </div>
          <div class="card-section">
            <div class="section-label">Turkish Translation</div>
            <div class="turkish-text">${escapeHtml(turkish)}</div>
          </div>
          <div class="card-section">
            <div class="section-label">Example Sentence</div>
            <p class="example-text">${example}</p>
          </div>
        </div>
      </div>
    </div>

    <div class="difficulty-panel">
      <div class="difficulty-header">
        <span class="section-label" style="margin:0;">Rate Difficulty (Applies if answered right in Steps 3 &amp; 4)</span>
        <span class="schedule-pill">${currentDiff ? `Selected: ${currentDiff.toUpperCase()}` : "Pick a level"}</span>
      </div>

      <div class="difficulty-buttons">
        <button class="diff-btn easy ${currentDiff === "easy" ? "selected" : ""}" data-diff="easy" type="button">
          <span>Easy</span>
          <small>Show every 5 days</small>
        </button>
        <button class="diff-btn medium ${currentDiff === "medium" ? "selected" : ""}" data-diff="medium" type="button">
          <span>Medium</span>
          <small>Show every 3 days</small>
        </button>
        <button class="diff-btn hard ${currentDiff === "hard" ? "selected" : ""}" data-diff="hard" type="button">
          <span>Hard</span>
          <small>Show tomorrow</small>
        </button>
      </div>

      ${
        hadMistakeToday
          ? `<div class="override-note">You missed this word in Step 3 or Step 4 today — it will show up tomorrow regardless of your difficulty rating.</div>`
          : ""
      }
    </div>

    ${renderNavBar(total, "Proceed to Step 3: Write It →")}
  `;

  document.getElementById("flashcardScene").addEventListener("click", () => {
    state.isFlipped = !state.isFlipped;
    renderStudyStage();
  });

  studyStageEl.querySelectorAll(".diff-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ref = findWordRef(w.fileId, w.id);
      if (!ref) return;
      const srs = ensureSrs(ref);
      srs.difficulty = btn.dataset.diff;
      updateWordSchedule(ref);
      saveState();
      renderProgressStats();
      renderStudyStage();
    });
  });

  bindNavButtons();
}

// STEP 3: Manual Writing (Independently randomized; mistakes force tomorrow's review)
function renderStep3(w, total) {
  const ws = state.writeResults[w.id] || {
    answered: false,
    correct: false,
    userInput: "",
    showHint: false
  };

  const maskedHint = w.word
    .split(" ")
    .map((part) => part[0] + " " + "_ ".repeat(Math.max(0, part.length - 1)).trim())
    .join("   ");

  studyStageEl.innerHTML = `
    ${renderCardMetaBar(w)}
    <article class="study-card">
      <div class="section-label">
        Type the word matching this meaning ${w.pos ? `(${escapeHtml(w.pos)})` : ""}
      </div>
      <p class="definition-text">${escapeHtml(w.definition)}</p>

      <form id="writeForm" class="write-form">
        <input
          type="text"
          id="writeInput"
          class="write-input"
          placeholder="Type the English word here..."
          value="${escapeHtml(ws.userInput)}"
          autocomplete="off"
          ${ws.answered ? "disabled" : ""}
        />
        <button class="btn btn-primary" type="submit" ${ws.answered ? "disabled" : ""}>Check</button>
      </form>

      ${
        !ws.answered
          ? `<div class="hint-box">
              <button id="hintBtn" class="btn btn-ghost" type="button">Show Hint</button>
              ${
                ws.showHint
                  ? `<span style="margin-left:10px;">Starts with: <strong>${escapeHtml(maskedHint)}</strong>${
                      w.turkish ? ` • Turkish: <strong>${escapeHtml(w.turkish)}</strong>` : ""
                    }</span>`
                  : ""
              }
            </div>`
          : ""
      }

      ${
        ws.answered
          ? `<div class="write-feedback ${ws.correct ? "feedback-correct" : "feedback-wrong"}">
              ${
                ws.correct
                  ? `Correct! The word is "${escapeHtml(w.word)}". (${escapeHtml(formatDueLabel(w.srs.dueDate))})`
                  : `Not quite. You wrote "${escapeHtml(ws.userInput || "(empty)")}". The correct word is "${escapeHtml(w.word)}". Added to tomorrow's review!`
              }
            </div>`
          : ""
      }
    </article>

    ${renderNavBar(total, "Proceed to Step 4: SAT Context →")}
  `;

  const inputEl = document.getElementById("writeInput");
  if (!ws.answered) inputEl.focus();

  document.getElementById("writeForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (ws.answered) return;

    const val = inputEl.value.trim();
    const cleanedVal = splitWordAndPos(val).word.toLowerCase();
    const isCorrect = cleanedVal === w.word.toLowerCase();

    state.writeResults[w.id] = {
      answered: true,
      correct: isCorrect,
      userInput: val,
      showHint: ws.showHint
    };

    const ref = findWordRef(w.fileId, w.id);
    if (ref) {
      const srs = ensureSrs(ref);
      srs.writeAttempts++;
      if (isCorrect) {
        srs.writeCorrect++;
        updateWordSchedule(ref, { forceMistakeToday: false });
      } else {
        updateWordSchedule(ref, { forceMistakeToday: true });
      }
      saveState();
    }

    renderProgressStats();
    renderStudyStage();
  });

  const hintBtn = document.getElementById("hintBtn");
  if (hintBtn) {
    hintBtn.addEventListener("click", () => {
      state.writeResults[w.id] = {
        ...ws,
        userInput: inputEl.value,
        showHint: true
      };
      renderStudyStage();
    });
  }

  bindNavButtons();
}

// STEP 4: SAT Words in Context (Independently randomized; mistakes force tomorrow's review)
function renderStep4(w, todayWords, allCheckedWords) {
  if (!state.satResults[w.id]) {
    state.satResults[w.id] = {
      answered: false,
      selected: null,
      correct: false,
      options: buildSatOptions(w, allCheckedWords.length >= 4 ? allCheckedWords : todayWords)
    };
  }

  const ss = state.satResults[w.id];
  const passageRaw =
    w.satPassage ||
    `Considering the context of the passage, the idea—defined as ${w.definition
      .replace(/\.$/, "")
      .toLowerCase()}—was most accurately expressed as ______.`;

  const displayBlank = ss.answered ? escapeHtml(w.word) : "&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;";
  const formattedPassage = escapeHtml(passageRaw).replace(
    /_{3,}/g,
    `<span class="sat-blank">${displayBlank}</span>`
  );

  const letters = ["a)", "b)", "c)", "d)"];

  studyStageEl.innerHTML = `
    ${renderCardMetaBar(w)}
    <article class="study-card">
      <span class="sat-tag">SAT Words in Context</span>
      <p class="sat-passage">${formattedPassage}</p>
      <p class="sat-prompt">Which choice completes the text with the most logical and precise word?</p>

      <div class="sat-options">
        ${ss.options
          .map((opt, idx) => {
            let cls = "sat-option-btn";
            if (ss.answered) {
              if (opt.toLowerCase() === w.word.toLowerCase()) cls += " correct";
              else if (opt === ss.selected) cls += " wrong";
            }
            return `
              <button class="${cls}" data-option="${escapeHtml(opt)}" ${ss.answered ? "disabled" : ""} type="button">
                <span class="sat-option-letter">${letters[idx]}</span>
                <span>${escapeHtml(opt)}</span>
              </button>
            `;
          })
          .join("")}
      </div>

      ${
        ss.answered
          ? `<div class="write-feedback ${ss.correct ? "feedback-correct" : "feedback-wrong"}">
              <strong>${escapeHtml(w.word)}</strong>${w.pos ? ` (${escapeHtml(w.pos)})` : ""}: ${escapeHtml(w.definition)}
              ${w.turkish ? ` — ${escapeHtml(w.turkish)}` : ""}
              <div style="margin-top:6px;font-size:0.86rem;">
                ${
                  ss.correct
                    ? escapeHtml(formatDueLabel(w.srs.dueDate))
                    : "Mistake recorded — this word is scheduled for tomorrow's review regardless of difficulty level."
                }
              </div>
            </div>`
          : ""
      }
    </article>

    ${renderNavBar(todayWords.length, "Restart from Step 1")}
  `;

  studyStageEl.querySelectorAll(".sat-option-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (ss.answered) return;
      const choice = btn.dataset.option;
      const isCorrect = choice.toLowerCase() === w.word.toLowerCase();

      ss.selected = choice;
      ss.answered = true;
      ss.correct = isCorrect;

      const ref = findWordRef(w.fileId, w.id);
      if (ref) {
        const srs = ensureSrs(ref);
        srs.satAttempts++;
        if (isCorrect) {
          srs.satCorrect++;
          updateWordSchedule(ref, { forceMistakeToday: false });
        } else {
          updateWordSchedule(ref, { forceMistakeToday: true });
        }
        saveState();
      }

      renderProgressStats();
      renderStudyStage();
    });
  });

  bindNavButtons(true);
}

function buildSatOptions(targetWordObj, wordPool) {
  const distractors = new Set();

  (targetWordObj.satDistractors || []).forEach((d) => {
    if (d && d.toLowerCase() !== targetWordObj.word.toLowerCase()) {
      distractors.add(d);
    }
  });

  const samePosWords = shuffleArray(
    wordPool
      .filter(
        (item) =>
          item.word.toLowerCase() !== targetWordObj.word.toLowerCase() &&
          targetWordObj.pos &&
          item.pos === targetWordObj.pos
      )
      .map((item) => item.word)
  );
  for (const w of samePosWords) {
    if (distractors.size >= 3) break;
    distractors.add(w);
  }

  const otherDeckWords = shuffleArray(
    wordPool
      .map((item) => item.word)
      .filter((w) => w.toLowerCase() !== targetWordObj.word.toLowerCase())
  );
  for (const w of otherDeckWords) {
    if (distractors.size >= 3) break;
    distractors.add(w);
  }

  for (const w of shuffleArray(FALLBACK_DISTRACTORS)) {
    if (distractors.size >= 3) break;
    if (w.toLowerCase() !== targetWordObj.word.toLowerCase()) {
      distractors.add(w);
    }
  }

  return shuffleArray([targetWordObj.word, ...Array.from(distractors).slice(0, 3)]);
}

// ---------- Shared Navigation Bar ----------
function renderNavBar(total, endLabel) {
  const isLast = state.currentIndex === total - 1;
  return `
    <div class="nav-controls">
      <button id="prevBtn" class="btn btn-ghost" type="button" ${state.currentIndex === 0 ? "disabled" : ""}>
        ← Previous
      </button>
      <div class="nav-right">
        <button id="nextBtn" class="btn btn-primary" type="button">
          ${isLast ? endLabel : "Next Word →"}
        </button>
      </div>
    </div>
  `;
}

function bindNavButtons(isFinalStep = false) {
  document.getElementById("prevBtn")?.addEventListener("click", prevCard);
  document.getElementById("nextBtn")?.addEventListener("click", () => {
    const words = getActiveWords();
    if (isFinalStep && state.currentIndex === words.length - 1) {
      switchStep(1);
    } else {
      nextCard();
    }
  });
}

// ---------- Helpers ----------
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function speakWord(word) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(word);
  utter.lang = "en-US";
  window.speechSynthesis.speak(utter);
}

function highlightTargetWord(sentence, word) {
  const safeSentence = escapeHtml(sentence);
  const regex = new RegExp(`\\b(${escapeRegex(word)}\\w*)\\b`, "gi");
  return safeSentence.replace(regex, `<span class="highlight-word">$1</span>`);
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegex(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Launch app
init();
