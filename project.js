import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  limit,
  getDocs,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

// ---------- Firebase & Backend Proxy Initialization (Synced with Android VocabLab!) ----------
const firebaseConfig = {
  apiKey: "AIzaSyAJzWSg0xruK3lh1WeJx7fT5EwJft5qp-g",
  authDomain: "gen-lang-client-0917550356.firebaseapp.com",
  projectId: "gen-lang-client-0917550356",
  storageBucket: "gen-lang-client-0917550356.firebasestorage.app",
  messagingSenderId: "636593687493",
  appId: "1:636593687493:web:646662ac80957db14259ac"
};

const FIRESTORE_DATABASE_ID = "ai-studio-android-vocablab-c3cd1c54-b578-4198-b63e-f045d7274272";

// Optional serverless / backend endpoint so Gemini API keys do not need to live in frontend code or GitHub
const AI_PROXY_URL = "";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app, FIRESTORE_DATABASE_ID);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

let currentUser = null;
let isSyncingFromCloud = false;
let presenceTimerId = null;
let friendsRefreshTimerId = null;
let friendProfilesCache = [];
let activeNudges = [];
let sentNudgesToday = new Set();

// Selection popover state
let pendingSelectionInfo = null;
let selectionDebounceId = null;

// Views & Book Reader state
let activeView = "study"; // "study" | "upload" | "reader" | "games" | "morpheme"
const BOOK_DB_NAME = "vocablab_books_db";
const BOOK_DB_VERSION = 1;
const BOOK_STORE_NAME = "books";
const MAX_BOOK_BYTES = 80 * 1024 * 1024;

let bookDbPromise = null;
let loadedBooksMeta = [];
let activeBookRecord = null;
let activeBookPdfDoc = null;
let activeBookPage = 1;
let activeBookTotalPages = 0;
let activeBookPageText = "";
let pageTurnDirection = "next";
let isPageTurning = false;
let highlightedWords = [];
let bookTranslationPopoverEl = null;

if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
}

// ---------- Storage Keys & Constants ----------
const STORAGE_KEY = "vocablab_files_v1";
const SETTINGS_KEY = "vocablab_settings_v2";
const SESSION_KEY = "vocablab_daily_session_v3";
const STREAK_KEY = "vocablab_streak_v1";
const MORPHEME_CACHE_KEY = "vocablab_morpheme_cache_v1";

const MIN_DAILY_WORDS = 10;
const DEFAULT_DAILY_WORDS = 15;
const MIN_NEW_WORD_RATIO = 0.10;
const BLOCKS_TYPING_SCORE_THRESHOLD = 500;

const GEMINI_FREE_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash"
];

const GEMINI_TTS_MODELS = [
  "gemini-2.5-flash-preview-tts",
  "gemini-2.5-flash-tts"
];

let cachedWorkingGeminiModel = null;
let cachedWorkingTtsModel = null;
const aiAudioCache = new Map();
const inflightAiAudio = new Map();

const LANGUAGES = {
  auto: { name: "Auto-detect", bcp47: "en-US", tts: "en" },
  en: { name: "English", bcp47: "en-US", tts: "en" },
  ko: { name: "Korean", bcp47: "ko-KR", tts: "ko" },
  it: { name: "Italian", bcp47: "it-IT", tts: "it" },
  es: { name: "Spanish", bcp47: "es-ES", tts: "es" },
  fr: { name: "French", bcp47: "fr-FR", tts: "fr" },
  de: { name: "German", bcp47: "de-DE", tts: "de" },
  ja: { name: "Japanese", bcp47: "ja-JP", tts: "ja" },
  zh: { name: "Chinese", bcp47: "zh-CN", tts: "zh-CN" },
  ar: { name: "Arabic", bcp47: "ar-SA", tts: "ar" },
  ru: { name: "Russian", bcp47: "ru-RU", tts: "ru" },
  pt: { name: "Portuguese", bcp47: "pt-PT", tts: "pt" },
  tr: { name: "Turkish", bcp47: "tr-TR", tts: "tr" },
  nl: { name: "Dutch", bcp47: "nl-NL", tts: "nl" },
  pl: { name: "Polish", bcp47: "pl-PL", tts: "pl" },
  el: { name: "Greek", bcp47: "el-GR", tts: "el" },
  sv: { name: "Swedish", bcp47: "sv-SE", tts: "sv" },
  hi: { name: "Hindi", bcp47: "hi-IN", tts: "hi" }
};

const READING_PRESETS = {
  beginner: {
    id: "beginner",
    label: "Beginner Story / Article (A1–A2)",
    badge: "Beginner (A1–A2)",
    fallbackTitle: "Beginner Reading Passage",
    minWords: 200,
    targetRange: "220 to 300 words",
    styleInstruction: "Write a clear, engaging everyday story using simple sentences and clear context clues around each vocabulary word."
  },
  intermediate: {
    id: "intermediate",
    label: "Intermediate Article (B1–B2)",
    badge: "Intermediate (B1–B2)",
    fallbackTitle: "Intermediate Reading Passage",
    minWords: 450,
    targetRange: "500 to 620 words",
    styleInstruction: "Write a natural, well-paced article with moderate sentence variety and clear context clues around every vocabulary word."
  },
  advanced: {
    id: "advanced",
    label: "Advanced Essay / Article (C1–C2)",
    badge: "Advanced (C1–C2)",
    fallbackTitle: "Advanced Reading Passage",
    minWords: 650,
    targetRange: "700 to 850 words",
    styleInstruction: "Write a rich, nuanced analytical essay with varied syntax and clear contextual clues for every target word."
  },
  scientific: {
    id: "scientific",
    label: "Scientific Article (Academic)",
    badge: "Scientific Article",
    fallbackTitle: "Scientific Reading Passage",
    minWords: 650,
    targetRange: "700 to 850 words",
    styleInstruction: "Write a formal, publication-quality scientific article using structured reasoning and empirical examples that weave in every target word."
  },
  sat: {
    id: "sat",
    label: "SAT-Style Passage (English)",
    badge: "SAT-Style Passage",
    fallbackTitle: "SAT-Style Reading Passage",
    minWords: 600,
    targetRange: "750 to 900 words",
    styleInstruction: "Write an authoritative SAT-style academic reading passage with strong context clues around every vocabulary word."
  }
};

function getReadingPreset(presetKey, langCode = "en") {
  if (presetKey === "sat" && langCode !== "en") return READING_PRESETS.scientific;
  return READING_PRESETS[presetKey] || READING_PRESETS.scientific;
}

const FALLBACK_DISTRACTORS = [
  "proficient", "ambiguous", "unpretentious", "ephemeral", "pragmatic",
  "conspicuous", "benevolent", "meticulous", "superficial", "resilient",
  "candid", "arbitrary"
];

let availableVoices = [];
let activeTtsAudio = null;

function createEmptyDailySession(dateStr = getLocalDateStr(0)) {
  return {
    date: dateStr,
    checkedSignature: "",
    randomPicked: true,
    extraBoost: 0,
    extraMistakeBoost: 0,
    items: [],
    stepOrders: { 2: [], 3: [], 4: [] },
    readingPassage: null
  };
}

function createEmptyStreak() {
  return {
    currentStreak: 0,
    longestStreak: 0,
    lastCompletedDate: null,
    firstUseDate: getLocalDateStr(0),
    completedDates: []
  };
}

let state = {
  files: [],
  settings: {
    dailyLimit: DEFAULT_DAILY_WORDS,
    targetLang: "tr",
    geminiApiKey: "",
    themeMode: "light",
    readerMode: "day"
  },
  friendCode: "",
  streak: createEmptyStreak(),
  dailySession: createEmptyDailySession(""),
  currentStep: 1,
  currentIndex: 0,
  isFlipped: false,
  isEnriching: false,
  stopEnrichRequested: false,
  questionMode: "sat",
  defaultQuestionLevel: "easy",
  questionTranslations: {},
  isGeneratingSat: false,
  satError: "",
  isGeneratingReading: false,
  readingStatusMsg: "",
  readingStyle: "scientific",
  readingTopic: "",
  readingLangOverride: "auto",
  hideReadingHighlights: false,
  selectedReadingWordId: null,
  lookupTranslatingId: null,
  isGeneratingQuiz: false,
  quizError: "",
  readingError: "",
  writeResults: {},
  satResults: {},
  // Morpheme Lab & Q&A state
  morphemeTab: "roots", // "roots" | "breakdown"
  morphemeSelectedDeckId: "",
  morphemeDeckCaches: {}, // deckId -> { deckName, languageCode, wordCountSnapshot, families: [...] }
  savedRoots: [],
  morphemeRootSearch: "",
  isScanningRoots: false,
  rootScanError: "",
  morphemeQuery: "",
  morphemeResult: null,
  morphemeHistory: [],
  isAnalyzingMorphemes: false,
  morphemeError: "",
  morphemeQaTurns: [],
  morphemeQaInput: "",
  isAskingMorphemeQa: false,
  morphemeQaError: "",
  // Games state
  activeGame: "hub", // "hub" | "crossword" | "blocks" | "wordle" | "odd_one_out" | "morpheme_match"
  gameDeckId: "__daily__"
};

// ---------- DOM Elements ----------
const navDrawerEl = document.getElementById("navDrawer");
const navDrawerBackdropEl = document.getElementById("navDrawerBackdrop");
const hamburgerMenuBtn = document.getElementById("hamburgerMenuBtn");
const closeNavDrawerBtn = document.getElementById("closeNavDrawerBtn");
const drawerThemeToggleBtn = document.getElementById("drawerThemeToggleBtn");
const sidebarThemeToggleBtn = document.getElementById("sidebarThemeToggleBtn");

const studyFlowContainerEl = document.getElementById("studyFlowContainer");
const uploadViewEl = document.getElementById("uploadView");
const bookReaderViewEl = document.getElementById("bookReaderView");
const gamesViewEl = document.getElementById("gamesView");
const morphemeLabViewEl = document.getElementById("morphemeLabView");

const bookUploadBoxEl = document.getElementById("bookUploadBox");
const bookPdfInputEl = document.getElementById("bookPdfInput");
const bookReaderStatusEl = document.getElementById("bookReaderStatus");
const bookStorageQuotaTextEl = document.getElementById("bookStorageQuotaText");
const savedBooksBarEl = document.getElementById("savedBooksBar");
const bookReaderStageEl = document.getElementById("bookReaderStage");

const streakBadgeEl = document.getElementById("streakBadge");
const streakCountEl = document.getElementById("streakCount");
const streakCalendarModalEl = document.getElementById("streakCalendarModal");
const streakCalendarContentEl = document.getElementById("streakCalendarContent");

const googleSignInBtn = document.getElementById("googleSignInBtn");
const userProfileEl = document.getElementById("userProfile");
const userNameEl = document.getElementById("userName");
const userEmailEl = document.getElementById("userEmail");
const signOutBtn = document.getElementById("signOutBtn");
const authStatusEl = document.getElementById("authStatus");

const friendsCountBadgeEl = document.getElementById("friendsCountBadge");
const friendsSignedOutNoteEl = document.getElementById("friendsSignedOutNote");
const friendsSignedInBodyEl = document.getElementById("friendsSignedInBody");
const myFriendCodeEl = document.getElementById("myFriendCode");
const copyFriendCodeBtn = document.getElementById("copyFriendCodeBtn");
const addFriendForm = document.getElementById("addFriendForm");
const friendCodeInput = document.getElementById("friendCodeInput");
const addFriendBtn = document.getElementById("addFriendBtn");
const friendsListEl = document.getElementById("friendsList");
const friendsStatusEl = document.getElementById("friendsStatus");

const nudgeBannerEl = document.getElementById("nudgeBanner");
const nudgeBannerTextEl = document.getElementById("nudgeBannerText");
const nudgeStartBtn = document.getElementById("nudgeStartBtn");
const dismissNudgeBtn = document.getElementById("dismissNudgeBtn");

const minWordsModalEl = document.getElementById("minWordsModal");
const closeMinWordsModalBtn = document.getElementById("closeMinWordsModalBtn");

const dblclickPopoverEl = document.getElementById("dblclickHighlightPopover");
const dblclickWordPreviewEl = document.getElementById("dblclickWordPreview");
const dblclickHighlightBtn = document.getElementById("dblclickHighlightBtn");

const uploadLangSelect = document.getElementById("uploadLangSelect");
const autoFillDefsCheckbox = document.getElementById("autoFillDefsCheckbox");
const forceAiExtractCheckbox = document.getElementById("forceAiExtractCheckbox");
const uploadAiInstructionsInput = document.getElementById("uploadAiInstructionsInput");
const clearAiInstructionsBtn = document.getElementById("clearAiInstructionsBtn");
const aiInstructionsActiveHint = document.getElementById("aiInstructionsActiveHint");
const uploadBox = document.getElementById("uploadBox");
const pdfUpload = document.getElementById("pdfUpload");
const uploadStatusEl = document.getElementById("uploadStatus");
const loadDemoBtn = document.getElementById("loadDemoBtn");
const pasteDeckTitleInput = document.getElementById("pasteDeckTitleInput");
const pasteWordListInput = document.getElementById("pasteWordListInput");
const importPastedListBtn = document.getElementById("importPastedListBtn");
const sidebarUploadBtn = document.getElementById("sidebarUploadBtn");

const fileListEl = document.getElementById("fileList");
const highlightsCountBadgeEl = document.getElementById("highlightsCountBadge");
const highlightsFileListEl = document.getElementById("highlightsFileList");
const selectedCountEl = document.getElementById("selectedCount");
const dailyLimitInput = document.getElementById("dailyLimitInput");
const applyDailyLimitBtn = document.getElementById("applyDailyLimitBtn");
const shuffleQueueBtn = document.getElementById("shuffleQueueBtn");
const addExtraWordsBtn = document.getElementById("addExtraWordsBtn");
const rerollNewWordsBtn = document.getElementById("rerollNewWordsBtn");
const addFromMistakesBtn = document.getElementById("addFromMistakesBtn");
const exportCardsPdfBtn = document.getElementById("exportCardsPdfBtn");
const exportCardsJpgBtn = document.getElementById("exportCardsJpgBtn");

const queueBreakdownEl = document.getElementById("queueBreakdown");
const writeStatsEl = document.getElementById("writeStats");
const satStatsEl = document.getElementById("satStats");
const tomorrowCountEl = document.getElementById("tomorrowCount");
const targetLangSelect = document.getElementById("targetLangSelect");
const enrichBtn = document.getElementById("enrichBtn");
const enrichStatusEl = document.getElementById("enrichStatus");

const geminiApiKeyInput = document.getElementById("geminiApiKeyInput");
const toggleApiKeyBtn = document.getElementById("toggleApiKeyBtn");
const saveApiKeyBtn = document.getElementById("saveApiKeyBtn");
const clearApiKeyBtn = document.getElementById("clearApiKeyBtn");
const apiKeyStatusEl = document.getElementById("apiKeyStatus");

const studyStageEl = document.getElementById("studyStage");
const progressBarFill = document.getElementById("progressBarFill");
const progressText = document.getElementById("progressText");
const stepTabs = document.querySelectorAll(".step-tab");

// ---------- Theme & Reader Color Mode ----------
function applyTheme(mode) {
  const safe = mode === "dark" ? "dark" : "light";
  state.settings.themeMode = safe;
  document.documentElement.setAttribute("data-theme", safe);
  if (drawerThemeToggleBtn) drawerThemeToggleBtn.textContent = safe === "dark" ? "☀️ Light" : "🌙 Dark";
  if (sidebarThemeToggleBtn) sidebarThemeToggleBtn.textContent = safe === "dark" ? "☀️" : "🌙";
}

function toggleTheme() {
  applyTheme(state.settings.themeMode === "dark" ? "light" : "dark");
  saveState();
}

function applyReaderMode(mode) {
  const safe = ["day", "sepia", "twilight", "night"].includes(mode) ? mode : "day";
  state.settings.readerMode = safe;
  document.querySelectorAll("[data-reader-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.readerMode === safe);
  });
  const wrap = document.querySelector(".book-canvas-wrap");
  if (wrap) {
    wrap.className = `book-canvas-wrap mode-${safe}`;
  }
}

// ---------- Minimum Daily Words & Streak Calendar Modals ----------
function showMinWordsPopup() {
  minWordsModalEl?.classList.remove("hidden");
}
function hideMinWordsPopup() {
  minWordsModalEl?.classList.add("hidden");
}

function openStreakCalendarModal() {
  if (!streakCalendarModalEl || !streakCalendarContentEl) return;
  normalizeStreak();
  const todayStr = getLocalDateStr(0);
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const monthLabel = now.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const firstDayOfWeek = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const doneSet = new Set(state.streak.completedDates || []);
  if (state.streak.lastCompletedDate) doneSet.add(state.streak.lastCompletedDate);

  let cellsHtml = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"]
    .map((d) => `<div class="cal-head">${d}</div>`)
    .join("");
  for (let i = 0; i < firstDayOfWeek; i++) {
    cellsHtml += `<div></div>`;
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const key = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const isDone = doneSet.has(key);
    const isToday = key === todayStr;
    cellsHtml += `<div class="cal-day ${isDone ? "done" : ""} ${isToday ? "today" : ""}">${isDone ? "🔥" : day}</div>`;
  }

  streakCalendarContentEl.innerHTML = `
    <button id="closeStreakCalBtn" class="modal-close-btn" type="button" aria-label="Close">✕</button>
    <h3 style="margin:0 0 6px;">🔥 Streak Calendar</h3>
    <p class="muted-text small-note" style="margin-bottom:10px;">
      Finish today's <strong>Write It</strong> and <strong>Questions</strong> steps to light your flame!
    </p>
    <div class="stats-grid" style="margin-bottom:12px;">
      <div class="stat-box"><span class="stat-label">Current Streak</span><span class="stat-value">${state.streak.currentStreak || 0} days</span></div>
      <div class="stat-box"><span class="stat-label">Longest Streak</span><span class="stat-value">${state.streak.longestStreak || 0} days</span></div>
    </div>
    <div style="font-weight:800;font-size:0.9rem;margin-bottom:4px;">${escapeHtml(monthLabel)}</div>
    <div class="calendar-grid">${cellsHtml}</div>
  `;
  streakCalendarModalEl.classList.remove("hidden");
  document.getElementById("closeStreakCalBtn")?.addEventListener("click", () => {
    streakCalendarModalEl.classList.add("hidden");
  });
}

// ---------- Word-Form Matching & Highlights ----------
function getWordStemRoot(word) {
  const w = String(word || "").trim().normalize("NFC").toLowerCase();
  if (w.length <= 4) return w;
  if (/ied$/u.test(w) && w.length > 5) return w.slice(0, -3) + "y";
  if (/ies$/u.test(w) && w.length > 5) return w.slice(0, -3) + "y";
  if (/ation$/u.test(w) && w.length > 7) return w.slice(0, -5);
  if (/itions$/u.test(w) && w.length > 8) return w.slice(0, -6);
  if (/ition$/u.test(w) && w.length > 7) return w.slice(0, -5);
  if (/ing$/u.test(w) && w.length > 5) {
    const base = w.slice(0, -3);
    if (/([bcdfghjklmnpqrstvwxyz])\1$/u.test(base)) return base.slice(0, -1);
    return base;
  }
  if (/ed$/u.test(w) && w.length > 4) {
    const base = w.slice(0, -2);
    if (/([bcdfghjklmnpqrstvwxyz])\1$/u.test(base)) return base.slice(0, -1);
    return base;
  }
  if (/ly$/u.test(w) && w.length > 5) return w.slice(0, -2);
  if (/s$/u.test(w) && !/ss$/u.test(w) && w.length > 4) return w.slice(0, -1);
  return w;
}

function buildWordFamilyRegex(word, langCode = "en", globalFlag = true) {
  const clean = String(word || "").trim().normalize("NFC");
  const flags = globalFlag ? "giu" : "iu";
  if (!clean) return new RegExp("(?!)", flags);
  if (langCode !== "en") return buildWordMatchRegex(clean, langCode, globalFlag);
  const root = getWordStemRoot(clean);
  const familyPattern = `(?:${escapeRegex(clean)}|${escapeRegex(root)}(?:e|ed|es|ing|ings|ation|ations|ion|ions|ive|ively|al|ally|ant|ance|ent|ence|er|ers|or|ors|y)?)`;
  return new RegExp(`(?<![\\p{L}\\p{M}])${familyPattern}(?![\\p{L}\\p{M}])`, flags);
}

function getAllHighlightedRoots() {
  const entries = [];
  const seen = new Set();
  const register = (rawWord, fileLang = "en") => {
    const clean = cleanSelectedTerm(rawWord);
    if (!clean) return;
    const lang = resolveWordLang(clean, fileLang);
    const root = getWordStemRoot(clean);
    const key = `${lang}::${root}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ word: clean, root, lang });
  };
  for (const w of highlightedWords) register(w, resolveWordLang(w, "en"));
  for (const f of state.files) {
    if (!f?.isHighlightsDeck || !Array.isArray(f.words)) continue;
    for (const w of f.words) if (w?.word) register(w.word, f.lang || "en");
  }
  return entries;
}

function isWordCrossPageHighlighted(word) {
  const clean = cleanSelectedTerm(word);
  if (!clean) return false;
  const lower = clean.toLowerCase();
  if (highlightedWords.some((w) => w.normalize("NFC").toLowerCase() === lower)) return true;
  for (const f of state.files) {
    if (!f?.isHighlightsDeck || !Array.isArray(f.words)) continue;
    if (f.words.some((w) => String(w?.word || "").normalize("NFC").toLowerCase() === lower)) return true;
  }
  return false;
}

function findExistingWordDetails(term, langCode) {
  const norm = String(term || "").trim().normalize("NFC").toLowerCase();
  for (const f of state.files) {
    if (!Array.isArray(f?.words)) continue;
    const match = f.words.find((w) => String(w?.word || "").normalize("NFC").toLowerCase() === norm);
    if (match) return match;
  }
  return null;
}

function saveWordToLanguageHighlightsDeck(term, preferredLang = "en", opts = {}) {
  const cleanTerm = cleanSelectedTerm(term);
  if (!cleanTerm) return null;
  const langCode = resolveWordLang(cleanTerm, preferredLang);
  const { deck, wordObj } = findWordInHighlightsDeck(cleanTerm, langCode);
  if (opts.checkDeck !== false) deck.checked = true;

  let targetWordObj = wordObj;
  if (!targetWordObj) {
    const existing = findExistingWordDetails(cleanTerm, langCode);
    targetWordObj = {
      id: "hl-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      word: cleanTerm,
      pos: opts.pos || existing?.pos || "",
      ipa: opts.ipa || existing?.ipa || "",
      definition:
        opts.definition ||
        existing?.definition ||
        (opts.bookId
          ? `Highlighted in book (page ${opts.pageNumber || 1})`
          : `Saved to Highlights (${getLangName(langCode)})`),
      turkish: opts.translation || existing?.turkish || "",
      turkishLang: opts.translation ? state.settings.targetLang : existing?.turkishLang || "",
      example: opts.example || existing?.example || "",
      exampleAiGenerated: Boolean(existing?.exampleAiGenerated),
      satPassage: existing?.satPassage || "",
      satDistractors: Array.isArray(existing?.satDistractors) ? [...existing.satDistractors] : [],
      satAiGenerated: Boolean(existing?.satAiGenerated),
      defaultQuestions: existing?.defaultQuestions ? { ...existing.defaultQuestions } : {},
      split: opts.split || existing?.split || "",
      morphemes: opts.morphemes || existing?.morphemes || [],
      literal: opts.literal || existing?.literal || ""
    };
    ensureSrs(targetWordObj);
    deck.words.push(targetWordObj);
  }

  const lower = cleanTerm.normalize("NFC").toLowerCase();
  if (!highlightedWords.some((w) => w.normalize("NFC").toLowerCase() === lower)) {
    highlightedWords.push(cleanTerm);
  }

  syncDailySession();
  saveState();
  renderAll();
  return { deck, wordObj: targetWordObj, langCode };
}

function toggleHighlightWordWithDetails(wordObjLike, preferredLang = "en") {
  const term = cleanSelectedTerm(typeof wordObjLike === "string" ? wordObjLike : wordObjLike?.word);
  if (!term) return false;
  if (isWordCrossPageHighlighted(term)) {
    removeCrossPageHighlight(term);
    return false;
  }
  saveWordToLanguageHighlightsDeck(term, preferredLang, {
    checkDeck: true,
    pos: wordObjLike?.pos || "",
    ipa: wordObjLike?.ipa || wordObjLike?.pronunciation || "",
    definition: wordObjLike?.definition || wordObjLike?.meaning || "",
    translation: wordObjLike?.turkish || wordObjLike?.translation || "",
    example: wordObjLike?.example || "",
    split: wordObjLike?.split || "",
    morphemes: wordObjLike?.morphemes || wordObjLike?.parts || [],
    literal: wordObjLike?.literal || wordObjLike?.literalMeaning || ""
  });
  return true;
}

function queueWordForMistakeReview(wordObjLike, preferredLang = "en") {
  const term = cleanSelectedTerm(typeof wordObjLike === "string" ? wordObjLike : wordObjLike?.word);
  if (!term) return;
  let ref = findExistingWordDetails(term, preferredLang);
  if (!ref) {
    const saved = saveWordToLanguageHighlightsDeck(term, preferredLang, {
      checkDeck: true,
      definition: wordObjLike?.definition || wordObjLike?.meaning || "",
      translation: wordObjLike?.turkish || wordObjLike?.translation || "",
      pos: wordObjLike?.pos || "",
      example: wordObjLike?.example || ""
    });
    ref = saved?.wordObj || null;
  }
  if (ref) {
    updateWordSchedule(ref, { forceMistakeToday: true });
    saveState();
    renderProgressStats();
  }
}

function onWordHighlighted({ word, langCode = "en", pageNumber = null, bookId = null }) {
  const saved = saveWordToLanguageHighlightsDeck(word, langCode, { checkDeck: true, pageNumber, bookId });
  if (!saved) return;
  if (state.currentStep === 5) state.selectedReadingWordId = saved.wordObj.id;
  if (activeView === "reader" && activeBookRecord) renderBookReaderPage();
}

function removeCrossPageHighlight(word) {
  const cleanTerm = cleanSelectedTerm(word);
  if (!cleanTerm) return;
  const lower = cleanTerm.normalize("NFC").toLowerCase();
  highlightedWords = highlightedWords.filter((w) => w.normalize("NFC").toLowerCase() !== lower);
  for (const f of state.files) {
    if (f?.isHighlightsDeck && Array.isArray(f.words)) {
      f.words = f.words.filter((w) => String(w?.word || "").normalize("NFC").toLowerCase() !== lower);
    }
  }
  syncDailySession();
  saveState();
  renderAll();
  if (activeView === "reader" && activeBookRecord) renderBookReaderPage();
}

// ---------- Navigation & View Switcher ----------
function setNavDrawerOpen(isOpen) {
  if (!navDrawerEl || !navDrawerBackdropEl || !hamburgerMenuBtn) return;
  navDrawerEl.classList.toggle("is-open", Boolean(isOpen));
  navDrawerBackdropEl.classList.toggle("is-open", Boolean(isOpen));
  navDrawerEl.setAttribute("aria-hidden", String(!isOpen));
  navDrawerBackdropEl.setAttribute("aria-hidden", String(!isOpen));
  hamburgerMenuBtn.setAttribute("aria-expanded", String(Boolean(isOpen)));
}

function switchWorkspaceView(viewName) {
  activeView = ["study", "upload", "reader", "games", "morpheme"].includes(viewName) ? viewName : "study";
  setNavDrawerOpen(false);
  hideBookTranslationPopover(true);
  hideSelectionPopover();

  studyFlowContainerEl?.classList.toggle("hidden", activeView !== "study");
  uploadViewEl?.classList.toggle("hidden", activeView !== "upload");
  bookReaderViewEl?.classList.toggle("hidden", activeView !== "reader");
  gamesViewEl?.classList.toggle("hidden", activeView !== "games");
  morphemeLabViewEl?.classList.toggle("hidden", activeView !== "morpheme");

  document.querySelectorAll(".drawer-nav-btn, .quick-nav-pill").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === activeView);
  });

  if (activeView === "reader") {
    refreshStorageEstimateLabel();
    renderSavedBooksBar();
    if (activeBookRecord) renderBookReaderPage();
  } else if (activeView === "games") {
    renderGamesView();
  } else if (activeView === "morpheme") {
    renderMorphemeLabView();
  }
}

function bindDrawerAndReaderEvents() {
  hamburgerMenuBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    setNavDrawerOpen(!navDrawerEl?.classList.contains("is-open"));
  });
  closeNavDrawerBtn?.addEventListener("click", () => setNavDrawerOpen(false));
  navDrawerBackdropEl?.addEventListener("click", () => setNavDrawerOpen(false));

  drawerThemeToggleBtn?.addEventListener("click", toggleTheme);
  sidebarThemeToggleBtn?.addEventListener("click", toggleTheme);
  sidebarUploadBtn?.addEventListener("click", () => switchWorkspaceView("upload"));

  document.querySelectorAll(".drawer-nav-btn, .quick-nav-pill").forEach((btn) => {
    btn.addEventListener("click", () => switchWorkspaceView(btn.dataset.view));
  });

  document.getElementById("backFromUploadBtn")?.addEventListener("click", () => switchWorkspaceView("study"));
  document.getElementById("backFromReaderBtn")?.addEventListener("click", () => switchWorkspaceView("study"));

  document.querySelectorAll("[data-reader-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyReaderMode(btn.dataset.readerMode);
      saveState();
    });
  });

  if (bookUploadBoxEl && bookPdfInputEl) {
    bookUploadBoxEl.addEventListener("click", () => {
      bookPdfInputEl.value = "";
      bookPdfInputEl.click();
    });
    bookUploadBoxEl.addEventListener("dragover", (e) => {
      e.preventDefault();
      bookUploadBoxEl.style.borderColor = "var(--primary)";
    });
    bookUploadBoxEl.addEventListener("dragleave", () => {
      bookUploadBoxEl.style.borderColor = "";
    });
    bookUploadBoxEl.addEventListener("drop", async (e) => {
      e.preventDefault();
      bookUploadBoxEl.style.borderColor = "";
      const file = e.dataTransfer?.files?.[0];
      if (file) await handleBookPdfUpload(file);
    });
    bookPdfInputEl.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (file) {
        await handleBookPdfUpload(file);
        bookPdfInputEl.value = "";
      }
    });
  }
}

// ---------- IndexedDB Book Reader ----------
function openBookDb() {
  if (bookDbPromise) return bookDbPromise;
  bookDbPromise = new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) return reject(new Error("IndexedDB is not supported."));
    const req = indexedDB.open(BOOK_DB_NAME, BOOK_DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(BOOK_STORE_NAME)) {
        req.result.createObjectStore(BOOK_STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return bookDbPromise;
}

async function checkStorageAllowance(requiredBytes) {
  if (requiredBytes > MAX_BOOK_BYTES) throw new Error("Book PDF exceeds 80 MB limit.");
  if (navigator.storage?.estimate) {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    if (quota > 0 && requiredBytes > (quota - usage) * 0.9) {
      throw new Error("Not enough local device storage space.");
    }
  }
}

async function refreshStorageEstimateLabel() {
  if (!bookStorageQuotaTextEl) return;
  if (navigator.storage?.estimate) {
    try {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      bookStorageQuotaTextEl.textContent = `Stored locally in IndexedDB • ${(usage / 1048576).toFixed(1)} MB used`;
      return;
    } catch (_) {}
  }
  bookStorageQuotaTextEl.textContent = "PDF books are stored locally in IndexedDB on your device.";
}

async function listSavedBooksFromDb() {
  const database = await openBookDb();
  return new Promise((resolve, reject) => {
    const req = database.transaction(BOOK_STORE_NAME, "readonly").objectStore(BOOK_STORE_NAME).getAll();
    req.onsuccess = () => resolve((req.result || []).map(({ id, title, sizeBytes, currentPage, totalPages }) => ({
      id, title, sizeBytes, currentPage: currentPage || 1, totalPages: totalPages || 0
    })));
    req.onerror = () => reject(req.error);
  });
}

async function getBookRecordFromDb(bookId) {
  const database = await openBookDb();
  return new Promise((resolve, reject) => {
    const req = database.transaction(BOOK_STORE_NAME, "readonly").objectStore(BOOK_STORE_NAME).get(bookId);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function saveBookRecordToDb(record) {
  const database = await openBookDb();
  return new Promise((resolve, reject) => {
    const req = database.transaction(BOOK_STORE_NAME, "readwrite").objectStore(BOOK_STORE_NAME).put(record);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function setBookReaderStatus(msg, isError = false) {
  if (!bookReaderStatusEl) return;
  bookReaderStatusEl.style.color = isError ? "var(--danger)" : "var(--primary-text)";
  bookReaderStatusEl.textContent = msg;
}

async function handleBookPdfUpload(file) {
  try {
    setBookReaderStatus(`Loading "${file.name}"...`);
    await checkStorageAllowance(file.size);
    if (!window.pdfjsLib) throw new Error("PDF.js library not loaded.");
    const buffer = await file.arrayBuffer();
    const pdfDoc = await pdfjsLib.getDocument({ data: buffer.slice(0) }).promise;
    const record = {
      id: "book-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      title: file.name.replace(/\.pdf$/i, ""),
      sizeBytes: file.size,
      currentPage: 1,
      totalPages: pdfDoc.numPages || 1,
      addedAt: new Date().toISOString(),
      arrayBuffer: buffer
    };
    await saveBookRecordToDb(record);
    loadedBooksMeta = await listSavedBooksFromDb();
    await refreshStorageEstimateLabel();
    renderSavedBooksBar();
    await openBookInReader(record.id, 1);
    setBookReaderStatus(`Saved "${record.title}" (${record.totalPages} pages).`);
  } catch (err) {
    setBookReaderStatus(err.message || "Could not load PDF book.", true);
  }
}

async function openBookInReader(bookId, pageNum = 1) {
  const record = await getBookRecordFromDb(bookId);
  if (!record?.arrayBuffer) return;
  activeBookRecord = record;
  activeBookPdfDoc = await pdfjsLib.getDocument({ data: record.arrayBuffer.slice(0) }).promise;
  activeBookTotalPages = activeBookPdfDoc.numPages || record.totalPages || 1;
  activeBookPage = Math.max(1, Math.min(activeBookTotalPages, Number(pageNum) || record.currentPage || 1));
  renderSavedBooksBar();
  await renderBookReaderPage();
}

function renderSavedBooksBar() {
  if (!savedBooksBarEl) return;
  savedBooksBarEl.innerHTML = loadedBooksMeta
    .map((b) => `<button type="button" class="book-chip ${activeBookRecord?.id === b.id ? "active" : ""}" data-open-book-id="${escapeHtml(b.id)}"><span>${escapeHtml(b.title)}</span><span class="muted-text">p.${b.currentPage}/${b.totalPages || "?"}</span></button>`)
    .join("");
  savedBooksBarEl.querySelectorAll("[data-open-book-id]").forEach((btn) => {
    btn.addEventListener("click", () => openBookInReader(btn.dataset.openBookId));
  });
}

async function turnBookPage(delta) {
  if (!activeBookPdfDoc || isPageTurning) return;
  const target = activeBookPage + delta;
  if (target < 1 || target > activeBookTotalPages) return;
  pageTurnDirection = delta >= 0 ? "next" : "prev";
  isPageTurning = true;
  activeBookPage = target;
  if (activeBookRecord) {
    activeBookRecord.currentPage = activeBookPage;
    await saveBookRecordToDb(activeBookRecord).catch(() => {});
    const meta = loadedBooksMeta.find((m) => m.id === activeBookRecord.id);
    if (meta) meta.currentPage = activeBookPage;
    renderSavedBooksBar();
    saveState();
  }
  await renderBookReaderPage();
  setTimeout(() => { isPageTurning = false; }, 220);
}

function buildPdfOverlayBoxes(textItems, viewport, pageLang) {
  const roots = getAllHighlightedRoots();
  const matchers = roots.map((r) => ({ regex: buildWordFamilyRegex(r.word, pageLang, true) }));
  const boxes = [];
  for (const item of textItems) {
    if (!item?.str?.trim() || !Array.isArray(item.transform)) continue;
    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || 12;
    const baseLeft = tx[4];
    const baseTop = tx[5] - fontHeight;
    const totalWidth = Math.max(4, (item.width || item.str.length * 6) * viewport.scale);
    const tokenRegex = /\S+/g;
    let m;
    while ((m = tokenRegex.exec(item.str)) !== null) {
      const clean = cleanSelectedTerm(m[0]);
      if (!clean) continue;
      const x = baseLeft + (m.index / Math.max(1, item.str.length)) * totalWidth;
      const w = Math.max(8, (m[0].length / Math.max(1, item.str.length)) * totalWidth);
      const h = Math.max(10, fontHeight * 1.15);
      const highlighted = matchers.some((fm) => { fm.regex.lastIndex = 0; return fm.regex.test(clean); });
      boxes.push({ x, y: baseTop, w, h, word: clean, highlighted });
    }
  }
  return boxes;
}

function hideBookTranslationPopover(immediate = false) {
  const el = bookTranslationPopoverEl;
  if (!el) return;
  bookTranslationPopoverEl = null;
  if (immediate) { el.remove(); return; }
  el.remove();
}

async function showBookWordPopup(word, wordLang, anchorRect) {
  hideBookTranslationPopover(true);
  const targetLang = state.settings.targetLang || "tr";
  const targetLangName = getLangName(targetLang);
  const { wordObj } = findWordInHighlightsDeck(word, wordLang);
  const details = wordObj || findExistingWordDetails(word, wordLang);
  const pop = document.createElement("div");
  pop.className = "book-translation-popover";

  const renderInner = () => {
    const transText = details?.turkish && (!details.turkishLang || details.turkishLang === targetLang)
      ? details.turkish : `Translating to ${targetLangName}...`;
    const isGeneric = !details?.definition || /^Highlighted in book|^Saved/i.test(details.definition);
    const defText = isGeneric ? "" : details.definition;
    const currentDiff = details?.srs?.difficulty || "hard";
    pop.innerHTML = `
      <div class="book-pop-top">
        <div style="display:flex;align-items:center;gap:6px;">
          <span class="book-pop-word">${escapeHtml(word)}</span>
          ${details?.pos ? `<span class="book-pop-pos">${escapeHtml(details.pos)}</span>` : ""}
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <button type="button" class="book-pop-unhighlight" data-unhighlight-word>Remove</button>
          <button type="button" class="modal-close-btn" style="position:static;width:24px;height:24px;" data-close-pop>✕</button>
        </div>
      </div>
      <div class="book-pop-ipa-row">
        <button type="button" class="book-pop-mini-speak" data-speak-pop-word>🔊</button>
        <span>${escapeHtml(details?.ipa || getLangName(wordLang))}</span>
      </div>
      <p class="book-pop-translation">${escapeHtml(targetLangName)}: ${escapeHtml(transText)}</p>
      ${defText ? `<p class="book-pop-def">${escapeHtml(defText)}</p>` : ""}
      <div class="book-pop-status-pills">
        <button type="button" class="book-pop-pill ${currentDiff === "hard" ? "active" : ""}" data-pop-diff="hard">Hard</button>
        <button type="button" class="book-pop-pill ${currentDiff === "medium" ? "active" : ""}" data-pop-diff="medium">Medium</button>
        <button type="button" class="book-pop-pill ${currentDiff === "easy" ? "active" : ""}" data-pop-diff="easy">Easy</button>
      </div>
    `;
    pop.querySelector("[data-close-pop]")?.addEventListener("click", () => hideBookTranslationPopover());
    pop.querySelector("[data-unhighlight-word]")?.addEventListener("click", () => {
      removeCrossPageHighlight(word);
      hideBookTranslationPopover();
    });
    pop.querySelector("[data-speak-pop-word]")?.addEventListener("click", (e) => speakWord(word, wordLang, e.currentTarget));
    pop.querySelectorAll("[data-pop-diff]").forEach((pill) => {
      pill.addEventListener("click", () => {
        if (!details) return;
        ensureSrs(details).difficulty = pill.dataset.popDiff;
        updateWordSchedule(details);
        saveState();
        renderInner();
      });
    });
  };
  renderInner();
  document.body.appendChild(pop);
  bookTranslationPopoverEl = pop;
  const centerX = Math.max(170, Math.min(window.innerWidth - 170, anchorRect.left + anchorRect.width / 2));
  const showBelow = anchorRect.top < 195;
  pop.style.left = `${centerX}px`;
  pop.style.top = `${showBelow ? anchorRect.bottom : anchorRect.top}px`;
  pop.classList.toggle("below", showBelow);

  if (details) {
    try {
      const { translation, romanization } = await fetchGoogleTranslate(details.word, details.pos || "", wordLang, targetLang);
      if (translation) { details.turkish = translation; details.turkishLang = targetLang; }
      if (!details.ipa && romanization) details.ipa = romanization;
      if (wordLang === "en" && (!details.definition || /^Highlighted/i.test(details.definition))) {
        const dRes = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(details.word)}`);
        if (dRes.ok) {
          const dData = await dRes.json();
          const first = dData?.[0];
          if (first) {
            if (!details.ipa) details.ipa = first.phonetic || first.phonetics?.find((p) => p.text)?.text || "";
            if (!details.pos) details.pos = first.meanings?.[0]?.partOfSpeech || "";
            const def = first.meanings?.[0]?.definitions?.[0]?.definition;
            if (def) details.definition = def;
          }
        }
      }
      saveState();
      if (bookTranslationPopoverEl === pop) renderInner();
    } catch (_) {}
  }
}

document.addEventListener("pointerdown", (e) => {
  if (bookTranslationPopoverEl && !bookTranslationPopoverEl.contains(e.target)) {
    hideBookTranslationPopover();
  }
});

async function renderBookReaderPage() {
  if (!bookReaderStageEl || !activeBookPdfDoc || !activeBookRecord) return;
  hideBookTranslationPopover(true);
  const page = await activeBookPdfDoc.getPage(activeBookPage);
  const baseWidth = Math.min(820, Math.max(280, (bookReaderStageEl.clientWidth || 720) - 48));
  const viewport = page.getViewport({ scale: baseWidth / page.getViewport({ scale: 1 }).width });
  const textContent = await page.getTextContent();
  activeBookPageText = textContent.items.map((i) => i.str || "").join(" ").replace(/\s+/g, " ").trim();
  const pageLang = resolveWordLang(activeBookPageText.slice(0, 120), "en");
  const overlayBoxes = buildPdfOverlayBoxes(textContent.items, viewport, pageLang);
  const modeClass = `mode-${state.settings.readerMode || "day"}`;

  bookReaderStageEl.innerHTML = `
    <div class="book-reader-sheet">
      <div class="book-reader-topbar">
        <div>
          <strong>${escapeHtml(activeBookRecord.title)}</strong>
          <span class="schedule-pill" style="margin-left:8px;">Page ${activeBookPage} / ${activeBookTotalPages}</span>
        </div>
        <div style="display:flex;gap:8px;">
          <button id="prevBookPageBtn" class="btn btn-ghost btn-sm" type="button" ${activeBookPage <= 1 ? "disabled" : ""}>← Previous</button>
          <button id="nextBookPageBtn" class="btn btn-primary btn-sm" type="button" ${activeBookPage >= activeBookTotalPages ? "disabled" : ""}>Next →</button>
        </div>
      </div>
      <div class="book-canvas-wrap ${modeClass}">
        <div class="book-stage-box" style="width:${Math.round(viewport.width)}px;height:${Math.round(viewport.height)}px;">
          <canvas id="bookPdfCanvas"></canvas>
          <div class="book-pdf-overlay">
            ${overlayBoxes.map((b) => `<button type="button" class="book-overlay-hit${b.highlighted ? " highlighted" : ""}" style="left:${b.x.toFixed(1)}px;top:${b.y.toFixed(1)}px;width:${b.w.toFixed(1)}px;height:${b.h.toFixed(1)}px;" data-book-word="${escapeHtml(b.word)}" title="${escapeHtml(b.word)}"></button>`).join("")}
          </div>
        </div>
      </div>
      <div>
        <div class="section-label">Cross-Page Highlighted Words (${highlightedWords.length})</div>
        <div class="book-highlights-strip">
          ${highlightedWords.length ? highlightedWords.map((w) => `<button type="button" class="usage-chip ok" data-remove-hi-word="${escapeHtml(w)}">${escapeHtml(w)} ✕</button>`).join("") : `<span class="muted-text small-note">Press and hold any word on the page to highlight it.</span>`}
        </div>
      </div>
    </div>
  `;

  const canvas = document.getElementById("bookPdfCanvas");
  if (canvas) {
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
  }

  document.getElementById("prevBookPageBtn")?.addEventListener("click", () => turnBookPage(-1));
  document.getElementById("nextBookPageBtn")?.addEventListener("click", () => turnBookPage(1));
  bookReaderStageEl.querySelectorAll("[data-remove-hi-word]").forEach((btn) => {
    btn.addEventListener("click", () => removeCrossPageHighlight(btn.dataset.removeHiWord));
  });

  bookReaderStageEl.querySelectorAll("[data-book-word]").forEach((btn) => {
    let holdTimer = null;
    let didHold = false;
    const cancelHold = () => { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } };
    btn.addEventListener("pointerdown", () => {
      didHold = false;
      cancelHold();
      holdTimer = setTimeout(() => {
        didHold = true;
        const clean = cleanSelectedTerm(btn.dataset.bookWord);
        if (!clean) return;
        const lang = resolveWordLang(clean, pageLang);
        const rect = btn.getBoundingClientRect();
        if (!isWordCrossPageHighlighted(clean)) {
          onWordHighlighted({ word: clean, langCode: lang, pageNumber: activeBookPage, bookId: activeBookRecord.id });
        }
        showBookWordPopup(clean, lang, rect);
      }, 420);
    });
    btn.addEventListener("pointerup", cancelHold);
    btn.addEventListener("pointercancel", cancelHold);
    btn.addEventListener("pointerleave", cancelHold);
    btn.addEventListener("click", (e) => {
      if (didHold) { didHold = false; e.preventDefault(); return; }
      const clean = cleanSelectedTerm(btn.dataset.bookWord);
      if (clean && (btn.classList.contains("highlighted") || isWordCrossPageHighlighted(clean))) {
        showBookWordPopup(clean, resolveWordLang(clean, pageLang), btn.getBoundingClientRect());
      }
    });
  });
}

// ---------- Selection Highlight Popover ----------
function hideSelectionPopover() {
  pendingSelectionInfo = null;
  dblclickPopoverEl?.classList.add("hidden");
}

function cleanSelectedTerm(rawText) {
  const cleaned = String(rawText || "").replace(/\s+/g, " ").trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").trim();
  if (!cleaned || cleaned.split(/\s+/).length > 4 || cleaned.length > 60) return "";
  return cleaned;
}

function getOrCreateHighlightsDeck(langCode) {
  const code = langCode && LANGUAGES[langCode] && langCode !== "auto" ? langCode : "en";
  const deckId = `highlights-${code}`;
  let deck = state.files.find((f) => f.id === deckId || (f.isHighlightsDeck && f.lang === code));
  if (!deck) {
    deck = { id: deckId, name: `Highlights (${getLangName(code)})`, lang: code, checked: true, isHighlightsDeck: true, words: [] };
    state.files.push(deck);
  }
  return deck;
}

function findWordInHighlightsDeck(term, langCode) {
  const deck = getOrCreateHighlightsDeck(langCode);
  const norm = String(term || "").normalize("NFC").toLowerCase();
  return {
    deck,
    wordObj: (deck.words || []).find((w) => String(w?.word || "").normalize("NFC").toLowerCase() === norm) || null
  };
}

function getAllHighlightedTermsLower() {
  const set = new Set();
  for (const w of highlightedWords) if (w) set.add(String(w).normalize("NFC").toLowerCase());
  for (const f of state.files) {
    if (f?.isHighlightsDeck && Array.isArray(f.words)) {
      for (const w of f.words) if (w?.word) set.add(w.word.normalize("NFC").toLowerCase());
    }
  }
  return set;
}

function evaluateCurrentTextSelection() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) { hideSelectionPopover(); return; }
  const range = sel.getRangeAt(0);
  const containerEl = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
  if (!containerEl || !studyStageEl?.contains(containerEl) || containerEl.closest("button, input, textarea, select")) {
    hideSelectionPopover();
    return;
  }
  const cleaned = cleanSelectedTerm(sel.toString());
  if (!cleaned) { hideSelectionPopover(); return; }
  const rect = range.getBoundingClientRect();
  const langCode = resolveWordLang(cleaned, "en");
  const alreadySaved = isWordCrossPageHighlighted(cleaned);
  pendingSelectionInfo = { term: cleaned, langCode, alreadySaved };
  if (!dblclickPopoverEl) return;
  dblclickWordPreviewEl.textContent = cleaned;
  dblclickHighlightBtn.textContent = alreadySaved ? "Remove Highlight" : "Highlight";
  dblclickPopoverEl.style.left = `${Math.max(90, Math.min(window.innerWidth - 90, rect.left + rect.width / 2))}px`;
  dblclickPopoverEl.style.top = `${rect.top < 64 ? rect.bottom : rect.top}px`;
  dblclickPopoverEl.classList.toggle("below", rect.top < 64);
  dblclickPopoverEl.classList.remove("hidden");
}

function scheduleSelectionEvaluation() {
  if (selectionDebounceId) clearTimeout(selectionDebounceId);
  selectionDebounceId = setTimeout(evaluateCurrentTextSelection, 60);
}

// ---------- Streak Logic ----------
function normalizeStreak() {
  if (!state.streak || typeof state.streak !== "object") state.streak = createEmptyStreak();
  if (!Array.isArray(state.streak.completedDates)) state.streak.completedDates = [];
  const today = getLocalDateStr(0);
  const yesterday = getLocalDateStr(-1);
  if (state.streak.lastCompletedDate && state.streak.lastCompletedDate !== today && state.streak.lastCompletedDate !== yesterday) {
    state.streak.currentStreak = 0;
  }
}

function isDailyWorkComplete() {
  const items = state.dailySession.items || [];
  if (!items.length) return false;
  return items.every((it) => Boolean(state.writeResults[it.wordId]?.answered) && Boolean(state.satResults[it.wordId]?.answered));
}

function checkAndUpdateDailyStreak() {
  normalizeStreak();
  const today = getLocalDateStr(0);
  if (state.streak.lastCompletedDate === today) { renderStreakUI(); return; }
  if (!isDailyWorkComplete()) { renderStreakUI(); return; }

  const yesterday = getLocalDateStr(-1);
  state.streak.currentStreak = state.streak.lastCompletedDate === yesterday ? (state.streak.currentStreak || 0) + 1 : 1;
  state.streak.longestStreak = Math.max(state.streak.longestStreak || 0, state.streak.currentStreak);
  state.streak.lastCompletedDate = today;
  if (!state.streak.completedDates.includes(today)) state.streak.completedDates.push(today);
  saveState();
  renderStreakUI({ justLit: true });
  if (currentUser) updatePresenceHeartbeat(true);
}

function renderStreakUI({ justLit = false } = {}) {
  if (!streakBadgeEl || !streakCountEl) return;
  normalizeStreak();
  const today = getLocalDateStr(0);
  const isLitToday = state.streak.lastCompletedDate === today;
  streakCountEl.textContent = String(state.streak.currentStreak || 0);
  streakBadgeEl.classList.toggle("lit", isLitToday);
  streakBadgeEl.classList.toggle("unlit", !isLitToday);
  if (justLit) {
    streakBadgeEl.classList.remove("just-lit");
    void streakBadgeEl.offsetWidth;
    streakBadgeEl.classList.add("just-lit");
  }
}
// ---------- Android-Compatible Firestore ID & Schema Helpers ----------
const VALID_FIRESTORE_ID_RX = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_FRIEND_CODE_RX = /^VL-[A-Z0-9]{6}$/;
const VALID_DATE_KEY_RX = /^\d{4}-\d{2}-\d{2}$/;

let cloudSyncDebounceId = null;
let cloudSyncInFlight = false;
let cloudSyncQueued = false;
let lastSyncedProfileSig = "";
const lastSyncedDeckSigs = new Map();
const lastSyncedSrsSigs = new Map();

function normalizeWordKey(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]/gu, "")
    .replace(/\s+/g, " ");
}

function normalizeRootKey(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function sanitizeDateKey(val) {
  const s = String(val || "").trim();
  return VALID_DATE_KEY_RX.test(s) ? s : "";
}

async function sha256Hex(str) {
  const bytes = new TextEncoder().encode(String(str || ""));
  const hashBuf = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function safeDocId(raw) {
  const clean = String(raw || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40);
  const hash = (await sha256Hex(raw)).slice(0, 16);
  return clean.trim() ? `${clean}_${hash}` : `id_${hash}`;
}

async function deckDocId(rawDeckId) {
  const s = String(rawDeckId || "");
  return VALID_FIRESTORE_ID_RX.test(s) ? s : await safeDocId(s);
}

function pairId(a, b) {
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

function getSafeDisplayName(user) {
  const raw = user?.displayName || user?.email?.split("@")[0] || "VocabLab Learner";
  return String(raw).trim().slice(0, 100) || "VocabLab Learner";
}

function normalizeLangForCloud(lang) {
  const s = String(lang || "en").trim().slice(0, 16);
  return s.length >= 2 ? s : "en";
}

function mapDeckToCloudPayload(file, uid) {
  const safeSource = file.isHighlightsDeck
    ? "highlights"
    : ["txt", "pdf", "sample", "highlights"].includes(file.sourceType)
      ? file.sourceType
      : String(file.name || "").toLowerCase().endsWith(".pdf")
        ? "pdf"
        : String(file.id || "").startsWith("demo-")
          ? "sample"
          : "txt";

  const words = (file.words || []).slice(0, 1500).map((w) => {
    const item = {
      id: String(w.id || `w-${Math.random().toString(36).slice(2, 8)}`),
      word: String(w.word || ""),
      meaning: String(w.definition || w.meaning || ""),
      pos: String(w.pos || ""),
      pronunciation: String(w.ipa || w.pronunciation || ""),
      translation: String(w.turkish || w.translation || ""),
      translationLang: String(w.turkishLang || w.translationLang || ""),
      example: String(w.example || ""),
      language: normalizeLangForCloud(w.language || file.lang || "auto"),
      highlightPage: Number.isInteger(w.highlightPage) ? w.highlightPage : -1
    };
    if (w.split && String(w.split).trim()) item.split = String(w.split).trim();
    if (Array.isArray(w.morphemes) && w.morphemes.length) {
      item.morphemes = w.morphemes
        .filter((m) => m?.part && m?.meaning)
        .map((m) => ({
          part: String(m.part).trim(),
          type: String(m.type || "root").trim().toLowerCase() || "root",
          meaning: String(m.meaning).trim()
        }));
    }
    if (w.literal && String(w.literal).trim()) item.literal = String(w.literal).trim();
    if (w.breakdownChecked || (item.morphemes && item.morphemes.length)) item.breakdownChecked = true;
    return item;
  });

  return {
    userId: uid,
    name: String(file.name || "Vocabulary Deck").trim().slice(0, 160) || "Vocabulary Deck",
    language: normalizeLangForCloud(file.lang || "auto"),
    sourceType: safeSource,
    highlightDeck: Boolean(file.isHighlightsDeck),
    selected: Boolean(file.checked),
    words
  };
}

function mapCloudDeckToLocalFile(docId, data, srsMap = {}) {
  const rawWords = Array.isArray(data?.words) ? data.words : [];
  const words = rawWords.map((m, idx) => {
    const wordText = String(m?.word || "").trim();
    const key = normalizeWordKey(wordText);
    const cloudSrs = srsMap[key] || null;
    const rawMorphs = Array.isArray(m?.morphemes) ? m.morphemes : [];
    const parsedMorphs = rawMorphs
      .filter((mm) => mm?.part && mm?.meaning)
      .map((mm) => ({
        part: String(mm.part).trim(),
        type: String(mm.type || "root").trim().toLowerCase() || "root",
        meaning: String(mm.meaning).trim()
      }));
    const w = {
      id: String(m?.id || `${docId}-w-${idx}`),
      word: wordText,
      definition: String(m?.meaning || m?.definition || ""),
      pos: String(m?.pos || ""),
      ipa: String(m?.pronunciation || m?.ipa || ""),
      turkish: String(m?.translation || m?.turkish || ""),
      turkishLang: String(m?.translationLang || m?.turkishLang || ""),
      example: String(m?.example || ""),
      exampleAiGenerated: Boolean(m?.example),
      satPassage: "",
      satDistractors: [],
      satAiGenerated: false,
      defaultQuestions: {},
      split: parsedMorphs.length && m?.split ? String(m.split) : "",
      morphemes: parsedMorphs,
      literal: parsedMorphs.length && m?.literal ? String(m.literal) : "",
      breakdownChecked: Boolean(m?.breakdownChecked || parsedMorphs.length),
      highlightPage: typeof m?.highlightPage === "number" && m.highlightPage >= 0 ? m.highlightPage : null
    };
    ensureSrs(w);
    if (cloudSrs) {
      w.srs.dueDate = sanitizeDateKey(cloudSrs.dueDate) || null;
      w.srs.lastStudiedDate = sanitizeDateKey(cloudSrs.lastStudiedDate) || null;
      w.srs.difficulty = cloudSrs.difficulty && cloudSrs.difficulty !== "new" ? cloudSrs.difficulty : null;
      w.srs.reviewCount = Number(cloudSrs.reviewCount) || 0;
      w.srs.mistakeOnDate = sanitizeDateKey(cloudSrs.mistakeOnDate) || null;
      w.srs.isMistakeReview = Boolean(cloudSrs.mistakeReview);
      w.srs.writeAttempts = Number(cloudSrs.writeAttempts) || 0;
      w.srs.writeCorrect = Number(cloudSrs.writeCorrect) || 0;
      w.srs.satAttempts = Number(cloudSrs.satAttempts) || 0;
      w.srs.satCorrect = Number(cloudSrs.satCorrect) || 0;
    }
    return w;
  });

  return {
    id: docId,
    name: String(data?.name || "Deck"),
    lang: String(data?.language || "auto"),
    sourceType: String(data?.sourceType || "txt"),
    isHighlightsDeck: Boolean(data?.highlightDeck),
    checked: data?.selected !== false,
    words
  };
}

function mapWordSrsToCloudPayload(word, uid) {
  const srs = ensureSrs(word);
  const wordKey = normalizeWordKey(word.word).slice(0, 200);
  const rawDiff = String(srs.difficulty || "new").toLowerCase();
  const safeDiff = ["new", "easy", "medium", "hard"].includes(rawDiff) ? rawDiff : "new";
  return {
    userId: uid,
    wordKey,
    dueDate: sanitizeDateKey(srs.dueDate),
    lastStudiedDate: sanitizeDateKey(srs.lastStudiedDate),
    difficulty: safeDiff,
    reviewCount: Math.max(0, Math.min(100000, Math.floor(Number(srs.reviewCount) || 0))),
    mistakeOnDate: sanitizeDateKey(srs.mistakeOnDate),
    mistakeReview: Boolean(srs.isMistakeReview),
    writeAttempts: Math.max(0, Math.min(100000, Math.floor(Number(srs.writeAttempts) || 0))),
    writeCorrect: Math.max(0, Math.min(100000, Math.floor(Number(srs.writeCorrect) || 0))),
    satAttempts: Math.max(0, Math.min(100000, Math.floor(Number(srs.satAttempts) || 0))),
    satCorrect: Math.max(0, Math.min(100000, Math.floor(Number(srs.satCorrect) || 0)))
  };
}

function mapCloudMorphemeCacheToLocal(deckId, data) {
  const langCode = String(data?.languageCode || "en");
  const rawFamilies = Array.isArray(data?.families) ? data.families : [];
  const families = rawFamilies
    .map((f) => {
      const rootDisplay = String(f?.rootDisplay || f?.root || "").trim();
      if (!rootDisplay) return null;
      const rawWords = Array.isArray(f?.words) ? f.words : [];
      const words = rawWords
        .map((w) => {
          const wordStr = String(w?.word || "").trim();
          if (!wordStr) return null;
          const rawParts = Array.isArray(w?.parts) ? w.parts : Array.isArray(w?.morphemes) ? w.morphemes : [];
          const morphemes = rawParts
            .filter((p) => p?.part)
            .map((p) => ({
              part: String(p.part).trim(),
              type: String(p.type || "root").trim().toLowerCase() || "root",
              meaning: String(p.meaning || "").trim()
            }));
          return {
            word: wordStr,
            definition: String(w?.meaning || w?.definition || ""),
            translation: String(w?.translation || ""),
            example: String(w?.example || ""),
            pos: String(w?.pos || ""),
            isFromDeck: Boolean(w?.fromDeck ?? w?.isFromDeck),
            split: morphemes.map((m) => m.part.replace(/^-|-$/g, "")).join(" · "),
            literal: String(w?.literalMeaning || w?.literal || ""),
            morphemes
          };
        })
        .filter(Boolean);
      return {
        root: rootDisplay,
        rootKey: String(f?.rootKey || normalizeRootKey(rootDisplay) || rootDisplay.toLowerCase()),
        origin: String(f?.originLanguage || f?.origin || "Root"),
        originForm: String(f?.originForm || ""),
        coreMeaning: String(f?.coreMeaning || ""),
        thinkExamples: String(f?.thinkExamples || ""),
        words
      };
    })
    .filter((f) => f && f.words.length);

  return {
    deckId,
    deckName: String(data?.deckName || "Deck"),
    languageCode: langCode,
    wordCountSnapshot: Number(data?.wordCountSnapshot) || 0,
    families
  };
}

// ---------- Friends, Presence & Nudges (100% synced with Android CloudSyncRepository.kt & firestore.rules) ----------
function setFriendsStatus(msg, isError = false) {
  if (!friendsStatusEl) return;
  friendsStatusEl.style.color = isError ? "var(--danger)" : "var(--primary-text)";
  friendsStatusEl.textContent = msg;
}

function generateFriendCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "VL-";
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

async function claimOrVerifyFriendCode(user, preferredCode = "") {
  const uid = user.uid;
  const safeName = getSafeDisplayName(user);
  const pref = String(preferredCode || "").trim().toUpperCase();

  if (VALID_FRIEND_CODE_RX.test(pref)) {
    const codeRef = doc(db, "friendCodes", pref);
    const snap = await getDoc(codeRef);
    if (snap.exists()) {
      if (snap.data()?.userId === uid) {
        await updateDoc(codeRef, { displayName: safeName, updatedAt: serverTimestamp() }).catch(() => {});
        return pref;
      }
    } else {
      try {
        await setDoc(codeRef, {
          userId: uid,
          displayName: safeName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        return pref;
      } catch (_) {}
    }
  }

  for (let attempt = 0; attempt < 12; attempt++) {
    const candidate = generateFriendCode();
    const codeRef = doc(db, "friendCodes", candidate);
    const snap = await getDoc(codeRef);
    if (!snap.exists()) {
      try {
        await setDoc(codeRef, {
          userId: uid,
          displayName: safeName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        return candidate;
      } catch (_) {}
    }
  }
  throw new Error("Could not allocate a unique friend code.");
}

async function syncFriendPresenceDoc(user) {
  if (!user || !VALID_FRIEND_CODE_RX.test(state.friendCode || "")) return;
  normalizeStreak();
  const uid = user.uid;
  const safeName = getSafeDisplayName(user);
  const today = getLocalDateStr(0);
  const lastCompleted = sanitizeDateKey(state.streak.lastCompletedDate);
  const completedToday = lastCompleted === today;
  const profileRef = doc(db, "friendProfiles", uid);

  try {
    const snap = await getDoc(profileRef);
    const common = {
      displayName: safeName,
      friendCode: state.friendCode,
      currentStreak: Math.max(0, Math.floor(Number(state.streak.currentStreak) || 0)),
      longestStreak: Math.max(0, Math.floor(Number(state.streak.longestStreak) || 0)),
      lastCompletedDate: lastCompleted,
      completedToday,
      lastActiveAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    if (snap.exists()) {
      await updateDoc(profileRef, common);
    } else {
      await setDoc(profileRef, {
        userId: uid,
        ...common,
        createdAt: serverTimestamp()
      });
    }
  } catch (_) {}
}

async function updatePresenceHeartbeat() {
  if (!currentUser) return;
  await syncFriendPresenceDoc(currentUser);
}

function startSocialLoops() {
  stopSocialLoops();
  updatePresenceHeartbeat();
  loadFriendsAndStreaks();
  loadLoginNudgesForToday();
  presenceTimerId = setInterval(() => {
    if (currentUser && document.visibilityState !== "hidden") updatePresenceHeartbeat();
  }, 60000);
  friendsRefreshTimerId = setInterval(() => {
    if (currentUser && document.visibilityState !== "hidden") {
      loadFriendsAndStreaks();
      loadLoginNudgesForToday();
    }
  }, 45000);
}

function stopSocialLoops() {
  if (presenceTimerId) clearInterval(presenceTimerId);
  if (friendsRefreshTimerId) clearInterval(friendsRefreshTimerId);
  presenceTimerId = null;
  friendsRefreshTimerId = null;
}

async function loadFriendsAndStreaks() {
  if (!currentUser) { friendProfilesCache = []; renderFriendsUI(); return; }
  try {
    const snap = await getDocs(
      query(collection(db, "friendships"), where("memberUids", "array-contains", currentUser.uid))
    );
    const friendUids = [];
    snap.forEach((d) => {
      const other = (d.data()?.memberUids || []).find((u) => u && u !== currentUser.uid);
      if (other && !friendUids.includes(other)) friendUids.push(other);
    });
    const today = getLocalDateStr(0);
    const yesterday = getLocalDateStr(-1);
    const nowMs = Date.now();

    const profiles = await Promise.all(
      friendUids.map(async (uid) => {
        try {
          const pSnap = await getDoc(doc(db, "friendProfiles", uid));
          if (!pSnap.exists()) return null;
          const d = pSnap.data();
          const lastCompleted = sanitizeDateKey(d.lastCompletedDate);
          let sVal = Number(d.currentStreak) || 0;
          if (lastCompleted && lastCompleted !== today && lastCompleted !== yesterday) sVal = 0;
          const lastActiveMs = typeof d.lastActiveAt?.toMillis === "function" ? d.lastActiveAt.toMillis() : 0;
          const isOnline = lastActiveMs > 0 && nowMs - lastActiveMs <= 5 * 60 * 1000;
          return {
            uid,
            displayName: d.displayName || "Learner",
            friendCode: d.friendCode || "",
            currentStreak: sVal,
            longestStreak: Number(d.longestStreak) || 0,
            lastCompletedDate: lastCompleted || null,
            completedToday: Boolean(d.completedToday) && lastCompleted === today,
            isOnline,
            lastSeen: lastActiveMs
          };
        } catch (_) {
          return null;
        }
      })
    );
    friendProfilesCache = profiles.filter(Boolean);
    renderFriendsUI();
  } catch (_) {}
}

async function addFriendByCode(rawCode) {
  if (!currentUser) return;
  const code = String(rawCode || "").trim().toUpperCase();
  if (!VALID_FRIEND_CODE_RX.test(code)) {
    return setFriendsStatus("Enter a valid friend code (e.g. VL-ABC123).", true);
  }
  addFriendBtn.disabled = true;
  try {
    const snap = await getDoc(doc(db, "friendCodes", code));
    if (!snap.exists()) return setFriendsStatus(`No learner found with code ${code}.`, true);
    const targetUid = String(snap.data()?.userId || "").trim();
    const friendName = String(snap.data()?.displayName || "Friend");
    if (!targetUid || targetUid === currentUser.uid) {
      return setFriendsStatus("That's your own friend code!", true);
    }
    const fid = pairId(currentUser.uid, targetUid);
    const fRef = doc(db, "friendships", fid);
    const fSnap = await getDoc(fRef);
    if (!fSnap.exists()) {
      await setDoc(fRef, {
        memberUids: [currentUser.uid, targetUid].sort(),
        initiatorId: currentUser.uid,
        friendCodeUsed: code,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
    if (friendCodeInput) friendCodeInput.value = "";
    setFriendsStatus(`Added ${friendName}!`);
    await loadFriendsAndStreaks();
  } catch (err) {
    setFriendsStatus(`Could not add friend: ${err.message}`, true);
  } finally {
    addFriendBtn.disabled = false;
  }
}

async function sendNudgeToFriend(friendProfile) {
  if (!currentUser || !friendProfile?.uid) return;
  const today = getLocalDateStr(0);
  if (sentNudgesToday.has(friendProfile.uid)) return;
  try {
    const existingSnap = await getDocs(
      query(
        collection(db, "nudges"),
        where("fromUserId", "==", currentUser.uid),
        where("toUserId", "==", friendProfile.uid),
        where("dateKey", "==", today),
        limit(1)
      )
    );
    if (existingSnap.empty) {
      const nudgeId = await safeDocId(`${currentUser.uid}_${friendProfile.uid}_${today}`);
      await setDoc(doc(db, "nudges", nudgeId), {
        fromUserId: currentUser.uid,
        fromDisplayName: getSafeDisplayName(currentUser),
        toUserId: friendProfile.uid,
        dateKey: today,
        dismissed: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
    sentNudgesToday.add(friendProfile.uid);
    setFriendsStatus(`Nudged ${friendProfile.displayName}!`);
    renderFriendsUI();
  } catch (err) {
    setFriendsStatus(`Nudge failed: ${err.message}`, true);
  }
}

async function loadLoginNudgesForToday() {
  if (!currentUser) { activeNudges = []; renderNudgeBanner(); return; }
  try {
    const today = getLocalDateStr(0);
    const snap = await getDocs(
      query(collection(db, "nudges"), where("toUserId", "==", currentUser.uid))
    );
    activeNudges = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((n) => n.dateKey === today && !n.dismissed);
    renderNudgeBanner();
  } catch (_) {}
}

async function markActiveNudgesSeen() {
  const list = [...activeNudges];
  activeNudges = [];
  renderNudgeBanner();
  await Promise.all(
    list.map((n) =>
      updateDoc(doc(db, "nudges", n.id), {
        dismissed: true,
        updatedAt: serverTimestamp()
      }).catch(() => {})
    )
  );
}

function renderNudgeBanner() {
  if (!nudgeBannerEl || !nudgeBannerTextEl) return;
  if (!currentUser || !activeNudges.length) { nudgeBannerEl.classList.add("hidden"); return; }
  const names = [...new Set(activeNudges.map((n) => n.fromDisplayName || "A friend"))];
  nudgeBannerTextEl.textContent = `${names.join(" and ")} nudged you to finish today's words!`;
  nudgeBannerEl.classList.remove("hidden");
}

function renderFriendsUI() {
  if (!friendsSignedOutNoteEl || !friendsSignedInBodyEl) return;
  if (!currentUser) {
    friendsSignedOutNoteEl.classList.remove("hidden");
    friendsSignedInBodyEl.classList.add("hidden");
    if (friendsCountBadgeEl) friendsCountBadgeEl.textContent = "0";
    return;
  }
  friendsSignedOutNoteEl.classList.add("hidden");
  friendsSignedInBodyEl.classList.remove("hidden");
  if (myFriendCodeEl) myFriendCodeEl.textContent = state.friendCode || "------";
  if (friendsCountBadgeEl) friendsCountBadgeEl.textContent = String(friendProfilesCache.length);
  if (!friendProfilesCache.length) {
    friendsListEl.innerHTML = `<p class="muted-text small-note">No friends added yet.</p>`;
    return;
  }
  const today = getLocalDateStr(0);
  friendsListEl.innerHTML = friendProfilesCache.map((f) => {
    const online = Boolean(f.isOnline);
    const lit = f.completedToday || f.lastCompletedDate === today;
    const nudged = sentNudgesToday.has(f.uid);
    return `
      <div class="friend-item">
        <div class="friend-main">
          <span class="presence-dot ${online ? "online" : "offline"}"></span>
          <div class="friend-info">
            <span class="friend-name">${escapeHtml(f.displayName)}</span>
            <div class="friend-sub">
              <span>${online ? "Online" : "Offline"}</span>
              <span class="friend-streak ${lit ? "lit" : "unlit"}"><span class="friend-mini-flame">🔥</span>${f.currentStreak}</span>
            </div>
          </div>
        </div>
        ${lit ? `<span class="badge">Done</span>` : `<button class="nudge-btn" data-nudge-uid="${escapeHtml(f.uid)}" ${nudged ? "disabled" : ""}>${nudged ? "Nudged" : "Nudge"}</button>`}
      </div>
    `;
  }).join("");
  friendsListEl.querySelectorAll(".nudge-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = friendProfilesCache.find((x) => x.uid === btn.dataset.nudgeUid);
      if (t) sendNudgeToFriend(t);
    });
  });
}

// ---------- Auth & Live Cross-Device Android Cloud Sync ----------
function setAuthStatus(msg, isError = false) {
  if (!authStatusEl) return;
  authStatusEl.style.color = isError ? "var(--danger)" : "var(--primary-text)";
  authStatusEl.textContent = msg;
}

function setApiKeyStatus(msg, isError = false) {
  if (!apiKeyStatusEl) return;
  apiKeyStatusEl.style.color = isError ? "var(--danger)" : "var(--primary-text)";
  apiKeyStatusEl.textContent = msg;
}

async function signInWithGoogle() {
  try {
    setAuthStatus("Opening Google sign-in...");
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    if (["auth/popup-blocked", "auth/operation-not-supported-in-this-environment"].includes(err?.code)) {
      await signInWithRedirect(auth, googleProvider).catch((e) => setAuthStatus(e.message, true));
    } else if (err?.code !== "auth/popup-closed-by-user") {
      setAuthStatus(`Sign-in failed: ${err.message}`, true);
    }
  }
}

async function signOutUser() {
  await signOut(auth);
  stopSocialLoops();
  state.files = [];
  state.streak = createEmptyStreak();
  state.dailySession = createEmptyDailySession(getLocalDateStr(0));
  state.writeResults = {};
  state.satResults = {};
  state.morphemeDeckCaches = {};
  highlightedWords = [];
  lastSyncedProfileSig = "";
  lastSyncedDeckSigs.clear();
  lastSyncedSrsSigs.clear();
  localStorage.clear();
  setAuthStatus("Signed out.");
  renderAll();
}

function scheduleCloudSync() {
  if (!currentUser || isSyncingFromCloud) return;
  if (cloudSyncDebounceId) clearTimeout(cloudSyncDebounceId);
  cloudSyncDebounceId = setTimeout(() => {
    cloudSyncDebounceId = null;
    if (currentUser && !isSyncingFromCloud) saveUserData(currentUser.uid);
  }, 550);
}

async function upsertUserProfileDoc(user) {
  normalizeStreak();
  const uid = user.uid;
  const displayName = getSafeDisplayName(user);
  const email = user.email ? String(user.email).trim().slice(0, 200) : "";
  const today = getLocalDateStr(0);
  const lastCompletedDate = sanitizeDateKey(state.streak.lastCompletedDate);
  const completedToday = lastCompletedDate === today;
  const firstUseDate = sanitizeDateKey(state.streak.firstUseDate) || today;
  const completedDates = [...new Set((state.streak.completedDates || []).map(sanitizeDateKey).filter(Boolean))]
    .sort()
    .slice(-3650);

  const profilePayload = {
    displayName,
    friendCode: state.friendCode,
    targetLang: normalizeLangForCloud(state.settings.targetLang || "tr"),
    dailyGoal: Math.max(MIN_DAILY_WORDS, Math.min(250, Math.floor(Number(state.settings.dailyLimit) || DEFAULT_DAILY_WORDS))),
    currentStreak: Math.max(0, Math.min(100000, Math.floor(Number(state.streak.currentStreak) || 0))),
    longestStreak: Math.max(0, Math.min(100000, Math.floor(Number(state.streak.longestStreak) || 0))),
    lastCompletedDate,
    completedToday,
    firstUseDate,
    completedDates
  };
  if (email) profilePayload.email = email;

  const sig = JSON.stringify(profilePayload);
  if (sig === lastSyncedProfileSig) return;

  const userRef = doc(db, "users", uid);
  const snap = await getDoc(userRef);
  if (snap.exists()) {
    await updateDoc(userRef, {
      ...profilePayload,
      updatedAt: serverTimestamp()
    });
  } else {
    await setDoc(userRef, {
      userId: uid,
      ...profilePayload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  }
  lastSyncedProfileSig = sig;
  await syncFriendPresenceDoc(user);
}

async function saveUserData(uid) {
  if (!uid || !currentUser || isSyncingFromCloud) return;
  if (cloudSyncInFlight) {
    cloudSyncQueued = true;
    return;
  }
  cloudSyncInFlight = true;
  try {
    // 1. Sync user profile + streak + friendPresence
    if (VALID_FRIEND_CODE_RX.test(state.friendCode || "")) {
      await upsertUserProfileDoc(currentUser);
    }

    // 2. Sync decks subcollection (only changed decks + delete removed decks)
    const currentDeckIds = new Set();
    for (const file of state.files) {
      const dId = await deckDocId(file.id);
      if (dId !== file.id) file.id = dId;
      currentDeckIds.add(dId);
      const payload = mapDeckToCloudPayload(file, uid);
      const sig = JSON.stringify(payload);
      if (lastSyncedDeckSigs.get(dId) !== sig) {
        const ref = doc(db, "users", uid, "decks", dId);
        const snap = await getDoc(ref);
        if (snap.exists()) {
          const { userId: _u, ...updateFields } = payload;
          await updateDoc(ref, { ...updateFields, updatedAt: serverTimestamp() });
        } else {
          await setDoc(ref, { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
        }
        lastSyncedDeckSigs.set(dId, sig);
      }
    }
    for (const prevId of [...lastSyncedDeckSigs.keys()]) {
      if (!currentDeckIds.has(prevId)) {
        await deleteDoc(doc(db, "users", uid, "decks", prevId)).catch(() => {});
        lastSyncedDeckSigs.delete(prevId);
      }
    }

    // 3. Sync SRS subcollection (only words whose SRS state changed or was studied)
    const seenWordKeys = new Set();
    for (const file of state.files) {
      for (const word of file.words || []) {
        const payload = mapWordSrsToCloudPayload(word, uid);
        if (!payload.wordKey || seenWordKeys.has(payload.wordKey)) continue;
        seenWordKeys.add(payload.wordKey);

        const isTouched =
          Boolean(payload.dueDate) ||
          Boolean(payload.lastStudiedDate) ||
          payload.difficulty !== "new" ||
          payload.reviewCount > 0 ||
          payload.mistakeReview ||
          payload.writeAttempts > 0 ||
          payload.satAttempts > 0;
        if (!isTouched && !lastSyncedSrsSigs.has(payload.wordKey)) continue;

        const sig = JSON.stringify(payload);
        if (lastSyncedSrsSigs.get(payload.wordKey) !== sig) {
          const srsId = await safeDocId(payload.wordKey);
          const ref = doc(db, "users", uid, "srs", srsId);
          const snap = await getDoc(ref);
          if (snap.exists()) {
            const { userId: _u, wordKey: _wk, ...updateFields } = payload;
            await updateDoc(ref, { ...updateFields, updatedAt: serverTimestamp() });
          } else {
            await setDoc(ref, { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
          }
          lastSyncedSrsSigs.set(payload.wordKey, sig);
        }
      }
    }

    setAuthStatus("Synced with VocabLab! cloud.");
  } catch (err) {
    setAuthStatus(`Cloud sync warning (${err?.code || err.message}). Saved locally.`, true);
  } finally {
    cloudSyncInFlight = false;
    if (cloudSyncQueued && currentUser && !isSyncingFromCloud) {
      cloudSyncQueued = false;
      saveUserData(currentUser.uid);
    }
  }
}

async function syncMorphemeCacheToCloud(deckId, cacheObj) {
  if (!currentUser || !deckId || !cacheObj) return;
  try {
    const uid = currentUser.uid;
    const dId = await deckDocId(deckId);
    const safeName = String(cacheObj.deckName || "Deck").trim().slice(0, 160) || "Deck";
    const safeLang = normalizeLangForCloud(cacheObj.languageCode || "en");
    const safeCount = Math.max(0, Math.min(10000, Math.floor(Number(cacheObj.wordCountSnapshot) || 0)));
    const familiesPayload = (cacheObj.families || []).slice(0, 120).map((fam) => {
      const rootDisplay = String(fam.root || fam.rootDisplay || "").trim();
      return {
        rootKey: String(fam.rootKey || normalizeRootKey(rootDisplay) || rootDisplay.toLowerCase()),
        rootDisplay,
        originLanguage: String(fam.origin || fam.originLanguage || ""),
        originForm: String(fam.originForm || ""),
        coreMeaning: String(fam.coreMeaning || ""),
        thinkExamples: String(fam.thinkExamples || ""),
        languageCode: safeLang,
        words: (fam.words || []).slice(0, 12).map((w) => ({
          word: String(w.word || ""),
          meaning: String(w.definition || w.meaning || ""),
          example: String(w.example || ""),
          translation: String(w.translation || ""),
          pos: String(w.pos || ""),
          fromDeck: Boolean(w.isFromDeck ?? w.fromDeck),
          literalMeaning: String(w.literal || w.literalMeaning || ""),
          languageCode: safeLang,
          parts: (w.morphemes || w.parts || []).slice(0, 6).map((p) => ({
            part: String(p.part || ""),
            type: String(p.type || "root"),
            meaning: String(p.meaning || "")
          }))
        }))
      };
    });

    const ref = doc(db, "users", uid, "morphemeRoots", dId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        deckName: safeName,
        languageCode: safeLang,
        wordCountSnapshot: safeCount,
        families: familiesPayload,
        updatedAt: serverTimestamp()
      });
    } else {
      await setDoc(ref, {
        userId: uid,
        deckName: safeName,
        languageCode: safeLang,
        wordCountSnapshot: safeCount,
        families: familiesPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
  } catch (_) {}
}

async function fetchCloudMorphemeCaches(uid) {
  try {
    const snap = await getDocs(collection(db, "users", uid, "morphemeRoots"));
    snap.forEach((d) => {
      const mapped = mapCloudMorphemeCacheToLocal(d.id, d.data());
      if (mapped.families.length) {
        state.morphemeDeckCaches[d.id] = mapped;
      }
    });
    localStorage.setItem(MORPHEME_CACHE_KEY, JSON.stringify(state.morphemeDeckCaches));
  } catch (_) {}
}

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  googleSignInBtn?.classList.toggle("hidden", Boolean(user));
  userProfileEl?.classList.toggle("hidden", !user);
  if (userNameEl) userNameEl.textContent = user?.displayName || "";
  if (userEmailEl) userEmailEl.textContent = user?.email || "";
  if (!user) { stopSocialLoops(); renderFriendsUI(); renderNudgeBanner(); return; }

  setAuthStatus("Syncing with VocabLab! cloud...");
  const localFilesBefore = [...state.files];
  isSyncingFromCloud = true;
  lastSyncedProfileSig = "";
  lastSyncedDeckSigs.clear();
  lastSyncedSrsSigs.clear();

  try {
    const uid = user.uid;
    const today = getLocalDateStr(0);

    // 1. User profile & streak
    const userSnap = await getDoc(doc(db, "users", uid));
    const cloudProfile = userSnap.exists() ? userSnap.data() : null;
    state.friendCode = await claimOrVerifyFriendCode(user, cloudProfile?.friendCode || state.friendCode || "");

    if (cloudProfile) {
      if (cloudProfile.targetLang) state.settings.targetLang = String(cloudProfile.targetLang);
      if (Number.isFinite(Number(cloudProfile.dailyGoal))) {
        state.settings.dailyLimit = Math.max(MIN_DAILY_WORDS, Math.min(250, Number(cloudProfile.dailyGoal)));
      }
      const cloudLast = sanitizeDateKey(cloudProfile.lastCompletedDate);
      const localLast = sanitizeDateKey(state.streak.lastCompletedDate);
      const mergedLast = [cloudLast, localLast].filter(Boolean).sort().pop() || null;
      const mergedDates = [...new Set([
        ...(Array.isArray(cloudProfile.completedDates) ? cloudProfile.completedDates : []),
        ...(Array.isArray(state.streak.completedDates) ? state.streak.completedDates : []),
        ...(mergedLast ? [mergedLast] : [])
      ].map(sanitizeDateKey).filter(Boolean))].sort();
      const firstCandidates = [
        sanitizeDateKey(cloudProfile.firstUseDate),
        sanitizeDateKey(state.streak.firstUseDate),
        ...mergedDates
      ].filter(Boolean).sort();
      state.streak = {
        currentStreak: Math.max(Number(cloudProfile.currentStreak) || 0, Number(state.streak.currentStreak) || 0),
        longestStreak: Math.max(Number(cloudProfile.longestStreak) || 0, Number(state.streak.longestStreak) || 0),
        lastCompletedDate: mergedLast,
        firstUseDate: firstCandidates[0] || today,
        completedDates: mergedDates
      };
    }

    // 2. Fetch SRS subcollection
    const srsSnap = await getDocs(collection(db, "users", uid, "srs"));
    const remoteSrsMap = {};
    srsSnap.forEach((d) => {
      const data = d.data();
      const key = String(data?.wordKey || "").trim();
      if (!key) return;
      remoteSrsMap[key] = data;
      const normSig = JSON.stringify({
        userId: uid,
        wordKey: key,
        dueDate: sanitizeDateKey(data.dueDate),
        lastStudiedDate: sanitizeDateKey(data.lastStudiedDate),
        difficulty: ["new", "easy", "medium", "hard"].includes(data.difficulty) ? data.difficulty : "new",
        reviewCount: Number(data.reviewCount) || 0,
        mistakeOnDate: sanitizeDateKey(data.mistakeOnDate),
        mistakeReview: Boolean(data.mistakeReview),
        writeAttempts: Number(data.writeAttempts) || 0,
        writeCorrect: Number(data.writeCorrect) || 0,
        satAttempts: Number(data.satAttempts) || 0,
        satCorrect: Number(data.satCorrect) || 0
      });
      lastSyncedSrsSigs.set(key, normSig);
    });

    // 3. Fetch Decks subcollection
    const decksSnap = await getDocs(collection(db, "users", uid, "decks"));
    const remoteDecks = [];
    decksSnap.forEach((d) => {
      const localDeck = mapCloudDeckToLocalFile(d.id, d.data(), remoteSrsMap);
      remoteDecks.push(localDeck);
      lastSyncedDeckSigs.set(d.id, JSON.stringify(mapDeckToCloudPayload(localDeck, uid)));
    });

    if (remoteDecks.length) {
      state.files = remoteDecks;
    } else if (localFilesBefore.length) {
      // Keep local decks and push them up right after sync-down
      state.files = localFilesBefore;
      state.files.forEach((f) => { if (!f.lang) f.lang = "en"; (f.words || []).forEach(ensureSrs); });
    }

    // Rebuild cross-page highlight words list from highlight decks
    const hlSet = new Set(highlightedWords.map((w) => w.toLowerCase()));
    for (const f of state.files) {
      if (f.isHighlightsDeck) {
        for (const w of f.words || []) {
          if (w.word && !hlSet.has(w.word.toLowerCase())) {
            hlSet.add(w.word.toLowerCase());
            highlightedWords.push(w.word);
          }
        }
      }
    }

    // 4. Fetch Morpheme Root caches
    await fetchCloudMorphemeCaches(uid);

    applyTheme(state.settings.themeMode);
    applyReaderMode(state.settings.readerMode);
    syncSettingsInputs();
    syncDailySession();
    renderAll();
    startSocialLoops();
    setAuthStatus("Synced with Android & Cloud!");
  } catch (err) {
    setAuthStatus(`Cloud load warning: ${err?.code || err.message}`, true);
  } finally {
    isSyncingFromCloud = false;
  }

  // Push any profile/local deck updates cleanly
  saveUserData(user.uid);
});

getRedirectResult(auth).catch(() => {});

// ---------- Date & Language Helpers ----------
function getLocalDateStr(offsetDays = 0) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatDueLabel(dueDate) {
  if (!dueDate) return "New word";
  const today = getLocalDateStr(0);
  const tomorrow = getLocalDateStr(1);
  if (dueDate === today) return "Due today";
  if (dueDate === tomorrow) return "Next review: Tomorrow";
  if (dueDate < today) return "Due for review";
  const diff = Math.round((new Date(dueDate + "T00:00:00") - new Date(today + "T00:00:00")) / 86400000);
  return `Next review: in ${diff} days`;
}

function detectScriptLanguage(text) {
  const s = String(text || "");
  if (/[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/.test(s)) return "ko";
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(s)) return "ja";
  if (/[\u4E00-\u9FFF]/.test(s)) return "zh";
  if (/[\u0600-\u06FF]/.test(s)) return "ar";
  if (/[\u0400-\u04FF]/.test(s)) return "ru";
  if (/[\u0370-\u03FF]/.test(s)) return "el";
  if (/[\u0900-\u097F]/.test(s)) return "hi";
  if (/[ğĞşŞıİ]/.test(s)) return "tr";
  return null;
}

function resolveWordLang(wordText, fileLang = "en") {
  return detectScriptLanguage(wordText) || (fileLang && fileLang !== "auto" && LANGUAGES[fileLang] ? fileLang : "en");
}
function getLangName(code) { return LANGUAGES[code]?.name || "English"; }
function getLangBcp47(code) { return LANGUAGES[code]?.bcp47 || "en-US"; }
function getDominantActiveLanguage(words) {
  if (!words.length) return "en";
  const counts = {};
  for (const w of words) {
    const code = resolveWordLang(w.word, w.fileLang);
    counts[code] = (counts[code] || 0) + 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] || "en";
}

// ---------- Audio / TTS ----------
function loadSpeechVoices() {
  if ("speechSynthesis" in window) availableVoices = window.speechSynthesis.getVoices() || [];
}
if ("speechSynthesis" in window) {
  loadSpeechVoices();
  window.speechSynthesis.onvoiceschanged = loadSpeechVoices;
}
function stopCurrentPlayback() {
  if (activeTtsAudio) { try { activeTtsAudio.pause(); activeTtsAudio.src = ""; } catch (_) {} activeTtsAudio = null; }
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}
function speakWithBrowserFallback(text, langCode) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = getLangBcp47(langCode);
  const bcp = utter.lang.toLowerCase();
  const voice = availableVoices.find((v) => v.lang?.toLowerCase().replace("_", "-") === bcp) ||
    availableVoices.find((v) => v.lang?.toLowerCase().startsWith(langCode.toLowerCase()));
  if (voice) utter.voice = voice;
  window.speechSynthesis.speak(utter);
}

async function speakWord(wordText, fileLang = "en", buttonEl = null) {
  const clean = String(wordText || "").trim();
  if (!clean) return;
  const langCode = resolveWordLang(clean, fileLang);
  stopCurrentPlayback();
  speakWithBrowserFallback(clean, langCode);
}
function speakSentence(sentenceText, fileLang = "en", buttonEl = null) {
  return speakWord(sentenceText, fileLang, buttonEl);
}

// ---------- SMART SRS ENGINE (Matching Android SrsEngine.kt: Default 15, Min 10% New, Spaced Difficulty Intervals) ----------
function ensureSrs(word) {
  if (!word.srs || typeof word.srs !== "object") {
    word.srs = {
      dueDate: null, lastStudiedDate: null, difficulty: null, reviewCount: 0,
      mistakeOnDate: null, isMistakeReview: false, writeAttempts: 0, writeCorrect: 0, satAttempts: 0, satCorrect: 0
    };
  }
  if (!word.defaultQuestions || typeof word.defaultQuestions !== "object") word.defaultQuestions = {};
  if (!Array.isArray(word.morphemes)) word.morphemes = [];
  return word.srs;
}

function computeSpacedDays(difficulty, reviewCount = 0) {
  const r = Math.max(0, Number(reviewCount) || 0);
  if (difficulty === "hard") {
    return 1 + Math.floor(Math.random() * 3); // 1–3 days
  }
  if (difficulty === "medium") {
    const min = Math.min(14, 5 + r * 2);
    const max = Math.min(18, 9 + r * 2);
    return min + Math.floor(Math.random() * (max - min + 1)); // ~5–9 days growing to 14–18
  }
  // easy
  const min = Math.min(24, 12 + r * 4);
  const max = Math.min(35, 20 + r * 4);
  return min + Math.floor(Math.random() * (max - min + 1)); // ~12–20 days growing to 24–35
}

function updateWordSchedule(word, { forceMistakeToday = false } = {}) {
  const srs = ensureSrs(word);
  const today = getLocalDateStr(0);
  srs.lastStudiedDate = today;

  if (forceMistakeToday || srs.mistakeOnDate === today) {
    srs.mistakeOnDate = today;
    srs.isMistakeReview = true;
    srs.reviewCount = 0;
    srs.dueDate = getLocalDateStr(1 + Math.floor(Math.random() * 3)); // 1–3 days
    return;
  }

  srs.isMistakeReview = false;
  srs.reviewCount = (srs.reviewCount || 0) + 1;
  const days = computeSpacedDays(srs.difficulty || "medium", srs.reviewCount);
  srs.dueDate = getLocalDateStr(days);
}

function getCheckedSignature() {
  return state.files.filter((f) => f && f.checked).map((f) => f.id).sort().join("|");
}

function getDailyWordIdsSignature(items = state.dailySession.items || []) {
  return items.map((it) => `${it.fileId}::${it.wordId}`).sort().join("|");
}

function smartShuffleItems(items) {
  const pool = shuffleArray(items);
  const out = [];
  while (pool.length) {
    const prev = out.length ? (findWordRef(out[out.length - 1].fileId, out[out.length - 1].wordId)?.word?.[0] || "").toLowerCase() : "";
    let idx = pool.findIndex((it) => (findWordRef(it.fileId, it.wordId)?.word?.[0] || "").toLowerCase() !== prev);
    if (idx === -1) idx = 0;
    out.push(pool.splice(idx, 1)[0]);
  }
  return out;
}

function buildIndependentStepOrders(items) {
  return { 2: smartShuffleItems(items), 3: smartShuffleItems(items), 4: smartShuffleItems(items) };
}

function getAvailableWaitingMistakes() {
  const inSession = new Set((state.dailySession.items || []).map((it) => it.wordId));
  const out = [];
  for (const file of state.files) {
    if (!file?.checked || !Array.isArray(file.words)) continue;
    for (const w of file.words) {
      if (inSession.has(w.id)) continue;
      const srs = ensureSrs(w);
      if (srs.isMistakeReview || srs.difficulty === "hard" || Boolean(srs.mistakeOnDate)) {
        out.push({ fileId: file.id, wordId: w.id, source: "mistake" });
      }
    }
  }
  return out;
}

function syncDailySession({ forceReshuffle = false, forceRebuild = false } = {}) {
  const today = getLocalDateStr(0);
  const checkedSig = getCheckedSignature();
  const isNewDay = state.dailySession.date !== today;

  if (isNewDay) {
    state.dailySession = createEmptyDailySession(today);
    state.writeResults = {};
    state.satResults = {};
    state.questionTranslations = {};
    state.selectedReadingWordId = null;
    sentNudgesToday.clear();
  }

  const safeGoal = Math.max(MIN_DAILY_WORDS, Math.min(250, Number(state.settings.dailyLimit) || DEFAULT_DAILY_WORDS));
  const extraBoost = Number(state.dailySession.extraBoost) || 0;
  const extraMistakeBoost = Number(state.dailySession.extraMistakeBoost) || 0;
  const totalCap = safeGoal + extraBoost + extraMistakeBoost;
  const minNewRequired = Math.max(1, Math.ceil(safeGoal * MIN_NEW_WORD_RATIO));

  const checkedFiles = state.files.filter((f) => f && f.checked && Array.isArray(f.words));
  const validMap = new Map();
  for (const f of checkedFiles) {
    for (const w of f.words) validMap.set(`${f.id}::${w.id}`, { fileId: f.id, wordId: w.id, word: w });
  }

  let kept = forceRebuild
    ? []
    : (state.dailySession.items || []).filter((it) => validMap.has(`${it.fileId}::${it.wordId}`));

  // Trim cleanly if user lowered daily goal, preserving at least minNewRequired brand-new words
  if (kept.length > totalCap) {
    const keptNew = kept.filter((it) => it.source === "new");
    const keptOther = kept.filter((it) => it.source !== "new");
    const protectedNew = keptNew.slice(0, Math.min(minNewRequired, totalCap));
    const restPool = [...keptOther, ...keptNew.slice(protectedNew.length)];
    kept = [...protectedNew, ...restPool.slice(0, Math.max(0, totalCap - protectedNew.length))];
  }

  const keptKeys = new Set(kept.map((it) => `${it.fileId}::${it.wordId}`));
  const mistakeDue = [];
  const normalDue = [];
  const newCandidates = [];

  for (const f of checkedFiles) {
    for (const w of f.words) {
      const k = `${f.id}::${w.id}`;
      if (keptKeys.has(k)) continue;
      const srs = ensureSrs(w);
      if (!srs.dueDate && !srs.lastStudiedDate && srs.reviewCount === 0) {
        newCandidates.push({ fileId: f.id, wordId: w.id, source: "new" });
      } else if (srs.dueDate && srs.dueDate <= today) {
        if (srs.isMistakeReview || srs.difficulty === "hard") {
          mistakeDue.push({ fileId: f.id, wordId: w.id, source: "mistake" });
        } else {
          normalDue.push({ fileId: f.id, wordId: w.id, source: "due", dueDate: srs.dueDate });
        }
      }
    }
  }

  normalDue.sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));

  let remainingSlots = Math.max(0, totalCap - kept.length);
  const existingNewCount = kept.filter((it) => it.source === "new").length;
  const neededGuaranteedNew = Math.max(0, minNewRequired - existingNewCount);
  const shuffledNew = shuffleArray(newCandidates);

  // 1. Guarantee minimum 10% brand-new words first
  const guaranteedNew = shuffledNew.splice(0, Math.min(neededGuaranteedNew, remainingSlots));
  remainingSlots -= guaranteedNew.length;

  // 2. Fill due reviews (mistakes/hard priority, then oldest due)
  const pickedMistakes = mistakeDue.slice(0, remainingSlots);
  remainingSlots -= pickedMistakes.length;

  const pickedNormalDue = normalDue.slice(0, remainingSlots).map(({ fileId, wordId, source }) => ({ fileId, wordId, source }));
  remainingSlots -= pickedNormalDue.length;

  // 3. Fill remaining slots with additional brand-new words
  const moreNew = shuffledNew.slice(0, remainingSlots);

  const combined = [...kept, ...guaranteedNew, ...pickedMistakes, ...pickedNormalDue, ...moreNew];

  let stepOrders;
  if (forceReshuffle || forceRebuild || isNewDay || !state.dailySession.stepOrders) {
    stepOrders = buildIndependentStepOrders(combined);
  } else {
    const validKeys = new Set(combined.map((it) => `${it.fileId}::${it.wordId}`));
    stepOrders = { 2: [], 3: [], 4: [] };
    for (const step of [2, 3, 4]) {
      const prev = (state.dailySession.stepOrders[step] || []).filter((it) => validKeys.has(`${it.fileId}::${it.wordId}`));
      const prevKeys = new Set(prev.map((it) => `${it.fileId}::${it.wordId}`));
      stepOrders[step] = [...prev, ...combined.filter((it) => !prevKeys.has(`${it.fileId}::${it.wordId}`))];
    }
  }

  state.dailySession = {
    date: today,
    checkedSignature: checkedSig,
    randomPicked: true,
    extraBoost,
    extraMistakeBoost,
    items: combined,
    stepOrders,
    readingPassage: isNewDay ? null : state.dailySession.readingPassage || null
  };

  if (state.currentIndex >= combined.length) state.currentIndex = 0;
  saveState();
}

function getActiveWords(step = state.currentStep) {
  const checkedIds = new Set(state.files.filter((f) => f && f.checked).map((f) => f.id));
  const sourceList = step === 1 || step === 5
    ? state.dailySession.items || []
    : state.dailySession.stepOrders?.[step] || state.dailySession.items || [];
  const out = [];
  for (const it of sourceList) {
    if (!checkedIds.has(it.fileId)) continue;
    const file = state.files.find((f) => f.id === it.fileId && f.checked);
    const word = file?.words.find((w) => w.id === it.wordId);
    if (word) {
      out.push({ ...word, srs: ensureSrs(word), fileName: file.name, fileId: file.id, fileLang: file.lang || "en", queueSource: it.source });
    }
  }
  return out;
}

function addExtraPracticeWords(count = 5) {
  state.dailySession.extraBoost = (Number(state.dailySession.extraBoost) || 0) + count;
  syncDailySession();
  renderAll();
  setStatus(`Added up to +${count} extra words to today's queue.`);
}

function addFromMistakes(count = 5) {
  const waiting = getAvailableWaitingMistakes();
  if (!waiting.length) return;
  const picked = shuffleArray(waiting).slice(0, count);
  state.dailySession.extraMistakeBoost = (Number(state.dailySession.extraMistakeBoost) || 0) + picked.length;
  state.dailySession.items = [...(state.dailySession.items || []), ...picked];
  state.dailySession.stepOrders = buildIndependentStepOrders(state.dailySession.items);
  saveState();
  renderAll();
  setStatus(`Added ${picked.length} mistake/hard word(s) to today's queue.`);
}

function rerollNewWordsToday() {
  const nonNew = (state.dailySession.items || []).filter((it) => it.source !== "new");
  state.dailySession.items = nonNew;
  syncDailySession({ forceReshuffle: true });
  state.currentIndex = 0;
  renderAll();
  setStatus("Rerolled today's new words.");
}

// ---------- Persistence ----------
function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.files));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
    localStorage.setItem(SESSION_KEY, JSON.stringify({ ...state.dailySession, highlightedWords }));
    localStorage.setItem(STREAK_KEY, JSON.stringify(state.streak));
    localStorage.setItem(MORPHEME_CACHE_KEY, JSON.stringify(state.morphemeDeckCaches));
  } catch (_) {}
  if (currentUser && !isSyncingFromCloud) saveUserData(currentUser.uid);
}

function findWordRef(fileId, wordId) {
  return state.files.find((f) => f.id === fileId)?.words.find((w) => w.id === wordId) || null;
}

function getAllCheckedFileWords() {
  return state.files
    .filter((f) => f && f.checked && Array.isArray(f.words))
    .flatMap((f) => f.words.map((w) => ({ ...w, srs: ensureSrs(w), fileName: f.name, fileId: f.id, fileLang: f.lang || "en" })));
}

function syncSettingsInputs() {
  const safeLimit = Math.max(MIN_DAILY_WORDS, Number(state.settings.dailyLimit) || DEFAULT_DAILY_WORDS);
  state.settings.dailyLimit = safeLimit;
  if (dailyLimitInput) dailyLimitInput.value = safeLimit;
  if (targetLangSelect) targetLangSelect.value = state.settings.targetLang || "tr";
  if (geminiApiKeyInput) geminiApiKeyInput.value = state.settings.geminiApiKey || "";
  if (state.settings.geminiApiKey) setApiKeyStatus("Gemini API key active.");
}

function setStatus(msg, isError = false) {
  if (!enrichStatusEl) return;
  enrichStatusEl.style.color = isError ? "var(--danger)" : "var(--primary-text)";
  enrichStatusEl.textContent = msg;
}
function setUploadStatus(msg, isError = false) {
  if (!uploadStatusEl) return;
  uploadStatusEl.style.color = isError ? "var(--danger)" : "var(--primary-text)";
  uploadStatusEl.textContent = msg;
}

// ---------- Flashcard Export (Printable PDF & JPEG Canvas) ----------
function exportTodayFlashcardsPdf() {
  const words = getActiveWords(1);
  if (!words.length) return alert("No active words to export today.");
  const targetLangName = getLangName(state.settings.targetLang || "tr");
  const w = window.open("", "_blank");
  if (!w) return alert("Allow pop-ups to export printable PDF flashcards.");
  w.document.write(`<!doctype html><html><head><title>VocabLab! Flashcards</title><style>
    body{font-family:system-ui,sans-serif;background:#ebe8df;color:#24241e;padding:24px;}
    .grid{display:grid;grid-template-columns:repeat(2,1fr);gap:16px;}
    .card{background:#f4f1ea;border:1.5px solid #cfcac0;border-radius:14px;padding:16px;page-break-inside:avoid;}
    h3{margin:0 0 4px;font-size:20px;color:#495e41;} .meta{font-size:12px;color:#66675c;margin-bottom:8px;}
    .def{font-size:14px;margin:0 0 6px;} .tr{font-size:13px;font-weight:700;color:#495e41;margin:0 0 6px;}
    .ex{font-size:12px;font-style:italic;color:#414239;margin:0;}
  </style></head><body><h2>VocabLab! Flashcards (${words.length} words)</h2><div class="grid">
    ${words.map((x) => `<div class="card"><h3>${escapeHtml(x.word)}</h3><div class="meta">${escapeHtml(x.pos || "")} ${escapeHtml(x.ipa || "")}</div><p class="def">${escapeHtml(x.definition)}</p>${x.turkish ? `<p class="tr">${escapeHtml(targetLangName)}: ${escapeHtml(x.turkish)}</p>` : ""}${x.example ? `<p class="ex">"${escapeHtml(x.example)}"</p>` : ""}</div>`).join("")}
  </div><script>window.onload=()=>window.print();</script></body></html>`);
  w.document.close();
}

function exportTodayFlashcardsJpeg() {
  const words = getActiveWords(1);
  if (!words.length) return alert("No active words to export today.");
  const cardW = 1080;
  const rowH = 220;
  const canvas = document.createElement("canvas");
  canvas.width = cardW;
  canvas.height = 120 + words.length * rowH;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ebe8df";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#495e41";
  ctx.font = "bold 40px sans-serif";
  ctx.fillText(`VocabLab! Study Deck (${words.length} words)`, 48, 72);

  words.forEach((item, i) => {
    const y = 108 + i * rowH;
    ctx.fillStyle = "#f4f1ea";
    ctx.fillRect(40, y, cardW - 80, rowH - 22);
    ctx.strokeStyle = "#cfcac0";
    ctx.lineWidth = 2;
    ctx.strokeRect(40, y, cardW - 80, rowH - 22);
    ctx.fillStyle = "#24241e";
    ctx.font = "bold 30px sans-serif";
    ctx.fillText(`${item.word} ${item.pos ? "(" + item.pos + ")" : ""}`, 68, y + 48);
    ctx.fillStyle = "#414239";
    ctx.font = "22px sans-serif";
    ctx.fillText(String(item.definition || "").slice(0, 95), 68, y + 92);
    if (item.turkish) {
      ctx.fillStyle = "#495e41";
      ctx.font = "bold 22px sans-serif";
      ctx.fillText(String(item.turkish).slice(0, 95), 68, y + 132);
    }
  });

  const a = document.createElement("a");
  a.href = canvas.toDataURL("image/jpeg", 0.92);
  a.download = `vocablab-flashcards-${getLocalDateStr(0)}.jpg`;
  a.click();
}

// ---------- Sample Deck & Upload/Paste Parsers ----------
function loadSampleDeck() {
  if (state.files.some((f) => f.name === "Sample_SAT_Words.pdf")) {
    setUploadStatus("Sample file is already loaded.");
    return;
  }
  const demoFile = {
    id: "demo-" + Date.now(),
    name: "Sample_SAT_Words.pdf",
    lang: "en",
    checked: true,
    words: [
      {
        id: "w1", word: "benevolent", pos: "adj", ipa: "/bəˈnev.ə.lənt/",
        definition: "Well-meaning and kindly; inclined to do good.",
        turkish: "iyiliksever, hayırsever", turkishLang: "tr",
        example: "The benevolent donor funded scholarships for dozens of first-generation college students.",
        exampleAiGenerated: true,
        split: "bene · vol · ent",
        morphemes: [
          { part: "bene-", type: "prefix", meaning: "good, well" },
          { part: "vol", type: "root", meaning: "wish, will" },
          { part: "-ent", type: "suffix", meaning: "inclined to" }
        ],
        literal: "wishing well toward others",
        satPassage: "Although critics initially questioned the billionaire's motives, her anonymous grants to rural clinics revealed a genuinely ______ commitment to public health.",
        satDistractors: ["ambiguous", "dogmatic", "ephemeral"], satAiGenerated: true, defaultQuestions: {}
      },
      {
        id: "w2", word: "ephemeral", pos: "adj", ipa: "/ɪˈfem.ər.əl/",
        definition: "Lasting for a very short time; transitory.",
        turkish: "kısa ömürlü, geçici", turkishLang: "tr",
        example: "Desert wildflowers are ephemeral, blooming brilliantly after rare rainfall before fading within days.",
        exampleAiGenerated: true,
        split: "epi · hemer · al",
        morphemes: [
          { part: "epi-", type: "prefix", meaning: "upon, for" },
          { part: "hemer", type: "root", meaning: "day" },
          { part: "-al", type: "suffix", meaning: "relating to" }
        ],
        literal: "lasting only for a day",
        satPassage: "Unlike marble monuments built to endure for millennia, Tibetan sand mandalas are intentionally ______, swept away shortly after completion.",
        satDistractors: ["perpetual", "lucrative", "meticulous"], satAiGenerated: true, defaultQuestions: {}
      },
      {
        id: "w3", word: "attenuate", pos: "v", ipa: "/əˈten.ju.eɪt/",
        definition: "To reduce the force, effect, or value of something; to make thin or weak.",
        turkish: "zayıflatmak, azaltmak", turkishLang: "tr",
        example: "Thick coastal mangroves help attenuate the destructive force of storm surges.",
        exampleAiGenerated: true,
        split: "at · tenu · ate",
        morphemes: [
          { part: "at-", type: "prefix", meaning: "to, toward" },
          { part: "tenu", type: "root", meaning: "thin, weak" },
          { part: "-ate", type: "suffix", meaning: "make, cause" }
        ],
        literal: "to make thin or weak",
        satPassage: "Engineers lined the studio walls with acoustic foam to ______ background echoes during live orchestral recordings.",
        satDistractors: ["escalate", "proliferate", "fabricate"], satAiGenerated: true, defaultQuestions: {}
      },
      {
        id: "w4", word: "candid", pos: "adj", ipa: "/ˈkæn.dɪd/",
        definition: "Truthful, straightforward, and frank; unposed.",
        turkish: "samimi, açık sözlü, dürüst", turkishLang: "tr",
        example: "She gave a candid assessment of the prototype's flaws before the launch.",
        exampleAiGenerated: true,
        split: "cand · id",
        morphemes: [
          { part: "cand", type: "root", meaning: "white, glowing, pure" },
          { part: "-id", type: "suffix", meaning: "having quality of" }
        ],
        literal: "pure and clear in expression",
        satPassage: "Rather than offering polite flattery, the mentor provided ______ feedback that helped the novelist tighten the pacing of her final chapters.",
        satDistractors: ["clandestine", "ambiguous", "superficial"], satAiGenerated: true, defaultQuestions: {}
      },
      {
        id: "w5", word: "ubiquitous", pos: "adj", ipa: "/juːˈbɪk.wɪ.təs/",
        definition: "Present, appearing, or found everywhere.",
        turkish: "her yerde bulunan, yaygın", turkishLang: "tr",
        example: "Smartphones have become ubiquitous across almost every profession.",
        exampleAiGenerated: true,
        split: "ubique · ous",
        morphemes: [
          { part: "ubique", type: "root", meaning: "everywhere" },
          { part: "-ous", type: "suffix", meaning: "full of" }
        ],
        literal: "existing everywhere at once",
        satPassage: "Because microplastics have been detected from Arctic ice cores to deep-sea trenches, scientists now classify them as virtually ______.",
        satDistractors: ["scarce", "obsolete", "transient"], satAiGenerated: true, defaultQuestions: {}
      },
      {
        id: "w6", word: "pragmatic", pos: "adj", ipa: "/præɡˈmæt.ɪk/",
        definition: "Dealing with things sensibly and realistically based on practical considerations.",
        turkish: "pragmatik, gerçekçi", turkishLang: "tr",
        example: "The city council chose a pragmatic bus-lane upgrade instead of an experimental monorail.",
        exampleAiGenerated: true,
        split: "pragma · tic",
        morphemes: [
          { part: "pragma", type: "root", meaning: "deed, practical affair" },
          { part: "-tic", type: "suffix", meaning: "pertaining to" }
        ],
        literal: "focused on practical deeds",
        satPassage: "While early theorists envisioned utopian cities built from scratch, later planners adopted a more ______ strategy of retrofitting existing rail lines.",
        satDistractors: ["whimsical", "dogmatic", "arbitrary"], satAiGenerated: true, defaultQuestions: {}
      },
      {
        id: "w7", word: "dogmatic", pos: "adj", ipa: "/dɔːɡˈmæt.ɪk/",
        definition: "Inclined to lay down principles as undeniably true without considering other views.",
        turkish: "dogmatik, bağnaz", turkishLang: "tr",
        example: "Rather than adopting a dogmatic stance, the professor welcomed debate.",
        exampleAiGenerated: true,
        split: "dogma · tic",
        morphemes: [
          { part: "dogma", type: "root", meaning: "fixed belief/decree" },
          { part: "-tic", type: "suffix", meaning: "characterized by" }
        ],
        literal: "holding rigid fixed beliefs",
        satPassage: "Editor Charles S. Johnson fostered diverse perspectives, diverging from contemporaries whose editorial stances were far more ______.",
        satDistractors: ["proficient", "unpretentious", "resilient"], satAiGenerated: true, defaultQuestions: {}
      },
      {
        id: "w8", word: "abate", pos: "v", ipa: "/əˈbeɪt/",
        definition: "To decrease in strength, intensity, or severity.",
        turkish: "azalmak, dinmek", turkishLang: "tr",
        example: "The rescue team waited for the gale-force winds to abate before launching.",
        exampleAiGenerated: true,
        split: "a · bate",
        morphemes: [
          { part: "a-", type: "prefix", meaning: "down, to" },
          { part: "bate", type: "root", meaning: "beat, lower" }
        ],
        literal: "to beat down or lessen",
        satPassage: "Meteorologists noted that the hurricane's winds began to ______ rapidly once the storm moved over cooler inland waters.",
        satDistractors: ["escalate", "accrue", "abhor"], satAiGenerated: true, defaultQuestions: {}
      },
      {
        id: "w9", word: "chronology", pos: "n", ipa: "/krəˈnɒl.ə.dʒi/",
        definition: "The arrangement of events or dates in the order of their occurrence.",
        turkish: "kronoloji, zaman dizini", turkishLang: "tr",
        example: "Archaeologists reconstructed the chronology of the ancient settlement using pottery layers.",
        exampleAiGenerated: true,
        split: "chrono · logy",
        morphemes: [
          { part: "chrono", type: "root", meaning: "time" },
          { part: "-logy", type: "suffix", meaning: "study, account" }
        ],
        literal: "the study or ordering of time",
        satPassage: "By cross-referencing tree-ring widths with volcanic ash layers, historians established a precise ______ of medieval droughts.",
        satDistractors: ["anomaly", "paradox", "syntax"], satAiGenerated: true, defaultQuestions: {}
      },
      {
        id: "w10", word: "unequivocal", pos: "adj", ipa: "/ˌʌn.ɪˈkwɪv.ə.kəl/",
        definition: "Leaving no doubt; crystal clear and unambiguous.",
        turkish: "kesin, tartışmasız, açık", turkishLang: "tr",
        example: "The lab results provided unequivocal proof that the water filter worked.",
        exampleAiGenerated: true,
        split: "un · equi · voc · al",
        morphemes: [
          { part: "un-", type: "prefix", meaning: "not" },
          { part: "equi-", type: "prefix", meaning: "equal" },
          { part: "voc", type: "root", meaning: "voice, call" },
          { part: "-al", type: "suffix", meaning: "pertaining to" }
        ],
        literal: "not speaking with two equal voices (unambiguous)",
        satPassage: "Despite earlier rumors of hesitation, the committee issued an ______ endorsement of the renewable energy treaty.",
        satDistractors: ["ambiguous", "tentative", "superficial"], satAiGenerated: true, defaultQuestions: {}
      }
    ].map((w) => ({ ...w, srs: ensureSrs(w) }))
  };
  state.files.push(demoFile);
  syncDailySession();
  state.currentIndex = 0;
  renderAll();
  setUploadStatus("Loaded Sample SAT File (10 words with morpheme breakdowns).");
}

function parseVocabularyText(rawText) {
  const lines = String(rawText || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !isBoilerplateLine(l));
  const rawEntries = [];
  const delim = /^(?:\d+[\.\)]\s*|[•\-*]\s*)?([\p{L}\p{M}][\p{L}\p{M}\p{N}'’ -]{0,48}?(?:\s*\([\p{L}.,\/\s]{1,12}\))?)\s*(?:[:\-–—]|\t|,|\s{2,})\s*(.+)$/u;
  for (const line of lines) {
    if (/^words?\s+(?:meanings?|definitions?|translations?)$/i.test(line)) continue;
    const m = line.match(delim);
    if (m) rawEntries.push({ rawWord: m[1].trim(), definition: m[2].trim() });
    else if (rawEntries.length) rawEntries[rawEntries.length - 1].definition += " " + line;
  }
  return finalizeParsedEntries(rawEntries);
}

function finalizeParsedEntries(rawEntries) {
  const words = [];
  const seen = new Set();
  for (const entry of rawEntries) {
    const { word, pos } = splitWordAndPos(entry.rawWord || "");
    const definition = (entry.definition || "").replace(/\s+/g, " ").trim();
    if (!word || !definition || word.split(/\s+/).length > 6) continue;
    const key = word.normalize("NFC").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const obj = {
      id: "w-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
      word, pos, ipa: "", definition, turkish: "", turkishLang: "",
      example: "", exampleAiGenerated: false, satPassage: "", satDistractors: [], satAiGenerated: false,
      defaultQuestions: {}, split: "", morphemes: [], literal: ""
    };
    ensureSrs(obj);
    words.push(obj);
  }
  return words;
}

function splitWordAndPos(rawWord) {
  const cleaned = String(rawWord || "").replace(/^(?:\d+[\.\)]\s*|[•\-*]\s*)/, "").replace(/\s+/g, " ").trim();
  const m = cleaned.match(/^(.*?)\s*\(([\p{L}.,\/\s]{1,12})\)\s*$/u);
  return m && m[1].trim() ? { word: m[1].trim(), pos: m[2].trim() } : { word: cleaned, pos: "" };
}

function isBoilerplateLine(text) {
  return /study online at|https?:\/\/|quizlet\.com/i.test(text) || /^(?:page\s*)?\d+(?:\s*(?:of|\/)\s*\d+)?$/i.test(text);
}

function hasAiConfigured() {
  return Boolean(AI_PROXY_URL || (state.settings.geminiApiKey || "").trim());
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.readAsDataURL(file);
  });
}

function buildAiExtractionPrompt({ langCode, autoFillDefs, customInstructions, chunkText = null, isImage = false }) {
  const langHint = langCode && langCode !== "auto" ? getLangName(langCode) : "auto-detect from source";
  const defRule = autoFillDefs
    ? "If a word or phrase does not have a definition in the source, write a clear, concise dictionary definition in English (or the source's explanation language)."
    : "Use ONLY definitions explicitly provided in the source. If no definition is given for an item, leave \"definition\" as an empty string \"\".";
  const customBlock = customInstructions
    ? `\nHIGHEST-PRIORITY USER READING INSTRUCTIONS (FOLLOW THESE STRICTLY — OVERRIDE DEFAULT EXTRACTION RULES IF NEEDED):\n---\n${customInstructions}\n---\n`
    : "";
  const sourceIntro = isImage
    ? "Examine this image (photo, screenshot, textbook page, or handwritten/printed word list) and extract all study vocabulary items."
    : "Extract all study vocabulary items from the following text.";

  return `${sourceIntro}
Target language hint: ${langHint}.
${customBlock}
DEFAULT EXTRACTION RULES (apply unless overridden by the user instructions above):
1. Ignore page numbers, headers, URLs, instructions, exercise prompts, quizzes, answer keys, and picture captions.
2. AUTOMATIC PHRASE & EXPRESSION DETECTION: If the source contains longer multi-word expressions, idioms, collocations, or useful study phrases, automatically include them as flashcards with "pos": "phrase" (or "idiom" / "expression") unless the user instructions ask to exclude them.
3. For single words, set "pos" to the standard part of speech (e.g. "n.", "v.", "adj.", "adv.") when known, or "".
4. ${defRule}
5. If the source includes an example sentence for an item (and user instructions don't exclude it), include it in "example"; otherwise set "example": "".
6. Deduplicate identical terms and return ONLY a valid JSON array of objects with exact keys:
[
  { "word": "term or phrase", "pos": "n. | v. | adj. | adv. | phrase", "definition": "meaning", "example": "" }
]${chunkText !== null ? `\n\nSOURCE TEXT:\n${chunkText}` : ""}`;
}

function mapAiExtractedItemsToWords(items) {
  if (!Array.isArray(items)) return [];
  const words = [];
  const seen = new Set();
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const word = String(raw.word || "").replace(/\s+/g, " ").trim();
    if (!word || word.length > 140) continue;
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const pos = String(raw.pos || "").trim();
    const definition = String(raw.definition || "").replace(/\s+/g, " ").trim();
    const example = String(raw.example || "").replace(/\s+/g, " ").trim();
    const obj = {
      id: "w-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
      word,
      pos,
      ipa: "",
      definition: definition || "(No definition provided)",
      turkish: "",
      turkishLang: "",
      example,
      exampleAiGenerated: false,
      satPassage: "",
      satDistractors: [],
      satAiGenerated: false,
      defaultQuestions: {},
      split: "",
      morphemes: [],
      literal: ""
    };
    ensureSrs(obj);
    words.push(obj);
  }
  return words;
}

async function extractVocabWithAiText(rawText, { langCode = "en", autoFillDefs = true, customInstructions = "" } = {}) {
  const cleaned = String(rawText || "").trim();
  if (!cleaned) return [];
  const CHUNK_SIZE = 7500;
  const chunks = [];
  for (let i = 0; i < cleaned.length; i += CHUNK_SIZE) {
    chunks.push(cleaned.slice(i, i + CHUNK_SIZE));
  }
  const allItems = [];
  for (let idx = 0; idx < chunks.length; idx++) {
    if (chunks.length > 1) setUploadStatus(`AI reading section ${idx + 1} of ${chunks.length}...`);
    const prompt = buildAiExtractionPrompt({
      langCode,
      autoFillDefs,
      customInstructions,
      chunkText: chunks[idx],
      isImage: false
    });
    const { text } = await callGeminiApi(prompt, { maxOutputTokens: 4096, jsonMode: true });
    const parsed = extractJsonArray(text);
    if (Array.isArray(parsed)) allItems.push(...parsed);
  }
  return mapAiExtractedItemsToWords(allItems);
}

async function extractVocabWithAiImage(base64Data, mimeType, { langCode = "en", autoFillDefs = true, customInstructions = "" } = {}) {
  const prompt = buildAiExtractionPrompt({
    langCode,
    autoFillDefs,
    customInstructions,
    chunkText: null,
    isImage: true
  });
  const { text } = await callGeminiApi(prompt, {
    maxOutputTokens: 4096,
    jsonMode: true,
    inlineData: { mime_type: mimeType || "image/jpeg", data: base64Data }
  });
  const parsed = extractJsonArray(text);
  return mapAiExtractedItemsToWords(parsed || []);
}

async function extractPdfRawText(file) {
  if (!window.pdfjsLib) throw new Error("PDF.js not loaded.");
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  let allText = "";
  for (let p = 1; p <= pdf.numPages; p++) {
    const content = await (await pdf.getPage(p)).getTextContent();
    const lines = [];
    for (const it of content.items) {
      if (!it.str?.trim()) continue;
      const y = it.transform[5];
      let line = lines.find((l) => Math.abs(l.y - y) <= 4);
      if (!line) { line = { y, items: [] }; lines.push(line); }
      line.items.push({ x: it.transform[4], str: it.str.trim() });
    }
    lines.sort((a, b) => b.y - a.y);
    for (const line of lines) {
      line.items.sort((a, b) => a.x - b.x);
      allText += line.items.map((x) => x.str).join("  ") + "\n";
    }
  }
  return { text: allText.trim(), pdf };
}

async function renderPdfPagesForVision(pdf, maxPages = 5) {
  const pages = [];
  const limit = Math.min(pdf.numPages, maxPages);
  for (let p = 1; p <= limit; p++) {
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale: 1.5 });
    const canvas = document.createElement("canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext("2d");
    await page.render({ canvasContext: ctx, viewport }).promise;
    const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
    pages.push({ pageNum: p, base64: dataUrl.split(",")[1], mimeType: "image/jpeg" });
  }
  return pages;
}

async function processUploadedFiles(uploadedFiles) {
  let addedAny = false;
  const selectedLang = uploadLangSelect?.value || "en";
  const autoFillDefs = autoFillDefsCheckbox ? autoFillDefsCheckbox.checked : true;
  const customInstructions = (uploadAiInstructionsInput?.value || "").trim();
  const forceAi = Boolean(forceAiExtractCheckbox?.checked || customInstructions);

  for (const file of uploadedFiles) {
    try {
      setUploadStatus(`Reading ${file.name}...`);
      const lowerName = file.name.toLowerCase();
      const isImage = (file.type || "").startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|heic)$/i.test(lowerName);
      const isPdf = lowerName.endsWith(".pdf") || file.type === "application/pdf";
      let words = [];

      if (isImage) {
        if (!hasAiConfigured()) {
          setUploadStatus("Photo/image import requires a Gemini API key in ☰ AI Setup.", true);
          continue;
        }
        setUploadStatus(`AI reading image ${file.name}...`);
        const base64 = await readFileAsBase64(file);
        words = await extractVocabWithAiImage(base64, file.type || "image/jpeg", {
          langCode: selectedLang,
          autoFillDefs,
          customInstructions
        });
      } else if (isPdf) {
        const { text: rawText, pdf } = await extractPdfRawText(file);
        if (!rawText || rawText.length < 25) {
          if (!hasAiConfigured()) {
            setUploadStatus(`${file.name} looks like a scanned PDF. Add your Gemini API key in ☰ AI Setup to read scanned pages.`, true);
            continue;
          }
          setUploadStatus(`Scanned PDF detected — AI reading pages of ${file.name}...`);
          const pageImages = await renderPdfPagesForVision(pdf, 5);
          const merged = [];
          for (const pg of pageImages) {
            setUploadStatus(`AI reading page ${pg.pageNum} of ${pageImages.length}...`);
            const pageWords = await extractVocabWithAiImage(pg.base64, pg.mimeType, {
              langCode: selectedLang,
              autoFillDefs,
              customInstructions
            });
            merged.push(...pageWords);
          }
          const seen = new Set();
          words = merged.filter((w) => {
            const k = w.word.toLowerCase();
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          });
        } else if (forceAi) {
          if (!hasAiConfigured()) {
            setUploadStatus("AI Smart Extract & custom reading instructions require a Gemini API key in ☰ AI Setup.", true);
            continue;
          }
          setUploadStatus(`AI reading ${file.name} with your instructions...`);
          words = await extractVocabWithAiText(rawText, { langCode: selectedLang, autoFillDefs, customInstructions });
        } else {
          words = parseVocabularyText(rawText);
          if (!words.length && hasAiConfigured()) {
            setUploadStatus(`Standard parser found 0 pairs — trying AI Smart Extract on ${file.name}...`);
            words = await extractVocabWithAiText(rawText, { langCode: selectedLang, autoFillDefs, customInstructions });
          }
        }
      } else {
        const rawText = await file.text();
        if (forceAi) {
          if (!hasAiConfigured()) {
            setUploadStatus("AI Smart Extract & custom reading instructions require a Gemini API key in ☰ AI Setup.", true);
            continue;
          }
          setUploadStatus(`AI reading ${file.name} with your instructions...`);
          words = await extractVocabWithAiText(rawText, { langCode: selectedLang, autoFillDefs, customInstructions });
        } else {
          words = parseVocabularyText(rawText);
          if (!words.length && hasAiConfigured()) {
            setUploadStatus(`Standard parser found 0 pairs — trying AI Smart Extract on ${file.name}...`);
            words = await extractVocabWithAiText(rawText, { langCode: selectedLang, autoFillDefs, customInstructions });
          }
        }
      }

      if (!words.length) {
        setUploadStatus(`No vocabulary items found in ${file.name}. Try enabling AI Smart Extract or adjusting your reading instructions.`, true);
        continue;
      }
      const fileLang = selectedLang === "auto"
        ? (detectScriptLanguage(words.slice(0, 10).map((w) => w.word).join(" ")) || "en")
        : selectedLang;
      state.files.push({
        id: "file-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
        name: file.name,
        lang: fileLang,
        checked: true,
        words
      });
      addedAny = true;
      setUploadStatus(`Added ${file.name} (${words.length} items).`);
    } catch (err) {
      setUploadStatus(`Could not read ${file.name}: ${err.message}`, true);
    }
  }
  if (pdfUpload) pdfUpload.value = "";
  if (addedAny) { syncDailySession(); state.currentIndex = 0; renderAll(); }
}

async function extractWordsFromPDF(file) {
  const { text } = await extractPdfRawText(file);
  return parseVocabularyText(text);
}

// ---------- Gemini API & Translate Helpers ----------
async function fetchGoogleTranslate(word, pos = "", sourceLang = "auto", targetLang = "tr") {
  const sl = sourceLang && sourceLang !== "auto" ? sourceLang : "auto";
  const tl = sl === targetLang ? (targetLang === "en" ? "tr" : "en") : targetLang;
  const res = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t&dt=bd&dt=rm&q=${encodeURIComponent(word)}`);
  if (!res.ok) throw new Error(`Translate status ${res.status}`);
  const data = await res.json();
  let translation = "";
  let romanization = "";
  if (Array.isArray(data[0])) {
    const rm = data[0].find((seg) => Array.isArray(seg) && typeof seg[3] === "string" && seg[3].trim());
    if (rm) romanization = rm[3].trim();
    translation = data[0].map((seg) => (Array.isArray(seg) && typeof seg[0] === "string" ? seg[0] : "")).join("").trim();
  }
  if (Array.isArray(data[1]) && data[1][0]?.[1]?.length) {
    translation = data[1][0][1].slice(0, 3).join(", ");
  }
  return { translation, romanization };
}

async function translateSentence(sentence, sourceLang = "auto", targetLang = "tr") {
  const { translation } = await fetchGoogleTranslate(sentence, "", sourceLang, targetLang);
  return translation;
}

async function callGeminiApi(prompt, { maxOutputTokens = 2048, jsonMode = false, inlineData = null } = {}) {
  if (AI_PROXY_URL) {
    const res = await fetch(AI_PROXY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, maxOutputTokens, jsonMode, inlineData })
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(payload?.error?.message || `AI proxy error (${res.status})`);
    return { text: String(payload?.text || "").trim(), model: payload?.model || "proxy" };
  }

  const apiKey = (state.settings.geminiApiKey || "").trim();
  if (!apiKey) throw new Error("Add your Gemini API key in the ☰ AI Setup menu first.");

  const models = cachedWorkingGeminiModel
    ? [cachedWorkingGeminiModel, ...GEMINI_FREE_MODELS.filter((m) => m !== cachedWorkingGeminiModel)]
    : GEMINI_FREE_MODELS;
  const generationConfig = { maxOutputTokens };
  if (jsonMode) generationConfig.responseMimeType = "application/json";

  const parts = inlineData ? [{ inline_data: inlineData }, { text: prompt }] : [{ text: prompt }];

  let lastError = "Could not reach Gemini API.";
  for (const model of models) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig })
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        lastError = payload?.error?.message || `HTTP ${res.status}`;
        if (res.status === 401 || res.status === 403) throw new Error(`API key rejected (${lastError})`);
        continue;
      }
      const text = (payload?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
      if (text) { cachedWorkingGeminiModel = model; return { text, model }; }
    } catch (err) {
      if (/rejected|Invalid/i.test(err.message)) throw err;
      lastError = err.message;
    }
  }
  throw new Error(lastError);
}

function extractJsonArray(rawText) {
  const c = String(rawText || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  const s = c.indexOf("["), e = c.lastIndexOf("]");
  if (s === -1 || e <= s) return null;
  try { return JSON.parse(c.slice(s, e + 1)); } catch (_) { return null; }
}

function extractJsonObject(rawText) {
  const c = String(rawText || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  const s = c.indexOf("{"), e = c.lastIndexOf("}");
  if (s === -1 || e <= s) return null;
  try { return JSON.parse(c.slice(s, e + 1)); } catch (_) { return null; }
}

function isPlaceholderExample(word, ex) {
  return !ex || !ex.trim() || ex.trim().startsWith(`${word} — `);
}

async function enrichSelectedWords({ singleTarget = null } = {}) {
  const targets = singleTarget ? [singleTarget] : (state.dailySession.items || []).map((it) => {
    const f = state.files.find((x) => x.id === it.fileId);
    const ref = f?.words.find((w) => w.id === it.wordId);
    return ref ? { ref, fileLang: f.lang || "en" } : null;
  }).filter((t) => t && (!t.ref.ipa || !t.ref.turkish || isPlaceholderExample(t.ref.word, t.ref.example) || !t.ref.morphemes?.length));

  if (!targets.length) return setStatus("All of today's words are already enriched!");
  state.isEnriching = true;
  state.stopEnrichRequested = false;
  enrichBtn.textContent = "Stop Enriching";
  const targetLang = state.settings.targetLang || "tr";

  try {
    for (let i = 0; i < targets.length; i++) {
      if (state.stopEnrichRequested) break;
      const { ref: w, fileLang } = targets[i];
      const wordLang = resolveWordLang(w.word, fileLang);
      setStatus(`Enriching ${i + 1}/${targets.length}: ${w.word}...`);
      try {
        if (!w.turkish) {
          const { translation, romanization } = await fetchGoogleTranslate(w.word, w.pos, wordLang, targetLang);
          if (translation) { w.turkish = translation; w.turkishLang = targetLang; }
          if (!w.ipa && romanization) w.ipa = romanization;
        }
        if (wordLang === "en" && (!w.ipa || isPlaceholderExample(w.word, w.example))) {
          const dRes = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(w.word)}`);
          if (dRes.ok) {
            const dData = await dRes.json();
            const entry = dData?.[0];
            if (!w.ipa) w.ipa = entry?.phonetic || entry?.phonetics?.find((p) => p.text)?.text || "";
            if (isPlaceholderExample(w.word, w.example)) {
              const ex = entry?.meanings?.flatMap((m) => m.definitions || []).find((d) => d.example)?.example;
              if (ex) { w.example = ex; w.exampleAiGenerated = true; }
            }
          }
        }
      } catch (_) {}
      saveState();
      renderStudyStage();
    }

    // Also batch-fetch morpheme breakdowns & missing examples via Gemini if API key/proxy is set
    if ((AI_PROXY_URL || (state.settings.geminiApiKey || "").trim()) && !state.stopEnrichRequested) {
      const needMorph = targets.filter((t) => !t.ref.morphemes?.length);
      if (needMorph.length) {
        setStatus("Analyzing word morphemes with AI...");
        const prompt = `For each vocabulary word below, return a JSON array with concise morpheme breakdowns (prefix/root/suffix) ONLY when the word has real teachable parts, plus a natural everyday example sentence if missing.
Return ONLY valid JSON: [{"id":"...","split":"pre · root · suf","literal":"short literal meaning","example":"...","morphemes":[{"part":"pre-","type":"prefix","meaning":"before"}]}]
WORDS:\n${needMorph.slice(0, 12).map((t) => `id="${t.ref.id}" word="${t.ref.word}" meaning="${t.ref.definition}"`).join("\n")}`;
        try {
          const { text } = await callGeminiApi(prompt, { maxOutputTokens: 2048, jsonMode: true });
          const arr = extractJsonArray(text);
          if (Array.isArray(arr)) {
            for (const item of arr) {
              const match = needMorph.find((t) => t.ref.id === item.id);
              if (!match) continue;
              if (Array.isArray(item.morphemes) && item.morphemes.length) {
                match.ref.morphemes = item.morphemes;
                match.ref.split = item.split || "";
                match.ref.literal = item.literal || "";
              }
              if (item.example && isPlaceholderExample(match.ref.word, match.ref.example)) {
                match.ref.example = item.example;
                match.ref.exampleAiGenerated = true;
              }
            }
          }
        } catch (_) {}
      }
    }
    saveState();
    renderStudyStage();
    setStatus(`Done! Enriched ${targets.length} word(s).`);
  } finally {
    state.isEnriching = false;
    state.stopEnrichRequested = false;
    enrichBtn.textContent = "Enrich Today's Words";
  }
}

// ---------- Sidebar & Progress Rendering ----------
function renderAll() {
  renderStreakUI();
  renderFriendsUI();
  renderNudgeBanner();
  renderFileList();
  renderHighlightsList();
  renderProgressStats();
  if (activeView === "study") renderStudyStage();
  else if (activeView === "games") renderGamesView();
  else if (activeView === "morpheme") renderMorphemeLabView();
}

function buildLanguageOptionsHtml(selectedCode) {
  return Object.entries(LANGUAGES)
    .map(([code, info]) => `<option value="${escapeHtml(code)}" ${code === selectedCode ? "selected" : ""}>${escapeHtml(info.name)}</option>`)
    .join("");
}

function renderFileList() {
  const activeWords = getActiveWords(1);
  if (selectedCountEl) selectedCountEl.textContent = `${activeWords.length} today`;
  const uploaded = state.files.filter((f) => !f.isHighlightsDeck);
  if (!uploaded.length) {
    fileListEl.innerHTML = `<p class="muted-text small-note">No files uploaded yet.</p>`;
    return;
  }
  fileListEl.innerHTML = uploaded.map((file) => `
    <div class="file-item">
      <div class="file-item-top">
        <label>
          <input type="checkbox" data-file-id="${escapeHtml(file.id)}" ${file.checked ? "checked" : ""} />
          <div class="file-meta">
            <span class="file-name">${escapeHtml(file.name)}</span>
            <span class="file-count">${file.words.length} total words</span>
          </div>
        </label>
        <button class="delete-file-btn" data-delete-id="${escapeHtml(file.id)}" type="button">✕</button>
      </div>
      <div class="file-lang-row">
        <span class="file-lang-label">Language:</span>
        <select class="file-lang-select" data-lang-file-id="${escapeHtml(file.id)}">${buildLanguageOptionsHtml(file.lang || "en")}</select>
      </div>
    </div>
  `).join("");
  bindFileItemHandlers(fileListEl);
}

function renderHighlightsList() {
  if (!highlightsFileListEl || !highlightsCountBadgeEl) return;
  const decks = state.files.filter((f) => f.isHighlightsDeck);
  const total = decks.reduce((sum, d) => sum + (d.words?.length || 0), 0);
  highlightsCountBadgeEl.textContent = `${total} word${total === 1 ? "" : "s"}`;
  if (!decks.length) {
    highlightsFileListEl.innerHTML = `<p class="muted-text small-note">Bookmark words in Games/Morpheme Lab or highlight while reading.</p>`;
    return;
  }
  highlightsFileListEl.innerHTML = decks.map((deck) => `
    <div class="file-item">
      <div class="file-item-top">
        <label>
          <input type="checkbox" data-file-id="${escapeHtml(deck.id)}" ${deck.checked ? "checked" : ""} />
          <div class="file-meta">
            <span class="file-name">${escapeHtml(getLangName(deck.lang || "en"))} Highlights</span>
            <span class="file-count">${deck.words.length} words</span>
          </div>
        </label>
        <button class="delete-file-btn" data-delete-id="${escapeHtml(deck.id)}" type="button">✕</button>
      </div>
    </div>
  `).join("");
  bindFileItemHandlers(highlightsFileListEl);
}

function bindFileItemHandlers(containerEl) {
  containerEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    cb.addEventListener("change", () => {
      const target = state.files.find((f) => f.id === cb.dataset.fileId);
      if (target) target.checked = cb.checked;
      syncDailySession();
      state.currentIndex = 0;
      renderAll();
    });
  });
  containerEl.querySelectorAll(".file-lang-select").forEach((sel) => {
    sel.addEventListener("change", () => {
      const target = state.files.find((f) => f.id === sel.dataset.langFileId);
      if (target) { target.lang = sel.value || "en"; saveState(); renderStudyStage(); }
    });
  });
  containerEl.querySelectorAll(".delete-file-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.files = state.files.filter((f) => f.id !== btn.dataset.deleteId);
      syncDailySession();
      state.currentIndex = 0;
      renderAll();
    });
  });
}

function renderProgressStats() {
  const activeWords = getActiveWords(1);
  const newCount = activeWords.filter((w) => w.queueSource === "new").length;
  const mistakeCount = activeWords.filter((w) => w.queueSource === "mistake").length;
  const dueCount = activeWords.filter((w) => w.queueSource === "due").length;
  if (queueBreakdownEl) queueBreakdownEl.textContent = `${newCount} new · ${mistakeCount} hard/mistakes · ${dueCount} due`;

  const wVals = Object.values(state.writeResults).filter((r) => r.answered);
  if (writeStatsEl) writeStatsEl.textContent = `${wVals.filter((r) => r.correct).length} / ${activeWords.length}`;
  const sVals = Object.values(state.satResults).filter((r) => r.answered);
  if (satStatsEl) satStatsEl.textContent = `${sVals.filter((r) => r.correct).length} / ${activeWords.length}`;

  // Upcoming reviews in next 3 days
  const d1 = getLocalDateStr(1), d3 = getLocalDateStr(3);
  const upcoming = getAllCheckedFileWords().filter((w) => w.srs.dueDate && w.srs.dueDate >= d1 && w.srs.dueDate <= d3).length;
  if (tomorrowCountEl) tomorrowCountEl.textContent = `${upcoming} word${upcoming === 1 ? "" : "s"}`;

  // +5 From Mistakes button strictly inside Daily Goal & Progress
  if (addFromMistakesBtn) {
    const waiting = getAvailableWaitingMistakes().length;
    addFromMistakesBtn.disabled = waiting === 0;
    addFromMistakesBtn.textContent = waiting > 0
      ? `↻ Add from Mistakes (+5 · ${waiting} waiting)`
      : "↻ Add from Mistakes (None waiting)";
  }
}

// ---------- Inline Morpheme Breakdown Component ----------
function renderInlineMorphemeHtml(w) {
  if (!Array.isArray(w.morphemes) || !w.morphemes.length) return "";
  return `
    <div class="card-section">
      <div class="section-label">Word Breakdown (Morphemes)</div>
      <div class="inline-morpheme-box">
        <div class="morpheme-pills-row">
          ${w.morphemes.map((m, idx) => `
            <div class="morpheme-pill ${escapeHtml((m.type || "root").toLowerCase())}">
              <span class="morpheme-pill-part">${escapeHtml(m.part)}</span>
              <span class="morpheme-pill-type">${escapeHtml(m.type || "root")}</span>
              ${m.meaning ? `<span class="morpheme-pill-meaning">${escapeHtml(m.meaning)}</span>` : ""}
            </div>
            ${idx < w.morphemes.length - 1 ? `<span class="morpheme-plus">+</span>` : ""}
          `).join("")}
        </div>
        ${w.literal ? `<div class="morpheme-literal-note">Literally: ${escapeHtml(w.literal)}</div>` : ""}
      </div>
    </div>
  `;
}

// ---------- 5-Step Study Workspace ----------
function switchStep(step) {
  hideSelectionPopover();
  state.currentStep = step;
  state.currentIndex = 0;
  state.isFlipped = false;
  state.satError = "";
  state.quizError = "";
  stepTabs.forEach((tab) => tab.classList.toggle("active", Number(tab.dataset.step) === step));
  renderStudyStage();
}

function nextCard() {
  const words = getActiveWords();
  if (!words.length) return;
  if (state.currentIndex < words.length - 1) {
    state.currentIndex++;
    state.isFlipped = false;
    state.satError = "";
    renderStudyStage();
  } else if (state.currentStep < 5) {
    switchStep(state.currentStep + 1);
  }
}

function prevCard() {
  if (state.currentIndex > 0) {
    state.currentIndex--;
    state.isFlipped = false;
    state.satError = "";
    renderStudyStage();
  }
}

function renderCardMetaBar(w) {
  let cls = "new", text = "New Word";
  if (w.queueSource === "mistake") { cls = "mistake"; text = "Hard / Mistake"; }
  else if (w.queueSource === "due") { cls = "due"; text = "Due Review"; }
  const langLabel = getLangName(resolveWordLang(w.word, w.fileLang));
  return `
    <div class="card-meta-bar">
      <div class="card-meta-left">
        <span class="queue-pill ${cls}">${text}</span>
        <span class="lang-pill">${escapeHtml(langLabel)}</span>
      </div>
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
      studyStageEl.innerHTML = `
        <div class="study-card empty-state">
          <h3>You're all caught up for today!</h3>
          <p class="muted-text">No due or new words left in your active queue. Use <strong>+5 Extra</strong> in Daily Goal &amp; Progress to study ahead.</p>
          <button id="practiceAheadBtn" class="btn btn-primary" type="button">+5 Extra Words</button>
        </div>
      `;
      document.getElementById("practiceAheadBtn")?.addEventListener("click", () => addExtraPracticeWords(5));
    } else {
      studyStageEl.innerHTML = `
        <div class="study-card empty-state">
          <h3>No words selected</h3>
          <p class="muted-text">Upload a word list or load the sample SAT deck to begin studying and playing games.</p>
          <button id="emptyLoadDemoBtn" class="btn btn-primary" type="button">Load Sample SAT Deck</button>
        </div>
      `;
      document.getElementById("emptyLoadDemoBtn")?.addEventListener("click", loadSampleDeck);
    }
    return;
  }

  if (state.currentStep === 5) { renderStep5(words); return; }
  if (state.currentIndex >= words.length) state.currentIndex = 0;
  const w = words[state.currentIndex];
  progressBarFill.style.width = `${((state.currentIndex + 1) / words.length) * 100}%`;
  progressText.textContent = `${state.currentIndex + 1} / ${words.length}`;

  if (state.currentStep === 1) renderStep1(w, words.length);
  else if (state.currentStep === 2) renderStep2(w, words.length);
  else if (state.currentStep === 3) renderStep3(w, words.length);
  else if (state.currentStep === 4) renderStep4(w, words, allCheckedWords);
}

// STEP 1: Introduce (with top-corner "New Word" badge & inline morphemes)
function renderStep1(w, total) {
  const wordLang = resolveWordLang(w.word, w.fileLang);
  const targetLangName = getLangName(state.settings.targetLang || "tr");
  const isNewWord = w.queueSource === "new";
  const isSaved = isWordCrossPageHighlighted(w.word);
  const hasRealExample = Boolean(w.example && !isPlaceholderExample(w.word, w.example));
  const example = hasRealExample ? highlightTargetWord(w.example, w.word, wordLang) : "No example sentence yet — click Enrich Today's Words.";

  studyStageEl.innerHTML = `
    ${renderCardMetaBar(w)}
    <article class="study-card">
      ${isNewWord ? `<span class="new-word-corner-badge">✦ New Word</span>` : ""}
      <div class="word-header">
        <div class="word-title-row">
          <h2 class="word-title">${escapeHtml(w.word)}</h2>
          ${w.pos ? `<span class="pos-pill">(${escapeHtml(w.pos)})</span>` : ""}
          <button id="speakBtn" class="speak-btn" title="Pronounce" type="button">🔊</button>
          <button id="step1BookmarkBtn" class="bookmark-icon-btn ${isSaved ? "saved" : ""}" title="Save to Highlights" type="button">${isSaved ? "★" : "☆"}</button>
          <button id="step1MorphemeBtn" class="btn btn-ghost btn-sm" type="button">🧬 Break Down</button>
        </div>
        ${w.ipa ? `<div class="word-ipa">${escapeHtml(w.ipa)}</div>` : ""}
      </div>

      <div class="card-section">
        <div class="section-label">Meaning</div>
        <p class="definition-text">${escapeHtml(w.definition)}</p>
      </div>

      ${renderInlineMorphemeHtml(w)}

      <div class="card-section">
        <div class="section-label">${escapeHtml(targetLangName)} Translation</div>
        <div class="turkish-text">${escapeHtml(w.turkish || "Not translated yet — click Enrich Today's Words")}</div>
      </div>

      <div class="card-section">
        <div class="word-title-row" style="gap:8px;margin-bottom:6px;">
          <div class="section-label" style="margin:0;">Example Sentence</div>
          ${hasRealExample ? `<button id="speakExampleBtn" class="speak-btn" style="width:28px;height:28px;font-size:0.86rem;" type="button">🔊</button>` : ""}
        </div>
        <p class="example-text">${example}</p>
      </div>
    </article>
    ${renderNavBar(total, "Proceed to Step 2: Flashcards →")}
  `;

  document.getElementById("speakBtn")?.addEventListener("click", (e) => speakWord(w.word, w.fileLang, e.currentTarget));
  document.getElementById("speakExampleBtn")?.addEventListener("click", (e) => speakSentence(w.example, w.fileLang, e.currentTarget));
  document.getElementById("step1BookmarkBtn")?.addEventListener("click", () => {
    toggleHighlightWordWithDetails(w, wordLang);
  });
  document.getElementById("step1MorphemeBtn")?.addEventListener("click", () => {
    state.morphemeTab = "breakdown";
    state.morphemeQuery = w.word;
    switchWorkspaceView("morpheme");
    analyzeMorphemeWord(w.word);
  });
  bindNavButtons();
}

// STEP 2: Flashcards (with top-corner "New Word" badge on front & back + tuned SRS intervals)
function renderStep2(w, total) {
  const wordLang = resolveWordLang(w.word, w.fileLang);
  const targetLangName = getLangName(state.settings.targetLang || "tr");
  const isNewWord = w.queueSource === "new";
  const today = getLocalDateStr(0);
  const hadMistakeToday = w.srs.mistakeOnDate === today;
  const currentDiff = w.srs.difficulty;
  const example = w.example && !isPlaceholderExample(w.word, w.example)
    ? highlightTargetWord(w.example, w.word, wordLang) : "No example sentence yet.";

  studyStageEl.innerHTML = `
    ${renderCardMetaBar(w)}
    <div class="flashcard-scene">
      <div class="flashcard ${state.isFlipped ? "is-flipped" : ""}">
        <div class="flashcard-face flashcard-front">
          ${isNewWord ? `<span class="new-word-corner-badge">✦ New Word</span>` : ""}
          <div class="section-label">Word</div>
          <div class="word-title-row" style="justify-content:center;">
            <h2 class="word-title">${escapeHtml(w.word)}</h2>
            ${w.pos ? `<span class="pos-pill">(${escapeHtml(w.pos)})</span>` : ""}
            <button id="flashcardSpeakBtn" class="speak-btn" type="button">🔊</button>
          </div>
          ${w.ipa ? `<div class="word-ipa">${escapeHtml(w.ipa)}</div>` : ""}
          <p class="flip-hint">Tap "Flip!" below or press Space to reveal</p>
        </div>

        <div class="flashcard-face flashcard-back">
          ${isNewWord ? `<span class="new-word-corner-badge">✦ New Word</span>` : ""}
          <div class="flashcard-back-header">
            <div class="word-title-row">
              <span class="flashcard-back-word">${escapeHtml(w.word)}</span>
              ${w.pos ? `<span class="pos-pill">(${escapeHtml(w.pos)})</span>` : ""}
            </div>
            <button id="flashcardBackSpeakBtn" class="speak-btn" type="button">🔊</button>
          </div>
          <div class="card-section">
            <div class="section-label">Meaning</div>
            <p class="definition-text">${escapeHtml(w.definition)}</p>
          </div>
          ${renderInlineMorphemeHtml(w)}
          <div class="card-section">
            <div class="section-label">${escapeHtml(targetLangName)} Translation</div>
            <div class="turkish-text">${escapeHtml(w.turkish || "Not translated yet")}</div>
          </div>
          <div class="card-section">
            <div class="section-label">Example Sentence</div>
            <p class="example-text">${example}</p>
          </div>
        </div>
      </div>
    </div>

    <div class="flashcard-actions">
      <button id="flipCardBtn" class="btn btn-primary flip-btn" type="button">Flip!</button>
    </div>

    <div class="difficulty-panel">
      <div class="difficulty-header">
        <span class="section-label" style="margin:0;">Rate Difficulty</span>
        <span class="schedule-pill">${currentDiff ? `Selected: ${currentDiff.toUpperCase()}` : "Pick a level"}</span>
      </div>
      <div class="difficulty-buttons">
        <button class="diff-btn easy ${currentDiff === "easy" ? "selected" : ""}" data-diff="easy" type="button">
          <span>Easy</span>
          <small>~12–20 days</small>
        </button>
        <button class="diff-btn medium ${currentDiff === "medium" ? "selected" : ""}" data-diff="medium" type="button">
          <span>Medium</span>
          <small>~5–9 days</small>
        </button>
        <button class="diff-btn hard ${currentDiff === "hard" ? "selected" : ""}" data-diff="hard" type="button">
          <span>Hard</span>
          <small>~1–3 days</small>
        </button>
      </div>
      ${hadMistakeToday ? `<div class="override-note">Missed today — scheduled for priority review in 1–3 days.</div>` : ""}
    </div>
    ${renderNavBar(total, "Proceed to Step 3: Write It →")}
  `;

  document.getElementById("flashcardSpeakBtn")?.addEventListener("click", (e) => speakWord(w.word, w.fileLang, e.currentTarget));
  document.getElementById("flashcardBackSpeakBtn")?.addEventListener("click", (e) => speakWord(w.word, w.fileLang, e.currentTarget));
  document.getElementById("flipCardBtn")?.addEventListener("click", () => { state.isFlipped = !state.isFlipped; renderStudyStage(); });
  studyStageEl.querySelectorAll(".diff-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ref = findWordRef(w.fileId, w.id);
      if (!ref) return;
      ensureSrs(ref).difficulty = btn.dataset.diff;
      updateWordSchedule(ref);
      saveState();
      renderProgressStats();
      renderStudyStage();
    });
  });
  bindNavButtons();
}

// STEP 3: Write It
function renderStep3(w, total) {
  const wordLang = resolveWordLang(w.word, w.fileLang);
  const langName = getLangName(wordLang);
  const ws = state.writeResults[w.id] || { answered: false, correct: false, userInput: "", showHint: false };
  const maskedHint = w.word.split(" ").map((p) => { const c = Array.from(p); return c[0] + (c.length > 1 ? " " + "_ ".repeat(c.length - 1).trim() : ""); }).join("   ");

  studyStageEl.innerHTML = `
    ${renderCardMetaBar(w)}
    <article class="study-card">
      <div class="section-label">Type the ${escapeHtml(langName)} word matching this meaning ${w.pos ? `(${escapeHtml(w.pos)})` : ""}</div>
      <p class="definition-text">${escapeHtml(w.definition)}</p>
      <form id="writeForm" class="write-form">
        <input type="text" id="writeInput" class="write-input" placeholder="Type the ${escapeHtml(langName)} word..." value="${escapeHtml(ws.userInput)}" autocomplete="off" ${ws.answered ? "disabled" : ""} />
        <button class="btn btn-primary" type="submit" ${ws.answered ? "disabled" : ""}>Check</button>
      </form>
      ${!ws.answered ? `<div class="hint-box"><button id="hintBtn" class="btn btn-ghost btn-sm" type="button">Show Hint</button>${ws.showHint ? `<span>Starts with: <strong>${escapeHtml(maskedHint)}</strong>${w.turkish ? ` • ${escapeHtml(w.turkish)}` : ""}</span>` : ""}</div>` : ""}
      ${ws.answered ? `<div class="write-feedback ${ws.correct ? "feedback-correct" : "feedback-wrong"}">${ws.correct ? `Correct! "${escapeHtml(w.word)}". (${escapeHtml(formatDueLabel(w.srs.dueDate))})` : `Not quite — correct word is "${escapeHtml(w.word)}". Scheduled for review in 1–3 days.`}</div>` : ""}
    </article>
    ${renderNavBar(total, "Proceed to Step 4: Questions →")}
  `;

  const inputEl = document.getElementById("writeInput");
  if (!ws.answered) inputEl?.focus();
  document.getElementById("writeForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    if (ws.answered) return;
    const val = inputEl.value.trim();
    const isCorrect = splitWordAndPos(val).word.normalize("NFC").toLowerCase() === w.word.normalize("NFC").toLowerCase();
    state.writeResults[w.id] = { answered: true, correct: isCorrect, userInput: val, showHint: ws.showHint };
    const ref = findWordRef(w.fileId, w.id);
    if (ref) {
      ensureSrs(ref).writeAttempts++;
      if (isCorrect) ref.srs.writeCorrect++;
      updateWordSchedule(ref, { forceMistakeToday: !isCorrect });
      saveState();
    }
    checkAndUpdateDailyStreak();
    renderProgressStats();
    renderStudyStage();
  });
  document.getElementById("hintBtn")?.addEventListener("click", () => {
    state.writeResults[w.id] = { ...ws, userInput: inputEl.value, showHint: true };
    renderStudyStage();
  });
  bindNavButtons();
}

// STEP 4: Questions (SAT Style & Default)
async function generateSingleStep4Question(wordObj, mode, level = "easy") {
  const ref = findWordRef(wordObj.fileId, wordObj.id);
  if (!ref) return;
  const langName = getLangName(resolveWordLang(wordObj.word, wordObj.fileLang));
  state.isGeneratingSat = true;
  state.satError = "";
  renderStudyStage();
  try {
    const prompt = mode === "sat"
      ? `Write ONE authentic Digital SAT "Words in Context" question for "${ref.word}" (${ref.pos || "any"}, meaning: ${ref.definition}). Use 2-3 academic sentences with ______ for the blank, never define the word directly, and provide 3 plausible distractors. Return ONLY valid JSON: {"passage":"...","distractors":["...","...","..."]}`
      : `Create ONE ${level} fill-in-the-blank question in ${langName} for "${ref.word}" (meaning: ${ref.definition}). Replace the target word with ______ and provide 3 distractors in ${langName}. Return ONLY valid JSON: {"passage":"...","distractors":["...","...","..."]}`;
    const { text } = await callGeminiApi(prompt, { maxOutputTokens: 500, jsonMode: true });
    const parsed = extractJsonObject(text);
    if (!parsed?.passage || !/_{3,}/.test(parsed.passage)) throw new Error("Unexpected AI response format.");
    const distractors = (parsed.distractors || []).map((d) => String(d).trim()).filter(Boolean).slice(0, 3);
    if (mode === "sat") { ref.satPassage = parsed.passage; ref.satAiGenerated = true; if (distractors.length >= 3) ref.satDistractors = distractors; }
    else { ref.defaultQuestions[level] = { passage: parsed.passage, distractors }; }
    delete state.satResults[ref.id];
    saveState();
  } catch (err) {
    state.satError = err.message;
  } finally {
    state.isGeneratingSat = false;
    renderStudyStage();
  }
}

function renderStep4(w, todayWords, allCheckedWords) {
  const wordLang = resolveWordLang(w.word, w.fileLang);
  const isEnglish = wordLang === "en";
  const effectiveMode = isEnglish ? state.questionMode : "default";
  const level = state.defaultQuestionLevel || "easy";
  const targetLang = state.settings.targetLang || "tr";
  const targetLangName = getLangName(targetLang);

  let distractors = w.satDistractors || [];
  let passageRaw = "";
  if (effectiveMode === "sat" && w.satPassage) passageRaw = w.satPassage;
  else if (w.defaultQuestions?.[level]?.passage) {
    passageRaw = w.defaultQuestions[level].passage;
    distractors = w.defaultQuestions[level].distractors || distractors;
  }
  if (!passageRaw) {
    const rx = buildWordMatchRegex(w.word, wordLang);
    passageRaw = w.example && rx.test(w.example)
      ? w.example.replace(rx, "______")
      : `Click "Generate Question" above to create an AI context passage for this word: ______.`;
  }

  if (!state.satResults[w.id]) {
    state.satResults[w.id] = {
      answered: false, selected: null, correct: false,
      options: buildSatOptions({ ...w, satDistractors: distractors }, allCheckedWords.length >= 4 ? allCheckedWords : todayWords, todayWords)
    };
  }
  const ss = state.satResults[w.id];
  const formattedPassage = escapeHtml(passageRaw).replace(/_{3,}/g, `<span class="sat-blank">${ss.answered ? escapeHtml(w.word) : "&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;"}</span>`);
  const transKey = `${w.id}::${effectiveMode}::${level}::${targetLang}`;
  const transState = state.questionTranslations[transKey] || { loading: false, text: "", visible: false };
  const letters = ["a)", "b)", "c)", "d)"];

  studyStageEl.innerHTML = `
    ${renderCardMetaBar(w)}
    <article class="study-card">
      <div class="question-toolbar">
        <div class="question-toolbar-top">
          <div class="mode-toggle-group">
            <button id="modeSatBtn" class="mode-btn ${effectiveMode === "sat" ? "active" : ""}" type="button" ${!isEnglish ? "disabled" : ""}>SAT Style</button>
            <button id="modeDefaultBtn" class="mode-btn ${effectiveMode === "default" ? "active" : ""}" type="button">Default</button>
          </div>
          <button id="generateSatBtn" class="btn btn-secondary btn-sm" type="button" ${state.isGeneratingSat ? "disabled" : ""}>
            ${state.isGeneratingSat ? "Generating..." : "✨ Generate Question"}
          </button>
        </div>
        ${effectiveMode === "default" ? `<div class="level-row"><div class="level-toggle-group"><span class="level-label">Level:</span>${["easy", "medium", "hard"].map((lv) => `<button class="level-btn ${level === lv ? "active" : ""}" data-qlevel="${lv}" type="button">${lv.toUpperCase()}</button>`).join("")}</div></div>` : ""}
      </div>
      ${state.satError ? `<div class="write-feedback feedback-wrong" style="margin-top:0;margin-bottom:12px;">${escapeHtml(state.satError)}</div>` : ""}
      <p class="sat-passage">${formattedPassage}</p>
      <div class="question-translate-row">
        <button id="translateQuestionBtn" class="btn btn-ghost btn-sm" type="button">${transState.visible ? "Hide Translation" : `Translate (${escapeHtml(targetLangName)})`}</button>
        <button id="speakQuestionBtn" class="speak-btn" style="width:30px;height:30px;font-size:0.9rem;" type="button">🔊</button>
      </div>
      ${transState.visible && transState.text ? `<div class="question-translation-box"><strong>${escapeHtml(targetLangName)}:</strong> ${escapeHtml(transState.text)}</div>` : ""}
      <p class="sat-prompt">Which choice completes the text with the most logical and precise word?</p>
      <div class="sat-options">
        ${ss.options.map((opt, idx) => {
          let cls = "sat-option-btn";
          if (ss.answered) {
            if (opt.toLowerCase() === w.word.toLowerCase()) cls += " correct";
            else if (opt === ss.selected) cls += " wrong";
          }
          return `<button class="${cls}" data-option="${escapeHtml(opt)}" ${ss.answered ? "disabled" : ""} type="button"><span class="sat-option-letter">${letters[idx]}</span><span>${escapeHtml(opt)}</span></button>`;
        }).join("")}
      </div>
      ${ss.answered ? `<div class="write-feedback ${ss.correct ? "feedback-correct" : "feedback-wrong"}"><strong>${escapeHtml(w.word)}</strong>: ${escapeHtml(w.definition)} ${w.turkish ? `— ${escapeHtml(w.turkish)}` : ""}</div>` : ""}
    </article>
    ${renderNavBar(todayWords.length, "Proceed to Step 5: Reading →")}
  `;

  document.getElementById("modeSatBtn")?.addEventListener("click", () => { state.questionMode = "sat"; delete state.satResults[w.id]; renderStudyStage(); });
  document.getElementById("modeDefaultBtn")?.addEventListener("click", () => { state.questionMode = "default"; delete state.satResults[w.id]; renderStudyStage(); });
  studyStageEl.querySelectorAll(".level-btn").forEach((b) => b.addEventListener("click", () => { state.defaultQuestionLevel = b.dataset.qlevel; delete state.satResults[w.id]; renderStudyStage(); }));
  document.getElementById("generateSatBtn")?.addEventListener("click", () => generateSingleStep4Question(w, effectiveMode, level));
  document.getElementById("speakQuestionBtn")?.addEventListener("click", (e) => speakSentence(passageRaw.replace(/_{3,}/g, ss.answered ? w.word : "blank"), w.fileLang, e.currentTarget));
  document.getElementById("translateQuestionBtn")?.addEventListener("click", async () => {
    const cur = state.questionTranslations[transKey];
    if (cur?.text) { cur.visible = !cur.visible; renderStudyStage(); return; }
    state.questionTranslations[transKey] = { loading: true, text: "Translating...", visible: true };
    renderStudyStage();
    try {
      const txt = await translateSentence(passageRaw.replace(/_{3,}/g, "____"), wordLang, targetLang);
      state.questionTranslations[transKey] = { loading: false, text: txt, visible: true };
    } catch (_) { state.questionTranslations[transKey] = { loading: false, text: "Translation failed.", visible: true }; }
    renderStudyStage();
  });
  studyStageEl.querySelectorAll(".sat-option-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (ss.answered) return;
      const choice = btn.dataset.option;
      const isCorrect = choice.normalize("NFC").toLowerCase() === w.word.normalize("NFC").toLowerCase();
      ss.selected = choice; ss.answered = true; ss.correct = isCorrect;
      const ref = findWordRef(w.fileId, w.id);
      if (ref) {
        ensureSrs(ref).satAttempts++;
        if (isCorrect) ref.srs.satCorrect++;
        updateWordSchedule(ref, { forceMistakeToday: !isCorrect });
        saveState();
      }
      checkAndUpdateDailyStreak();
      renderProgressStats();
      renderStudyStage();
    });
  });
  bindNavButtons();
}

// STEP 5: Reading Passage & Comprehension Quiz
async function generateReadingPassage() {
  const words = getActiveWords(5);
  if (!words.length) return;
  const langCode = state.readingLangOverride !== "auto" ? state.readingLangOverride : getDominantActiveLanguage(words);
  const preset = getReadingPreset(state.readingStyle, langCode);
  state.isGeneratingReading = true;
  state.readingError = "";
  renderStudyStage();
  try {
    const prompt = `Write a cohesive reading passage in ${getLangName(langCode)} (${preset.label}, ${preset.targetRange}).${state.readingTopic ? ` Topic: ${state.readingTopic}.` : ""} Naturally weave EVERY word below into clear prose without bolding or asterisks. Start line 1 with "TITLE: <Title>", then blank line and paragraphs.\nWORDS:\n${words.map((w, i) => `${i + 1}. "${w.word}" — ${w.definition}`).join("\n")}`;
    const { text, model } = await callGeminiApi(prompt, { maxOutputTokens: 2400 });
    const lines = text.replace(/\*\*(.*?)\*\*/g, "$1").trim().split("\n");
    let title = preset.fallbackTitle, bodyIdx = 0;
    if (/^TITLE\s*:/i.test(lines[0] || "")) { title = lines[0].replace(/^TITLE\s*:/i, "").trim(); bodyIdx = 1; }
    const paragraphs = lines.slice(bodyIdx).join("\n").split(/\n\s*\n+/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
    state.dailySession.readingPassage = {
      title, style: preset.id, styleLabel: preset.badge, language: langCode, languageName: getLangName(langCode),
      paragraphs, wordCount: paragraphs.join(" ").split(/\s+/).length, modelUsed: model,
      wordIdsSignature: getDailyWordIdsSignature(), questions: [], quizAnswers: {}
    };
    saveState();
  } catch (err) {
    state.readingError = err.message;
  } finally {
    state.isGeneratingReading = false;
    renderStudyStage();
  }
}

async function generatePassageComprehensionQuiz() {
  const p = state.dailySession.readingPassage;
  if (!p) return;
  state.isGeneratingQuiz = true;
  state.quizError = "";
  renderStudyStage();
  try {
    const prompt = `Write 4 multiple-choice reading comprehension questions in ${p.languageName || "English"} based ONLY on this passage. Return ONLY valid JSON array: [{"question":"...","options":["...","...","...","..."],"correctIndex":0,"explanation":"..."}]\nTITLE: ${p.title}\n${p.paragraphs.join("\n\n")}`;
    const { text } = await callGeminiApi(prompt, { maxOutputTokens: 1400, jsonMode: true });
    const arr = extractJsonArray(text);
    if (!arr?.length) throw new Error("Could not parse questions.");
    p.questions = arr.slice(0, 4);
    p.quizAnswers = {};
    saveState();
  } catch (err) {
    state.quizError = err.message;
  } finally {
    state.isGeneratingQuiz = false;
    renderStudyStage();
  }
}

function analyzeAndHighlightPassage(paragraphs, words) {
  const counts = {};
  words.forEach((w) => { counts[w.id] = 0; });
  const matchers = [...words].sort((a, b) => b.word.length - a.word.length).map((w) => ({
    wordObj: w, regex: buildWordMatchRegex(w.word, resolveWordLang(w.word, w.fileLang), true)
  }));
  const highlightedParagraphs = paragraphs.map((para) => {
    const spans = [];
    for (const { wordObj, regex } of matchers) {
      regex.lastIndex = 0;
      let m;
      while ((m = regex.exec(para)) !== null) {
        const s = m.index, e = s + m[0].length;
        if (!spans.some((x) => !(e <= x.start || s >= x.end))) {
          spans.push({ start: s, end: e, text: m[0], wordId: wordObj.id });
          counts[wordObj.id]++;
        }
        if (!m[0].length) regex.lastIndex++;
      }
    }
    spans.sort((a, b) => a.start - b.start);
    let out = "", cur = 0;
    for (const sp of spans) {
      out += escapeHtml(para.slice(cur, sp.start));
      out += `<button type="button" class="reading-highlight ${state.selectedReadingWordId === sp.wordId ? "active" : ""}" data-reading-word-id="${escapeHtml(sp.wordId)}">${escapeHtml(sp.text)}</button>`;
      cur = sp.end;
    }
    return out + escapeHtml(para.slice(cur));
  });
  return { highlightedParagraphs, counts };
}

function renderStep5(words) {
  const passage = state.dailySession.readingPassage;
  const dominantLang = getDominantActiveLanguage(words);
  const effLang = state.readingLangOverride !== "auto" ? state.readingLangOverride : dominantLang;
  const activePreset = getReadingPreset(state.readingStyle, effLang);
  const analysis = passage?.paragraphs?.length ? analyzeAndHighlightPassage(passage.paragraphs, words) : null;
  const covered = analysis ? words.filter((w) => analysis.counts[w.id] > 0).length : 0;
  progressBarFill.style.width = `${words.length ? Math.round((covered / words.length) * 100) : 0}%`;
  progressText.textContent = `${covered} / ${words.length} words in passage`;

  const selectedWord = state.selectedReadingWordId ? words.find((w) => w.id === state.selectedReadingWordId) : null;
  const lookupHtml = selectedWord ? `
    <div class="reading-lookup-bar">
      <div class="lookup-top">
        <div class="lookup-word-group">
          <span class="lookup-word">${escapeHtml(selectedWord.word)}</span>
          <button id="lookupSpeakBtn" class="speak-btn" style="width:30px;height:30px;font-size:0.9rem;" type="button">🔊</button>
          <button id="lookupSaveHlBtn" class="btn btn-secondary btn-sm" type="button">${isWordCrossPageHighlighted(selectedWord.word) ? "★ Saved" : "☆ Save to Highlights"}</button>
        </div>
        <button id="closeLookupBtn" class="btn btn-ghost btn-sm" type="button">✕</button>
      </div>
      <p class="lookup-meaning">${escapeHtml(selectedWord.definition)}</p>
      ${selectedWord.turkish ? `<p class="lookup-translation">${escapeHtml(selectedWord.turkish)}</p>` : ""}
    </div>` : "";

  studyStageEl.innerHTML = `
    <div class="reading-controls-card">
      <div class="reading-controls-grid">
        <div class="control-group">
          <label>Level &amp; Style</label>
          <select id="readingStyleSelect" class="select-input">
            ${Object.values(READING_PRESETS).map((p) => `<option value="${p.id}" ${activePreset.id === p.id ? "selected" : ""}>${escapeHtml(p.label)}</option>`).join("")}
          </select>
        </div>
        <div class="control-group">
          <label>Topic (Optional)</label>
          <input id="readingTopicInput" class="text-input" placeholder="e.g. psychology, travel, science..." value="${escapeHtml(state.readingTopic)}" />
        </div>
        <div class="control-group">
          <label>Language</label>
          <select id="readingLangSelect" class="select-input">
            <option value="auto" ${state.readingLangOverride === "auto" ? "selected" : ""}>Auto (${escapeHtml(getLangName(dominantLang))})</option>
            ${Object.entries(LANGUAGES).filter(([c]) => c !== "auto").map(([c, i]) => `<option value="${c}" ${state.readingLangOverride === c ? "selected" : ""}>${escapeHtml(i.name)}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="reading-actions-row">
        <span class="small-note muted-text" style="margin:0;">Weaves all <strong>${words.length}</strong> daily words into context.</span>
        <div style="display:flex;gap:8px;">
          ${passage ? `<button id="toggleHighlightsBtn" class="btn btn-ghost btn-sm" type="button">${state.hideReadingHighlights ? "Show Highlights" : "Hide Highlights"}</button>` : ""}
          <button id="generateReadingBtn" class="btn btn-primary" type="button" ${state.isGeneratingReading ? "disabled" : ""}>${state.isGeneratingReading ? "Generating..." : passage ? "Regenerate Passage" : "✨ Generate Passage"}</button>
        </div>
      </div>
      ${state.readingError ? `<div class="write-feedback feedback-wrong" style="margin-top:0;">${escapeHtml(state.readingError)}</div>` : ""}
    </div>
    ${lookupHtml}
    ${passage && analysis ? `
      <article class="reading-article-card">
        <div class="reading-article-header">
          <div class="reading-badges">
            <span class="queue-pill new">${escapeHtml(passage.styleLabel || "Reading")}</span>
            <span class="lang-pill">${escapeHtml(passage.languageName || "English")}</span>
            <span class="schedule-pill">${passage.wordCount} words</span>
          </div>
          <h2 class="reading-title">${escapeHtml(passage.title)}</h2>
        </div>
        <div class="reading-body ${state.hideReadingHighlights ? "highlights-hidden" : ""}">
          ${analysis.highlightedParagraphs.map((p) => `<p>${p}</p>`).join("")}
        </div>
      </article>
      <article class="study-card">
        <div class="sat-header-row">
          <h3 style="margin:0;">Passage Comprehension Quiz</h3>
          <button id="generateQuizBtn" class="btn btn-secondary btn-sm" type="button" ${state.isGeneratingQuiz ? "disabled" : ""}>${state.isGeneratingQuiz ? "Generating..." : "✨ Generate Quiz"}</button>
        </div>
        ${state.quizError ? `<div class="write-feedback feedback-wrong">${escapeHtml(state.quizError)}</div>` : ""}
        ${(passage.questions || []).map((q, qi) => {
          const chosen = passage.quizAnswers?.[qi];
          const answered = Number.isInteger(chosen);
          return `<div class="card-section" style="padding-top:12px;border-top:${qi ? "1px solid var(--border)" : "none"};">
            <p class="sat-prompt" style="color:var(--text);">${qi + 1}. ${escapeHtml(q.question)}</p>
            <div class="sat-options">${(q.options || []).map((o, oi) => `<button class="sat-option-btn ${answered ? (oi === q.correctIndex ? "correct" : oi === chosen ? "wrong" : "") : ""}" data-quiz-q="${qi}" data-quiz-opt="${oi}" ${answered ? "disabled" : ""} type="button">${escapeHtml(o)}</button>`).join("")}</div>
            ${answered && q.explanation ? `<div class="write-feedback ${chosen === q.correctIndex ? "feedback-correct" : "feedback-wrong"}">${escapeHtml(q.explanation)}</div>` : ""}
          </div>`;
        }).join("") || `<p class="muted-text small-note" style="margin:0;">Click Generate Quiz to test your comprehension of this passage.</p>`}
      </article>
    ` : `<div class="study-card empty-state"><h3>Contextual Reading</h3><p class="muted-text">Generate a custom AI article weaving all ${words.length} of today's words into natural context.</p></div>`}
    <div class="nav-controls">
      <button id="backToStep4Btn" class="btn btn-ghost" type="button">← Back to Questions</button>
      <button id="restartStep1Btn" class="btn btn-primary" type="button">Restart from Step 1</button>
    </div>
  `;

  document.getElementById("readingStyleSelect")?.addEventListener("change", (e) => { state.readingStyle = e.target.value; renderStudyStage(); });
  document.getElementById("readingTopicInput")?.addEventListener("input", (e) => { state.readingTopic = e.target.value; });
  document.getElementById("readingLangSelect")?.addEventListener("change", (e) => { state.readingLangOverride = e.target.value; renderStudyStage(); });
  document.getElementById("generateReadingBtn")?.addEventListener("click", generateReadingPassage);
  document.getElementById("toggleHighlightsBtn")?.addEventListener("click", () => { state.hideReadingHighlights = !state.hideReadingHighlights; renderStudyStage(); });
  document.getElementById("generateQuizBtn")?.addEventListener("click", generatePassageComprehensionQuiz);
  document.getElementById("closeLookupBtn")?.addEventListener("click", () => { state.selectedReadingWordId = null; renderStudyStage(); });
  document.getElementById("lookupSpeakBtn")?.addEventListener("click", (e) => selectedWord && speakWord(selectedWord.word, selectedWord.fileLang, e.currentTarget));
  document.getElementById("lookupSaveHlBtn")?.addEventListener("click", () => { if (selectedWord) { toggleHighlightWordWithDetails(selectedWord, selectedWord.fileLang); renderStudyStage(); } });
  studyStageEl.querySelectorAll(".reading-highlight").forEach((b) => b.addEventListener("click", () => { state.selectedReadingWordId = b.dataset.readingWordId; renderStudyStage(); }));
  studyStageEl.querySelectorAll("[data-quiz-q]").forEach((b) => b.addEventListener("click", () => {
    if (!passage.quizAnswers) passage.quizAnswers = {};
    passage.quizAnswers[Number(b.dataset.quizQ)] = Number(b.dataset.quizOpt);
    saveState();
    renderStudyStage();
  }));
  document.getElementById("backToStep4Btn")?.addEventListener("click", () => switchStep(4));
  document.getElementById("restartStep1Btn")?.addEventListener("click", () => switchStep(1));
}

function buildSatOptions(target, pool, today) {
  const targetLower = target.word.normalize("NFC").toLowerCase();
  const distractors = [];
  const seen = new Set([targetLower]);
  const add = (w) => {
    const s = String(w || "").trim();
    if (!s || distractors.length >= 3) return;
    const k = s.normalize("NFC").toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    distractors.push(s.toLowerCase());
  };
  for (const d of (target.satDistractors || [])) add(d);
  for (const x of shuffleArray(today)) add(x.word);
  for (const x of shuffleArray(pool)) add(x.word);
  for (const f of shuffleArray(FALLBACK_DISTRACTORS)) add(f);
  return shuffleArray([target.word.toLowerCase(), ...distractors.slice(0, 3)]);
}

function renderNavBar(total, endLabel) {
  return `
    <div class="nav-controls">
      <button id="prevBtn" class="btn btn-ghost" type="button" ${state.currentIndex === 0 ? "disabled" : ""}>← Previous</button>
      <div class="nav-right">
        <button id="nextBtn" class="btn btn-primary" type="button">${state.currentIndex === total - 1 ? endLabel : "Next Word →"}</button>
      </div>
    </div>
  `;
}

function bindNavButtons() {
  document.getElementById("prevBtn")?.addEventListener("click", prevCard);
  document.getElementById("nextBtn")?.addEventListener("click", nextCard);
}// ---------- String & Matching Utilities ----------
function buildWordMatchRegex(word, langCode = "en", globalFlag = false) {
  const escaped = escapeRegex(String(word || "").trim());
  const flags = globalFlag ? "giu" : "iu";
  if (["ko", "ja", "zh"].includes(langCode)) return new RegExp(`(${escaped})`, flags);
  if (Array.from(word.trim()).length >= 4 && !word.includes(" ")) {
    return new RegExp(`(?<![\\p{L}\\p{M}])(${escaped}[\\p{L}\\p{M}]{0,4})(?![\\p{L}\\p{M}])`, flags);
  }
  return new RegExp(`(?<![\\p{L}\\p{M}])(${escaped})(?![\\p{L}\\p{M}])`, flags);
}

function highlightTargetWord(sentence, word, langCode = "en") {
  const safe = escapeHtml(sentence);
  const rx = buildWordMatchRegex(word, langCode, true);
  return safe.replace(rx, `<span class="highlight-word">$1</span>`);
}

function normalizeAccentChar(str) {
  return String(str || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function levenshteinDistance(a, b) {
  const s = normalizeAccentChar(a).trim();
  const t = normalizeAccentChar(b).trim();
  if (s === t) return 0;
  const m = s.length, n = t.length;
  if (!m) return n;
  if (!n) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function isFuzzyWordMatch(input, expected) {
  const cleanIn = normalizeAccentChar(input).trim();
  const cleanEx = normalizeAccentChar(expected).trim();
  if (!cleanIn || !cleanEx) return false;
  if (cleanIn === cleanEx) return true;
  const maxTypos = cleanEx.length >= 7 ? 2 : cleanEx.length >= 4 ? 1 : 0;
  return levenshteinDistance(cleanIn, cleanEx) <= maxTypos;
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
  return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function escapeRegex(str) { return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

// ============================================================================
// PART 2: MORPHEME LAB (+ ASK A QUESTION AI), 5 VOCAB GAMES, EVENTS & INIT
// ============================================================================

const CURATED_MORPHEME_FAMILIES = [
  {
    root: "tenu",
    origin: "Latin",
    coreMeaning: "thin, weak, stretched",
    words: [
      { word: "attenuate", definition: "To make thin, weak, or less intense.", isFromDeck: true, split: "at · tenu · ate", literal: "to make thin or weak", morphemes: [{ part: "at-", type: "prefix", meaning: "to, toward" }, { part: "tenu", type: "root", meaning: "thin, weak" }, { part: "-ate", type: "suffix", meaning: "make, cause" }] },
      { word: "tenuous", definition: "Very weak, slight, or flimsy in connection.", isFromDeck: false, split: "tenu · ous", literal: "full of thinness", morphemes: [{ part: "tenu", type: "root", meaning: "thin, weak" }, { part: "-ous", type: "suffix", meaning: "full of" }] },
      { word: "extenuate", definition: "To make a fault or offense seem less serious.", isFromDeck: false, split: "ex · tenu · ate", literal: "to thin out blame", morphemes: [{ part: "ex-", type: "prefix", meaning: "out of" }, { part: "tenu", type: "root", meaning: "thin, weak" }, { part: "-ate", type: "suffix", meaning: "make, cause" }] }
    ]
  },
  {
    root: "bene",
    origin: "Latin",
    coreMeaning: "good, well",
    words: [
      { word: "benevolent", definition: "Well-meaning, kindly, and charitable.", isFromDeck: true, split: "bene · vol · ent", literal: "wishing well toward others", morphemes: [{ part: "bene-", type: "prefix", meaning: "good, well" }, { part: "vol", type: "root", meaning: "wish, will" }, { part: "-ent", type: "suffix", meaning: "inclined to" }] },
      { word: "benefactor", definition: "A person who gives money or help to a cause.", isFromDeck: false, split: "bene · fact · or", literal: "one who does good", morphemes: [{ part: "bene-", type: "prefix", meaning: "good, well" }, { part: "fact", type: "root", meaning: "do, make" }, { part: "-or", type: "suffix", meaning: "one who" }] },
      { word: "benign", definition: "Gentle, kindly, or harmless.", isFromDeck: false, split: "bene · gn", literal: "well-born, kindly", morphemes: [{ part: "bene-", type: "prefix", meaning: "good, well" }, { part: "gn", type: "root", meaning: "born, nature" }] }
    ]
  },
  {
    root: "voc",
    origin: "Latin",
    coreMeaning: "voice, call",
    words: [
      { word: "unequivocal", definition: "Leaving no doubt; crystal clear and unambiguous.", isFromDeck: true, split: "un · equi · voc · al", literal: "not speaking with two equal voices", morphemes: [{ part: "un-", type: "prefix", meaning: "not" }, { part: "equi-", type: "prefix", meaning: "equal" }, { part: "voc", type: "root", meaning: "voice, call" }, { part: "-al", type: "suffix", meaning: "pertaining to" }] },
      { word: "advocate", definition: "To publicly recommend or speak in support of.", isFromDeck: false, split: "ad · voc · ate", literal: "to call toward / speak for", morphemes: [{ part: "ad-", type: "prefix", meaning: "to, toward" }, { part: "voc", type: "root", meaning: "voice, call" }, { part: "-ate", type: "suffix", meaning: "make, act" }] },
      { word: "evocative", definition: "Bringing strong images, memories, or feelings to mind.", isFromDeck: false, split: "e · voc · ative", literal: "calling feelings out", morphemes: [{ part: "e-", type: "prefix", meaning: "out of" }, { part: "voc", type: "root", meaning: "voice, call" }, { part: "-ative", type: "suffix", meaning: "tending to" }] }
    ]
  },
  {
    root: "chrono",
    origin: "Greek",
    coreMeaning: "time",
    words: [
      { word: "chronology", definition: "The arrangement of events or dates in order of occurrence.", isFromDeck: true, split: "chrono · logy", literal: "account or study of time", morphemes: [{ part: "chrono", type: "root", meaning: "time" }, { part: "-logy", type: "suffix", meaning: "study, account" }] },
      { word: "synchronize", definition: "To cause to occur or operate at the exact same time.", isFromDeck: false, split: "syn · chron · ize", literal: "to make same-time", morphemes: [{ part: "syn-", type: "prefix", meaning: "together, same" }, { part: "chron", type: "root", meaning: "time" }, { part: "-ize", type: "suffix", meaning: "make, cause" }] },
      { word: "anachronism", definition: "Something placed in the wrong historical period.", isFromDeck: false, split: "ana · chron · ism", literal: "against or out of time", morphemes: [{ part: "ana-", type: "prefix", meaning: "back, against" }, { part: "chron", type: "root", meaning: "time" }, { part: "-ism", type: "suffix", meaning: "state, condition" }] }
    ]
  },
  {
    root: "mit / miss",
    origin: "Latin",
    coreMeaning: "send, let go",
    words: [
      { word: "submit", definition: "To yield to authority or present for consideration.", isFromDeck: false, split: "sub · mit", literal: "to send or place under", morphemes: [{ part: "sub-", type: "prefix", meaning: "under, below" }, { part: "mit", type: "root", meaning: "send" }] },
      { word: "transmit", definition: "To send or pass from one place or person to another.", isFromDeck: false, split: "trans · mit", literal: "to send across", morphemes: [{ part: "trans-", type: "prefix", meaning: "across" }, { part: "mit", type: "root", meaning: "send" }] },
      { word: "intermittent", definition: "Occurring at irregular intervals; stopping and starting.", isFromDeck: false, split: "inter · mit · ent", literal: "sending pauses between", morphemes: [{ part: "inter-", type: "prefix", meaning: "between" }, { part: "mit", type: "root", meaning: "send" }, { part: "-ent", type: "suffix", meaning: "tending to" }] }
    ]
  },
  {
    root: "port",
    origin: "Latin",
    coreMeaning: "carry, bear",
    words: [
      { word: "transport", definition: "To carry people or goods from one place to another.", isFromDeck: false, split: "trans · port", literal: "to carry across", morphemes: [{ part: "trans-", type: "prefix", meaning: "across" }, { part: "port", type: "root", meaning: "carry" }] },
      { word: "portable", definition: "Easy to carry or move around.", isFromDeck: false, split: "port · able", literal: "capable of being carried", morphemes: [{ part: "port", type: "root", meaning: "carry" }, { part: "-able", type: "suffix", meaning: "capable of" }] },
      { word: "deportment", definition: "The way a person conducts or carries themselves.", isFromDeck: false, split: "de · port · ment", literal: "how one carries oneself", morphemes: [{ part: "de-", type: "prefix", meaning: "completely, down" }, { part: "port", type: "root", meaning: "carry" }, { part: "-ment", type: "suffix", meaning: "state, action" }] }
    ]
  }
];

const MORPHEME_STARTER_WORDS = ["submit", "unequivocal", "benevolent", "chronology", "attenuate", "transport"];
const MORPHEME_QA_SUGGESTIONS = [
  "How can I remember this word easily?",
  "Give 2 natural everyday example sentences",
  "What words are commonly confused with it?",
  "Tell me more about the root's history"
];

function getSelectedMorphemeDeck() {
  if (!state.files.length) return null;
  let deck = state.files.find((f) => f.id === state.morphemeSelectedDeckId);
  if (!deck) {
    deck = state.files.find((f) => f.checked) || state.files[0];
    if (deck) state.morphemeSelectedDeckId = deck.id;
  }
  return deck || null;
}

function getActiveMorphemeFamilies() {
  const deck = getSelectedMorphemeDeck();
  if (deck && state.morphemeDeckCaches[deck.id]?.families?.length) {
    return {
      families: state.morphemeDeckCaches[deck.id].families,
      isScanned: true,
      deck
    };
  }
  const deckWordSet = new Set((deck?.words || []).map((w) => String(w.word || "").toLowerCase()));
  const fallback = CURATED_MORPHEME_FAMILIES.map((fam) => ({
    ...fam,
    words: fam.words.map((w) => ({
      ...w,
      isFromDeck: deckWordSet.size ? deckWordSet.has(w.word.toLowerCase()) : w.isFromDeck
    }))
  }));
  return { families: fallback, isScanned: false, deck };
}

async function scanDeckRootsWithAi() {
  const deck = getSelectedMorphemeDeck();
  if (!deck || !deck.words?.length) {
    state.rootScanError = "Select a deck with vocabulary words first.";
    renderMorphemeLabView();
    return;
  }
  state.isScanningRoots = true;
  state.rootScanError = "";
  renderMorphemeLabView();

  const langCode = deck.lang && deck.lang !== "auto" ? deck.lang : getDominantActiveLanguage(deck.words);
  const langName = getLangName(langCode);
  const targetLangName = getLangName(state.settings.targetLang || "tr");
  const sampleWords = deck.words.slice(0, 50).map((w) => `${w.word} (${w.definition || ""})`).join("\n");

  const prompt = `You are a linguistics & etymology coach for ${langName} vocabulary learners (whose native/target translation language is ${targetLangName}).
Analyze the deck words below and group them into 6 to 10 high-value ROOT FAMILIES.
Adapt to ${langName}:
- For Latin/Greek/Romance/English words: highlight true roots (plus prefixes/suffixes).
- For Turkish or agglutinative languages: highlight stems/roots + derivational suffixes.
- For Korean: highlight Hanja roots (e.g. 학 學 = study/learn) and related compound words.
For each root family, include matching words from the user's deck (isFromDeck: true) PLUS 1–2 useful "cousin" words sharing the exact same root (isFromDeck: false) so the learner can decode unfamiliar words.
Return ONLY valid JSON:
{
  "families": [
    {
      "root": "tenu",
      "origin": "Latin",
      "coreMeaning": "thin, weak",
      "words": [
        {
          "word": "attenuate",
          "definition": "To make thin, weak, or less intense",
          "translation": "optional ${targetLangName} gloss",
          "isFromDeck": true,
          "split": "at · tenu · ate",
          "literal": "to make thin or weak",
          "morphemes": [
            {"part":"at-","type":"prefix","meaning":"to, toward"},
            {"part":"tenu","type":"root","meaning":"thin, weak"},
            {"part":"-ate","type":"suffix","meaning":"make, cause"}
          ]
        }
      ]
    }
  ]
}
DECK WORDS:
${sampleWords}`;

  try {
    const { text } = await callGeminiApi(prompt, { maxOutputTokens: 3600, jsonMode: true });
    const parsed = extractJsonObject(text);
    const families = Array.isArray(parsed?.families) ? parsed.families.filter((f) => f?.root && Array.isArray(f.words) && f.words.length) : [];
    if (!families.length) throw new Error("AI did not return root families. Try again.");

    const cacheObj = {
      deckId: deck.id,
      deckName: deck.name,
      languageCode: langCode,
      wordCountSnapshot: deck.words.length,
      families
    };
    state.morphemeDeckCaches[deck.id] = cacheObj;
    saveState();
    syncMorphemeCacheToCloud(deck.id, cacheObj);
  } catch (err) {
    state.rootScanError = err.message || "Could not scan roots.";
  } finally {
    state.isScanningRoots = false;
    renderMorphemeLabView();
  }
}

async function analyzeMorphemeWord(wordOverride = null) {
  const queryWord = cleanSelectedTerm(wordOverride !== null ? wordOverride : state.morphemeQuery);
  if (!queryWord) return;
  state.morphemeTab = "breakdown";
  state.morphemeQuery = queryWord;
  state.morphemeError = "";
  state.morphemeQaTurns = [];
  state.morphemeQaInput = "";
  state.morphemeQaError = "";
  state.isAnalyzingMorphemes = true;
  if (!state.morphemeHistory.some((w) => w.toLowerCase() === queryWord.toLowerCase())) {
    state.morphemeHistory = [queryWord, ...state.morphemeHistory].slice(0, 12);
  }
  renderMorphemeLabView();

  const existing = findExistingWordDetails(queryWord, "en");
  const curatedMatch = CURATED_MORPHEME_FAMILIES.flatMap((f) => f.words).find(
    (w) => w.word.toLowerCase() === queryWord.toLowerCase()
  );

  const hasAi = Boolean(AI_PROXY_URL || (state.settings.geminiApiKey || "").trim());
  if (!hasAi) {
    if (existing?.morphemes?.length || curatedMatch) {
      const src = curatedMatch || existing;
      state.morphemeResult = {
        word: src.word,
        pos: existing?.pos || "",
        ipa: existing?.ipa || "",
        definition: src.definition || existing?.definition || "",
        translation: existing?.turkish || "",
        split: src.split || src.morphemes.map((m) => m.part).join(" · "),
        literalMeaning: src.literal || "",
        originStory: "Add your Gemini API key in ☰ AI Setup for deep AI etymology stories and interactive Q&A.",
        parts: (src.morphemes || []).map((m) => ({
          part: m.part,
          type: m.type || "root",
          meaning: m.meaning || "",
          originLanguage: "",
          originForm: ""
        })),
        relatedWords: CURATED_MORPHEME_FAMILIES
          .filter((f) => f.words.some((x) => x.word.toLowerCase() === queryWord.toLowerCase()))
          .flatMap((f) => f.words.map((x) => x.word))
          .filter((w) => w.toLowerCase() !== queryWord.toLowerCase())
      };
    } else {
      state.morphemeError = "Add a Gemini API key in ☰ AI Setup to break down any word in any language.";
    }
    state.isAnalyzingMorphemes = false;
    renderMorphemeLabView();
    return;
  }

  const wordLang = resolveWordLang(queryWord, getSelectedMorphemeDeck()?.lang || "en");
  const wordLangName = getLangName(wordLang);
  const targetLangName = getLangName(state.settings.targetLang || "tr");

  const prompt = `Provide an accurate, learner-friendly morpheme & etymology breakdown of the ${wordLangName} word "${queryWord}" (also provide a short ${targetLangName} translation).
Adapt to the word's language (Latin/Greek prefix+root+suffix for Romance/English, stem+derivational suffixes for Turkish, Hanja roots for Korean, etc.).
Return ONLY valid JSON:
{
  "word": "${queryWord}",
  "pos": "adj/v/n",
  "ipa": "/.../",
  "definition": "clear concise definition",
  "translation": "short ${targetLangName} translation",
  "split": "part1 · part2 · part3",
  "literalMeaning": "literal combined meaning of the parts",
  "originStory": "2-3 engaging sentences explaining how the parts evolved into the modern meaning",
  "parts": [
    {"part":"un-","type":"prefix","meaning":"not","originLanguage":"Old English","originForm":"un-"},
    {"part":"voc","type":"root","meaning":"voice, call","originLanguage":"Latin","originForm":"vox / vocare"}
  ],
  "relatedWords": ["word1", "word2", "word3", "word4"]
}`;

  try {
    const { text } = await callGeminiApi(prompt, { maxOutputTokens: 1600, jsonMode: true });
    const obj = extractJsonObject(text);
    if (!obj || !obj.word) throw new Error("Could not parse breakdown response.");
    state.morphemeResult = {
      word: obj.word || queryWord,
      pos: obj.pos || existing?.pos || "",
      ipa: obj.ipa || existing?.ipa || "",
      definition: obj.definition || existing?.definition || "",
      translation: obj.translation || existing?.turkish || "",
      split: obj.split || "",
      literalMeaning: obj.literalMeaning || "",
      originStory: obj.originStory || "",
      parts: Array.isArray(obj.parts) ? obj.parts : [],
      relatedWords: Array.isArray(obj.relatedWords) ? obj.relatedWords.slice(0, 6) : []
    };
  } catch (err) {
    state.morphemeError = err.message || "Could not analyze word.";
  } finally {
    state.isAnalyzingMorphemes = false;
    renderMorphemeLabView();
  }
}

async function askMorphemeQuestion(questionOverride = null) {
  const result = state.morphemeResult;
  if (!result) return;
  const q = String(questionOverride !== null ? questionOverride : state.morphemeQaInput).trim();
  if (!q || state.isAskingMorphemeQa) return;

  state.morphemeQaInput = "";
  state.morphemeQaError = "";
  state.isAskingMorphemeQa = true;
  state.morphemeQaTurns.push({ question: q, answer: "..." });
  renderMorphemeLabView();

  const partsSummary = (result.parts || []).map((p) => `${p.part} (${p.type}: ${p.meaning})`).join(" + ");
  const recentHistory = state.morphemeQaTurns
    .slice(0, -1)
    .slice(-4)
    .map((t) => `Learner: ${t.question}\nTutor: ${t.answer}`)
    .join("\n");

  const prompt = `You are VocabLab!'s friendly linguistics & vocabulary tutor.
The learner is currently inspecting the word "${result.word}" (${result.pos || "word"}):
- Definition: ${result.definition}
- Morphemes: ${partsSummary || result.split}
- Literal meaning: ${result.literalMeaning}
- Origin story: ${result.originStory}
${recentHistory ? `\nPrevious Q&A:\n${recentHistory}\n` : ""}
Answer the learner's question clearly, accurately, and concisely (3–6 sentences max, plain text with clean line breaks, no markdown headers).
Learner's question: ${q}`;

  try {
    const { text } = await callGeminiApi(prompt, { maxOutputTokens: 600, jsonMode: false });
    state.morphemeQaTurns[state.morphemeQaTurns.length - 1].answer = text.trim();
  } catch (err) {
    state.morphemeQaTurns.pop();
    state.morphemeQaError = err.message || "Could not answer question right now.";
  } finally {
    state.isAskingMorphemeQa = false;
    renderMorphemeLabView();
  }
}

function renderMorphemeLabView() {
  if (!morphemeLabViewEl) return;
  const { families, isScanned, deck } = getActiveMorphemeFamilies();
  const savedRootSet = new Set((state.savedRoots || []).map((r) => String(r).toLowerCase()));

  const tabsHtml = `
    <div class="subview-header">
      <div>
        <h2 style="margin:0;">🧬 Morpheme Lab</h2>
        <p class="muted-text small-note" style="margin:4px 0 0;">Decode unfamiliar words by learning root families, prefixes, suffixes, and asking AI follow-up questions.</p>
      </div>
      <div class="btn-row">
        <button id="playMorphemeMatchFromLabBtn" class="btn btn-primary btn-sm" type="button">🧩 Play Morpheme Match</button>
        <button id="backFromMorphemeBtn" class="btn btn-ghost btn-sm" type="button">← Back to Study</button>
      </div>
    </div>
    <div class="segmented-tabs">
      <button class="segmented-tab-btn ${state.morphemeTab === "roots" ? "active" : ""}" data-mtab="roots" type="button">🌱 Root Explorer</button>
      <button class="segmented-tab-btn ${state.morphemeTab === "breakdown" ? "active" : ""}" data-mtab="breakdown" type="button">🔬 Word Breakdown & Ask AI</button>
    </div>
  `;

  if (state.morphemeTab === "roots") {
    const q = (state.morphemeRootSearch || "").trim().toLowerCase();
    const filtered = families.filter((f) => {
      if (!q) return true;
      return (
        String(f.root || "").toLowerCase().includes(q) ||
        String(f.coreMeaning || "").toLowerCase().includes(q) ||
        (f.words || []).some((w) => String(w.word || "").toLowerCase().includes(q) || String(w.definition || "").toLowerCase().includes(q))
      );
    });

    morphemeLabViewEl.innerHTML = `
      ${tabsHtml}
      <div class="game-deck-bar">
        <label style="font-size:0.84rem;font-weight:700;">Deck:</label>
        <select id="morphemeDeckSelect" class="select-input" style="max-width:260px;">
          ${state.files.length
            ? state.files.map((f) => `<option value="${escapeHtml(f.id)}" ${deck?.id === f.id ? "selected" : ""}>${escapeHtml(f.name)} (${f.words.length})</option>`).join("")
            : `<option value="">Starter Root Library</option>`}
        </select>
        <button id="scanDeckRootsBtn" class="btn btn-primary btn-sm" type="button" ${state.isScanningRoots || !deck ? "disabled" : ""}>
          ${state.isScanningRoots ? "Scanning Deck..." : isScanned ? "↻ Rescan Deck Roots" : "✨ Scan Deck Roots"}
        </button>
        <input id="morphemeRootSearchInput" type="text" class="text-input" style="max-width:220px;" placeholder="Filter roots or words..." value="${escapeHtml(state.morphemeRootSearch)}" />
      </div>
      ${state.rootScanError ? `<div class="write-feedback feedback-wrong" style="margin-bottom:12px;">${escapeHtml(state.rootScanError)}</div>` : ""}
      ${!isScanned && deck ? `<p class="muted-text small-note" style="margin:0 0 12px;">Showing curated starter roots. Tap <strong>✨ Scan Deck Roots</strong> to group <strong>${escapeHtml(deck.name)}</strong> into its real root families (cached locally & synced to cloud).</p>` : ""}
      ${filtered.length ? filtered.map((fam) => {
        const isRootSaved = savedRootSet.has(String(fam.root || "").toLowerCase());
        return `
          <article class="root-family-card">
            <div class="root-family-header">
              <div>
                <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                  <span class="root-title-badge">${escapeHtml(fam.root)}</span>
                  <span class="badge">${escapeHtml(fam.origin || "Root")}</span>
                  <strong style="font-size:1rem;">“${escapeHtml(fam.coreMeaning || "")}”</strong>
                </div>
              </div>
              <button class="btn btn-ghost btn-sm" data-save-root="${escapeHtml(fam.root)}" type="button">${isRootSaved ? "★ Saved Root" : "☆ Save Root"}</button>
            </div>
            <div class="family-word-list">
              ${(fam.words || []).map((w) => {
                const isHl = isWordCrossPageHighlighted(w.word);
                return `
                  <div class="family-word-card">
                    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:6px;">
                      <div>
                        <button class="word-jump-btn" data-analyze-word="${escapeHtml(w.word)}" type="button" style="background:none;border:none;padding:0;font-family:var(--font-serif);font-size:1.2rem;font-weight:700;color:var(--text);cursor:pointer;text-align:left;">${escapeHtml(w.word)}</button>
                        <span class="word-origin-tag ${w.isFromDeck ? "" : "cousin"}" style="margin-left:6px;">${w.isFromDeck ? "From Deck" : "Cousin Word"}</span>
                      </div>
                      <button class="corner-bookmark-btn ${isHl ? "saved" : ""}" data-bm-root-word="${escapeHtml(w.word)}" data-bm-root-def="${escapeHtml(w.definition || "")}" title="Save to Highlights" type="button">${isHl ? "★" : "☆"}</button>
                    </div>
                    <p style="margin:0 0 8px;font-size:0.88rem;color:var(--text-secondary);">${escapeHtml(w.definition || "")}</p>
                    ${Array.isArray(w.morphemes) && w.morphemes.length ? `
                      <div class="morpheme-pills-row">
                        ${w.morphemes.map((m) => `<span class="morpheme-pill ${escapeHtml((m.type || "root").toLowerCase())}" style="padding:3px 8px;"><span class="morpheme-pill-part" style="font-size:0.8rem;">${escapeHtml(m.part)}</span><span class="morpheme-pill-meaning">${escapeHtml(m.meaning || "")}</span></span>`).join("")}
                      </div>
                    ` : ""}
                  </div>
                `;
              }).join("")}
            </div>
          </article>
        `;
      }).join("") : `<div class="study-card empty-state"><h3>No matching roots</h3><p class="muted-text">Try clearing the filter or scanning another deck.</p></div>`}
    `;

    document.getElementById("morphemeDeckSelect")?.addEventListener("change", (e) => {
      state.morphemeSelectedDeckId = e.target.value;
      state.rootScanError = "";
      renderMorphemeLabView();
    });
    document.getElementById("scanDeckRootsBtn")?.addEventListener("click", scanDeckRootsWithAi);
    document.getElementById("morphemeRootSearchInput")?.addEventListener("input", (e) => {
      state.morphemeRootSearch = e.target.value;
      renderMorphemeLabView();
      const inp = document.getElementById("morphemeRootSearchInput");
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });
    morphemeLabViewEl.querySelectorAll("[data-save-root]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const r = btn.dataset.saveRoot;
        const low = r.toLowerCase();
        if (state.savedRoots.some((x) => x.toLowerCase() === low)) {
          state.savedRoots = state.savedRoots.filter((x) => x.toLowerCase() !== low);
        } else {
          state.savedRoots.push(r);
        }
        saveState();
        renderMorphemeLabView();
      });
    });
    morphemeLabViewEl.querySelectorAll("[data-analyze-word]").forEach((btn) => {
      btn.addEventListener("click", () => analyzeMorphemeWord(btn.dataset.analyzeWord));
    });
    morphemeLabViewEl.querySelectorAll("[data-bm-root-word]").forEach((btn) => {
      btn.addEventListener("click", () => {
        toggleHighlightWordWithDetails({ word: btn.dataset.bmRootWord, definition: btn.dataset.bmRootDef }, deck?.lang || "en");
        renderMorphemeLabView();
      });
    });
  } else {
    const r = state.morphemeResult;
    const isHl = r ? isWordCrossPageHighlighted(r.word) : false;

    morphemeLabViewEl.innerHTML = `
      ${tabsHtml}
      <div class="study-card">
        <div class="morpheme-search-row">
          <input id="morphemeWordInput" type="text" class="text-input" placeholder="Enter any word (e.g., unequivocal, benevolent, chronology...)" value="${escapeHtml(state.morphemeQuery)}" />
          <button id="analyzeMorphemeBtn" class="btn btn-primary" type="button" ${state.isAnalyzingMorphemes ? "disabled" : ""}>${state.isAnalyzingMorphemes ? "Analyzing..." : "Break Down"}</button>
        </div>
        <div class="qa-chips-row">
          ${MORPHEME_STARTER_WORDS.map((w) => `<button class="qa-chip" data-starter-word="${escapeHtml(w)}" type="button">${escapeHtml(w)}</button>`).join("")}
        </div>
        ${state.morphemeHistory.length ? `<div class="muted-text small-note" style="margin-top:4px;">Recent: ${state.morphemeHistory.slice(0, 6).map((w) => `<button class="btn-link" data-starter-word="${escapeHtml(w)}" type="button" style="background:none;border:none;color:var(--primary-text);font-weight:700;cursor:pointer;padding:0 5px;">${escapeHtml(w)}</button>`).join("·")}</div>` : ""}
        ${state.morphemeError ? `<div class="write-feedback feedback-wrong">${escapeHtml(state.morphemeError)}</div>` : ""}
      </div>

      ${r ? `
        <article class="study-card" style="margin-top:16px;">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
            <div>
              <div class="word-title-row">
                <h2 class="word-title" style="font-size:2.1rem;">${escapeHtml(r.word)}</h2>
                <button id="morphemeSpeakBtn" class="speak-btn" type="button" aria-label="Pronounce word">🔊</button>
                ${r.pos ? `<span class="pos-pill">${escapeHtml(r.pos)}</span>` : ""}
              </div>
              ${r.ipa ? `<div class="ipa-text">${escapeHtml(r.ipa)}</div>` : ""}
              ${r.split ? `<div style="font-family:var(--font-mono);font-size:0.9rem;color:var(--primary-text);font-weight:700;margin-top:4px;">${escapeHtml(r.split)}</div>` : ""}
            </div>
            <button id="morphemeSaveHlBtn" class="btn ${isHl ? "btn-primary" : "btn-secondary"} btn-sm" type="button">${isHl ? "★ Saved in Highlights" : "☆ Save to Highlights"}</button>
          </div>

          <div class="card-section" style="margin-top:14px;">
            <p class="definition-text" style="margin-bottom:6px;">${escapeHtml(r.definition)}</p>
            ${r.translation ? `<div class="turkish-box" style="margin-top:6px;">${escapeHtml(r.translation)}</div>` : ""}
          </div>

          ${Array.isArray(r.parts) && r.parts.length ? `
            <div class="card-section">
              <div class="section-label">Visual Morpheme Chain</div>
              <div class="inline-morpheme-box">
                <div class="morpheme-pills-row">
                  ${r.parts.map((p, idx) => `
                    <div class="morpheme-pill ${escapeHtml((p.type || "root").toLowerCase())}">
                      <span class="morpheme-pill-part">${escapeHtml(p.part)}</span>
                      <span class="morpheme-pill-type">${escapeHtml(p.type || "root")}</span>
                      <span class="morpheme-pill-meaning">${escapeHtml(p.meaning || "")}</span>
                    </div>
                    ${idx < r.parts.length - 1 ? `<span class="morpheme-plus">+</span>` : ""}
                  `).join("")}
                </div>
                ${r.literalMeaning ? `<div class="morpheme-literal-note">Literally: ${escapeHtml(r.literalMeaning)}</div>` : ""}
              </div>
            </div>
            <div class="card-section">
              <div class="section-label">Part-by-Part Origin</div>
              ${r.parts.map((p) => `
                <div class="morpheme-detail-row">
                  <span class="morpheme-pill ${escapeHtml((p.type || "root").toLowerCase())}" style="padding:4px 10px;"><span class="morpheme-pill-part">${escapeHtml(p.part)}</span></span>
                  <div>
                    <div style="font-weight:700;font-size:0.92rem;">${escapeHtml(p.meaning || "")}</div>
                    ${(p.originLanguage || p.originForm) ? `<div class="muted-text small-note">${escapeHtml([p.originLanguage, p.originForm].filter(Boolean).join(" · "))}</div>` : ""}
                  </div>
                </div>
              `).join("")}
            </div>
          ` : ""}

          ${r.originStory ? `
            <div class="card-section">
              <div class="section-label">Origin Story</div>
              <p class="example-text" style="font-style:normal;">${escapeHtml(r.originStory)}</p>
            </div>
          ` : ""}

          ${Array.isArray(r.relatedWords) && r.relatedWords.length ? `
            <div class="card-section">
              <div class="section-label">Related Words (Click to Decode)</div>
              <div class="qa-chips-row">
                ${r.relatedWords.map((rw) => `<button class="qa-chip" data-starter-word="${escapeHtml(rw)}" type="button">${escapeHtml(rw)} →</button>`).join("")}
              </div>
            </div>
          ` : ""}

          <div class="morpheme-qa-card">
            <div class="section-label" style="color:var(--primary-text);">💬 Ask a Question about “${escapeHtml(r.word)}”</div>
            <p class="muted-text small-note" style="margin:0 0 10px;">Ask AI about nuances, usage, memory tricks, synonyms, or root connections.</p>
            <div class="qa-chips-row">
              ${MORPHEME_QA_SUGGESTIONS.map((s) => `<button class="qa-chip" data-qa-prompt="${escapeHtml(s)}" type="button" ${state.isAskingMorphemeQa ? "disabled" : ""}>${escapeHtml(s)}</button>`).join("")}
            </div>
            <div class="morpheme-search-row" style="margin-bottom:6px;">
              <input id="morphemeQaInput" type="text" class="text-input" placeholder="Ask anything about ${escapeHtml(r.word)}..." value="${escapeHtml(state.morphemeQaInput)}" ${state.isAskingMorphemeQa ? "disabled" : ""} />
              <button id="askMorphemeQaBtn" class="btn btn-primary btn-sm" type="button" ${state.isAskingMorphemeQa ? "disabled" : ""}>${state.isAskingMorphemeQa ? "Thinking..." : "Ask AI"}</button>
            </div>
            ${state.morphemeQaError ? `<div class="write-feedback feedback-wrong">${escapeHtml(state.morphemeQaError)}</div>` : ""}
            ${state.morphemeQaTurns.length ? `
              <div style="margin-top:12px;">
                ${state.morphemeQaTurns.map((t) => `
                  <div class="qa-turn">
                    <div class="qa-user-bubble">${escapeHtml(t.question)}</div>
                    <div class="qa-ai-bubble">${escapeHtml(t.answer)}</div>
                  </div>
                `).join("")}
              </div>
            ` : ""}
          </div>
        </article>
      ` : ""}
    `;

    const wordInp = document.getElementById("morphemeWordInput");
    wordInp?.addEventListener("input", (e) => { state.morphemeQuery = e.target.value; });
    wordInp?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); analyzeMorphemeWord(); } });
    document.getElementById("analyzeMorphemeBtn")?.addEventListener("click", () => analyzeMorphemeWord());
    morphemeLabViewEl.querySelectorAll("[data-starter-word]").forEach((btn) => {
      btn.addEventListener("click", () => analyzeMorphemeWord(btn.dataset.starterWord));
    });
    document.getElementById("morphemeSpeakBtn")?.addEventListener("click", (e) => r && speakWord(r.word, "en", e.currentTarget));
    document.getElementById("morphemeSaveHlBtn")?.addEventListener("click", () => {
      if (!r) return;
      toggleHighlightWordWithDetails({
        word: r.word, pos: r.pos, ipa: r.ipa, definition: r.definition, translation: r.translation,
        split: r.split, literal: r.literalMeaning, morphemes: r.parts
      }, "en");
      renderMorphemeLabView();
    });
    const qaInp = document.getElementById("morphemeQaInput");
    qaInp?.addEventListener("input", (e) => { state.morphemeQaInput = e.target.value; });
    qaInp?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); askMorphemeQuestion(); } });
    document.getElementById("askMorphemeQaBtn")?.addEventListener("click", () => askMorphemeQuestion());
    morphemeLabViewEl.querySelectorAll("[data-qa-prompt]").forEach((btn) => {
      btn.addEventListener("click", () => askMorphemeQuestion(btn.dataset.qaPrompt));
    });
  }

  morphemeLabViewEl.querySelectorAll("[data-mtab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.morphemeTab = btn.dataset.mtab;
      renderMorphemeLabView();
    });
  });
  document.getElementById("backFromMorphemeBtn")?.addEventListener("click", () => switchWorkspaceView("study"));
  document.getElementById("playMorphemeMatchFromLabBtn")?.addEventListener("click", () => {
    state.activeGame = "morpheme_match";
    switchWorkspaceView("games");
    startMorphemeMatchGame();
  });
}

// ============================================================================
// VOCAB GAMES HUB + ALL 5 GAMES
// ============================================================================

function getActiveGameWords() {
  if (state.gameDeckId && state.gameDeckId !== "__daily__") {
    const f = state.files.find((x) => x.id === state.gameDeckId);
    if (f?.words?.length) return f.words.map((w) => ({ ...w, fileId: f.id, fileName: f.name, fileLang: f.lang || "en" }));
  }
  const daily = getActiveWords(1);
  if (daily.length) return daily;
  return state.files.flatMap((f) => (f.words || []).map((w) => ({ ...w, fileId: f.id, fileName: f.name, fileLang: f.lang || "en" })));
}

function getActiveGameDeckName() {
  if (state.gameDeckId && state.gameDeckId !== "__daily__") {
    const f = state.files.find((x) => x.id === state.gameDeckId);
    if (f) return f.name;
  }
  return "Today's Daily Words";
}

function renderGamesView() {
  if (!gamesViewEl) return;
  if (state.activeGame === "crossword") return renderCrosswordGame();
  if (state.activeGame === "blocks") return renderBlocksGame();
  if (state.activeGame === "wordle") return renderWordleGame();
  if (state.activeGame === "odd_one_out") return renderOddOneOutGame();
  if (state.activeGame === "morpheme_match") return renderMorphemeMatchGame();

  const words = getActiveGameWords();
  gamesViewEl.innerHTML = `
    <div class="subview-header">
      <div>
        <h2 style="margin:0;">🎮 Vocab Games</h2>
        <p class="muted-text small-note" style="margin:4px 0 0;">Practice your active deck across 5 interactive games — every word can be saved to Highlights.</p>
      </div>
      <button id="backFromGamesBtn" class="btn btn-ghost btn-sm" type="button">← Back to Study</button>
    </div>
    <div class="game-deck-bar">
      <label style="font-size:0.84rem;font-weight:700;">Active Deck:</label>
      <select id="gameDeckSelect" class="select-input" style="max-width:280px;">
        <option value="__daily__" ${state.gameDeckId === "__daily__" ? "selected" : ""}>Today's Daily Words (${getActiveWords(1).length})</option>
        ${state.files.map((f) => `<option value="${escapeHtml(f.id)}" ${state.gameDeckId === f.id ? "selected" : ""}>${escapeHtml(f.name)} (${f.words.length})</option>`).join("")}
      </select>
      <span class="badge">${words.length} playable word${words.length === 1 ? "" : "s"}</span>
      ${!words.length ? `<button id="gamesLoadDemoBtn" class="btn btn-secondary btn-sm" type="button">Load Sample Deck</button>` : ""}
    </div>
    <div class="games-grid">
      <div class="game-card" data-launch-game="wordle">
        <div class="game-card-top">
          <div class="game-card-icon">🟩</div>
          <span class="badge">Hint Ladder</span>
        </div>
        <h3>Deck Wordle</h3>
        <p>Guess a hidden 3–10 letter word from your deck in 6 tries with progressive Hint Ladder clues and accent/Jamo support.</p>
        <div class="btn btn-primary btn-sm" style="margin-top:auto;">Play Deck Wordle →</div>
      </div>

      <div class="game-card" data-launch-game="blocks">
        <div class="game-card-top">
          <div class="game-card-icon">🧱</div>
          <span class="badge">500+ Typing Mode</span>
        </div>
        <h3>VocabLab! Blocks</h3>
        <p>Clear 8×8 rows & columns, answer deck challenges to revive, switch to Typing Mode (1–2 typos OK!) at 500 pts, and review missed words.</p>
        <div class="btn btn-primary btn-sm" style="margin-top:auto;">Play Blocks →</div>
      </div>

      <div class="game-card" data-launch-game="odd_one_out">
        <div class="game-card-top">
          <div class="game-card-icon">🎯</div>
          <span class="badge">Meaning-Only</span>
        </div>
        <h3>Odd One Out</h3>
        <p>Spot the 1 word whose meaning breaks the shared semantic theme of the other 3 — pure meaning logic, never grammar tricks.</p>
        <div class="btn btn-primary btn-sm" style="margin-top:auto;">Play Odd One Out →</div>
      </div>

      <div class="game-card" data-launch-game="morpheme_match">
        <div class="game-card-top">
          <div class="game-card-icon">🧬</div>
          <span class="badge">Word Forge</span>
        </div>
        <h3>Morpheme Match</h3>
        <p>Forge words by snapping Prefix + Root + Suffix tiles together to match each definition and master word roots.</p>
        <div class="btn btn-primary btn-sm" style="margin-top:auto;">Play Morpheme Match →</div>
      </div>

      <div class="game-card" data-launch-game="crossword">
        <div class="game-card-top">
          <div class="game-card-icon">✏️</div>
          <span class="badge">Deck Puzzle</span>
        </div>
        <h3>Vocab Crossword</h3>
        <p>Solve an auto-generated intersecting crossword built directly from your deck's definitions and target-language clues.</p>
        <div class="btn btn-primary btn-sm" style="margin-top:auto;">Play Crossword →</div>
      </div>
    </div>
  `;

  document.getElementById("backFromGamesBtn")?.addEventListener("click", () => switchWorkspaceView("study"));
  document.getElementById("gameDeckSelect")?.addEventListener("change", (e) => {
    state.gameDeckId = e.target.value;
    renderGamesView();
  });
  document.getElementById("gamesLoadDemoBtn")?.addEventListener("click", () => {
    loadSampleDeck();
    renderGamesView();
  });
  gamesViewEl.querySelectorAll("[data-launch-game]").forEach((card) => {
    card.addEventListener("click", () => {
      const g = card.dataset.launchGame;
      state.activeGame = g;
      if (g === "wordle") startWordleGame();
      else if (g === "blocks") startBlocksGame();
      else if (g === "odd_one_out") startOddOneOutGame();
      else if (g === "morpheme_match") startMorphemeMatchGame();
      else if (g === "crossword") startCrosswordGame();
    });
  });
}

// ---------- GAME 1: DECK WORDLE ----------
const CHOSEONG = ["ㄱ","ㄲ","ㄴ","ㄷ","ㄸ","ㄹ","ㅁ","ㅂ","ㅃ","ㅅ","ㅆ","ㅇ","ㅈ","ㅉ","ㅊ","ㅋ","ㅌ","ㅍ","ㅎ"];
const JUNGSEONG = ["ㅏ","ㅐ","ㅑ","ㅒ","ㅓ","ㅔ","ㅕ","ㅖ","ㅗ","ㅘ","ㅙ","ㅚ","ㅛ","ㅜ","ㅝ","ㅞ","ㅟ","ㅠ","ㅡ","ㅢ","ㅣ"];
const JONGSEONG = ["","ㄱ","ㄲ","ㄳ","ㄴ","ㄵ","ㄶ","ㄷ","ㄹ","ㄺ","ㄻ","ㄼ","ㄽ","ㄾ","ㄿ","ㅀ","ㅁ","ㅂ","ㅄ","ㅅ","ㅆ","ㅇ","ㅈ","ㅊ","ㅋ","ㅌ","ㅍ","ㅎ"];

function splitWordToWordleUnits(word, langCode = "en") {
  const clean = String(word || "").trim();
  if (langCode === "ko" && /[\uAC00-\uD7AF]/.test(clean)) {
    const out = [];
    for (const ch of clean) {
      const code = ch.charCodeAt(0);
      if (code >= 0xac00 && code <= 0xd7a3) {
        const s = code - 0xac00;
        const c = Math.floor(s / 588);
        const v = Math.floor((s % 588) / 28);
        const f = s % 28;
        out.push(CHOSEONG[c], JUNGSEONG[v]);
        if (f > 0) out.push(JONGSEONG[f]);
      }
    }
    return out.slice(0, 10);
  }
  return Array.from(clean.replace(/[\s\-'.]/g, "")).map((c) => c.toUpperCase());
}

const wordleState = {
  target: null,
  units: [],
  lang: "en",
  guesses: [], // [{ letters: [...], states: ['correct'|'misplaced'|'absent'] }]
  current: [],
  status: "playing", // "playing" | "won" | "lost"
  hintsUnlocked: 1, // 1..4
  xp: 0,
  streak: 0,
  roundIndex: 0,
  keyStates: {},
  showAccents: false,
  feedback: ""
};

function startWordleGame({ resetSession = false } = {}) {
  if (resetSession) { wordleState.xp = 0; wordleState.streak = 0; wordleState.roundIndex = 0; }
  const pool = getActiveGameWords().filter((w) => {
    const lang = resolveWordLang(w.word, w.fileLang);
    const units = splitWordToWordleUnits(w.word, lang);
    return !/\s/.test(w.word.trim()) && units.length >= 3 && units.length <= 10;
  });
  if (!pool.length) {
    wordleState.target = null;
    renderWordleGame();
    return;
  }
  const pick = pool[Math.floor(Math.random() * pool.length)];
  const lang = resolveWordLang(pick.word, pick.fileLang);
  wordleState.target = pick;
  wordleState.lang = lang;
  wordleState.units = splitWordToWordleUnits(pick.word, lang);
  wordleState.guesses = [];
  wordleState.current = [];
  wordleState.status = "playing";
  wordleState.hintsUnlocked = 1;
  wordleState.keyStates = {};
  wordleState.roundIndex += 1;
  wordleState.showAccents = ["tr", "it", "es", "fr", "de", "pt"].includes(lang);
  wordleState.feedback = "";
  renderWordleGame();
}

function evaluateWordleGuess(guessUnits, targetUnits) {
  const n = targetUnits.length;
  const states = new Array(n).fill("absent");
  const freq = {};
  const normTarget = targetUnits.map((u) => normalizeAccentChar(u));
  const normGuess = guessUnits.map((u) => normalizeAccentChar(u));

  // Pass 1: exact matches
  for (let i = 0; i < n; i++) {
    if (normGuess[i] === normTarget[i]) {
      states[i] = "correct";
    } else {
      freq[normTarget[i]] = (freq[normTarget[i]] || 0) + 1;
    }
  }
  // Pass 2: misplaced matches with exact frequency mapping
  for (let i = 0; i < n; i++) {
    if (states[i] === "correct") continue;
    const ch = normGuess[i];
    if (freq[ch] > 0) {
      states[i] = "misplaced";
      freq[ch]--;
    }
  }
  return states;
}

function wordleHandleKey(key) {
  if (wordleState.status !== "playing" || !wordleState.target) return;
  const n = wordleState.units.length;
  if (key === "BACKSPACE") {
    wordleState.current.pop();
    wordleState.feedback = "";
    renderWordleGame();
    return;
  }
  if (key === "ENTER") {
    if (wordleState.current.length < n) {
      wordleState.feedback = `Need ${n} letters to submit.`;
      renderWordleGame();
      return;
    }
    const letters = [...wordleState.current];
    const states = evaluateWordleGuess(letters, wordleState.units);
    wordleState.guesses.push({ letters, states });
    wordleState.current = [];
    wordleState.feedback = "";

    const rank = { absent: 1, misplaced: 2, correct: 3 };
    letters.forEach((ch, idx) => {
      const k = normalizeAccentChar(ch).toUpperCase();
      const prev = wordleState.keyStates[k];
      if (!prev || rank[states[idx]] > rank[prev]) wordleState.keyStates[k] = states[idx];
    });

    if (states.every((s) => s === "correct")) {
      wordleState.status = "won";
      wordleState.streak += 1;
      const hintPenalty = (wordleState.hintsUnlocked >= 3 ? 10 : 0) + (wordleState.hintsUnlocked >= 4 ? 15 : 0);
      wordleState.xp += Math.max(20, 100 - (wordleState.guesses.length - 1) * 10 - hintPenalty);
    } else if (wordleState.guesses.length >= 6) {
      wordleState.status = "lost";
      wordleState.streak = 0;
    }
    renderWordleGame();
    return;
  }
  if (wordleState.current.length < n && key.length === 1 && /[\p{L}]/u.test(key)) {
    wordleState.current.push(key.toUpperCase());
    wordleState.feedback = "";
    renderWordleGame();
  }
}

function renderWordleGame() {
  if (!gamesViewEl) return;
  const t = wordleState.target;
  if (!t) {
    gamesViewEl.innerHTML = `
      <div class="game-hud">
        <button id="exitGameBtn" class="btn btn-ghost btn-sm" type="button">← All Games</button>
        <strong>Deck Wordle</strong>
      </div>
      <div class="study-card empty-state">
        <h3>No eligible words (3–10 letters)</h3>
        <p class="muted-text">Upload or select a deck with single words between 3 and 10 letters.</p>
        <button id="wordleLoadDemoBtn" class="btn btn-primary" type="button">Load Sample SAT Deck</button>
      </div>
    `;
    document.getElementById("exitGameBtn")?.addEventListener("click", () => { state.activeGame = "hub"; renderGamesView(); });
    document.getElementById("wordleLoadDemoBtn")?.addEventListener("click", () => { loadSampleDeck(); startWordleGame(); });
    return;
  }

  const n = wordleState.units.length;
  const tileSize = n <= 5 ? 52 : n <= 7 ? 44 : n <= 8 ? 38 : 34;
  const isHl = isWordCrossPageHighlighted(t.word);
  const blankExample = t.example
    ? t.example.replace(buildWordMatchRegex(t.word, wordleState.lang, true), "______")
    : `Context clue: This word means "${t.definition || "..."}".`;
  const rootHint = Array.isArray(t.morphemes) && t.morphemes.length
    ? `Morphemes: ${t.morphemes.map((m) => `${m.part} (${m.meaning})`).join(" + ")}`
    : `Starts with "${wordleState.units[0]}"${t.turkish ? ` · ${getLangName(state.settings.targetLang)}: ${t.turkish}` : ""}`;

  let rowsHtml = "";
  for (let r = 0; r < 6; r++) {
    const g = wordleState.guesses[r];
    const isCurrent = r === wordleState.guesses.length && wordleState.status === "playing";
    let cells = "";
    for (let c = 0; c < n; c++) {
      const ch = g ? g.letters[c] : isCurrent ? (wordleState.current[c] || "") : "";
      const cls = g ? g.states[c] : ch ? "filled" : "";
      cells += `<div class="wordle-tile ${cls}" style="width:${tileSize}px;height:${tileSize}px;font-size:${n > 7 ? "0.95rem" : "1.18rem"};">${escapeHtml(ch)}</div>`;
    }
    rowsHtml += `<div class="wordle-row">${cells}</div>`;
  }

  const kbRows = wordleState.lang === "ko"
    ? [
        ["ㅂ","ㅈ","ㄷ","ㄱ","ㅅ","ㅛ","ㅕ","ㅑ","ㅐ","ㅔ"],
        ["ㅁ","ㄴ","ㅇ","ㄹ","ㅎ","ㅗ","ㅓ","ㅏ","ㅣ"],
        ["ENTER","ㅋ","ㅌ","ㅊ","ㅍ","ㅠ","ㅜ","ㅡ","BACKSPACE"]
      ]
    : [
        ["Q","W","E","R","T","Y","U","I","O","P"],
        ["A","S","D","F","G","H","J","K","L"],
        ["ENTER","Z","X","C","V","B","N","M","BACKSPACE"]
      ];
  const accentRow = ["É","È","À","Ç","Ü","Ö","Ñ","Ğ","Ş","İ"];

  gamesViewEl.innerHTML = `
    <div class="game-hud">
      <button id="exitGameBtn" class="btn btn-ghost btn-sm" type="button">← All Games</button>
      <div class="game-hud-stats">
        <span class="badge">${escapeHtml(getActiveGameDeckName())}</span>
        <span class="badge">Word #${wordleState.roundIndex}</span>
        <span class="badge">🔥 ${wordleState.streak}</span>
        <span class="badge">+${wordleState.xp} XP</span>
        <button id="wordleBookmarkBtn" class="corner-bookmark-btn ${isHl ? "saved" : ""}" title="Save to Highlights" type="button">${isHl ? "★" : "☆"}</button>
      </div>
    </div>

    <div class="study-card">
      <div class="wordle-board">${rowsHtml}</div>
      ${wordleState.feedback ? `<p style="text-align:center;color:var(--danger);font-weight:700;font-size:0.86rem;margin:0 0 10px;">${escapeHtml(wordleState.feedback)}</p>` : ""}

      <div class="hint-ladder">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <span style="font-size:0.78rem;font-weight:800;letter-spacing:0.06em;color:var(--accent-text);text-transform:uppercase;">💡 Hint Ladder (${wordleState.hintsUnlocked}/4 Unlocked)</span>
          ${wordleState.hintsUnlocked < 4 && wordleState.status === "playing" ? `<button id="unlockWordleHintBtn" class="btn btn-secondary btn-sm" type="button">Need a Clue?</button>` : ""}
        </div>
        <div class="hint-ladder-row"><strong>Lv 1:</strong> ${escapeHtml(t.pos || "Vocabulary word")} · ${n} ${wordleState.lang === "ko" ? "Jamo" : "letters"}</div>
        <div class="hint-ladder-row">${wordleState.hintsUnlocked >= 2 ? `<strong>Lv 2 (Definition):</strong> ${escapeHtml(t.definition || t.turkish || "No definition yet.")}` : `<span class="muted-text">🔒 Lv 2: Unlock Definition (Free)</span>`}</div>
        <div class="hint-ladder-row">${wordleState.hintsUnlocked >= 3 ? `<strong>Lv 3 (Context -10 XP):</strong> ${escapeHtml(blankExample)}` : `<span class="muted-text">🔒 Lv 3: Contextual Sentence (-10 XP)</span>`}</div>
        <div class="hint-ladder-row">${wordleState.hintsUnlocked >= 4 ? `<strong>Lv 4 (Root / First Letter -15 XP):</strong> ${escapeHtml(rootHint)}` : `<span class="muted-text">🔒 Lv 4: Root / First Letter (-15 XP)</span>`}</div>
      </div>

      ${wordleState.status !== "playing" ? `
        <div class="write-feedback ${wordleState.status === "won" ? "feedback-correct" : "feedback-wrong"}" style="margin:14px 0;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div>
              <div style="font-size:1.15rem;font-weight:800;">${wordleState.status === "won" ? "🎉 Cracked it!" : "💡 Out of attempts"} — ${escapeHtml(t.word)}</div>
              <div style="font-size:0.86rem;margin-top:4px;">${escapeHtml(t.ipa || "")} ${escapeHtml(t.definition || "")}</div>
              ${t.turkish ? `<div style="font-size:0.85rem;font-weight:700;margin-top:3px;">${escapeHtml(getLangName(state.settings.targetLang))}: ${escapeHtml(t.turkish)}</div>` : ""}
              ${t.example ? `<div style="font-size:0.84rem;font-style:italic;margin-top:4px;">"${escapeHtml(t.example)}"</div>` : ""}
            </div>
          </div>
          <div class="btn-row" style="margin-top:10px;">
            <button id="wordleRecapSaveBtn" class="btn btn-secondary btn-sm" type="button">${isHl ? "★ Saved in Highlights" : "☆ Save to Highlights"}</button>
            <button id="wordleRecapQueueBtn" class="btn btn-ghost btn-sm" type="button">↻ Add to Review Queue</button>
            <button id="wordleNextRoundBtn" class="btn btn-primary btn-sm" type="button">Next Word →</button>
          </div>
        </div>
      ` : `
        <div class="wordle-keyboard">
          ${wordleState.showAccents ? `<div class="kb-row">${accentRow.map((k) => `<button class="kb-key ${wordleState.keyStates[normalizeAccentChar(k).toUpperCase()] || ""}" data-wkey="${k}" type="button">${k}</button>`).join("")}</div>` : ""}
          ${kbRows.map((row) => `
            <div class="kb-row">
              ${row.map((k) => {
                const label = k === "BACKSPACE" ? "⌫" : k;
                const wide = k === "ENTER" || k === "BACKSPACE" ? "wide" : "";
                const st = wordleState.keyStates[normalizeAccentChar(k).toUpperCase()] || "";
                return `<button class="kb-key ${wide} ${st}" data-wkey="${k}" type="button">${label}</button>`;
              }).join("")}
            </div>
          `).join("")}
        </div>
      `}
    </div>
  `;

  document.getElementById("exitGameBtn")?.addEventListener("click", () => { state.activeGame = "hub"; renderGamesView(); });
  document.getElementById("unlockWordleHintBtn")?.addEventListener("click", () => {
    wordleState.hintsUnlocked = Math.min(4, wordleState.hintsUnlocked + 1);
    renderWordleGame();
  });
  const toggleBm = () => { toggleHighlightWordWithDetails(t, wordleState.lang); renderWordleGame(); };
  document.getElementById("wordleBookmarkBtn")?.addEventListener("click", toggleBm);
  document.getElementById("wordleRecapSaveBtn")?.addEventListener("click", toggleBm);
  document.getElementById("wordleRecapQueueBtn")?.addEventListener("click", (e) => {
    queueWordForMistakeReview(t, wordleState.lang);
    e.currentTarget.textContent = "✓ Queued for Review";
    e.currentTarget.disabled = true;
  });
  document.getElementById("wordleNextRoundBtn")?.addEventListener("click", () => startWordleGame());
  gamesViewEl.querySelectorAll("[data-wkey]").forEach((btn) => {
    btn.addEventListener("click", () => wordleHandleKey(btn.dataset.wkey));
  });
}

// ---------- GAME 2: VOCABLAB! BLOCKS (With 500+ Score Typing Mode + Typo Tolerance + Words You Missed) ----------
const BLOCK_SHAPES = [
  [[1]],
  [[1, 1]],
  [[1], [1]],
  [[1, 1, 1]],
  [[1], [1], [1]],
  [[1, 1], [1, 1]],
  [[1, 0], [1, 1]],
  [[0, 1], [1, 1]],
  [[1, 1, 1], [0, 1, 0]],
  [[1, 1, 0], [0, 1, 1]],
  [[1, 1, 1, 1]],
  [[1], [1], [1], [1]]
];

const blocksState = {
  grid: [],
  tray: [],
  selectedTrayIdx: 0,
  score: 0,
  bestScore: Number(localStorage.getItem("vocablab_blocks_best") || 0),
  combo: 0,
  placementsSinceQuiz: 0,
  challenge: null, // { wordObj, options, mode: 'mc'|'typing', isRevive, feedback, answered, wasCorrect }
  missedWords: [],
  gameOver: false
};

function makeRandomBlockPiece() {
  return {
    shape: BLOCK_SHAPES[Math.floor(Math.random() * BLOCK_SHAPES.length)],
    colorIdx: Math.floor(Math.random() * 5),
    used: false
  };
}

function startBlocksGame() {
  blocksState.grid = Array.from({ length: 8 }, () => new Array(8).fill(-1));
  blocksState.tray = [makeRandomBlockPiece(), makeRandomBlockPiece(), makeRandomBlockPiece()];
  blocksState.selectedTrayIdx = 0;
  blocksState.score = 0;
  blocksState.combo = 0;
  blocksState.placementsSinceQuiz = 0;
  blocksState.challenge = null;
  blocksState.missedWords = [];
  blocksState.gameOver = false;
  renderBlocksGame();
}

function canPlaceBlock(shape, row, col) {
  for (let r = 0; r < shape.length; r++) {
    for (let c = 0; c < shape[r].length; c++) {
      if (!shape[r][c]) continue;
      const rr = row + r, cc = col + c;
      if (rr < 0 || rr >= 8 || cc < 0 || cc >= 8 || blocksState.grid[rr][cc] !== -1) return false;
    }
  }
  return true;
}

function hasAnyValidPlacement() {
  for (const piece of blocksState.tray) {
    if (piece.used) continue;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (canPlaceBlock(piece.shape, r, c)) return true;
      }
    }
  }
  return false;
}

function triggerBlocksChallenge(isRevive = false) {
  const pool = getActiveGameWords();
  if (!pool.length) return;
  const wordObj = pool[Math.floor(Math.random() * pool.length)];
  const mode = blocksState.score >= BLOCKS_TYPING_SCORE_THRESHOLD ? "typing" : "mc";
  const distractors = shuffleArray(pool.filter((w) => w.word.toLowerCase() !== wordObj.word.toLowerCase())).slice(0, 3);
  const options = shuffleArray([wordObj, ...distractors].map((w) => w.word));
  while (options.length < 4) {
    const f = FALLBACK_DISTRACTORS[options.length % FALLBACK_DISTRACTORS.length];
    if (!options.includes(f)) options.push(f);
  }
  blocksState.challenge = {
    wordObj,
    options: shuffleArray(options),
    mode,
    isRevive,
    answered: false,
    wasCorrect: false,
    feedback: ""
  };
  renderBlocksGame();
}

function placeSelectedBlockAt(row, col) {
  if (blocksState.gameOver || blocksState.challenge) return;
  const piece = blocksState.tray[blocksState.selectedTrayIdx];
  if (!piece || piece.used || !canPlaceBlock(piece.shape, row, col)) return;

  let cellCount = 0;
  for (let r = 0; r < piece.shape.length; r++) {
    for (let c = 0; c < piece.shape[r].length; c++) {
      if (piece.shape[r][c]) {
        blocksState.grid[row + r][col + c] = piece.colorIdx;
        cellCount++;
      }
    }
  }
  piece.used = true;
  blocksState.score += cellCount * 10;

  // Check full rows & columns
  const fullRows = [];
  const fullCols = [];
  for (let r = 0; r < 8; r++) if (blocksState.grid[r].every((v) => v !== -1)) fullRows.push(r);
  for (let c = 0; c < 8; c++) if (blocksState.grid.every((rowArr) => rowArr[c] !== -1)) fullCols.push(c);

  const cleared = fullRows.length + fullCols.length;
  if (cleared > 0) {
    blocksState.combo += 1;
    fullRows.forEach((r) => { for (let c = 0; c < 8; c++) blocksState.grid[r][c] = -1; });
    fullCols.forEach((c) => { for (let r = 0; r < 8; r++) blocksState.grid[r][c] = -1; });
    blocksState.score += cleared * 100 * blocksState.combo;
  } else {
    blocksState.combo = 0;
  }

  if (blocksState.score > blocksState.bestScore) {
    blocksState.bestScore = blocksState.score;
    localStorage.setItem("vocablab_blocks_best", String(blocksState.bestScore));
  }

  if (blocksState.tray.every((p) => p.used)) {
    blocksState.tray = [makeRandomBlockPiece(), makeRandomBlockPiece(), makeRandomBlockPiece()];
    blocksState.selectedTrayIdx = 0;
  } else {
    const nextAvail = blocksState.tray.findIndex((p) => !p.used);
    if (nextAvail !== -1) blocksState.selectedTrayIdx = nextAvail;
  }

  blocksState.placementsSinceQuiz += 1;
  if (!hasAnyValidPlacement()) {
    if (getActiveGameWords().length) {
      triggerBlocksChallenge(true);
      return;
    } else {
      blocksState.gameOver = true;
    }
  } else if (blocksState.placementsSinceQuiz >= 3 && getActiveGameWords().length) {
    blocksState.placementsSinceQuiz = 0;
    triggerBlocksChallenge(false);
    return;
  }
  renderBlocksGame();
}

function submitBlocksChallengeAnswer(rawAnswer) {
  const ch = blocksState.challenge;
  if (!ch || ch.answered) return;
  const expected = ch.wordObj.word;
  const isCorrect = ch.mode === "typing"
    ? isFuzzyWordMatch(rawAnswer, expected)
    : normalizeAccentChar(rawAnswer).trim() === normalizeAccentChar(expected).trim();

  ch.answered = true;
  ch.wasCorrect = isCorrect;

  if (isCorrect) {
    const exact = normalizeAccentChar(rawAnswer).trim() === normalizeAccentChar(expected).trim();
    blocksState.score += ch.mode === "typing" ? 120 : 80;
    ch.feedback = exact
      ? `✓ Correct! "${expected}" (+${ch.mode === "typing" ? 120 : 80} pts)`
      : `✓ Close enough! Accepted "${rawAnswer}" for "${expected}" (+120 pts)`;
    if (ch.isRevive) {
      // Clear center 2 rows/cols to revive board + fresh tray
      for (let i = 0; i < 8; i++) { blocksState.grid[3][i] = -1; blocksState.grid[4][i] = -1; }
      blocksState.tray = [makeRandomBlockPiece(), makeRandomBlockPiece(), makeRandomBlockPiece()];
      blocksState.selectedTrayIdx = 0;
    }
  } else {
    ch.feedback = `✕ Missed! Correct answer: "${expected}"`;
    if (!blocksState.missedWords.some((w) => w.word.toLowerCase() === expected.toLowerCase())) {
      blocksState.missedWords.push(ch.wordObj);
    }
    if (ch.isRevive) {
      blocksState.gameOver = true;
    }
  }
  if (blocksState.score > blocksState.bestScore) {
    blocksState.bestScore = blocksState.score;
    localStorage.setItem("vocablab_blocks_best", String(blocksState.bestScore));
  }
  renderBlocksGame();
}

function renderBlocksGame() {
  if (!gamesViewEl) return;
  const typingUnlocked = blocksState.score >= BLOCKS_TYPING_SCORE_THRESHOLD;
  const ch = blocksState.challenge;

  let boardCellsHtml = "";
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const val = blocksState.grid[r][c];
      boardCellsHtml += `<div class="blocks-cell ${val >= 0 ? `filled-${val}` : ""}" data-br="${r}" data-bc="${c}"></div>`;
    }
  }

  const trayHtml = blocksState.tray.map((p, idx) => {
    if (p.used) return `<div class="blocks-piece-btn" style="opacity:0.28;cursor:default;"><span class="muted-text small-note">Placed</span></div>`;
    const cols = p.shape[0].length;
    const cells = p.shape.flat().map((v) => `<div class="mini-piece-cell ${v ? `filled-${p.colorIdx}` : "empty"}"></div>`).join("");
    return `
      <button class="blocks-piece-btn ${blocksState.selectedTrayIdx === idx ? "selected" : ""}" data-tray-idx="${idx}" type="button">
        <div class="mini-piece-grid" style="grid-template-columns:repeat(${cols}, 14px);">${cells}</div>
      </button>
    `;
  }).join("");

  const missedHtml = blocksState.missedWords.length ? `
    <div class="missed-words-card">
      <h4 style="margin:0 0 8px;">📝 Words You Missed (${blocksState.missedWords.length})</h4>
      ${blocksState.missedWords.map((w) => {
        const isHl = isWordCrossPageHighlighted(w.word);
        return `
          <div class="missed-word-row">
            <div>
              <strong>${escapeHtml(w.word)}</strong>
              <div class="muted-text small-note">${escapeHtml(w.definition || w.turkish || "")}</div>
            </div>
            <div class="btn-row">
              <button class="btn btn-secondary btn-sm" data-missed-save="${escapeHtml(w.word)}" type="button">${isHl ? "★ Saved" : "☆ Save"}</button>
              <button class="btn btn-ghost btn-sm" data-missed-review="${escapeHtml(w.word)}" type="button">↻ Review</button>
            </div>
          </div>
        `;
      }).join("")}
    </div>
  ` : "";

  gamesViewEl.innerHTML = `
    <div class="game-hud">
      <button id="exitGameBtn" class="btn btn-ghost btn-sm" type="button">← All Games</button>
      <div class="game-hud-stats">
        <span class="badge">Score: ${blocksState.score}</span>
        <span class="badge">Best: ${blocksState.bestScore}</span>
        <span class="badge" style="${typingUnlocked ? "background:var(--primary);color:var(--on-primary);" : ""}">
          ${typingUnlocked ? "⌨️ Typing Mode (1–2 typos OK)" : `Typing unlocks at ${BLOCKS_TYPING_SCORE_THRESHOLD} pts`}
        </span>
        <button id="restartBlocksBtn" class="btn btn-secondary btn-sm" type="button">↻ New Run</button>
      </div>
    </div>

    <div class="study-card">
      ${blocksState.gameOver ? `
        <div class="write-feedback feedback-wrong" style="margin-bottom:14px;">
          <h3 style="margin:0 0 6px;">Game Over — Final Score: ${blocksState.score}</h3>
          <p style="margin:0 0 10px;">${blocksState.missedWords.length ? "Review the words you missed below before starting a fresh run!" : "Flawless vocab streak! Ready for another round?"}</p>
          <button id="playAgainBlocksBtn" class="btn btn-primary btn-sm" type="button">Play Again</button>
        </div>
        ${missedHtml}
      ` : ""}

      ${ch && !blocksState.gameOver ? `
        <div class="blocks-challenge-card" style="margin-bottom:16px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <span class="badge">${ch.isRevive ? "⚡ Revive Board Challenge" : "🧠 Vocab Bonus Challenge"}</span>
            <span class="badge">${ch.mode === "typing" ? "⌨️ Typing Mode (1–2 typos accepted)" : "Multiple Choice"}</span>
          </div>
          <p style="font-size:1.05rem;font-weight:700;margin:0 0 10px;">Which word means: “${escapeHtml(ch.wordObj.definition || ch.wordObj.turkish)}”?</p>
          ${ch.mode === "typing" ? `
            <div class="write-input-row">
              <input id="blocksTypingInput" type="text" class="text-input" placeholder="Type the word (1–2 typos OK)..." ${ch.answered ? "disabled" : ""} />
              <button id="blocksTypingSubmitBtn" class="btn btn-primary btn-sm" type="button" ${ch.answered ? "disabled" : ""}>Check</button>
            </div>
          ` : `
            <div class="sat-options">
              ${ch.options.map((opt) => {
                let cls = "";
                if (ch.answered) {
                  if (normalizeAccentChar(opt) === normalizeAccentChar(ch.wordObj.word)) cls = "correct";
                }
                return `<button class="sat-option-btn ${cls}" data-blocks-opt="${escapeHtml(opt)}" ${ch.answered ? "disabled" : ""} type="button">${escapeHtml(opt)}</button>`;
              }).join("")}
            </div>
          `}
          ${ch.feedback ? `<div class="write-feedback ${ch.wasCorrect ? "feedback-correct" : "feedback-wrong"}">${escapeHtml(ch.feedback)}</div>` : ""}
          ${ch.answered ? `<div style="margin-top:10px;"><button id="blocksContinueBtn" class="btn btn-primary btn-sm" type="button">Continue Playing →</button></div>` : ""}
        </div>
      ` : ""}

      <div class="blocks-layout">
        <div id="blocksBoard" class="blocks-board">${boardCellsHtml}</div>
        <div style="display:flex;flex-direction:column;gap:14px;">
          <div>
            <div class="section-label">Select a Piece, Then Tap the Board</div>
            <div class="blocks-tray">${trayHtml}</div>
          </div>
          <p class="muted-text small-note" style="margin:0;">Fill full rows or columns to score combos. Every 3 pieces triggers a quick vocab check. At <strong>${BLOCKS_TYPING_SCORE_THRESHOLD}+ points</strong>, challenges upgrade to Typing Mode with 1–2 letter typo tolerance!</p>
          ${!blocksState.gameOver && blocksState.missedWords.length ? missedHtml : ""}
        </div>
      </div>
    </div>
  `;

  document.getElementById("exitGameBtn")?.addEventListener("click", () => { state.activeGame = "hub"; renderGamesView(); });
  document.getElementById("restartBlocksBtn")?.addEventListener("click", startBlocksGame);
  document.getElementById("playAgainBlocksBtn")?.addEventListener("click", startBlocksGame);

  gamesViewEl.querySelectorAll("[data-tray-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      blocksState.selectedTrayIdx = Number(btn.dataset.trayIdx);
      renderBlocksGame();
    });
  });

  const boardEl = document.getElementById("blocksBoard");
  if (boardEl && !blocksState.gameOver && !ch) {
    const clearHover = () => boardEl.querySelectorAll(".preview-valid,.preview-invalid").forEach((el) => el.classList.remove("preview-valid", "preview-invalid"));
    boardEl.querySelectorAll(".blocks-cell").forEach((cell) => {
      const r = Number(cell.dataset.br), c = Number(cell.dataset.bc);
      cell.addEventListener("mouseenter", () => {
        clearHover();
        const piece = blocksState.tray[blocksState.selectedTrayIdx];
        if (!piece || piece.used) return;
        const ok = canPlaceBlock(piece.shape, r, c);
        for (let dr = 0; dr < piece.shape.length; dr++) {
          for (let dc = 0; dc < piece.shape[dr].length; dc++) {
            if (!piece.shape[dr][dc]) continue;
            const target = boardEl.querySelector(`[data-br="${r + dr}"][data-bc="${c + dc}"]`);
            if (target) target.classList.add(ok ? "preview-valid" : "preview-invalid");
          }
        }
      });
      cell.addEventListener("click", () => placeSelectedBlockAt(r, c));
    });
    boardEl.addEventListener("mouseleave", clearHover);
  }

  gamesViewEl.querySelectorAll("[data-blocks-opt]").forEach((btn) => {
    btn.addEventListener("click", () => submitBlocksChallengeAnswer(btn.dataset.blocksOpt));
  });
  const bInp = document.getElementById("blocksTypingInput");
  if (bInp && !ch?.answered) setTimeout(() => bInp.focus(), 20);
  bInp?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submitBlocksChallengeAnswer(bInp.value); } });
  document.getElementById("blocksTypingSubmitBtn")?.addEventListener("click", () => submitBlocksChallengeAnswer(bInp?.value || ""));
  document.getElementById("blocksContinueBtn")?.addEventListener("click", () => {
    blocksState.challenge = null;
    if (!hasAnyValidPlacement()) blocksState.gameOver = true;
    renderBlocksGame();
  });

  gamesViewEl.querySelectorAll("[data-missed-save]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const w = blocksState.missedWords.find((x) => x.word === btn.dataset.missedSave);
      if (w) { toggleHighlightWordWithDetails(w, w.fileLang || "en"); renderBlocksGame(); }
    });
  });
  gamesViewEl.querySelectorAll("[data-missed-review]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const w = blocksState.missedWords.find((x) => x.word === btn.dataset.missedReview);
      if (w) { queueWordForMistakeReview(w, w.fileLang || "en"); btn.textContent = "✓ Queued"; btn.disabled = true; }
    });
  });
}

// ---------- GAME 3: ODD ONE OUT (STRICTLY MEANING-ONLY!) ----------
const CURATED_MEANING_OOO_ROUNDS = [
  {
    theme: "Things that are short-lived or temporary",
    oddIndex: 3,
    explanation: "Perpetual means lasting forever, while ephemeral, fleeting, and transient all describe brief duration.",
    words: [
      { word: "ephemeral", definition: "Lasting for a very short time." },
      { word: "fleeting", definition: "Passing swiftly; brief." },
      { word: "transient", definition: "Temporary; not permanent." },
      { word: "perpetual", definition: "Never ending or changing." }
    ]
  },
  {
    theme: "Honest, direct, and transparent in expression",
    oddIndex: 2,
    explanation: "Clandestine means secretive and hidden, whereas candid, forthright, and frank all mean open and honest.",
    words: [
      { word: "candid", definition: "Truthful and straightforward." },
      { word: "forthright", definition: "Direct and outspoken." },
      { word: "clandestine", definition: "Kept secret or done covertly." },
      { word: "frank", definition: "Open, sincere, and unreserved." }
    ]
  },
  {
    theme: "Weakening, lessening, or reducing intensity",
    oddIndex: 1,
    explanation: "Escalate means to increase rapidly, while attenuate, abate, and subside all mean to weaken or decrease.",
    words: [
      { word: "attenuate", definition: "To reduce in force or weaken." },
      { word: "escalate", definition: "To increase rapidly in intensity." },
      { word: "abate", definition: "To become less intense or severe." },
      { word: "subside", definition: "To become less violent or active." }
    ]
  },
  {
    theme: "Kindness, generosity, and goodwill toward others",
    oddIndex: 0,
    explanation: "Callous means emotionally insensitive and cruel, while benevolent, altruistic, and magnanimous express generosity.",
    words: [
      { word: "callous", definition: "Insensitive and unfeeling toward others." },
      { word: "benevolent", definition: "Well-meaning and kindly." },
      { word: "altruistic", definition: "Selflessly concerned for others' welfare." },
      { word: "magnanimous", definition: "Generous and forgiving." }
    ]
  },
  {
    theme: "Found everywhere or widespread",
    oddIndex: 3,
    explanation: "Scarce means rare and in short supply, while ubiquitous, pervasive, and omnipresent all mean found everywhere.",
    words: [
      { word: "ubiquitous", definition: "Present or found everywhere." },
      { word: "pervasive", definition: "Spreading widely throughout an area." },
      { word: "omnipresent", definition: "Widely or constantly encountered." },
      { word: "scarce", definition: "Insufficient for demand; rare." }
    ]
  }
];

const oooState = {
  rounds: [],
  index: 0,
  chosenIdx: null,
  xp: 0,
  streak: 0,
  isGenerating: false,
  error: ""
};

async function startOddOneOutGame({ useAi = false } = {}) {
  oooState.index = 0;
  oooState.chosenIdx = null;
  oooState.error = "";
  oooState.rounds = shuffleArray(CURATED_MEANING_OOO_ROUNDS).map((r) => {
    const indexed = r.words.map((w, i) => ({ ...w, isOdd: i === r.oddIndex }));
    const mixed = shuffleArray(indexed);
    return { ...r, words: mixed, oddIndex: mixed.findIndex((x) => x.isOdd) };
  });

  if (useAi && (AI_PROXY_URL || (state.settings.geminiApiKey || "").trim())) {
    const pool = getActiveGameWords();
    if (pool.length >= 4) {
      oooState.isGenerating = true;
      renderOddOneOutGame();
      const langName = getLangName(getDominantActiveLanguage(pool));
      const prompt = `Create 5 "Odd One Out" vocabulary puzzle rounds in ${langName} using words from the user's deck below (plus related ${langName} synonyms/antonyms if needed).
CRITICAL RULE: Every single round MUST be strictly based on SEMANTIC MEANING ONLY (e.g., 3 words sharing a similar meaning/concept/tone + 1 word with an opposite or unrelated meaning). NEVER use part-of-speech (noun vs verb vs adjective), spelling, or word-length tricks!
Return ONLY valid JSON:
{
  "rounds": [
    {
      "theme": "shared meaning of the 3 related words",
      "explanation": "why the outlier differs in meaning",
      "oddIndex": 2,
      "words": [
        {"word":"...","definition":"short meaning"},
        {"word":"...","definition":"short meaning"},
        {"word":"...","definition":"short meaning"},
        {"word":"...","definition":"short meaning"}
      ]
    }
  ]
}
DECK WORDS:\n${pool.slice(0, 40).map((w) => `${w.word}: ${w.definition}`).join("\n")}`;
      try {
        const { text } = await callGeminiApi(prompt, { maxOutputTokens: 2000, jsonMode: true });
        const obj = extractJsonObject(text);
        if (Array.isArray(obj?.rounds) && obj.rounds.length) {
          oooState.rounds = obj.rounds.filter((r) => Array.isArray(r.words) && r.words.length === 4);
        }
      } catch (err) {
        oooState.error = `Using curated meaning rounds (${err.message})`;
      } finally {
        oooState.isGenerating = false;
      }
    }
  }
  renderOddOneOutGame();
}

function renderOddOneOutGame() {
  if (!gamesViewEl) return;
  const round = oooState.rounds[oooState.index];
  const answered = oooState.chosenIdx !== null;
  const isCorrect = answered && oooState.chosenIdx === round?.oddIndex;

  gamesViewEl.innerHTML = `
    <div class="game-hud">
      <button id="exitGameBtn" class="btn btn-ghost btn-sm" type="button">← All Games</button>
      <div class="game-hud-stats">
        <span class="badge">Meaning-Only Mode</span>
        <span class="badge">Round ${oooState.index + 1}/${oooState.rounds.length || 1}</span>
        <span class="badge">🔥 ${oooState.streak}</span>
        <span class="badge">+${oooState.xp} XP</span>
        <button id="oooAiGenBtn" class="btn btn-secondary btn-sm" type="button" ${oooState.isGenerating ? "disabled" : ""}>${oooState.isGenerating ? "Generating..." : "✨ AI Deck Rounds"}</button>
      </div>
    </div>

    <div class="study-card">
      ${oooState.error ? `<p class="muted-text small-note" style="margin:0 0 10px;">${escapeHtml(oooState.error)}</p>` : ""}
      ${round ? `
        <h3 style="margin:0 0 6px;">Which word does NOT match the others in meaning?</h3>
        <p class="muted-text small-note" style="margin:0 0 16px;">Focus strictly on meaning and connotation — three words share a semantic theme, one breaks it.</p>
        <div class="ooo-grid">
          ${round.words.map((item, idx) => {
            const isHl = isWordCrossPageHighlighted(item.word);
            let cls = "";
            if (answered) {
              if (idx === round.oddIndex) cls = "correct";
              else if (idx === oooState.chosenIdx) cls = "wrong";
            }
            return `
              <div class="ooo-card ${cls}" data-ooo-pick="${idx}">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                  <div class="ooo-word-title">${escapeHtml(item.word)}</div>
                  <button class="corner-bookmark-btn ${isHl ? "saved" : ""}" data-ooo-bm="${escapeHtml(item.word)}" data-ooo-def="${escapeHtml(item.definition || "")}" type="button" title="Save to Highlights">${isHl ? "★" : "☆"}</button>
                </div>
                ${answered ? `<p class="muted-text small-note" style="margin:8px 0 0;">${escapeHtml(item.definition || "")}</p>` : ""}
              </div>
            `;
          }).join("")}
        </div>
        ${answered ? `
          <div class="write-feedback ${isCorrect ? "feedback-correct" : "feedback-wrong"}" style="margin-top:16px;">
            <strong>${isCorrect ? "🎉 Spot on! +30 XP" : "💡 Not quite!"}</strong> — Shared Theme: <em>${escapeHtml(round.theme)}</em><br/>
            ${escapeHtml(round.explanation)}
          </div>
          <div style="margin-top:14px;">
            <button id="oooNextBtn" class="btn btn-primary" type="button">${oooState.index < oooState.rounds.length - 1 ? "Next Round →" : "Play Fresh Set →"}</button>
          </div>
        ` : ""}
      ` : `<p class="muted-text">Loading rounds...</p>`}
    </div>
  `;

  document.getElementById("exitGameBtn")?.addEventListener("click", () => { state.activeGame = "hub"; renderGamesView(); });
  document.getElementById("oooAiGenBtn")?.addEventListener("click", () => startOddOneOutGame({ useAi: true }));
  gamesViewEl.querySelectorAll("[data-ooo-bm]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleHighlightWordWithDetails({ word: btn.dataset.oooBm, definition: btn.dataset.oooDef }, "en");
      renderOddOneOutGame();
    });
  });
  gamesViewEl.querySelectorAll("[data-ooo-pick]").forEach((card) => {
    card.addEventListener("click", () => {
      if (oooState.chosenIdx !== null) return;
      const idx = Number(card.dataset.oooPick);
      oooState.chosenIdx = idx;
      if (idx === round.oddIndex) { oooState.xp += 30; oooState.streak += 1; }
      else { oooState.streak = 0; }
      renderOddOneOutGame();
    });
  });
  document.getElementById("oooNextBtn")?.addEventListener("click", () => {
    if (oooState.index < oooState.rounds.length - 1) {
      oooState.index += 1;
      oooState.chosenIdx = null;
      renderOddOneOutGame();
    } else {
      startOddOneOutGame();
    }
  });
}

// ---------- GAME 4: MORPHEME MATCH (WORD FORGE) ----------
const mmState = {
  rounds: [],
  index: 0,
  selected: { prefix: null, root: null, suffix: null },
  tiles: [],
  checked: false,
  wasCorrect: false,
  xp: 0,
  streak: 0
};

function buildMorphemeMatchRounds() {
  const { families } = getActiveMorphemeFamilies();
  const raw = [];
  for (const fam of families) {
    for (const w of fam.words || []) {
      const parts = Array.isArray(w.morphemes) ? w.morphemes : [];
      const rootPart = parts.find((p) => (p.type || "").toLowerCase() === "root");
      if (parts.length >= 2 && rootPart) {
        raw.push({
          word: w.word,
          definition: w.definition || "",
          literal: w.literal || "",
          rootLabel: `${fam.root} (${fam.origin || "Root"}: ${fam.coreMeaning || rootPart.meaning})`,
          prefix: parts.find((p) => (p.type || "").toLowerCase() === "prefix") || null,
          root: rootPart,
          suffix: parts.find((p) => (p.type || "").toLowerCase() === "suffix") || null
        });
      }
    }
  }
  return shuffleArray(raw);
}

function setupMorphemeMatchRound(idx) {
  mmState.index = idx;
  mmState.selected = { prefix: null, root: null, suffix: null };
  mmState.checked = false;
  mmState.wasCorrect = false;
  const r = mmState.rounds[idx];
  if (!r) return;

  const extraPrefixes = [
    { part: "ex-", type: "prefix", meaning: "out of" },
    { part: "re-", type: "prefix", meaning: "again" },
    { part: "sub-", type: "prefix", meaning: "under" },
    { part: "un-", type: "prefix", meaning: "not" },
    { part: "trans-", type: "prefix", meaning: "across" }
  ];
  const extraRoots = [
    { part: "levi", type: "root", meaning: "light, lift" },
    { part: "cred", type: "root", meaning: "believe" },
    { part: "duc", type: "root", meaning: "lead" },
    { part: "spec", type: "root", meaning: "look, see" }
  ];
  const extraSuffixes = [
    { part: "-ate", type: "suffix", meaning: "to make" },
    { part: "-ous", type: "suffix", meaning: "full of" },
    { part: "-ity", type: "suffix", meaning: "state of" },
    { part: "-al", type: "suffix", meaning: "relating to" },
    { part: "-able", type: "suffix", meaning: "capable of" }
  ];

  const pickTiles = (req, pool) => {
    const out = req ? [req] : [];
    for (const item of shuffleArray(pool)) {
      if (out.length >= 3) break;
      if (!out.some((x) => x.part.toLowerCase() === item.part.toLowerCase())) out.push(item);
    }
    return shuffleArray(out);
  };

  mmState.tiles = [
    ...pickTiles(r.prefix, extraPrefixes),
    ...pickTiles(r.root, extraRoots),
    ...pickTiles(r.suffix, extraSuffixes)
  ].map((t, i) => ({ ...t, tid: `${t.type}-${i}-${t.part}` }));
}

function startMorphemeMatchGame() {
  mmState.rounds = buildMorphemeMatchRounds();
  mmState.xp = 0;
  mmState.streak = 0;
  setupMorphemeMatchRound(0);
  renderMorphemeMatchGame();
}

function renderMorphemeMatchGame() {
  if (!gamesViewEl) return;
  const r = mmState.rounds[mmState.index];
  if (!r) {
    gamesViewEl.innerHTML = `<div class="game-hud"><button id="exitGameBtn" class="btn btn-ghost btn-sm" type="button">← All Games</button></div><div class="study-card empty-state"><h3>No morpheme rounds available</h3></div>`;
    document.getElementById("exitGameBtn")?.addEventListener("click", () => { state.activeGame = "hub"; renderGamesView(); });
    return;
  }

  const isHl = isWordCrossPageHighlighted(r.word);
  const neededSlots = [
    r.prefix ? { key: "prefix", label: "Prefix" } : null,
    { key: "root", label: "Root" },
    r.suffix ? { key: "suffix", label: "Suffix" } : null
  ].filter(Boolean);

  const readyToCheck = neededSlots.every((s) => Boolean(mmState.selected[s.key]));

  gamesViewEl.innerHTML = `
    <div class="game-hud">
      <button id="exitGameBtn" class="btn btn-ghost btn-sm" type="button">← All Games</button>
      <div class="game-hud-stats">
        <span class="badge">Round ${mmState.index + 1}/${mmState.rounds.length}</span>
        <span class="badge">🔥 ${mmState.streak}</span>
        <span class="badge">+${mmState.xp} XP</span>
      </div>
    </div>

    <div class="study-card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:14px;">
        <div>
          <div class="section-label">Match the Morphemes to Build</div>
          <h3 style="margin:4px 0 8px;font-size:1.35rem;">${escapeHtml(r.definition)}</h3>
          <span class="badge" style="background:var(--morph-root-bg);color:var(--morph-root-text);">💡 Root Clue: ${escapeHtml(r.rootLabel)}</span>
        </div>
        <button id="mmBookmarkBtn" class="corner-bookmark-btn ${isHl ? "saved" : ""}" type="button" title="Save to Highlights">${isHl ? "★" : "☆"}</button>
      </div>

      <div class="forge-stage">
        <div class="section-label" style="text-align:center;">Forge the Word</div>
        <div class="forge-slots">
          ${neededSlots.map((slot, idx) => {
            const picked = mmState.selected[slot.key];
            return `
              <button class="forge-slot ${picked ? `filled ${slot.key}` : ""}" data-clear-slot="${slot.key}" type="button">
                ${picked ? `<strong>${escapeHtml(picked.part)}</strong><span style="font-size:0.72rem;">${escapeHtml(picked.meaning)}</span>` : `<span>[ ${slot.label} ]</span>`}
              </button>
              ${idx < neededSlots.length - 1 ? `<span class="morpheme-plus">+</span>` : ""}
            `;
          }).join("")}
        </div>
        ${mmState.checked ? `
          <div style="text-align:center;margin-top:8px;">
            <div style="font-family:var(--font-serif);font-size:1.65rem;font-weight:700;color:${mmState.wasCorrect ? "var(--success)" : "var(--danger)"};">${escapeHtml(r.word.toUpperCase())} ${mmState.wasCorrect ? "✓" : ""}</div>
            ${r.literal ? `<div class="muted-text small-note">Literally: ${escapeHtml(r.literal)}</div>` : ""}
          </div>
        ` : ""}
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;margin:14px 0 6px;">
        <div class="section-label" style="margin:0;">Your Morpheme Tiles</div>
        <button id="mmResetBtn" class="btn btn-ghost btn-sm" type="button">↻ Reset</button>
      </div>
      <div class="forge-tiles-grid">
        ${mmState.tiles.map((t) => {
          const isUsed = mmState.selected[t.type]?.tid === t.tid;
          return `
            <button class="forge-tile-btn ${t.type} ${isUsed ? "used" : ""}" data-mm-tid="${escapeHtml(t.tid)}" ${mmState.checked ? "disabled" : ""} type="button">
              <div style="font-weight:800;font-size:0.95rem;">[ ${escapeHtml(t.part)} ]</div>
              <div style="font-size:0.74rem;opacity:0.86;">${escapeHtml(t.meaning)}</div>
            </button>
          `;
        }).join("")}
      </div>

      <div style="margin-top:16px;display:flex;gap:10px;justify-content:flex-end;">
        ${!mmState.checked ? `<button id="mmCheckBtn" class="btn btn-primary" type="button" ${readyToCheck ? "" : "disabled"}>Forge Word ✓</button>` : `<button id="mmNextBtn" class="btn btn-primary" type="button">Next Round →</button>`}
      </div>
    </div>
  `;

  document.getElementById("exitGameBtn")?.addEventListener("click", () => { state.activeGame = "hub"; renderGamesView(); });
  document.getElementById("mmBookmarkBtn")?.addEventListener("click", () => {
    toggleHighlightWordWithDetails({ word: r.word, definition: r.definition, literal: r.literal }, "en");
    renderMorphemeMatchGame();
  });
  document.getElementById("mmResetBtn")?.addEventListener("click", () => {
    mmState.selected = { prefix: null, root: null, suffix: null };
    mmState.checked = false;
    renderMorphemeMatchGame();
  });
  gamesViewEl.querySelectorAll("[data-clear-slot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (mmState.checked) return;
      mmState.selected[btn.dataset.clearSlot] = null;
      renderMorphemeMatchGame();
    });
  });
  gamesViewEl.querySelectorAll("[data-mm-tid]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (mmState.checked) return;
      const tile = mmState.tiles.find((t) => t.tid === btn.dataset.mmTid);
      if (!tile) return;
      if (tile.type === "prefix" && !r.prefix) return;
      if (tile.type === "suffix" && !r.suffix) return;
      mmState.selected[tile.type] = tile;
      renderMorphemeMatchGame();
    });
  });
  document.getElementById("mmCheckBtn")?.addEventListener("click", () => {
    const okPrefix = !r.prefix || mmState.selected.prefix?.part.toLowerCase() === r.prefix.part.toLowerCase();
    const okRoot = mmState.selected.root?.part.toLowerCase() === r.root.part.toLowerCase();
    const okSuffix = !r.suffix || mmState.selected.suffix?.part.toLowerCase() === r.suffix.part.toLowerCase();
    mmState.checked = true;
    mmState.wasCorrect = okPrefix && okRoot && okSuffix;
    if (mmState.wasCorrect) { mmState.xp += 25; mmState.streak += 1; } else { mmState.streak = 0; }
    renderMorphemeMatchGame();
  });
  document.getElementById("mmNextBtn")?.addEventListener("click", () => {
    const nextIdx = (mmState.index + 1) % mmState.rounds.length;
    setupMorphemeMatchRound(nextIdx);
    renderMorphemeMatchGame();
  });
}

// ---------- GAME 5: VOCAB CROSSWORD ----------
const cwState = {
  size: 11,
  solution: [],
  userGrid: [],
  numbers: [],
  placed: [], // [{ num, dir:'across'|'down', row, col, word, clue, wordObj }]
  selectedCell: null, // { row, col }
  activeDir: "across",
  checked: false
};

function generateCrosswordLayout(wordsPool) {
  const candidates = shuffleArray(wordsPool)
    .map((w) => ({
      wordObj: w,
      clean: w.word.replace(/[\s\-'.]/g, "").toUpperCase(),
      clue: w.definition || w.turkish || "Vocabulary term"
    }))
    .filter((x) => x.clean.length >= 3 && x.clean.length <= 10 && /^[\p{L}]+$/u.test(x.clean))
    .slice(0, 10)
    .sort((a, b) => b.clean.length - a.clean.length);

  const SIZE = 11;
  const grid = Array.from({ length: SIZE }, () => new Array(SIZE).fill(null));
  const placed = [];

  if (!candidates.length) return { size: SIZE, grid, placed };

  const first = candidates[0];
  const startCol = Math.max(0, Math.floor((SIZE - first.clean.length) / 2));
  const startRow = Math.floor(SIZE / 2);
  for (let i = 0; i < first.clean.length; i++) grid[startRow][startCol + i] = first.clean[i];
  placed.push({ dir: "across", row: startRow, col: startCol, word: first.clean, clue: first.clue, wordObj: first.wordObj });

  const canPlace = (word, row, col, dir) => {
    if (row < 0 || col < 0) return false;
    if (dir === "across" && col + word.length > SIZE) return false;
    if (dir === "down" && row + word.length > SIZE) return false;
    let intersections = 0;
    for (let i = 0; i < word.length; i++) {
      const r = dir === "across" ? row : row + i;
      const c = dir === "across" ? col + i : col;
      const cur = grid[r][c];
      if (cur !== null && cur !== word[i]) return false;
      if (cur === word[i]) intersections++;
      else {
        // Avoid parallel adjacent collisions
        if (dir === "across") {
          if ((r > 0 && grid[r - 1][c] !== null) || (r < SIZE - 1 && grid[r + 1][c] !== null)) return false;
        } else {
          if ((c > 0 && grid[r][c - 1] !== null) || (c < SIZE - 1 && grid[r][c + 1] !== null)) return false;
        }
      }
    }
    // Check caps before/after word
    if (dir === "across") {
      if ((col > 0 && grid[row][col - 1] !== null) || (col + word.length < SIZE && grid[row][col + word.length] !== null)) return false;
    } else {
      if ((row > 0 && grid[row - 1][col] !== null) || (row + word.length < SIZE && grid[row + word.length][col] !== null)) return false;
    }
    return intersections > 0;
  };

  for (let idx = 1; idx < candidates.length && placed.length < 7; idx++) {
    const cand = candidates[idx];
    let best = null;
    for (let r = 0; r < SIZE && !best; r++) {
      for (let c = 0; c < SIZE && !best; c++) {
        for (const dir of ["down", "across"]) {
          if (canPlace(cand.clean, r, c, dir)) {
            best = { row: r, col: c, dir };
            break;
          }
        }
      }
    }
    if (best) {
      for (let i = 0; i < cand.clean.length; i++) {
        const r = best.dir === "across" ? best.row : best.row + i;
        const c = best.dir === "across" ? best.col + i : best.col;
        grid[r][c] = cand.clean[i];
      }
      placed.push({ ...best, word: cand.clean, clue: cand.clue, wordObj: cand.wordObj });
    }
  }

  // Assign clue numbers
  let num = 1;
  const numMap = new Map();
  placed.sort((a, b) => a.row - b.row || a.col - b.col);
  placed.forEach((p) => {
    const key = `${p.row},${p.col}`;
    if (!numMap.has(key)) numMap.set(key, num++);
    p.num = numMap.get(key);
  });

  return { size: SIZE, grid, placed };
}

function startCrosswordGame() {
  const layout = generateCrosswordLayout(getActiveGameWords());
  cwState.size = layout.size;
  cwState.solution = layout.grid;
  cwState.userGrid = Array.from({ length: layout.size }, () => new Array(layout.size).fill(""));
  cwState.placed = layout.placed;
  cwState.checked = false;
  if (layout.placed.length) {
    cwState.selectedCell = { row: layout.placed[0].row, col: layout.placed[0].col };
    cwState.activeDir = layout.placed[0].dir;
  } else {
    cwState.selectedCell = null;
  }
  renderCrosswordGame();
}

function getActiveCrosswordClue() {
  if (!cwState.selectedCell) return cwState.placed[0] || null;
  const { row, col } = cwState.selectedCell;
  const matches = cwState.placed.filter((p) =>
    p.dir === "across"
      ? p.row === row && col >= p.col && col < p.col + p.word.length
      : p.col === col && row >= p.row && row < p.row + p.word.length
  );
  return matches.find((m) => m.dir === cwState.activeDir) || matches[0] || cwState.placed[0] || null;
}

function cwHandleKey(key) {
  if (!cwState.selectedCell || !cwState.placed.length) return;
  const { row, col } = cwState.selectedCell;
  const clue = getActiveCrosswordClue();
  if (key === "BACKSPACE") {
    cwState.userGrid[row][col] = "";
    if (clue) {
      const nr = clue.dir === "down" ? row - 1 : row;
      const nc = clue.dir === "across" ? col - 1 : col;
      if (nr >= 0 && nc >= 0 && cwState.solution[nr]?.[nc]) cwState.selectedCell = { row: nr, col: nc };
    }
    cwState.checked = false;
    renderCrosswordGame();
    return;
  }
  if (key.length === 1 && /[\p{L}]/u.test(key)) {
    cwState.userGrid[row][col] = key.toUpperCase();
    cwState.checked = false;
    if (clue) {
      const nr = clue.dir === "down" ? row + 1 : row;
      const nc = clue.dir === "across" ? col + 1 : col;
      if (cwState.solution[nr]?.[nc]) cwState.selectedCell = { row: nr, col: nc };
    }
    renderCrosswordGame();
  }
}

function renderCrosswordGame() {
  if (!gamesViewEl) return;
  if (!cwState.placed.length) {
    gamesViewEl.innerHTML = `
      <div class="game-hud"><button id="exitGameBtn" class="btn btn-ghost btn-sm" type="button">← All Games</button></div>
      <div class="study-card empty-state"><h3>Not enough words for a crossword</h3><p class="muted-text">Load the sample deck or upload at least 3 single words (3–10 letters).</p></div>
    `;
    document.getElementById("exitGameBtn")?.addEventListener("click", () => { state.activeGame = "hub"; renderGamesView(); });
    return;
  }

  const activeClue = getActiveCrosswordClue();
  const activeWordSet = new Set();
  if (activeClue) {
    for (let i = 0; i < activeClue.word.length; i++) {
      const r = activeClue.dir === "across" ? activeClue.row : activeClue.row + i;
      const c = activeClue.dir === "across" ? activeClue.col + i : activeClue.col;
      activeWordSet.add(`${r},${c}`);
    }
  }
  const numLookup = {};
  cwState.placed.forEach((p) => { numLookup[`${p.row},${p.col}`] = p.num; });

  let cellsHtml = "";
  for (let r = 0; r < cwState.size; r++) {
    for (let c = 0; c < cwState.size; c++) {
      const sol = cwState.solution[r][c];
      if (!sol) {
        cellsHtml += `<div class="cw-cell blocked"></div>`;
        continue;
      }
      const val = cwState.userGrid[r][c] || "";
      const isSel = cwState.selectedCell?.row === r && cwState.selectedCell?.col === c;
      const isActive = activeWordSet.has(`${r},${c}`);
      let statusCls = "";
      if (cwState.checked && val) {
        statusCls = normalizeAccentChar(val) === normalizeAccentChar(sol) ? "correct" : "wrong";
      }
      const numTag = numLookup[`${r},${c}`] ? `<span class="cw-cell-num">${numLookup[`${r},${c}`]}</span>` : "";
      cellsHtml += `<div class="cw-cell ${isActive ? "active-word" : ""} ${isSel ? "selected" : ""} ${statusCls}" data-cwr="${r}" data-cwc="${c}">${numTag}${escapeHtml(val)}</div>`;
    }
  }

  gamesViewEl.innerHTML = `
    <div class="game-hud">
      <button id="exitGameBtn" class="btn btn-ghost btn-sm" type="button">← All Games</button>
      <div class="game-hud-stats">
        <button id="cwCheckBtn" class="btn btn-primary btn-sm" type="button">Check Grid</button>
        <button id="cwRevealBtn" class="btn btn-secondary btn-sm" type="button">Reveal Letter</button>
        <button id="cwNewBtn" class="btn btn-ghost btn-sm" type="button">↻ New Puzzle</button>
      </div>
    </div>

    <div class="study-card">
      ${activeClue ? `<div class="turkish-box" style="margin-bottom:14px;"><strong>${activeClue.num} ${activeClue.dir.toUpperCase()}:</strong> ${escapeHtml(activeClue.clue)}</div>` : ""}
      <div class="cw-layout">
        <div class="cw-grid" style="grid-template-columns:repeat(${cwState.size}, 1fr);">${cellsHtml}</div>
        <div class="cw-clues-panel">
          <div class="section-label">Clues (Tap to focus, type on keyboard)</div>
          ${cwState.placed.map((p, idx) => {
            const solved = Array.from({ length: p.word.length }, (_, i) => {
              const rr = p.dir === "across" ? p.row : p.row + i;
              const cc = p.dir === "across" ? p.col + i : p.col;
              return normalizeAccentChar(cwState.userGrid[rr][cc]) === normalizeAccentChar(p.word[i]);
            }).every(Boolean);
            return `
              <div class="cw-clue-item ${activeClue === p ? "active" : ""} ${solved ? "solved" : ""}" data-cw-clue="${idx}">
                <strong>${p.num} ${p.dir === "across" ? "Across" : "Down"}:</strong> ${escapeHtml(p.clue)}
              </div>
            `;
          }).join("")}
        </div>
      </div>
    </div>
  `;

  document.getElementById("exitGameBtn")?.addEventListener("click", () => { state.activeGame = "hub"; renderGamesView(); });
  document.getElementById("cwCheckBtn")?.addEventListener("click", () => { cwState.checked = true; renderCrosswordGame(); });
  document.getElementById("cwRevealBtn")?.addEventListener("click", () => {
    if (!cwState.selectedCell) return;
    const { row, col } = cwState.selectedCell;
    if (cwState.solution[row]?.[col]) cwState.userGrid[row][col] = cwState.solution[row][col];
    renderCrosswordGame();
  });
  document.getElementById("cwNewBtn")?.addEventListener("click", startCrosswordGame);

  gamesViewEl.querySelectorAll("[data-cwr]").forEach((cell) => {
    cell.addEventListener("click", () => {
      const r = Number(cell.dataset.cwr), c = Number(cell.dataset.cwc);
      if (cwState.selectedCell?.row === r && cwState.selectedCell?.col === c) {
        cwState.activeDir = cwState.activeDir === "across" ? "down" : "across";
      } else {
        cwState.selectedCell = { row: r, col: c };
      }
      renderCrosswordGame();
    });
  });
  gamesViewEl.querySelectorAll("[data-cw-clue]").forEach((el) => {
    el.addEventListener("click", () => {
      const p = cwState.placed[Number(el.dataset.cwClue)];
      if (p) {
        cwState.selectedCell = { row: p.row, col: p.col };
        cwState.activeDir = p.dir;
        renderCrosswordGame();
      }
    });
  });
}

// ============================================================================
// EVENT BINDINGS & APP INITIALIZATION
// ============================================================================

function bindEvents() {
  bindDrawerAndReaderEvents();

  // Auth & Streak Calendar
  googleSignInBtn?.addEventListener("click", signInWithGoogle);
  signOutBtn?.addEventListener("click", signOutUser);
  streakBadgeEl?.addEventListener("click", openStreakCalendarModal);
  streakCalendarModalEl?.addEventListener("click", (e) => {
    if (e.target === streakCalendarModalEl) streakCalendarModalEl.classList.add("hidden");
  });

  // Min words modal
  closeMinWordsModalBtn?.addEventListener("click", hideMinWordsPopup);
  minWordsModalEl?.addEventListener("click", (e) => { if (e.target === minWordsModalEl) hideMinWordsPopup(); });

  // Text selection highlight popover
  document.addEventListener("mouseup", scheduleSelectionEvaluation);
  document.addEventListener("touchend", scheduleSelectionEvaluation);
  dblclickHighlightBtn?.addEventListener("click", () => {
    if (!pendingSelectionInfo) return;
    if (pendingSelectionInfo.alreadySaved) removeCrossPageHighlight(pendingSelectionInfo.term);
    else onWordHighlighted({ word: pendingSelectionInfo.term, langCode: pendingSelectionInfo.langCode });
    window.getSelection()?.removeAllRanges();
    hideSelectionPopover();
  });

  // Friends & Nudges
  copyFriendCodeBtn?.addEventListener("click", async () => {
    if (!state.friendCode) return;
    try { await navigator.clipboard.writeText(state.friendCode); setFriendsStatus(`Copied ${state.friendCode}!`); }
    catch (_) { setFriendsStatus(`Your code: ${state.friendCode}`); }
  });
  addFriendForm?.addEventListener("submit", (e) => { e.preventDefault(); addFriendByCode(friendCodeInput?.value || ""); });
  nudgeStartBtn?.addEventListener("click", () => { markActiveNudgesSeen(); switchWorkspaceView("study"); });
  dismissNudgeBtn?.addEventListener("click", markActiveNudgesSeen);

  // Upload AI Reading Instructions controls
  const syncAiInstructionsUi = () => {
    const hasCustom = Boolean((uploadAiInstructionsInput?.value || "").trim());
    clearAiInstructionsBtn?.classList.toggle("hidden", !hasCustom);
    aiInstructionsActiveHint?.classList.toggle("hidden", !hasCustom);
    if (forceAiExtractCheckbox) {
      if (hasCustom) {
        forceAiExtractCheckbox.checked = true;
        forceAiExtractCheckbox.disabled = true;
      } else {
        forceAiExtractCheckbox.disabled = false;
      }
    }
  };
  uploadAiInstructionsInput?.addEventListener("input", syncAiInstructionsUi);
  clearAiInstructionsBtn?.addEventListener("click", () => {
    if (uploadAiInstructionsInput) uploadAiInstructionsInput.value = "";
    if (forceAiExtractCheckbox) {
      forceAiExtractCheckbox.disabled = false;
      forceAiExtractCheckbox.checked = false;
    }
    syncAiInstructionsUi();
  });
  document.querySelectorAll("[data-ai-inst]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const snippet = chip.getAttribute("data-ai-inst") || "";
      if (!uploadAiInstructionsInput || !snippet) return;
      const cur = uploadAiInstructionsInput.value.trim();
      uploadAiInstructionsInput.value = cur ? `${cur}\n${snippet}` : snippet;
      syncAiInstructionsUi();
      uploadAiInstructionsInput.focus();
    });
  });

  // Upload & Paste List
  if (uploadBox && pdfUpload) {
    uploadBox.addEventListener("click", () => { pdfUpload.value = ""; pdfUpload.click(); });
    uploadBox.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pdfUpload.value = ""; pdfUpload.click(); }
    });
    uploadBox.addEventListener("dragover", (e) => { e.preventDefault(); uploadBox.style.borderColor = "var(--primary)"; });
    uploadBox.addEventListener("dragleave", () => { uploadBox.style.borderColor = ""; });
    uploadBox.addEventListener("drop", (e) => {
      e.preventDefault();
      uploadBox.style.borderColor = "";
      if (e.dataTransfer?.files?.length) processUploadedFiles(e.dataTransfer.files);
    });
    pdfUpload.addEventListener("change", (e) => { if (e.target.files?.length) processUploadedFiles(e.target.files); });
  }
  loadDemoBtn?.addEventListener("click", loadSampleDeck);
  importPastedListBtn?.addEventListener("click", async () => {
    const raw = (pasteWordListInput?.value || "").trim();
    if (!raw) return setUploadStatus("Paste words, notes, or lines like 'word - definition' first.", true);
    const lang = uploadLangSelect?.value || "en";
    const autoFillDefs = autoFillDefsCheckbox ? autoFillDefsCheckbox.checked : true;
    const customInstructions = (uploadAiInstructionsInput?.value || "").trim();
    const forceAi = Boolean(forceAiExtractCheckbox?.checked || customInstructions);

    let words = [];
    try {
      if (forceAi) {
        if (!hasAiConfigured()) {
          return setUploadStatus("AI Smart Extract & custom reading instructions require a Gemini API key in ☰ AI Setup.", true);
        }
        importPastedListBtn.disabled = true;
        setUploadStatus("AI reading pasted text with your instructions...");
        words = await extractVocabWithAiText(raw, { langCode: lang, autoFillDefs, customInstructions });
      } else {
        words = parseVocabularyText(raw);
        if (!words.length && hasAiConfigured()) {
          importPastedListBtn.disabled = true;
          setUploadStatus("Standard parser found 0 pairs — trying AI Smart Extract...");
          words = await extractVocabWithAiText(raw, { langCode: lang, autoFillDefs, customInstructions });
        }
      }
    } catch (err) {
      return setUploadStatus(`AI import failed: ${err.message}`, true);
    } finally {
      importPastedListBtn.disabled = false;
    }

    if (!words.length) return setUploadStatus("No vocabulary items found. Try lines like 'word - definition' or enable AI Smart Extract.", true);
    const title = (pasteDeckTitleInput?.value || "").trim() || `Pasted Deck (${words.length})`;
    const resolvedLang = lang === "auto" ? (detectScriptLanguage(words.map((w) => w.word).join(" ")) || "en") : lang;
    state.files.push({ id: "paste-" + Date.now(), name: title, lang: resolvedLang, checked: true, words });
    if (pasteWordListInput) pasteWordListInput.value = "";
    if (pasteDeckTitleInput) pasteDeckTitleInput.value = "";
    syncDailySession();
    state.currentIndex = 0;
    renderAll();
    setUploadStatus(`Imported "${title}" (${words.length} items).`);
  });

  // Daily Goal & Progress Controls
  applyDailyLimitBtn?.addEventListener("click", () => {
    const val = Number(dailyLimitInput?.value);
    if (!Number.isFinite(val) || val < MIN_DAILY_WORDS) {
      if (dailyLimitInput) dailyLimitInput.value = Math.max(MIN_DAILY_WORDS, state.settings.dailyLimit || DEFAULT_DAILY_WORDS);
      showMinWordsPopup();
      return;
    }
    state.settings.dailyLimit = Math.min(250, Math.floor(val));
    state.dailySession.extraBoost = 0;
    state.dailySession.extraMistakeBoost = 0;
    syncDailySession();
    state.currentIndex = 0;
    renderAll();
    setStatus(`Daily target set to ${state.settings.dailyLimit} words.`);
  });
  shuffleQueueBtn?.addEventListener("click", () => { syncDailySession({ forceReshuffle: true }); state.currentIndex = 0; renderAll(); });
  addExtraWordsBtn?.addEventListener("click", () => addExtraPracticeWords(5));
  rerollNewWordsBtn?.addEventListener("click", rerollNewWordsToday);
  addFromMistakesBtn?.addEventListener("click", () => addFromMistakes(5));
  exportCardsPdfBtn?.addEventListener("click", exportTodayFlashcardsPdf);
  exportCardsJpgBtn?.addEventListener("click", exportTodayFlashcardsJpeg);

  // Language, Enrich, API Key
  targetLangSelect?.addEventListener("change", () => {
    state.settings.targetLang = targetLangSelect.value || "tr";
    saveState();
    renderStudyStage();
  });
  enrichBtn?.addEventListener("click", () => {
    if (state.isEnriching) state.stopEnrichRequested = true;
    else enrichSelectedWords();
  });
  toggleApiKeyBtn?.addEventListener("click", () => {
    if (!geminiApiKeyInput) return;
    const isPw = geminiApiKeyInput.type === "password";
    geminiApiKeyInput.type = isPw ? "text" : "password";
    toggleApiKeyBtn.textContent = isPw ? "Hide" : "Show";
  });
  saveApiKeyBtn?.addEventListener("click", () => {
    state.settings.geminiApiKey = (geminiApiKeyInput?.value || "").trim();
    saveState();
    setApiKeyStatus(state.settings.geminiApiKey ? "Gemini API key saved." : "API key cleared.");
  });
  clearApiKeyBtn?.addEventListener("click", () => {
    state.settings.geminiApiKey = "";
    if (geminiApiKeyInput) geminiApiKeyInput.value = "";
    saveState();
    setApiKeyStatus("API key cleared.");
  });

  // Step Tabs
  stepTabs.forEach((tab) => {
    tab.addEventListener("click", () => switchStep(Number(tab.dataset.step)));
  });

  // Global Keyboard Shortcuts (Study Steps, Wordle, Crossword, Escape)
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      setNavDrawerOpen(false);
      hideMinWordsPopup();
      streakCalendarModalEl?.classList.add("hidden");
      hideSelectionPopover();
      hideBookTranslationPopover(true);
      return;
    }

    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (activeView === "games" && state.activeGame === "wordle") {
      if (e.key === "Backspace") { e.preventDefault(); wordleHandleKey("BACKSPACE"); }
      else if (e.key === "Enter") { e.preventDefault(); wordleHandleKey("ENTER"); }
      else if (e.key.length === 1 && /[\p{L}]/u.test(e.key)) { wordleHandleKey(e.key); }
      return;
    }
    if (activeView === "games" && state.activeGame === "crossword") {
      if (e.key === "Backspace") { e.preventDefault(); cwHandleKey("BACKSPACE"); }
      else if (e.key.length === 1 && /[\p{L}]/u.test(e.key)) { cwHandleKey(e.key); }
      return;
    }
    if (activeView === "study") {
      if (e.key === "ArrowRight") nextCard();
      else if (e.key === "ArrowLeft") prevCard();
      else if (e.key === " " && state.currentStep === 2) {
        e.preventDefault();
        state.isFlipped = !state.isFlipped;
        renderStudyStage();
      }
    }
  });
}

function loadLocalState() {
  try {
    const f = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    if (Array.isArray(f)) {
      state.files = f;
      state.files.forEach((file) => { if (!file.lang) file.lang = "en"; (file.words || []).forEach(ensureSrs); });
    }
  } catch (_) {}
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    if (s && typeof s === "object") state.settings = { ...state.settings, ...s };
  } catch (_) {}
  try {
    const sess = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (sess && sess.date === getLocalDateStr(0)) {
      state.dailySession = { ...createEmptyDailySession(getLocalDateStr(0)), ...sess };
    }
    if (Array.isArray(sess?.highlightedWords)) highlightedWords = sess.highlightedWords;
  } catch (_) {}
  try {
    const st = JSON.parse(localStorage.getItem(STREAK_KEY) || "null");
    if (st) state.streak = { ...createEmptyStreak(), ...st };
  } catch (_) {}
  try {
    const mc = JSON.parse(localStorage.getItem(MORPHEME_CACHE_KEY) || "{}");
    if (mc && typeof mc === "object") state.morphemeDeckCaches = mc;
  } catch (_) {}
}

async function init() {
  loadLocalState();
  applyTheme(state.settings.themeMode || "light");
  applyReaderMode(state.settings.readerMode || "day");
  syncSettingsInputs();
  bindEvents();
  syncDailySession();
  renderAll();
  try {
    loadedBooksMeta = await listSavedBooksFromDb();
    renderSavedBooksBar();
  } catch (_) {}
}

init();
