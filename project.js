import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAnalytics } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-analytics.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  collection,
  query,
  where,
  getDocs,
  updateDoc
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

// ---------- Firebase & Backend Proxy Initialization ----------
const firebaseConfig = {
  apiKey: "AIzaSyDmCmLkP4pkp-a4IWKiAGuqUwTSCUwHfwc",
  authDomain: "vocablab-465ae.firebaseapp.com",
  projectId: "vocablab-465ae",
  storageBucket: "vocablab-465ae.firebasestorage.app",
  messagingSenderId: "26763183132",
  appId: "1:26763183132:web:b54bbb8bbb6f5a634d4bd9",
  measurementId: "G-KK71JT869M"
};

// Optional serverless / backend endpoint so API keys do not need to live in frontend code or GitHub
const AI_PROXY_URL = "";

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
let presenceTimerId = null;
let friendsRefreshTimerId = null;
let friendProfilesCache = [];
let activeNudges = [];
let sentNudgesToday = new Set();

// Pending selection highlight state
let pendingSelectionInfo = null;
let selectionDebounceId = null;

// Drawer, views & IndexedDB Book Reader state
let activeView = "study"; // "study" | "upload" | "reader"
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
let highlightedWords = []; // Lightweight cross-page word list synced with user data
let bookTranslationPopoverEl = null;

// Configure PDF.js worker
if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
}

// ---------- Storage Keys & Constants ----------
const STORAGE_KEY = "vocablab_files_v1";
const SETTINGS_KEY = "vocablab_settings_v2";
const SESSION_KEY = "vocablab_daily_session_v3";
const STREAK_KEY = "vocablab_streak_v1";

const MIN_DAILY_WORDS = 10;
const MAX_DAILY_REVIEWS = 25;

const GEMINI_FREE_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash"
];

// Fastest low-latency Gemini TTS models for native pronunciation of words & sentences
const GEMINI_TTS_MODELS = [
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
  "gemini-2.5-flash-tts"
];

let cachedWorkingGeminiModel = null;
let cachedWorkingTtsModel = null;

// Session-only in-memory cache & background prefetch tracking for Gemini native TTS audio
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
    minWords: 220,
    targetRange: "250 to 350 words",
    styleInstruction:
      "Write a clear, engaging story or everyday article using simple sentences, basic everyday grammar, and clear context clues around each vocabulary word."
  },
  intermediate: {
    id: "intermediate",
    label: "Intermediate Article (B1–B2)",
    badge: "Intermediate (B1–B2)",
    fallbackTitle: "Intermediate Reading Passage",
    minWords: 420,
    targetRange: "450 to 600 words",
    styleInstruction:
      "Write a natural, well-paced article with moderate sentence variety, practical examples, and clear context clues around every vocabulary word."
  },
  advanced: {
    id: "advanced",
    label: "Advanced Essay / Article (C1–C2)",
    badge: "Advanced (C1–C2)",
    fallbackTitle: "Advanced Reading Passage",
    minWords: 600,
    targetRange: "650 to 800 words",
    styleInstruction:
      "Write a rich, nuanced essay or analytical article with varied syntax, sophisticated vocabulary, and clear contextual clues for every target word."
  },
  scientific: {
    id: "scientific",
    label: "Scientific Article (Academic)",
    badge: "Scientific Article",
    fallbackTitle: "Scientific Reading Passage",
    minWords: 650,
    targetRange: "700 to 850 words",
    styleInstruction:
      "Write a formal, publication-quality scientific article using academic language, structured reasoning, and concrete empirical examples that weave in every target word naturally."
  },
  sat: {
    id: "sat",
    label: "SAT-Style Passage (English)",
    badge: "SAT-Style Passage",
    fallbackTitle: "SAT-Style Reading Passage",
    minWords: 600,
    targetRange: "750 to 900 words",
    styleInstruction:
      "Write an authoritative, cohesive SAT-style academic reading passage blending scientific inquiry, historical context, or analytical argument with strong context clues around every vocabulary word."
  }
};

function getReadingPreset(presetKey, langCode = "en") {
  if (presetKey === "sat" && langCode !== "en") {
    return READING_PRESETS.scientific;
  }
  return READING_PRESETS[presetKey] || READING_PRESETS.scientific;
}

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

let availableVoices = [];
let activeTtsAudio = null;

function createEmptyDailySession(dateStr = getLocalDateStr(0)) {
  return {
    date: dateStr,
    checkedSignature: "",
    randomPicked: true,
    items: [],
    perFileItems: {},
    stepOrders: { 2: [], 3: [], 4: [] },
    readingPassage: null
  };
}

function createEmptyStreak() {
  return {
    currentStreak: 0,
    longestStreak: 0,
    lastCompletedDate: null
  };
}

let state = {
  files: [],
  settings: {
    dailyLimit: 15,
    targetLang: "tr",
    geminiApiKey: ""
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
  satResults: {}
};

// ---------- DOM Elements ----------
const navDrawerEl = document.getElementById("navDrawer");
const navDrawerBackdropEl = document.getElementById("navDrawerBackdrop");
const hamburgerMenuBtn = document.getElementById("hamburgerMenuBtn");
const closeNavDrawerBtn = document.getElementById("closeNavDrawerBtn");
const studyFlowContainerEl = document.getElementById("studyFlowContainer");
const uploadViewEl = document.getElementById("uploadView");
const bookReaderViewEl = document.getElementById("bookReaderView");
const bookUploadBoxEl = document.getElementById("bookUploadBox");
const bookPdfInputEl = document.getElementById("bookPdfInput");
const bookReaderStatusEl = document.getElementById("bookReaderStatus");
const bookStorageQuotaTextEl = document.getElementById("bookStorageQuotaText");
const savedBooksBarEl = document.getElementById("savedBooksBar");
const bookReaderStageEl = document.getElementById("bookReaderStage");

const streakBadgeEl = document.getElementById("streakBadge");
const streakCountEl = document.getElementById("streakCount");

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
const uploadBox = document.getElementById("uploadBox");
const pdfUpload = document.getElementById("pdfUpload");
const uploadStatusEl = document.getElementById("uploadStatus");
const loadDemoBtn = document.getElementById("loadDemoBtn");
const fileListEl = document.getElementById("fileList");
const highlightsCountBadgeEl = document.getElementById("highlightsCountBadge");
const highlightsFileListEl = document.getElementById("highlightsFileList");
const selectedCountEl = document.getElementById("selectedCount");
const dailyLimitInput = document.getElementById("dailyLimitInput");
const applyDailyLimitBtn = document.getElementById("applyDailyLimitBtn");
const shuffleQueueBtn = document.getElementById("shuffleQueueBtn");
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

// ---------- Minimum Daily Words Modal Helpers ----------
function showMinWordsPopup() {
  minWordsModalEl?.classList.remove("hidden");
}

function hideMinWordsPopup() {
  minWordsModalEl?.classList.add("hidden");
}

// ---------- Word-Form Matching, Language Highlights & Hook (onWordHighlighted) ----------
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
  if (langCode === "ko" || langCode === "ja" || langCode === "zh" || langCode !== "en") {
    return buildWordMatchRegex(clean, langCode, globalFlag);
  }

  const root = getWordStemRoot(clean);
  const escapedRoot = escapeRegex(root);
  const escapedExact = escapeRegex(clean);

  // Matches e.g. elucidate, elucidated, elucidating, elucidates, elucidation, elucidative
  const familyPattern = `(?:${escapedExact}|${escapedRoot}(?:e|ed|es|ing|ings|ation|ations|ion|ions|ive|ively|al|ally|ant|ance|ent|ence|er|ers|or|ors|y)?)`;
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

  for (const w of highlightedWords) {
    register(w, resolveWordLang(w, "en"));
  }
  for (const f of state.files) {
    if (!f?.isHighlightsDeck || !Array.isArray(f.words)) continue;
    for (const w of f.words) {
      if (w?.word) register(w.word, f.lang || "en");
    }
  }
  return entries;
}

function isWordCrossPageHighlighted(word) {
  const clean = cleanSelectedTerm(word);
  if (!clean) return false;
  const lang = resolveWordLang(clean, "en");
  const root = getWordStemRoot(clean);
  const lower = clean.toLowerCase();

  if (
    highlightedWords.some(
      (w) => w.normalize("NFC").toLowerCase() === lower || getWordStemRoot(w) === root
    )
  ) {
    return true;
  }

  for (const f of state.files) {
    if (!f?.isHighlightsDeck || !Array.isArray(f.words)) continue;
    if (
      f.words.some((w) => {
        const wLower = String(w?.word || "").normalize("NFC").toLowerCase();
        return (
          wLower === lower ||
          (resolveWordLang(w.word, f.lang || "en") === lang && getWordStemRoot(w.word) === root)
        );
      })
    ) {
      return true;
    }
  }
  return false;
}

function findExistingWordDetails(term, langCode) {
  const norm = term.normalize("NFC").toLowerCase();
  const root = getWordStemRoot(norm);

  for (const f of state.files) {
    if (!Array.isArray(f?.words)) continue;
    const match = f.words.find((w) => {
      const wNorm = String(w?.word || "").normalize("NFC").toLowerCase();
      return (
        wNorm === norm ||
        (resolveWordLang(w.word, f.lang || "en") === langCode && getWordStemRoot(w.word) === root)
      );
    });
    if (match) return match;
  }
  return null;
}

function saveWordToLanguageHighlightsDeck(
  term,
  preferredLang = "en",
  { checkDeck = true, pageNumber = null, bookId = null } = {}
) {
  const cleanTerm = cleanSelectedTerm(term);
  if (!cleanTerm) return null;

  const langCode = resolveWordLang(cleanTerm, preferredLang);
  const { deck, wordObj } = findWordInHighlightsDeck(cleanTerm, langCode);

  if (checkDeck) {
    deck.checked = true;
  }

  let targetWordObj = wordObj;
  if (!targetWordObj) {
    const existingDetails = findExistingWordDetails(cleanTerm, langCode);
    targetWordObj = {
      id: "hl-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      word: cleanTerm,
      pos: existingDetails?.pos || "",
      ipa: existingDetails?.ipa || "",
      definition:
        existingDetails?.definition ||
        (bookId
          ? `Highlighted in book (page ${pageNumber || 1}) — includes word forms`
          : `Saved from Reading in ${getLangName(langCode)}`),
      turkish: existingDetails?.turkish || "",
      turkishLang: existingDetails?.turkishLang || "",
      example: existingDetails?.example || "",
      exampleAiGenerated: Boolean(existingDetails?.exampleAiGenerated),
      satPassage: existingDetails?.satPassage || "",
      satDistractors: Array.isArray(existingDetails?.satDistractors)
        ? [...existingDetails.satDistractors]
        : [],
      satAiGenerated: Boolean(existingDetails?.satAiGenerated),
      defaultQuestions:
        existingDetails?.defaultQuestions && typeof existingDetails.defaultQuestions === "object"
          ? { ...existingDetails.defaultQuestions }
          : {}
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

function onWordHighlighted({ word, langCode = "en", pageNumber = null, bookId = null }) {
  const saved = saveWordToLanguageHighlightsDeck(word, langCode, {
    checkDeck: true,
    pageNumber,
    bookId
  });
  if (!saved) return;

  if (state.currentStep === 5) {
    state.selectedReadingWordId = saved.wordObj.id;
  }
  if (activeView === "reader" && activeBookRecord) {
    renderBookReaderPage();
  }
}

function removeCrossPageHighlight(word) {
  const cleanTerm = cleanSelectedTerm(word);
  if (!cleanTerm) return;
  const root = getWordStemRoot(cleanTerm);
  const lower = cleanTerm.normalize("NFC").toLowerCase();

  highlightedWords = highlightedWords.filter(
    (w) => w.normalize("NFC").toLowerCase() !== lower && getWordStemRoot(w) !== root
  );

  for (const f of state.files) {
    if (f?.isHighlightsDeck && Array.isArray(f.words)) {
      const removedMatch = f.words.find(
        (w) =>
          w.word.normalize("NFC").toLowerCase() === lower || getWordStemRoot(w.word) === root
      );
      if (removedMatch && state.selectedReadingWordId === removedMatch.id) {
        state.selectedReadingWordId = null;
      }
      f.words = f.words.filter(
        (w) =>
          w.word.normalize("NFC").toLowerCase() !== lower && getWordStemRoot(w.word) !== root
      );
    }
  }

  syncDailySession();
  saveState();
  renderAll();
  if (activeView === "reader" && activeBookRecord) {
    renderBookReaderPage();
  }
}

// ---------- Hamburger Drawer & View Navigation ----------
function setNavDrawerOpen(isOpen) {
  if (!navDrawerEl || !navDrawerBackdropEl || !hamburgerMenuBtn) return;
  navDrawerEl.classList.toggle("is-open", Boolean(isOpen));
  navDrawerBackdropEl.classList.toggle("is-open", Boolean(isOpen));
  navDrawerEl.setAttribute("aria-hidden", String(!isOpen));
  navDrawerBackdropEl.setAttribute("aria-hidden", String(!isOpen));
  hamburgerMenuBtn.setAttribute("aria-expanded", String(Boolean(isOpen)));
}

function switchWorkspaceView(viewName) {
  activeView = ["study", "upload", "reader"].includes(viewName) ? viewName : "study";
  setNavDrawerOpen(false);
  hideBookTranslationPopover(true);

  studyFlowContainerEl?.classList.toggle("hidden", activeView !== "study");
  uploadViewEl?.classList.toggle("hidden", activeView !== "upload");
  bookReaderViewEl?.classList.toggle("hidden", activeView !== "reader");

  document.querySelectorAll(".drawer-nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === activeView);
  });

  if (activeView === "reader") {
    refreshStorageEstimateLabel();
    renderSavedBooksBar();
    if (activeBookRecord) {
      renderBookReaderPage();
    }
  }
}

function bindDrawerAndReaderEvents() {
  hamburgerMenuBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = navDrawerEl?.classList.contains("is-open");
    setNavDrawerOpen(!isOpen);
  });

  closeNavDrawerBtn?.addEventListener("click", () => setNavDrawerOpen(false));
  navDrawerBackdropEl?.addEventListener("click", () => setNavDrawerOpen(false));

  document.querySelectorAll(".drawer-nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchWorkspaceView(btn.dataset.view);
    });
  });

  document.getElementById("backFromUploadBtn")?.addEventListener("click", () => {
    switchWorkspaceView("study");
  });

  document.getElementById("backFromReaderBtn")?.addEventListener("click", () => {
    switchWorkspaceView("study");
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (bookTranslationPopoverEl) {
        hideBookTranslationPopover();
      }
      if (navDrawerEl?.classList.contains("is-open")) {
        setNavDrawerOpen(false);
      }
    }
  });

  if (bookUploadBoxEl && bookPdfInputEl) {
    bookUploadBoxEl.addEventListener("click", () => {
      bookPdfInputEl.value = "";
      bookPdfInputEl.click();
    });

    bookUploadBoxEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        bookPdfInputEl.value = "";
        bookPdfInputEl.click();
      }
    });

    bookUploadBoxEl.addEventListener("dragover", (e) => {
      e.preventDefault();
      bookUploadBoxEl.style.borderColor = "var(--primary)";
      bookUploadBoxEl.style.background = "var(--primary-soft)";
    });

    bookUploadBoxEl.addEventListener("dragleave", () => {
      bookUploadBoxEl.style.borderColor = "";
      bookUploadBoxEl.style.background = "";
    });

    bookUploadBoxEl.addEventListener("drop", async (e) => {
      e.preventDefault();
      bookUploadBoxEl.style.borderColor = "";
      bookUploadBoxEl.style.background = "";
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

// ---------- IndexedDB & Storage Quota Guard for Book PDFs ----------
function openBookDb() {
  if (bookDbPromise) return bookDbPromise;
  bookDbPromise = new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("IndexedDB is not supported in this browser."));
      return;
    }
    const req = indexedDB.open(BOOK_DB_NAME, BOOK_DB_VERSION);
    req.onupgradeneeded = () => {
      const dbInstance = req.result;
      if (!dbInstance.objectStoreNames.contains(BOOK_STORE_NAME)) {
        dbInstance.createObjectStore(BOOK_STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Failed to open IndexedDB."));
  });
  return bookDbPromise;
}

async function checkStorageAllowance(requiredBytes) {
  if (requiredBytes > MAX_BOOK_BYTES) {
    throw new Error("Book PDF exceeds the 80 MB single-file limit.");
  }
  if (navigator.storage && typeof navigator.storage.estimate === "function") {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    if (quota > 0) {
      const remaining = quota - usage;
      if (requiredBytes > remaining * 0.9) {
        throw new Error(
          `Not enough local storage space (${Math.round(remaining / 1048576)} MB available).`
        );
      }
    }
  }
}

async function refreshStorageEstimateLabel() {
  if (!bookStorageQuotaTextEl) return;
  if (navigator.storage && typeof navigator.storage.estimate === "function") {
    try {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      const usedMb = (usage / 1048576).toFixed(1);
      const quotaMb = quota ? (quota / 1048576).toFixed(0) : "—";
      bookStorageQuotaTextEl.textContent = `Stored locally in IndexedDB • Device storage used: ${usedMb} MB / ${quotaMb} MB`;
      return;
    } catch (_) {}
  }
  bookStorageQuotaTextEl.textContent = "PDF books are stored locally in IndexedDB on your device.";
}

async function listSavedBooksFromDb() {
  const database = await openBookDb();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(BOOK_STORE_NAME, "readonly");
    const store = tx.objectStore(BOOK_STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const records = (req.result || []).map(
        ({ id, title, sizeBytes, currentPage, totalPages, addedAt }) => ({
          id,
          title,
          sizeBytes,
          currentPage: currentPage || 1,
          totalPages: totalPages || 0,
          addedAt
        })
      );
      resolve(records);
    };
    req.onerror = () => reject(req.error);
  });
}

async function getBookRecordFromDb(bookId) {
  const database = await openBookDb();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(BOOK_STORE_NAME, "readonly");
    const store = tx.objectStore(BOOK_STORE_NAME);
    const req = store.get(bookId);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function saveBookRecordToDb(record) {
  const database = await openBookDb();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(BOOK_STORE_NAME, "readwrite");
    const store = tx.objectStore(BOOK_STORE_NAME);
    const req = store.put(record);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function setBookReaderStatus(msg, isError = false) {
  if (!bookReaderStatusEl) return;
  bookReaderStatusEl.style.color = isError ? "var(--danger)" : "var(--primary)";
  bookReaderStatusEl.textContent = msg;
}

async function handleBookPdfUpload(file) {
  if (!file) return;
  try {
    setBookReaderStatus(`Checking storage & loading "${file.name}"...`);
    await checkStorageAllowance(file.size);

    if (!window.pdfjsLib) {
      throw new Error("PDF.js library is not loaded.");
    }

    const buffer = await file.arrayBuffer();
    const pdfDoc = await pdfjsLib.getDocument({ data: buffer.slice(0) }).promise;
    const bookRecord = {
      id: "book-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      title: file.name.replace(/\.pdf$/i, ""),
      sizeBytes: file.size,
      currentPage: 1,
      totalPages: pdfDoc.numPages || 1,
      addedAt: new Date().toISOString(),
      arrayBuffer: buffer
    };

    await saveBookRecordToDb(bookRecord);
    loadedBooksMeta = await listSavedBooksFromDb();
    await refreshStorageEstimateLabel();
    renderSavedBooksBar();
    await openBookInReader(bookRecord.id, 1);
    setBookReaderStatus(`Saved "${bookRecord.title}" (${bookRecord.totalPages} pages) to IndexedDB.`);
  } catch (err) {
    console.error("Book upload failed:", err);
    setBookReaderStatus(err.message || "Could not load PDF book.", true);
  }
}

async function openBookInReader(bookId, pageNum = 1) {
  const record = await getBookRecordFromDb(bookId);
  if (!record || !record.arrayBuffer) return;

  activeBookRecord = record;
  activeBookPdfDoc = await pdfjsLib.getDocument({ data: record.arrayBuffer.slice(0) }).promise;
  activeBookTotalPages = activeBookPdfDoc.numPages || record.totalPages || 1;
  activeBookPage = Math.max(
    1,
    Math.min(activeBookTotalPages, Number(pageNum) || record.currentPage || 1)
  );

  renderSavedBooksBar();
  await renderBookReaderPage();
}

function renderSavedBooksBar() {
  if (!savedBooksBarEl) return;
  if (!loadedBooksMeta.length) {
    savedBooksBarEl.innerHTML = "";
    return;
  }

  savedBooksBarEl.innerHTML = loadedBooksMeta
    .map(
      (b) => `
      <button
        type="button"
        class="book-chip ${activeBookRecord?.id === b.id ? "active" : ""}"
        data-open-book-id="${escapeHtml(b.id)}"
      >
        <span>${escapeHtml(b.title)}</span>
        <span class="muted-text">p. ${b.currentPage}/${b.totalPages || "?"}</span>
      </button>
    `
    )
    .join("");

  savedBooksBarEl.querySelectorAll("[data-open-book-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openBookInReader(btn.dataset.openBookId);
    });
  });
}

async function turnBookPage(delta) {
  if (!activeBookPdfDoc || isPageTurning) return;
  const targetPage = activeBookPage + delta;
  if (targetPage < 1 || targetPage > activeBookTotalPages) return;

  pageTurnDirection = delta >= 0 ? "next" : "prev";
  isPageTurning = true;
  activeBookPage = targetPage;

  if (activeBookRecord) {
    activeBookRecord.currentPage = activeBookPage;
    await saveBookRecordToDb(activeBookRecord).catch(() => {});
    const metaMatch = loadedBooksMeta.find((m) => m.id === activeBookRecord.id);
    if (metaMatch) metaMatch.currentPage = activeBookPage;
    renderSavedBooksBar();
    saveState();
  }

  await renderBookReaderPage();
  setTimeout(() => {
    isPageTurning = false;
  }, 250);
}

// Build clickable/highlightable word boxes positioned directly over the PDF canvas
function buildPdfOverlayBoxes(textItems, viewport, pageLang) {
  const roots = getAllHighlightedRoots();
  const familyMatchers = roots.map((r) => ({
    baseWord: r.word,
    regex: buildWordFamilyRegex(r.word, pageLang, true)
  }));

  const boxes = [];

  for (const item of textItems) {
    if (!item || !item.str || !item.str.trim() || !Array.isArray(item.transform)) continue;

    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || 12;
    const baseLeft = tx[4];
    const baseTop = tx[5] - fontHeight;
    const totalWidth = Math.max(4, (item.width || item.str.length * 6) * viewport.scale);

    const tokenRegex = /\S+/g;
    let m;
    while ((m = tokenRegex.exec(item.str)) !== null) {
      const tok = m[0];
      const clean = cleanSelectedTerm(tok);
      if (!clean) continue;

      const startRatio = m.index / Math.max(1, item.str.length);
      const lenRatio = tok.length / Math.max(1, item.str.length);
      const x = baseLeft + startRatio * totalWidth;
      const w = Math.max(8, lenRatio * totalWidth);
      const h = Math.max(10, fontHeight * 1.15);

      const isHi = familyMatchers.some((fm) => {
        fm.regex.lastIndex = 0;
        return fm.regex.test(clean);
      });

      boxes.push({
        x,
        y: baseTop,
        w,
        h,
        word: clean,
        highlighted: isHi
      });
    }
  }

  return boxes;
}

// ---------- Book Reader Dictionary & Translation Popup ----------
function hideBookTranslationPopover(immediate = false) {
  const el = bookTranslationPopoverEl;
  if (!el) return;
  bookTranslationPopoverEl = null;

  if (immediate) {
    el.remove();
    return;
  }

  el.classList.add("is-closing");
  setTimeout(() => el.remove(), 145);
}

function positionBookTranslationPopover(el, anchorRect) {
  if (!el || !anchorRect) return;
  const halfWidth = 172;
  const centerX = Math.max(
    halfWidth,
    Math.min(window.innerWidth - halfWidth, anchorRect.left + anchorRect.width / 2)
  );
  const showBelow = anchorRect.top < 195;
  const topY = showBelow ? anchorRect.bottom : anchorRect.top;

  el.style.left = `${centerX}px`;
  el.style.top = `${topY}px`;
  el.classList.toggle("below", showBelow);
}

async function enrichBookPopupWord(wordObj, wordLang, targetLang) {
  const tasks = [];

  if (!wordObj.turkish || (wordObj.turkishLang && wordObj.turkishLang !== targetLang)) {
    tasks.push(
      fetchGoogleTranslate(
        wordObj.word,
        wordObj.pos || "",
        wordLang === "auto" ? "auto" : wordLang,
        targetLang
      )
        .then(({ translation, romanization }) => {
          if (translation) {
            wordObj.turkish = translation;
            wordObj.turkishLang = targetLang;
          }
          if (!wordObj.ipa && romanization && romanization.toLowerCase() !== wordObj.word.toLowerCase()) {
            wordObj.ipa = romanization;
          }
        })
        .catch(() => {})
    );
  }

  const isGenericDef =
    !wordObj.definition ||
    /^Highlighted in book|^Saved from Reading/i.test(wordObj.definition);

  if (wordLang === "en" && (!wordObj.ipa || !wordObj.pos || isGenericDef)) {
    tasks.push(
      fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(wordObj.word)}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          const entry = Array.isArray(data) ? data[0] : null;
          if (!entry) return;
          if (!wordObj.ipa) {
            wordObj.ipa =
              entry.phonetic || entry.phonetics?.find((p) => p.text)?.text || "";
          }
          const firstMeaning = entry.meanings?.[0];
          if (!wordObj.pos && firstMeaning?.partOfSpeech) {
            wordObj.pos = firstMeaning.partOfSpeech;
          }
          const firstDef = firstMeaning?.definitions?.[0]?.definition;
          if (isGenericDef && firstDef) {
            wordObj.definition = firstDef;
          }
        })
        .catch(() => {})
    );
  }

  await Promise.all(tasks);
  saveState();
}

async function showBookWordPopup(word, wordLang, anchorRect) {
  hideBookTranslationPopover(true);

  const targetLang = state.settings.targetLang || "tr";
  const targetLangName = getLangName(targetLang);
  const { wordObj } = findWordInHighlightsDeck(word, wordLang);
  const details = wordObj || findExistingWordDetails(word, wordLang);

  // Prefetch native Gemini pronunciation for this popup word immediately
  prefetchAiPronunciation(word, wordLang, "word");

  const pop = document.createElement("div");
  pop.className = "book-translation-popover";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Word translation and details");

  const renderInner = () => {
    const posText = details?.pos || "";
    const ipaText = details?.ipa || "";
    const hasMatchingTrans =
      details?.turkish && (!details.turkishLang || details.turkishLang === targetLang);
    const transText = hasMatchingTrans
      ? details.turkish
      : `Translating to ${targetLangName}...`;
    const isGenericDef =
      !details?.definition ||
      /^Highlighted in book|^Saved from Reading/i.test(details.definition);
    const defText = isGenericDef ? "" : details.definition;
    const currentDiff = details?.srs?.difficulty || "hard";

    pop.innerHTML = `
      <div class="book-pop-top">
        <div class="book-pop-title-group">
          <span class="book-pop-word">${escapeHtml(word)}</span>
          ${posText ? `<span class="book-pop-pos">${escapeHtml(posText)}</span>` : ""}
        </div>
        <div class="book-pop-top-actions">
          <button type="button" class="book-pop-unhighlight" data-unhighlight-word>Unhighlight</button>
          <button type="button" class="modal-close-btn" style="position:static;width:24px;height:24px;" data-close-pop aria-label="Close">✕</button>
        </div>
      </div>

      <div class="book-pop-ipa-row">
        <button type="button" class="book-pop-mini-speak" data-speak-pop-word title="Pronounce word with Gemini AI">🔊</button>
        <span>${escapeHtml(ipaText || getLangName(wordLang))}</span>
      </div>

      <p class="book-pop-translation">
        ${escapeHtml(targetLangName)}: ${escapeHtml(transText)}
      </p>

      ${
        defText
          ? `<div class="book-pop-def-row">
              <p class="book-pop-def">${escapeHtml(defText)}</p>
              <button type="button" class="book-pop-mini-speak" data-speak-pop-def title="Read definition with Gemini AI">🔊</button>
            </div>`
          : ""
      }

      <div class="book-pop-status-pills" role="group" aria-label="Difficulty level">
        <button type="button" class="book-pop-pill ${currentDiff === "hard" ? "active" : ""}" data-pop-diff="hard">New / Hard</button>
        <button type="button" class="book-pop-pill ${currentDiff === "medium" ? "active" : ""}" data-pop-diff="medium">Familiar</button>
        <button type="button" class="book-pop-pill ${currentDiff === "easy" ? "active" : ""}" data-pop-diff="easy">Mastered</button>
      </div>
    `;

    pop.querySelector("[data-close-pop]")?.addEventListener("click", () => {
      hideBookTranslationPopover();
    });

    pop.querySelector("[data-unhighlight-word]")?.addEventListener("click", () => {
      removeCrossPageHighlight(word);
      hideBookTranslationPopover();
    });

    const popWordSpeakBtn = pop.querySelector("[data-speak-pop-word]");
    popWordSpeakBtn?.addEventListener("click", () => {
      speakWord(word, wordLang, popWordSpeakBtn);
    });

    const popDefSpeakBtn = pop.querySelector("[data-speak-pop-def]");
    popDefSpeakBtn?.addEventListener("click", () => {
      if (defText) speakSentence(defText, "en", popDefSpeakBtn);
    });

    pop.querySelectorAll("[data-pop-diff]").forEach((pill) => {
      pill.addEventListener("click", () => {
        if (!details) return;
        const srs = ensureSrs(details);
        srs.difficulty = pill.dataset.popDiff;
        updateWordSchedule(details);
        saveState();
        renderInner();
      });
    });
  };

  renderInner();
  document.body.appendChild(pop);
  bookTranslationPopoverEl = pop;
  positionBookTranslationPopover(pop, anchorRect);

  if (details) {
    await enrichBookPopupWord(details, wordLang, targetLang);
    if (bookTranslationPopoverEl === pop) {
      renderInner();
      positionBookTranslationPopover(pop, anchorRect);
    }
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
  const unscaledViewport = page.getViewport({ scale: 1 });
  const renderScale = baseWidth / unscaledViewport.width;
  const viewport = page.getViewport({ scale: renderScale });

  const textContent = await page.getTextContent();
  activeBookPageText = textContent.items
    .map((item) => item.str || "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  const turnClass = pageTurnDirection === "prev" ? "turning-prev" : "turning-next";
  const pageLang = resolveWordLang(activeBookPageText.slice(0, 120), "en");
  const overlayBoxes = buildPdfOverlayBoxes(textContent.items, viewport, pageLang);

  const overlayHtml = overlayBoxes
    .map(
      (b) => `
      <button
        type="button"
        class="book-overlay-hit${b.highlighted ? " highlighted" : ""}"
        style="left:${b.x.toFixed(1)}px;top:${b.y.toFixed(1)}px;width:${b.w.toFixed(
          1
        )}px;height:${b.h.toFixed(1)}px;"
        title="${escapeHtml(b.word)} (${
          b.highlighted ? "tap to view translation" : "press & hold to highlight"
        })"
        data-book-word="${escapeHtml(b.word)}"
      ></button>
    `
    )
    .join("");

  const activeHighlightsList = highlightedWords.length
    ? highlightedWords
        .map(
          (w) =>
            `<button type="button" class="usage-chip ok" data-remove-hi-word="${escapeHtml(
              w
            )}">${escapeHtml(w)} (all forms) ✕</button>`
        )
        .join("")
    : `<span class="muted-text small-note" style="margin:0;">Press and hold any word on the PDF page to highlight it. Tap any highlighted word once to view its translation.</span>`;

  bookReaderStageEl.innerHTML = `
    <div class="book-reader-sheet ${turnClass}">
      <div class="book-reader-topbar">
        <div>
          <strong>${escapeHtml(activeBookRecord.title)}</strong>
          <span class="schedule-pill" style="margin-left:8px;">Page ${activeBookPage} of ${activeBookTotalPages}</span>
        </div>
        <div class="book-nav-row" style="gap:8px;">
          <button id="prevBookPageBtn" class="btn btn-ghost btn-sm" type="button" ${
            activeBookPage <= 1 ? "disabled" : ""
          }>← Previous</button>
          <button id="nextBookPageBtn" class="btn btn-primary btn-sm" type="button" ${
            activeBookPage >= activeBookTotalPages ? "disabled" : ""
          }>Next →</button>
        </div>
      </div>

      <div class="book-canvas-wrap">
        <div class="book-stage-box" style="width:${Math.round(viewport.width)}px;height:${Math.round(
          viewport.height
        )}px;">
          <canvas id="bookPdfCanvas"></canvas>
          <div class="book-pdf-overlay" id="bookPdfOverlay">${overlayHtml}</div>
        </div>
      </div>

      <div>
        <div class="section-label">Cross-Page Highlighted Words (${highlightedWords.length})</div>
        <div class="book-highlights-strip">${activeHighlightsList}</div>
      </div>
    </div>
  `;

  const canvas = document.getElementById("bookPdfCanvas");
  if (canvas) {
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      await page.render({ canvasContext: ctx, viewport }).promise;
    }
  }

  document.getElementById("prevBookPageBtn")?.addEventListener("click", () => turnBookPage(-1));
  document.getElementById("nextBookPageBtn")?.addEventListener("click", () => turnBookPage(1));

  bookReaderStageEl.querySelectorAll("[data-book-word]").forEach((btn) => {
    let holdTimer = null;
    let startX = 0;
    let startY = 0;
    let didHold = false;

    const openPopupForWord = (targetBtn, wordText, wordLang) => {
      const rect = targetBtn.getBoundingClientRect();
      showBookWordPopup(wordText, wordLang, rect);
    };

    const handleHoldComplete = () => {
      const clean = cleanSelectedTerm(btn.dataset.bookWord);
      if (!clean) return;
      const resolvedLang = resolveWordLang(clean, pageLang);
      const fallbackRect = btn.getBoundingClientRect();

      if (!isWordCrossPageHighlighted(clean)) {
        onWordHighlighted({
          word: clean,
          langCode: resolvedLang,
          pageNumber: activeBookPage,
          bookId: activeBookRecord.id
        });
      }

      const refreshedBtn =
        Array.from(bookReaderStageEl?.querySelectorAll("[data-book-word]") || []).find(
          (el) => cleanSelectedTerm(el.dataset.bookWord) === clean
        ) || btn;
      const rect = refreshedBtn.getBoundingClientRect();
      showBookWordPopup(
        clean,
        resolvedLang,
        rect.width || rect.height ? rect : fallbackRect
      );
    };

    const cancelHold = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
    };

    btn.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      didHold = false;
      startX = e.clientX;
      startY = e.clientY;
      cancelHold();

      holdTimer = setTimeout(() => {
        holdTimer = null;
        didHold = true;
        if (navigator.vibrate) navigator.vibrate(25);
        handleHoldComplete();
      }, 450);
    });

    btn.addEventListener("pointermove", (e) => {
      if (!holdTimer) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 8) {
        cancelHold();
      }
    });

    btn.addEventListener("pointerup", cancelHold);
    btn.addEventListener("pointercancel", cancelHold);
    btn.addEventListener("pointerleave", cancelHold);

    btn.addEventListener("contextmenu", (e) => {
      e.preventDefault();
    });

    btn.addEventListener("click", (e) => {
      if (didHold) {
        didHold = false;
        e.preventDefault();
        return;
      }

      const clean = cleanSelectedTerm(btn.dataset.bookWord);
      if (!clean) return;

      // Single tap works ONLY on already-highlighted words; unhighlighted words ignore taps
      if (btn.classList.contains("highlighted") || isWordCrossPageHighlighted(clean)) {
        const resolvedLang = resolveWordLang(clean, pageLang);
        openPopupForWord(btn, clean, resolvedLang);
      }
    });
  });

  bookReaderStageEl.querySelectorAll("[data-remove-hi-word]").forEach((btn) => {
    btn.addEventListener("click", () => {
      removeCrossPageHighlight(btn.dataset.removeHiWord);
    });
  });
}

// ---------- Text-Selection / Drag Highlighting & Language Highlights Decks ----------
function hideSelectionPopover() {
  pendingSelectionInfo = null;
  dblclickPopoverEl?.classList.add("hidden");
  dblclickPopoverEl?.classList.remove("below");
}

function cleanSelectedTerm(rawText) {
  const s = String(rawText || "").replace(/\s+/g, " ").trim();
  const cleaned = s
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
    .trim();
  if (!cleaned) return "";
  if (cleaned.split(/\s+/).length > 4 || cleaned.length > 60) return "";
  return cleaned;
}

function getOrCreateHighlightsDeck(langCode) {
  const code = langCode && LANGUAGES[langCode] && langCode !== "auto" ? langCode : "en";
  const deckId = `highlights-${code}`;
  let deck = state.files.find((f) => f.id === deckId || (f.isHighlightsDeck && f.lang === code));

  if (!deck) {
    deck = {
      id: deckId,
      name: `Highlights (${getLangName(code)})`,
      lang: code,
      checked: true,
      isHighlightsDeck: true,
      words: []
    };
    state.files.push(deck);
  } else {
    deck.isHighlightsDeck = true;
    deck.lang = code;
    deck.name = `Highlights (${getLangName(code)})`;
  }

  return deck;
}

function findWordInHighlightsDeck(term, langCode) {
  const deck = getOrCreateHighlightsDeck(langCode);
  const norm = term.normalize("NFC").toLowerCase();
  const root = getWordStemRoot(norm);
  return {
    deck,
    wordObj:
      (deck.words || []).find(
        (w) => w.word.normalize("NFC").toLowerCase() === norm || getWordStemRoot(w.word) === root
      ) || null
  };
}

function getAllHighlightedTermsLower() {
  const set = new Set();
  for (const w of highlightedWords) {
    if (w) set.add(String(w).normalize("NFC").toLowerCase());
  }
  for (const f of state.files) {
    if (!f?.isHighlightsDeck || !Array.isArray(f.words)) continue;
    for (const w of f.words) {
      if (w?.word) set.add(w.word.normalize("NFC").toLowerCase());
    }
  }
  return set;
}

function toggleHighlightTerm(term, preferredLang = "en") {
  const cleanTerm = cleanSelectedTerm(term);
  if (!cleanTerm) return;

  const langCode = resolveWordLang(cleanTerm, preferredLang);
  const { wordObj } = findWordInHighlightsDeck(cleanTerm, langCode);

  hideSelectionPopover();
  window.getSelection()?.removeAllRanges();

  if (wordObj || isWordCrossPageHighlighted(cleanTerm)) {
    removeCrossPageHighlight(cleanTerm);
    setUploadStatus(`Removed "${cleanTerm}" from Highlights (${getLangName(langCode)}).`);
  } else {
    const saved = saveWordToLanguageHighlightsDeck(cleanTerm, langCode, {
      checkDeck: true,
      pageNumber: activeView === "reader" ? activeBookPage : null,
      bookId: activeView === "reader" ? activeBookRecord?.id || null : null
    });

    if (saved && state.currentStep === 5) {
      state.selectedReadingWordId = saved.wordObj.id;
      renderStudyStage();
    }
    if (saved && activeView === "reader" && activeBookRecord) {
      renderBookReaderPage();
    }

    setUploadStatus(
      `Saved "${cleanTerm}" to Highlights (${getLangName(langCode)}) — checked for study.`
    );

    if (saved?.wordObj) {
      const targetLang = state.settings.targetLang || "tr";
      const enrichedObj = {
        ...saved.wordObj,
        fileId: saved.deck.id,
        fileLang: saved.langCode
      };
      if (
        !enrichedObj.turkish ||
        (enrichedObj.turkishLang && enrichedObj.turkishLang !== targetLang)
      ) {
        fetchLookupWordTranslation(enrichedObj);
      }
    }
  }
}

function evaluateCurrentTextSelection() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
    hideSelectionPopover();
    return;
  }

  const range = sel.getRangeAt(0);
  const containerEl =
    range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement;

  const allowedContainer =
    studyStageEl?.contains(containerEl) || bookReaderStageEl?.contains(containerEl);

  if (
    !containerEl ||
    !allowedContainer ||
    containerEl.closest("button, input, textarea, select, #dblclickHighlightPopover, .book-translation-popover")
  ) {
    hideSelectionPopover();
    return;
  }

  const cleaned = cleanSelectedTerm(sel.toString());
  if (!cleaned) {
    hideSelectionPopover();
    return;
  }

  const rect = range.getBoundingClientRect();
  if (!rect || (!rect.width && !rect.height)) {
    hideSelectionPopover();
    return;
  }

  const activeWords = getActiveWords(state.currentStep);
  const fallbackLang =
    activeWords[state.currentIndex]?.fileLang ||
    (state.currentStep === 5
      ? state.dailySession.readingPassage?.language || getDominantActiveLanguage(activeWords)
      : "en");
  const langCode = resolveWordLang(cleaned, fallbackLang);
  const { wordObj: alreadySaved } = findWordInHighlightsDeck(cleaned, langCode);

  pendingSelectionInfo = {
    term: cleaned,
    langCode,
    alreadySaved: Boolean(alreadySaved) || isWordCrossPageHighlighted(cleaned)
  };

  if (!dblclickPopoverEl || !dblclickWordPreviewEl || !dblclickHighlightBtn) return;

  dblclickWordPreviewEl.textContent = cleaned;
  dblclickHighlightBtn.textContent = pendingSelectionInfo.alreadySaved
    ? "Remove Highlight"
    : "Highlight";
  dblclickHighlightBtn.className = pendingSelectionInfo.alreadySaved
    ? "btn btn-ghost btn-sm"
    : "btn btn-primary btn-sm";

  const centerX = Math.max(90, Math.min(window.innerWidth - 90, rect.left + rect.width / 2));
  const showBelow = rect.top < 64;
  const topY = showBelow ? rect.bottom : rect.top;

  dblclickPopoverEl.style.left = `${centerX}px`;
  dblclickPopoverEl.style.top = `${topY}px`;
  dblclickPopoverEl.classList.toggle("below", showBelow);
  dblclickPopoverEl.classList.remove("hidden");
}

function scheduleSelectionEvaluation() {
  if (selectionDebounceId) clearTimeout(selectionDebounceId);
  selectionDebounceId = setTimeout(evaluateCurrentTextSelection, 60);
}

// ---------- Daily Streak Logic ----------
function normalizeStreak() {
  if (!state.streak || typeof state.streak !== "object") {
    state.streak = createEmptyStreak();
  }
  const today = getLocalDateStr(0);
  const yesterday = getLocalDateStr(-1);
  const last = state.streak.lastCompletedDate;

  if (last && last !== today && last !== yesterday) {
    state.streak.currentStreak = 0;
  }
}

function isDailyWorkComplete() {
  const items = state.dailySession.items || [];
  if (!items.length) return false;

  return items.every(
    (it) =>
      Boolean(state.writeResults[it.wordId]?.answered) &&
      Boolean(state.satResults[it.wordId]?.answered)
  );
}

function checkAndUpdateDailyStreak() {
  normalizeStreak();
  const today = getLocalDateStr(0);

  if (state.streak.lastCompletedDate === today) {
    renderStreakUI();
    return;
  }

  if (!isDailyWorkComplete()) {
    renderStreakUI();
    return;
  }

  const yesterday = getLocalDateStr(-1);
  if (state.streak.lastCompletedDate === yesterday) {
    state.streak.currentStreak = (state.streak.currentStreak || 0) + 1;
  } else {
    state.streak.currentStreak = 1;
  }

  state.streak.longestStreak = Math.max(
    state.streak.longestStreak || 0,
    state.streak.currentStreak
  );
  state.streak.lastCompletedDate = today;

  saveState();
  renderStreakUI({ justLit: true });
  if (currentUser) {
    updatePresenceHeartbeat(true);
  }
}

function renderStreakUI({ justLit = false } = {}) {
  if (!streakBadgeEl || !streakCountEl) return;
  normalizeStreak();

  const today = getLocalDateStr(0);
  const isLitToday = state.streak.lastCompletedDate === today;
  const count = state.streak.currentStreak || 0;
  const best = state.streak.longestStreak || 0;

  streakCountEl.textContent = String(count);
  streakBadgeEl.classList.toggle("lit", isLitToday);
  streakBadgeEl.classList.toggle("unlit", !isLitToday);

  streakBadgeEl.title = isLitToday
    ? `Daily streak lit! ${count} day${count === 1 ? "" : "s"} in a row (Best: ${best})`
    : `Finish today's Step 3 (Write It) & Step 4 (Questions) to light your streak! (Best: ${best})`;

  if (justLit) {
    streakBadgeEl.classList.remove("just-lit");
    void streakBadgeEl.offsetWidth;
    streakBadgeEl.classList.add("just-lit");
    setTimeout(() => streakBadgeEl.classList.remove("just-lit"), 650);
  }
}

// ---------- Friends, Presence & Login Nudges ----------
function setFriendsStatus(msg, isError = false) {
  if (!friendsStatusEl) return;
  friendsStatusEl.style.color = isError ? "var(--danger)" : "var(--primary)";
  friendsStatusEl.textContent = msg;
}

function generateFriendCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "VL-";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

async function ensureFriendCodeForUser(user, existingCode = "") {
  if (!user) return "";
  let code = String(existingCode || "").trim().toUpperCase();
  const displayName = user.displayName || user.email?.split("@")[0] || "Learner";

  if (!code) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = generateFriendCode();
      const codeRef = doc(db, "friendCodes", candidate);
      const snap = await getDoc(codeRef);
      if (!snap.exists()) {
        code = candidate;
        break;
      }
    }
    if (!code) code = generateFriendCode();
  }

  await setDoc(
    doc(db, "friendCodes", code),
    {
      uid: user.uid,
      displayName,
      code,
      updatedAt: new Date().toISOString()
    },
    { merge: true }
  );

  await setDoc(
    doc(db, "users", user.uid),
    {
      uid: user.uid,
      displayName,
      friendCode: code
    },
    { merge: true }
  );

  return code;
}

async function updatePresenceHeartbeat(isOnline = true) {
  if (!currentUser) return;
  normalizeStreak();
  const displayName =
    currentUser.displayName || currentUser.email?.split("@")[0] || "Learner";

  try {
    await setDoc(
      doc(db, "users", currentUser.uid),
      {
        uid: currentUser.uid,
        displayName,
        friendCode: state.friendCode || "",
        currentStreak: state.streak.currentStreak || 0,
        longestStreak: state.streak.longestStreak || 0,
        lastCompletedDate: state.streak.lastCompletedDate || null,
        isOnline: Boolean(isOnline),
        lastSeen: Date.now()
      },
      { merge: true }
    );
  } catch (err) {
    console.warn("Presence update failed:", err);
  }
}

function startSocialLoops() {
  stopSocialLoops();
  updatePresenceHeartbeat(true);
  loadFriendsAndStreaks();
  loadLoginNudgesForToday();

  presenceTimerId = setInterval(() => {
    if (currentUser && document.visibilityState !== "hidden") {
      updatePresenceHeartbeat(true);
    }
  }, 60000);

  friendsRefreshTimerId = setInterval(() => {
    if (currentUser && document.visibilityState !== "hidden") {
      loadFriendsAndStreaks();
      loadLoginNudgesForToday();
    }
  }, 45000);
}

function stopSocialLoops() {
  if (presenceTimerId) {
    clearInterval(presenceTimerId);
    presenceTimerId = null;
  }
  if (friendsRefreshTimerId) {
    clearInterval(friendsRefreshTimerId);
    friendsRefreshTimerId = null;
  }
}

function isFriendOnline(profile) {
  if (!profile?.isOnline || !profile?.lastSeen) return false;
  return Date.now() - Number(profile.lastSeen) <= 150000;
}

async function loadFriendsAndStreaks() {
  if (!currentUser) {
    friendProfilesCache = [];
    renderFriendsUI();
    return;
  }

  try {
    const q = query(
      collection(db, "friendships"),
      where("users", "array-contains", currentUser.uid)
    );
    const snap = await getDocs(q);
    const friendUids = [];

    snap.forEach((docSnap) => {
      const data = docSnap.data();
      const users = Array.isArray(data?.users) ? data.users : [];
      const otherUid = users.find((u) => u && u !== currentUser.uid);
      if (otherUid && !friendUids.includes(otherUid)) {
        friendUids.push(otherUid);
      }
    });

    const profiles = await Promise.all(
      friendUids.map(async (uid) => {
        try {
          const uSnap = await getDoc(doc(db, "users", uid));
          if (!uSnap.exists()) return null;
          const d = uSnap.data();
          const today = getLocalDateStr(0);
          const yesterday = getLocalDateStr(-1);
          let streakVal = Number(d.currentStreak) || 0;
          if (
            d.lastCompletedDate &&
            d.lastCompletedDate !== today &&
            d.lastCompletedDate !== yesterday
          ) {
            streakVal = 0;
          }
          return {
            uid,
            displayName: d.displayName || "Friend",
            friendCode: d.friendCode || "",
            currentStreak: streakVal,
            lastCompletedDate: d.lastCompletedDate || null,
            isOnline: Boolean(d.isOnline),
            lastSeen: Number(d.lastSeen) || 0
          };
        } catch (_) {
          return null;
        }
      })
    );

    friendProfilesCache = profiles.filter(Boolean);
    renderFriendsUI();
  } catch (err) {
    console.warn("Could not load friends:", err);
  }
}

async function addFriendByCode(rawCode) {
  if (!currentUser) return;
  const code = String(rawCode || "").trim().toUpperCase();
  if (!code) {
    setFriendsStatus("Enter a friend code first.", true);
    return;
  }

  addFriendBtn.disabled = true;
  setFriendsStatus("Looking up code...");

  try {
    const codeSnap = await getDoc(doc(db, "friendCodes", code));
    if (!codeSnap.exists()) {
      setFriendsStatus("No user found with that friend code.", true);
      return;
    }

    const target = codeSnap.data();
    const targetUid = String(target?.uid || "").trim();
    if (!targetUid) {
      setFriendsStatus("Invalid friend code record.", true);
      return;
    }

    if (targetUid === currentUser.uid) {
      setFriendsStatus("You cannot add your own friend code.", true);
      return;
    }

    const pairId = [currentUser.uid, targetUid].sort().join("_");
    const pairRef = doc(db, "friendships", pairId);

    await setDoc(
      pairRef,
      {
        users: [currentUser.uid, targetUid].sort(),
        status: "accepted",
        createdAt: new Date().toISOString()
      },
      { merge: true }
    );

    if (friendCodeInput) friendCodeInput.value = "";
    setFriendsStatus(`Added ${target.displayName || "friend"}!`);
    await loadFriendsAndStreaks();
  } catch (err) {
    console.error("Add friend failed:", err);
    setFriendsStatus(`Could not add friend: ${err.message}`, true);
  } finally {
    addFriendBtn.disabled = false;
  }
}

async function sendNudgeToFriend(friendProfile) {
  if (!currentUser || !friendProfile?.uid) return;
  const today = getLocalDateStr(0);
  const nudgeId = `${currentUser.uid}_${friendProfile.uid}_${today}`;

  if (sentNudgesToday.has(friendProfile.uid)) {
    setFriendsStatus(`Already nudged ${friendProfile.displayName} today.`);
    return;
  }

  try {
    await setDoc(
      doc(db, "nudges", nudgeId),
      {
        fromUid: currentUser.uid,
        fromName: currentUser.displayName || currentUser.email?.split("@")[0] || "A friend",
        toUid: friendProfile.uid,
        date: today,
        seen: false,
        createdAt: new Date().toISOString()
      },
      { merge: true }
    );

    sentNudgesToday.add(friendProfile.uid);
    setFriendsStatus(`Nudged ${friendProfile.displayName}! They will see it when they log in.`);
    renderFriendsUI();
  } catch (err) {
    console.error("Send nudge failed:", err);
    setFriendsStatus(`Could not send nudge: ${err.message}`, true);
  }
}

async function loadLoginNudgesForToday() {
  if (!currentUser) {
    activeNudges = [];
    renderNudgeBanner();
    return;
  }

  const today = getLocalDateStr(0);

  try {
    const q = query(
      collection(db, "nudges"),
      where("toUid", "==", currentUser.uid),
      where("date", "==", today),
      where("seen", "==", false)
    );
    const snap = await getDocs(q);
    const list = [];
    snap.forEach((d) => {
      list.push({ id: d.id, ...d.data() });
    });
    activeNudges = list;
    renderNudgeBanner();
  } catch (err) {
    console.warn("Could not load login nudges:", err);
  }
}

async function markActiveNudgesSeen() {
  if (!activeNudges.length) {
    renderNudgeBanner();
    return;
  }

  const toUpdate = [...activeNudges];
  activeNudges = [];
  renderNudgeBanner();

  await Promise.all(
    toUpdate.map(async (n) => {
      try {
        await updateDoc(doc(db, "nudges", n.id), {
          seen: true,
          seenAt: new Date().toISOString()
        });
      } catch (_) {}
    })
  );
}

function renderNudgeBanner() {
  if (!nudgeBannerEl || !nudgeBannerTextEl) return;

  if (!currentUser || !activeNudges.length) {
    nudgeBannerEl.classList.add("hidden");
    nudgeBannerTextEl.textContent = "";
    return;
  }

  const names = [...new Set(activeNudges.map((n) => n.fromName || "A friend"))];
  const label =
    names.length === 1
      ? `${names[0]} nudged you to finish today's words!`
      : `${names.join(" and ")} nudged you to finish today's words!`;

  nudgeBannerTextEl.textContent = label;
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

  if (!friendsListEl) return;

  if (!friendProfilesCache.length) {
    friendsListEl.innerHTML = `<p class="muted-text small-note">No friends added yet. Share your code or enter a friend's code above.</p>`;
    return;
  }

  const today = getLocalDateStr(0);

  friendsListEl.innerHTML = friendProfilesCache
    .map((f) => {
      const online = isFriendOnline(f);
      const litToday = f.lastCompletedDate === today;
      const alreadyNudged = sentNudgesToday.has(f.uid);

      return `
        <div class="friend-item">
          <div class="friend-main">
            <span
              class="presence-dot ${online ? "online" : "offline"}"
              title="${online ? "Online" : "Offline"}"
            ></span>
            <div class="friend-info">
              <span class="friend-name" title="${escapeHtml(f.displayName)}">${escapeHtml(f.displayName)}</span>
              <div class="friend-sub">
                <span>${online ? "Online" : "Offline"}</span>
                <span
                  class="friend-streak ${litToday ? "lit" : "unlit"}"
                  title="${litToday ? "Lit today's flame" : "Has not finished today's words yet"}"
                >
                  <span class="friend-mini-flame" aria-hidden="true">🔥</span>
                  <span>${f.currentStreak}</span>
                </span>
              </div>
            </div>
          </div>
          ${
            litToday
              ? `<span class="badge">Done</span>`
              : `<button
                  class="nudge-btn"
                  data-nudge-uid="${escapeHtml(f.uid)}"
                  type="button"
                  ${alreadyNudged ? "disabled" : ""}
                >
                  ${alreadyNudged ? "🫰 Nudged" : "🫰 Nudge"}
                </button>`
          }
        </div>
      `;
    })
    .join("");

  friendsListEl.querySelectorAll(".nudge-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = friendProfilesCache.find((item) => item.uid === btn.dataset.nudgeUid);
      if (target) sendNudgeToFriend(target);
    });
  });
}

// ---------- Auth & Lightweight Cloud Sync ----------
function setAuthStatus(msg, isError = false) {
  if (!authStatusEl) return;
  authStatusEl.style.color = isError ? "var(--danger)" : "var(--primary)";
  authStatusEl.textContent = msg;
}

function setApiKeyStatus(msg, isError = false) {
  if (!apiKeyStatusEl) return;
  apiKeyStatusEl.style.color = isError ? "var(--danger)" : "var(--primary)";
  apiKeyStatusEl.textContent = msg;
}

function createDefaultUserData() {
  return {
    files: [],
    highlightedWords: [],
    readerState: {
      bookId: null,
      page: 1
    },
    settings: {
      dailyLimit: 15,
      targetLang: "tr",
      geminiApiKey: ""
    },
    friendCode: "",
    streak: createEmptyStreak(),
    dailySession: createEmptyDailySession(getLocalDateStr(0)),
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
    console.warn("Popup sign-in failed, checking fallback:", error);
    const popupFallbackCodes = new Set([
      "auth/popup-blocked",
      "auth/operation-not-supported-in-this-environment",
      "auth/web-storage-unsupported"
    ]);
    if (popupFallbackCodes.has(error?.code)) {
      try {
        setAuthStatus("Redirecting to Google sign-in...");
        await signInWithRedirect(auth, googleProvider);
        return;
      } catch (redirectErr) {
        console.error("Google redirect sign-in failed:", redirectErr);
        setAuthStatus(`Sign-in failed: ${redirectErr.message}`, true);
        return;
      }
    }
    if (error?.code !== "auth/popup-closed-by-user") {
      setAuthStatus(`Sign-in failed: ${error.message}`, true);
    } else {
      setAuthStatus("Sign-in cancelled.");
    }
  }
}

function clearAiAudioCache() {
  for (const url of aiAudioCache.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch (_) {}
  }
  aiAudioCache.clear();
  inflightAiAudio.clear();
}

function clearLocalWorkspace() {
  stopSocialLoops();
  clearAiAudioCache();
  hideSelectionPopover();
  hideBookTranslationPopover(true);
  friendProfilesCache = [];
  activeNudges = [];
  sentNudgesToday.clear();
  highlightedWords = [];
  activeBookRecord = null;
  activeBookPdfDoc = null;
  activeBookPage = 1;
  activeBookTotalPages = 0;

  state.files = [];
  state.settings = {
    dailyLimit: 15,
    targetLang: "tr",
    geminiApiKey: ""
  };
  state.friendCode = "";
  state.streak = createEmptyStreak();
  state.dailySession = createEmptyDailySession(getLocalDateStr(0));
  state.currentStep = 1;
  state.currentIndex = 0;
  state.isFlipped = false;
  state.writeResults = {};
  state.satResults = {};
  state.questionTranslations = {};
  state.selectedReadingWordId = null;
  state.lookupTranslatingId = null;
  state.quizError = "";
  state.readingError = "";
  state.satError = "";
  cachedWorkingGeminiModel = null;
  cachedWorkingTtsModel = null;

  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(SETTINGS_KEY);
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(STREAK_KEY);
  } catch (_) {}

  syncSettingsInputs();
  stepTabs.forEach((tab) => {
    tab.classList.toggle("active", Number(tab.dataset.step) === 1);
  });
  switchWorkspaceView("study");
  renderAll();
}

async function signOutUser() {
  try {
    await updatePresenceHeartbeat(false);
    await signOut(auth);
    clearLocalWorkspace();
    setAuthStatus("Signed out. Local cache cleared.");
    setApiKeyStatus("");
  } catch (error) {
    console.error("Sign-Out failed:", error);
    setAuthStatus(`Sign-out failed: ${error.message}`, true);
  }
}

// Sync only lightweight text metadata to Firestore (large PDF binaries stay in IndexedDB)
async function saveUserData(uid) {
  if (!uid || isSyncingFromCloud) return;
  normalizeStreak();
  try {
    const userRef = doc(db, "users", uid);
    await setDoc(
      userRef,
      {
        uid,
        displayName: currentUser?.displayName || currentUser?.email?.split("@")[0] || "Learner",
        friendCode: state.friendCode || "",
        files: state.files,
        highlightedWords,
        readerState: {
          bookId: activeBookRecord?.id || null,
          page: activeBookPage || 1
        },
        settings: state.settings,
        streak: state.streak,
        currentStreak: state.streak.currentStreak || 0,
        longestStreak: state.streak.longestStreak || 0,
        lastCompletedDate: state.streak.lastCompletedDate || null,
        dailySession: state.dailySession,
        writeResults: state.writeResults,
        satResults: state.satResults,
        updatedAt: new Date().toISOString()
      },
      { merge: true }
    );
    setAuthStatus("Synced to cloud.");
  } catch (error) {
    console.error("Firestore save failed:", error);
    const reason = error?.code ? `${error.code}` : error.message;
    setAuthStatus(`Cloud sync failed (${reason}). Saved locally.`, true);
  }
}

async function loadOrCreateUserData(uid) {
  if (!uid) return { data: createDefaultUserData(), created: false, failed: false };

  try {
    const userRef = doc(db, "users", uid);
    const snapshot = await getDoc(userRef);

    if (snapshot.exists()) {
      return { data: snapshot.data(), created: false, failed: false };
    }

    const defaultData = createDefaultUserData();
    await setDoc(userRef, defaultData);
    return { data: defaultData, created: true, failed: false };
  } catch (error) {
    console.error("Firestore load/create failed:", error);
    setAuthStatus(`Could not reach cloud storage (${error?.code || error.message}).`, true);
    return { data: null, created: false, failed: true };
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

function syncSettingsInputs() {
  const safeLimit = Math.max(MIN_DAILY_WORDS, Number(state.settings.dailyLimit) || 15);
  state.settings.dailyLimit = safeLimit;
  if (dailyLimitInput) dailyLimitInput.value = safeLimit;
  if (targetLangSelect) targetLangSelect.value = state.settings.targetLang || "tr";
  if (geminiApiKeyInput) geminiApiKeyInput.value = state.settings.geminiApiKey || "";
  if (state.settings.geminiApiKey) {
    setApiKeyStatus(
      currentUser
        ? "API key saved & synced (Gemini native audio active)."
        : "API key saved locally (Gemini native audio active)."
    );
  } else {
    setApiKeyStatus("");
  }
}

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  updateAuthUI(user);

  if (!user) {
    stopSocialLoops();
    renderFriendsUI();
    renderNudgeBanner();
    return;
  }

  setAuthStatus("Syncing your account...");
  const localFilesBeforeSync = Array.isArray(state.files) ? [...state.files] : [];
  const localSettingsBeforeSync = { ...state.settings };
  const localStreakBeforeSync = { ...state.streak };
  const { data: cloudData, created, failed } = await loadOrCreateUserData(user.uid);

  if (failed || !cloudData) return;

  let shouldPushToCloud = false;
  isSyncingFromCloud = true;
  try {
    const cloudFiles = Array.isArray(cloudData.files) ? cloudData.files : [];

    if (cloudFiles.length === 0 && localFilesBeforeSync.length > 0) {
      state.files = localFilesBeforeSync;
      shouldPushToCloud = true;
    } else {
      state.files = cloudFiles;
    }

    state.files.forEach((f) => {
      if (!f.lang) f.lang = "en";
      if (Array.isArray(f.words)) f.words.forEach(ensureSrs);
    });

    if (Array.isArray(cloudData.highlightedWords)) {
      highlightedWords = cloudData.highlightedWords.filter(Boolean);
    }

    const cloudSettings = cloudData.settings || {};
    const parsedCloudLimit = Number(cloudSettings.dailyLimit);
    state.settings = {
      dailyLimit:
        Number.isInteger(parsedCloudLimit) && parsedCloudLimit >= MIN_DAILY_WORDS
          ? parsedCloudLimit
          : Math.max(MIN_DAILY_WORDS, localSettingsBeforeSync.dailyLimit || 15),
      targetLang: cloudSettings.targetLang || localSettingsBeforeSync.targetLang || "tr",
      geminiApiKey: cloudSettings.geminiApiKey || localSettingsBeforeSync.geminiApiKey || ""
    };
    if (parsedCloudLimit < MIN_DAILY_WORDS) {
      shouldPushToCloud = true;
    }
    if (!cloudSettings.geminiApiKey && localSettingsBeforeSync.geminiApiKey) {
      shouldPushToCloud = true;
    }

    if (cloudData.streak && typeof cloudData.streak === "object") {
      state.streak = {
        ...createEmptyStreak(),
        ...cloudData.streak
      };
    } else if (localStreakBeforeSync.currentStreak > 0) {
      state.streak = localStreakBeforeSync;
      shouldPushToCloud = true;
    } else {
      state.streak = createEmptyStreak();
    }
    normalizeStreak();

    syncSettingsInputs();

    if (cloudData.dailySession?.date === getLocalDateStr(0)) {
      state.dailySession = {
        ...createEmptyDailySession(getLocalDateStr(0)),
        ...cloudData.dailySession,
        randomPicked: true,
        perFileItems: cloudData.dailySession.perFileItems || {},
        stepOrders: cloudData.dailySession.stepOrders || { 2: [], 3: [], 4: [] },
        readingPassage: cloudData.dailySession.readingPassage || null
      };
      state.writeResults = cloudData.writeResults || {};
      state.satResults = cloudData.satResults || {};
    } else {
      state.dailySession = createEmptyDailySession(getLocalDateStr(0));
      state.writeResults = {};
      state.satResults = {};
    }

    state.currentIndex = 0;
    state.isFlipped = false;
    state.selectedReadingWordId = null;

    state.friendCode = await ensureFriendCodeForUser(user, cloudData.friendCode || "");
    syncDailySession();
    renderAll();
    startSocialLoops();

    setAuthStatus(
      shouldPushToCloud
        ? "Local files merged & synced to cloud."
        : created
        ? "New cloud profile created."
        : "Cloud data loaded."
    );
  } finally {
    isSyncingFromCloud = false;
  }

  if (shouldPushToCloud || !cloudData.dailySession?.randomPicked) {
    saveUserData(user.uid);
  }
});

// Handle redirect sign-in results on mobile browsers
getRedirectResult(auth).catch((error) => {
  if (error) {
    console.error("Redirect sign-in error:", error);
    setAuthStatus(`Sign-in error: ${error.message}`, true);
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

// ---------- Multi-Language Helpers & Fast Gemini Native AI Pronunciation ----------
function loadSpeechVoices() {
  if (!("speechSynthesis" in window)) return;
  availableVoices = window.speechSynthesis.getVoices() || [];
}

if ("speechSynthesis" in window) {
  loadSpeechVoices();
  window.speechSynthesis.onvoiceschanged = loadSpeechVoices;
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
  const scriptLang = detectScriptLanguage(wordText);
  if (scriptLang) return scriptLang;
  if (fileLang && fileLang !== "auto" && LANGUAGES[fileLang]) return fileLang;
  return "en";
}

function getLangName(code) {
  return LANGUAGES[code]?.name || "English";
}

function getLangBcp47(code) {
  return LANGUAGES[code]?.bcp47 || "en-US";
}

function getDominantActiveLanguage(words) {
  if (!words.length) return "en";
  const counts = {};
  for (const w of words) {
    const code = resolveWordLang(w.word, w.fileLang);
    counts[code] = (counts[code] || 0) + 1;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] || "en";
}

function findBestVoice(langCode) {
  if (!availableVoices.length) loadSpeechVoices();
  const bcp47 = getLangBcp47(langCode).toLowerCase();
  const base = langCode.toLowerCase();

  const exactMatches = availableVoices.filter(
    (v) => v.lang && v.lang.toLowerCase().replace("_", "-") === bcp47
  );
  const baseMatches = availableVoices.filter(
    (v) =>
      (v.lang && v.lang.toLowerCase().replace("_", "-").startsWith(base + "-")) ||
      v.lang?.toLowerCase() === base
  );

  const pool = exactMatches.length ? exactMatches : baseMatches;
  if (!pool.length) return null;

  const preferred = pool.find((v) =>
    /google|natural|neural|samantha|yuna|alice|luca|monica|kyoko/i.test(v.name)
  );
  return preferred || pool[0];
}

function stopCurrentPlayback() {
  if (activeTtsAudio) {
    try {
      activeTtsAudio.pause();
      activeTtsAudio.src = "";
    } catch (_) {}
    activeTtsAudio = null;
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

function speakWithBrowserFallback(text, langCode) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = getLangBcp47(langCode);
  const voice = findBestVoice(langCode);
  if (voice) utter.voice = voice;
  window.speechSynthesis.speak(utter);
}

function playAudioUrl(url, onFallback) {
  stopCurrentPlayback();

  const audio = document.createElement("audio");
  audio.preload = "auto";
  audio.src = url;
  activeTtsAudio = audio;

  let fellBack = false;
  const triggerFallback = () => {
    if (fellBack) return;
    fellBack = true;
    if (activeTtsAudio === audio) {
      activeTtsAudio = null;
    }
    if (typeof onFallback === "function") onFallback();
  };

  audio.onended = () => {
    if (activeTtsAudio === audio) {
      activeTtsAudio = null;
    }
  };

  audio.onerror = triggerFallback;
  const playPromise = audio.play();
  if (playPromise && typeof playPromise.catch === "function") {
    playPromise.catch(triggerFallback);
  }
}

function base64ToBlob(base64Data, mimeType = "audio/wav") {
  const binary = atob(base64Data);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

async function synthesizeGeminiAudio(cleanText, langCode, kind = "word") {
  const apiKey = (state.settings.geminiApiKey || "").trim();
  if (!apiKey) return null;

  const modelsToTry = cachedWorkingTtsModel
    ? [cachedWorkingTtsModel, ...GEMINI_TTS_MODELS.filter((m) => m !== cachedWorkingTtsModel)]
    : GEMINI_TTS_MODELS;

  const speechConfig = {
    voiceConfig: {
      prebuiltVoiceConfig: {
        voiceName: "Kore"
      }
    }
  };

  if (langCode && langCode !== "auto" && LANGUAGES[langCode]?.bcp47) {
    speechConfig.languageCode = LANGUAGES[langCode].bcp47;
  }

  const langName = getLangName(langCode);
  const promptText =
    kind === "word"
      ? `Pronounce this ${langName} vocabulary word clearly like a native speaker, saying only the word itself: ${cleanText}`
      : `Read this ${langName} sentence naturally with authentic native pronunciation and pacing: ${cleanText}`;

  for (const model of modelsToTry) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        apiKey
      )}`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: promptText }]
            }
          ],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig
          }
        })
      });

      if (!res.ok) {
        if (model === cachedWorkingTtsModel) cachedWorkingTtsModel = null;
        continue;
      }

      const payload = await res.json().catch(() => ({}));
      const parts = payload?.candidates?.[0]?.content?.parts || [];
      const audioPart = parts.find(
        (p) => p?.inlineData?.data && String(p?.inlineData?.mimeType || "").startsWith("audio/")
      );

      if (audioPart?.inlineData?.data) {
        cachedWorkingTtsModel = model;
        const mimeType = audioPart.inlineData.mimeType || "audio/wav";
        const blob = base64ToBlob(audioPart.inlineData.data, mimeType);
        return URL.createObjectURL(blob);
      }
    } catch (_) {}
  }

  return null;
}

function getOrFetchAiAudioUrl(cleanText, langCode, kind = "word") {
  const cacheKey = `${kind}::${langCode}::${cleanText}`;
  const cachedUrl = aiAudioCache.get(cacheKey);
  if (cachedUrl) return Promise.resolve(cachedUrl);

  const existingInflight = inflightAiAudio.get(cacheKey);
  if (existingInflight) return existingInflight;

  const promise = synthesizeGeminiAudio(cleanText, langCode, kind)
    .then((url) => {
      if (url) {
        aiAudioCache.set(cacheKey, url);
      }
      return url;
    })
    .catch(() => null)
    .finally(() => {
      inflightAiAudio.delete(cacheKey);
    });

  inflightAiAudio.set(cacheKey, promise);
  return promise;
}

// Silently pre-warms native Gemini audio in the background so 🔊 clicks play with 0ms delay
function prefetchAiPronunciation(rawText, fileLang = "en", kind = "word") {
  const cleanText = String(rawText || "").trim();
  if (!cleanText) return;
  const apiKey = (state.settings.geminiApiKey || "").trim();
  if (!apiKey) return;

  const langCode = resolveWordLang(cleanText, fileLang);
  getOrFetchAiAudioUrl(cleanText, langCode, kind);
}

async function speakWithGeminiAi(rawText, fileLang = "en", kind = "word", buttonEl = null) {
  const cleanText = String(rawText || "").trim();
  if (!cleanText) return;

  const langCode = resolveWordLang(cleanText, fileLang);
  const apiKey = (state.settings.geminiApiKey || "").trim();

  stopCurrentPlayback();

  if (!apiKey) {
    speakWithBrowserFallback(cleanText, langCode);
    return;
  }

  const cacheKey = `${kind}::${langCode}::${cleanText}`;
  const cachedUrl = aiAudioCache.get(cacheKey);
  if (cachedUrl) {
    playAudioUrl(cachedUrl, () => speakWithBrowserFallback(cleanText, langCode));
    return;
  }

  const prevTitle = buttonEl?.title || "";
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.classList.add("is-loading");
    buttonEl.title = "Generating Gemini native audio...";
  }

  try {
    const audioUrl = await getOrFetchAiAudioUrl(cleanText, langCode, kind);
    stopCurrentPlayback();
    if (audioUrl) {
      playAudioUrl(audioUrl, () => speakWithBrowserFallback(cleanText, langCode));
    } else {
      speakWithBrowserFallback(cleanText, langCode);
    }
  } catch (_) {
    stopCurrentPlayback();
    speakWithBrowserFallback(cleanText, langCode);
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.classList.remove("is-loading");
      buttonEl.title =
        prevTitle || (kind === "word" ? "Pronounce word with Gemini AI" : "Pronounce sentence with Gemini AI");
    }
  }
}

function speakWord(wordText, fileLang = "en", buttonEl = null) {
  return speakWithGeminiAi(wordText, fileLang, "word", buttonEl);
}

function speakSentence(sentenceText, fileLang = "en", buttonEl = null) {
  return speakWithGeminiAi(sentenceText, fileLang, "sentence", buttonEl);
}

// ---------- SRS Data Model & Anti-Yığılma Scheduling ----------
function ensureSrs(word) {
  if (!word.srs || typeof word.srs !== "object") {
    word.srs = {
      dueDate: null,
      lastStudiedDate: null,
      difficulty: null,
      reviewCount: 0,
      mistakeOnDate: null,
      isMistakeReview: false,
      writeAttempts: 0,
      writeCorrect: 0,
      satAttempts: 0,
      satCorrect: 0
    };
  }
  if (!Number.isInteger(word.srs.reviewCount)) {
    word.srs.reviewCount = word.srs.lastStudiedDate ? 1 : 0;
  }
  if (!word.defaultQuestions || typeof word.defaultQuestions !== "object") {
    word.defaultQuestions = {};
  }
  return word.srs;
}

function computeSpacedDays(difficulty, reviewCount = 0) {
  const safeReviews = Math.max(0, Number(reviewCount) || 0);

  if (difficulty === "hard") {
    return 1;
  }

  if (difficulty === "medium") {
    const base = safeReviews >= 2 ? 4 : DIFFICULTY_DAYS.medium;
    const jitter = Math.floor(Math.random() * 3) - 1;
    return Math.max(2, base + jitter);
  }

  let base = DIFFICULTY_DAYS.easy;
  if (safeReviews >= 3) base = 18;
  else if (safeReviews === 2) base = 10;
  else if (safeReviews === 1) base = 7;

  const jitter = Math.floor(Math.random() * 3) - 1;
  return Math.max(4, base + jitter);
}

function updateWordSchedule(word, { forceMistakeToday = false } = {}) {
  const srs = ensureSrs(word);
  const today = getLocalDateStr(0);
  const tomorrow = getLocalDateStr(1);

  srs.lastStudiedDate = today;

  if (forceMistakeToday) {
    srs.mistakeOnDate = today;
    srs.isMistakeReview = true;
    srs.reviewCount = 0;
    srs.dueDate = tomorrow;
    return;
  }

  if (srs.mistakeOnDate === today) {
    srs.isMistakeReview = true;
    srs.dueDate = tomorrow;
    return;
  }

  srs.isMistakeReview = false;
  srs.reviewCount = (srs.reviewCount || 0) + 1;
  const days = computeSpacedDays(srs.difficulty, srs.reviewCount);
  srs.dueDate = getLocalDateStr(days);
}

// ---------- Initialization & Persistence ----------
function init() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    const parsed = saved ? JSON.parse(saved) : [];
    state.files = Array.isArray(parsed) ? parsed : [];
    state.files.forEach((f) => {
      if (!f.lang) f.lang = "en";
      if (Array.isArray(f.words)) f.words.forEach(ensureSrs);
    });
  } catch (e) {
    state.files = [];
  }

  try {
    const savedSettings = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    const parsedLimit = Number(savedSettings.dailyLimit);
    if (Number.isInteger(parsedLimit) && parsedLimit >= MIN_DAILY_WORDS) {
      state.settings.dailyLimit = parsedLimit;
    } else {
      state.settings.dailyLimit = Math.max(MIN_DAILY_WORDS, state.settings.dailyLimit || 15);
    }
    if (savedSettings.targetLang && LANGUAGES[savedSettings.targetLang]) {
      state.settings.targetLang = savedSettings.targetLang;
    }
    if (typeof savedSettings.geminiApiKey === "string") {
      state.settings.geminiApiKey = savedSettings.geminiApiKey;
    }
  } catch (e) {}

  try {
    const savedStreak = JSON.parse(localStorage.getItem(STREAK_KEY) || "null");
    if (savedStreak && typeof savedStreak === "object") {
      state.streak = {
        ...createEmptyStreak(),
        ...savedStreak
      };
    }
  } catch (e) {}
  normalizeStreak();

  try {
    const savedSession = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (savedSession && savedSession.date === getLocalDateStr(0) && Array.isArray(savedSession.items)) {
      state.dailySession = {
        ...createEmptyDailySession(getLocalDateStr(0)),
        ...savedSession,
        randomPicked: Boolean(savedSession.randomPicked),
        perFileItems: savedSession.perFileItems || {},
        stepOrders: savedSession.stepOrders || { 2: [], 3: [], 4: [] },
        readingPassage: savedSession.readingPassage || null
      };
      if (Array.isArray(savedSession.highlightedWords)) {
        highlightedWords = savedSession.highlightedWords.filter(Boolean);
      }
    }
  } catch (e) {}

  syncSettingsInputs();
  bindEvents();
  bindDrawerAndReaderEvents();
  syncDailySession();
  renderAll();

  listSavedBooksFromDb()
    .then(async (books) => {
      loadedBooksMeta = books;
      renderSavedBooksBar();
      if (books.length && !activeBookRecord) {
        await openBookInReader(books[0].id, books[0].currentPage || 1);
      }
    })
    .catch(() => {});
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.files));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        ...state.dailySession,
        highlightedWords
      })
    );
    localStorage.setItem(STREAK_KEY, JSON.stringify(state.streak));
  } catch (err) {
    console.warn("Could not save to localStorage:", err);
    setUploadStatus("File loaded, but browser storage is full. Remove unused files to save.", true);
  }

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
    .flatMap((f) =>
      f.words.map((w) => ({
        ...w,
        srs: ensureSrs(w),
        fileName: f.name,
        fileId: f.id,
        fileLang: f.lang || "en"
      }))
    );
}

// ---------- Daily Queue Builder (Per-PDF Locked-In Exact Order + Anti-Yığılma Additions) ----------
function getCheckedSignature() {
  return state.files
    .filter((f) => f && f.checked)
    .map((f) => f.id)
    .sort()
    .join("|");
}

function getDailyWordIdsSignature(items = state.dailySession.items || []) {
  return items
    .map((it) => `${it.fileId}::${it.wordId}`)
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

function buildPerFileDailySet(file, existingFileItems = [], limit = MIN_DAILY_WORDS, today = getLocalDateStr(0)) {
  if (!file || !Array.isArray(file.words)) return [];

  const validWordIds = new Set(file.words.map((w) => w.id));
  const kept = (Array.isArray(existingFileItems) ? existingFileItems : []).filter((it) =>
    validWordIds.has(it.wordId)
  );

  const inFileSession = new Set(kept.map((it) => it.wordId));
  const mistakeDue = [];
  const normalDue = [];
  const newCandidates = [];

  for (const w of file.words) {
    if (inFileSession.has(w.id)) continue;
    const srs = ensureSrs(w);

    if (srs.dueDate && srs.dueDate <= today) {
      if (srs.isMistakeReview || srs.mistakeOnDate === today) {
        mistakeDue.push({
          fileId: file.id,
          wordId: w.id,
          source: "mistake"
        });
      } else {
        normalDue.push({
          fileId: file.id,
          wordId: w.id,
          source: "due"
        });
      }
    } else if (!srs.dueDate && !srs.lastStudiedDate) {
      newCandidates.push({
        fileId: file.id,
        wordId: w.id,
        source: "new"
      });
    }
  }

  const existingReviewCount = kept.filter(
    (it) => it.source === "due" || it.source === "mistake"
  ).length;
  const remainingReviewCap = Math.max(0, MAX_DAILY_REVIEWS - existingReviewCount);

  normalDue.sort((a, b) => {
    const wa = file.words.find((x) => x.id === a.wordId);
    const wb = file.words.find((x) => x.id === b.wordId);
    return String(wa?.srs?.dueDate || "").localeCompare(String(wb?.srs?.dueDate || ""));
  });

  const dueToAdd = [
    ...mistakeDue,
    ...normalDue.slice(0, Math.max(0, remainingReviewCap - mistakeDue.length))
  ];

  const existingNewCount = kept.filter((it) => it.source === "new").length;
  const remainingNewSlots = Math.max(0, limit - existingNewCount);
  const pickedNew = shuffleArray(newCandidates).slice(0, remainingNewSlots);
  const newlyAdded = [...dueToAdd, ...pickedNew];

  return [...kept, ...newlyAdded];
}

function rebuildCombinedItemsFromPerFile(perFileItems) {
  const combined = [];
  for (const file of state.files) {
    if (!file || !file.checked) continue;
    const fileItems = Array.isArray(perFileItems?.[file.id]) ? perFileItems[file.id] : [];
    combined.push(...fileItems);
  }
  return combined;
}

function syncDailySession({ forceReshuffle = false } = {}) {
  const today = getLocalDateStr(0);
  const checkedSig = getCheckedSignature();
  const isNewDay = state.dailySession.date !== today;

  if (isNewDay) {
    state.dailySession = createEmptyDailySession(today);
    state.dailySession.checkedSignature = checkedSig;
    state.writeResults = {};
    state.satResults = {};
    state.questionTranslations = {};
    state.selectedReadingWordId = null;
    sentNudgesToday.clear();
  }

  const limit = Math.max(MIN_DAILY_WORDS, Number(state.settings.dailyLimit) || 15);
  const nextPerFileItems = {};

  const legacyByFile = new Map();
  if (!state.dailySession.perFileItems && Array.isArray(state.dailySession.items)) {
    for (const it of state.dailySession.items) {
      if (!legacyByFile.has(it.fileId)) legacyByFile.set(it.fileId, []);
      legacyByFile.get(it.fileId).push(it);
    }
  }

  for (const file of state.files) {
    if (!file || !Array.isArray(file.words)) continue;
    const priorForFile =
      state.dailySession.perFileItems?.[file.id] ?? legacyByFile.get(file.id) ?? [];
    nextPerFileItems[file.id] = buildPerFileDailySet(file, priorForFile, limit, today);
  }

  const combined = rebuildCombinedItemsFromPerFile(nextPerFileItems);

  let stepOrders;
  if (forceReshuffle || isNewDay || !state.dailySession.stepOrders) {
    stepOrders = buildIndependentStepOrders(combined);
  } else {
    const validKeySet = new Set(combined.map((it) => `${it.fileId}::${it.wordId}`));
    stepOrders = { 2: [], 3: [], 4: [] };

    for (const step of [2, 3, 4]) {
      const prevOrder = Array.isArray(state.dailySession.stepOrders[step])
        ? state.dailySession.stepOrders[step].filter((it) =>
            validKeySet.has(`${it.fileId}::${it.wordId}`)
          )
        : [];
      const prevKeys = new Set(prevOrder.map((it) => `${it.fileId}::${it.wordId}`));
      const additionsForStep = combined.filter(
        (it) => !prevKeys.has(`${it.fileId}::${it.wordId}`)
      );
      stepOrders[step] = [...prevOrder, ...additionsForStep];
    }
  }

  state.dailySession = {
    date: today,
    checkedSignature: checkedSig,
    randomPicked: true,
    items: combined,
    perFileItems: nextPerFileItems,
    stepOrders,
    readingPassage: isNewDay ? null : state.dailySession.readingPassage || null
  };

  if (state.currentIndex >= combined.length) {
    state.currentIndex = 0;
  }

  saveState();
}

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

function getActiveWords(step = state.currentStep) {
  const checkedFileIds = new Set(state.files.filter((f) => f && f.checked).map((f) => f.id));
  const sourceList =
    step === 1 || step === 5
      ? state.dailySession.items || []
      : state.dailySession.stepOrders?.[step] || state.dailySession.items || [];

  const result = [];
  for (const item of sourceList) {
    if (!checkedFileIds.has(item.fileId)) continue;
    const file = state.files.find((f) => f.id === item.fileId && f.checked);
    const word = file?.words.find((w) => w.id === item.wordId);
    if (word) {
      result.push({
        ...word,
        srs: ensureSrs(word),
        fileName: file.name,
        fileId: file.id,
        fileLang: file.lang || "en",
        queueSource: item.source
      });
    }
  }
  return result;
}

function addExtraPracticeWords(count = 10) {
  const perFile = state.dailySession.perFileItems || {};
  const candidates = [];

  for (const file of state.files) {
    if (!file.checked) continue;
    const existingForFile = Array.isArray(perFile[file.id]) ? perFile[file.id] : [];
    const inFileSession = new Set(existingForFile.map((it) => it.wordId));
    for (const w of file.words) {
      if (!inFileSession.has(w.id)) {
        candidates.push({ fileId: file.id, wordId: w.id, source: "due" });
      }
    }
  }

  if (!candidates.length) return;
  const picked = shuffleArray(candidates).slice(0, count);

  for (const item of picked) {
    if (!perFile[item.fileId]) perFile[item.fileId] = [];
    perFile[item.fileId].push(item);
  }

  state.dailySession.perFileItems = perFile;
  state.dailySession.items = rebuildCombinedItemsFromPerFile(perFile);
  state.dailySession.stepOrders = buildIndependentStepOrders(state.dailySession.items);
  state.currentIndex = 0;
  saveState();
  renderAll();
}

// ---------- Event Listeners ----------
function bindEvents() {
  googleSignInBtn?.addEventListener("click", signInWithGoogle);
  signOutBtn?.addEventListener("click", signOutUser);

  closeMinWordsModalBtn?.addEventListener("click", hideMinWordsPopup);
  minWordsModalEl?.addEventListener("click", (e) => {
    if (e.target === minWordsModalEl) hideMinWordsPopup();
  });

  dblclickHighlightBtn?.addEventListener("click", () => {
    if (!pendingSelectionInfo) return;
    toggleHighlightTerm(pendingSelectionInfo.term, pendingSelectionInfo.langCode);
  });

  document.addEventListener("mouseup", (e) => {
    if (dblclickPopoverEl?.contains(e.target)) return;
    scheduleSelectionEvaluation();
  });

  document.addEventListener("touchend", (e) => {
    if (dblclickPopoverEl?.contains(e.target)) return;
    scheduleSelectionEvaluation();
  });

  document.addEventListener("selectionchange", () => {
    scheduleSelectionEvaluation();
  });

  document.addEventListener("mousedown", (e) => {
    if (!dblclickPopoverEl?.contains(e.target)) {
      hideSelectionPopover();
    }
  });

  copyFriendCodeBtn?.addEventListener("click", async () => {
    if (!state.friendCode) return;
    try {
      await navigator.clipboard.writeText(state.friendCode);
      setFriendsStatus("Friend code copied!");
    } catch (_) {
      setFriendsStatus(`Your code: ${state.friendCode}`);
    }
  });

  addFriendForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    addFriendByCode(friendCodeInput?.value || "");
  });

  addFriendBtn?.addEventListener("click", () => {
    addFriendByCode(friendCodeInput?.value || "");
  });

  nudgeStartBtn?.addEventListener("click", () => {
    markActiveNudgesSeen();
    switchWorkspaceView("study");
    switchStep(3);
  });

  dismissNudgeBtn?.addEventListener("click", () => {
    markActiveNudgesSeen();
  });

  document.addEventListener("visibilitychange", () => {
    if (currentUser && document.visibilityState === "visible") {
      updatePresenceHeartbeat(true);
      loadFriendsAndStreaks();
      loadLoginNudgesForToday();
    }
  });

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
    const rawVal = parseInt(dailyLimitInput.value, 10);
    if (!Number.isNaN(rawVal) && rawVal < MIN_DAILY_WORDS) {
      dailyLimitInput.value = MIN_DAILY_WORDS;
      state.settings.dailyLimit = MIN_DAILY_WORDS;
      syncDailySession();
      renderAll();
      setStatus(`Daily new words set to ${MIN_DAILY_WORDS}.`);
      showMinWordsPopup();
      return;
    }

    const val = Math.max(MIN_DAILY_WORDS, Math.min(250, rawVal || 15));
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

  targetLangSelect?.addEventListener("change", () => {
    state.settings.targetLang = targetLangSelect.value || "tr";
    saveState();
    renderStudyStage();
  });

  enrichBtn?.addEventListener("click", () => {
    if (state.isEnriching) {
      state.stopEnrichRequested = true;
      setStatus("Stopping after current batch...");
    } else {
      enrichSelectedWords();
    }
  });

  toggleApiKeyBtn?.addEventListener("click", () => {
    if (!geminiApiKeyInput) return;
    const isHidden = geminiApiKeyInput.type === "password";
    geminiApiKeyInput.type = isHidden ? "text" : "password";
    toggleApiKeyBtn.textContent = isHidden ? "Hide" : "Show";
  });

  const saveGeminiKey = () => {
    const key = (geminiApiKeyInput?.value || "").trim();
    state.settings.geminiApiKey = key;
    cachedWorkingGeminiModel = null;
    cachedWorkingTtsModel = null;
    clearAiAudioCache();
    saveState();
    if (key) {
      setApiKeyStatus(
        currentUser
          ? "API key saved & synced (Gemini native audio active)."
          : "API key saved locally (Gemini native audio active)."
      );
    } else {
      setApiKeyStatus("API key cleared.");
    }
    if (state.currentStep === 4 || state.currentStep === 5) renderStudyStage();
  };

  saveApiKeyBtn?.addEventListener("click", saveGeminiKey);
  geminiApiKeyInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") saveGeminiKey();
  });

  clearApiKeyBtn?.addEventListener("click", () => {
    if (geminiApiKeyInput) geminiApiKeyInput.value = "";
    state.settings.geminiApiKey = "";
    cachedWorkingGeminiModel = null;
    cachedWorkingTtsModel = null;
    clearAiAudioCache();
    saveState();
    setApiKeyStatus("API key removed.");
    if (state.currentStep === 4 || state.currentStep === 5) renderStudyStage();
  });

  stepTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      switchWorkspaceView("study");
      switchStep(Number(tab.dataset.step));
    });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (minWordsModalEl && !minWordsModalEl.classList.contains("hidden")) {
        hideMinWordsPopup();
        return;
      }
      if (dblclickPopoverEl && !dblclickPopoverEl.classList.contains("hidden")) {
        hideSelectionPopover();
        return;
      }
    }

    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (activeView === "reader" && activeBookPdfDoc) {
      if (e.key === "ArrowRight") turnBookPage(1);
      else if (e.key === "ArrowLeft") turnBookPage(-1);
      return;
    }

    if (state.currentStep === 2 && e.code === "Space") {
      e.preventDefault();
      state.isFlipped = !state.isFlipped;
      renderStudyStage();
    } else if (state.currentStep < 5 && e.key === "ArrowRight") {
      nextCard();
    } else if (state.currentStep < 5 && e.key === "ArrowLeft") {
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
    lang: "en",
    checked: true,
    words: [
      {
        id: "w1",
        word: "dogmatic",
        pos: "a",
        ipa: "/dɔːɡˈmæt.ɪk/",
        definition: "Inclined to lay down principles as incontrovertibly true without considering other perspectives.",
        turkish: "dogmatik, bağnaz, katı kurallı",
        turkishLang: "tr",
        example: "Rather than adopting a dogmatic approach to curriculum design, the professor encouraged students to challenge established theories with new evidence.",
        exampleAiGenerated: true,
        satPassage:
          "Rejecting the premise that the literary magazine Ebony and Topaz (1927) should present a unified vision of Black American identity, editor Charles S. Johnson fostered his contributors’ diverse perspectives by promoting their authorial autonomy. Johnson’s self-effacement diverged from the editorial stances of W.E.B. Du Bois and Alain Locke, whose decisions for their publications were more ______.",
        satDistractors: ["proficient", "ambiguous", "unpretentious"],
        satAiGenerated: true,
        defaultQuestions: {}
      },
      {
        id: "w2",
        word: "ephemeral",
        pos: "a",
        ipa: "/ɪˈfem.ər.əl/",
        definition: "Lasting for a very short time; transitory.",
        turkish: "kısa ömürlü, geçici",
        example: "Desert wildflowers are ephemeral, blooming brilliantly after rare rainfall before withering away within a few days.",
        exampleAiGenerated: true,
        satPassage:
          "Unlike marble monuments designed to endure for millennia, the sand mandalas created by Tibetan monks are intentionally ______, swept away shortly after completion to symbolize the impermanence of material life.",
        satDistractors: ["perpetual", "lucrative", "meticulous"],
        satAiGenerated: true,
        defaultQuestions: {}
      },
      {
        id: "w3",
        word: "pragmatic",
        pos: "a",
        ipa: "/præɡˈmæt.ɪk/",
        definition: "Dealing with things sensibly and realistically based on practical rather than theoretical considerations.",
        turkish: "pragmatik, gerçekçi, faydacı",
        example: "Facing a tight budget, the city council chose a pragmatic transit upgrade—adding express bus lanes—instead of an experimental monorail.",
        exampleAiGenerated: true,
        satPassage:
          "While early urban theorists envisioned utopian garden cities built from scratch, later planners adopted a more ______ strategy, retrofitting existing rail corridors and vacant lots to solve immediate housing shortages.",
        satDistractors: ["whimsical", "clandestine", "ambiguous"],
        satAiGenerated: true,
        defaultQuestions: {}
      },
      {
        id: "w4",
        word: "abate",
        pos: "v",
        ipa: "/əˈbeɪt/",
        definition: "to decrease in strength or intensity",
        turkish: "azalmak, dinmek, hafiflemek",
        example: "The rescue team waited at the harbor for the gale-force winds to abate before launching the lifeboats into open water.",
        exampleAiGenerated: true,
        satPassage:
          "Although coastal residents braced for days of flooding, meteorologists noted that the hurricane's winds began to ______ rapidly once the system moved over cooler inland waters.",
        satDistractors: ["accrue", "escalate", "abhor"],
        satAiGenerated: true,
        defaultQuestions: {}
      },
      {
        id: "w5",
        word: "ubiquitous",
        pos: "a",
        ipa: "/juːˈbɪk.wɪ.təs/",
        definition: "Present, appearing, or found everywhere.",
        turkish: "her yerde bulunan, yaygın",
        example: "Once a luxury reserved for corporate executives, smartphones have become ubiquitous across almost every age group and profession.",
        exampleAiGenerated: true,
        satPassage:
          "Because microplastics have been detected in Arctic ice cores, deep-sea trenches, and rural rainwater, environmental scientists now classify the synthetic particles as virtually ______ across Earth's ecosystems.",
        satDistractors: ["scarce", "obsolete", "unpretentious"],
        satAiGenerated: true,
        defaultQuestions: {}
      }
    ].map((w) => ({ ...w, srs: ensureSrs(w) }))
  };

  state.files.push(demoFile);
  syncDailySession();
  state.currentIndex = 0;
  renderAll();
  setUploadStatus("Loaded Sample SAT File (5 words).");
}

// ---------- Column-Aware Unicode-Safe PDF & TXT Parsing ----------
async function processUploadedFiles(uploadedFiles) {
  let addedAny = false;
  const selectedLang = uploadLangSelect?.value || "en";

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

      let fileLang = selectedLang;
      if (fileLang === "auto") {
        const sample = words.slice(0, 10).map((w) => w.word).join(" ");
        fileLang = detectScriptLanguage(sample) || "auto";
      }

      state.files.push({
        id: "file-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
        name: file.name,
        lang: fileLang,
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
    syncDailySession();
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

  let headerLineIndex = -1;
  let headerSplitX = null;

  for (let i = 0; i < allVisualLines.length; i++) {
    const chunks = allVisualLines[i].chunks;
    const wordsChunk = chunks.find((c) => /^words?:?$/i.test(c.text.trim()));
    const meaningsChunk = chunks.find((c) =>
      /^(?:meanings?|definitions?|translations?):?$/i.test(c.text.trim())
    );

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
    /^(?:\d+[\.\)]\s*|[•\-*]\s*)?([\p{L}\p{M}][\p{L}\p{M}\p{N}'’ -]{0,48}?(?:\s*\([\p{L}.,\/\s]{1,12}\))?)\s*(?:[:\-–—]|\t|\s{2,})\s*(.+)$/u;

  for (const line of lines) {
    if (/^words?\s+(?:meanings?|definitions?|translations?)$/i.test(line)) continue;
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

    if (!word || definition.length < 1) continue;
    if (word.split(/\s+/).length > 6) continue;

    const key = word.normalize("NFC").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const obj = {
      id: "w-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
      word,
      pos,
      ipa: "",
      definition,
      turkish: "",
      turkishLang: "",
      example: "",
      exampleAiGenerated: false,
      satPassage: "",
      satDistractors: [],
      satAiGenerated: false,
      defaultQuestions: {}
    };
    ensureSrs(obj);
    words.push(obj);
  }

  return words;
}

function splitWordAndPos(rawWord) {
  const cleaned = rawWord
    .replace(/^(?:\d+[\.\)]\s*|[•\-*]\s*)/, "")
    .replace(/\s+/g, " ")
    .trim();
  const match = cleaned.match(/^(.*?)\s*\(([\p{L}.,\/\s]{1,12})\)\s*$/u);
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
  if (/[\p{L}]-$/u.test(left) && /^[\p{Ll}]/u.test(right)) {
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

// ---------- Translation (Multi-Language) + Free Dictionary (English) ----------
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

async function fetchGoogleTranslate(word, pos = "", sourceLang = "auto", targetLang = "tr") {
  const sl = sourceLang && sourceLang !== "auto" ? sourceLang : "auto";
  const tl = targetLang || "tr";
  const effectiveTl = sl === tl ? (tl === "en" ? "tr" : "en") : tl;

  const url =
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
      sl
    )}&tl=${encodeURIComponent(effectiveTl)}&dt=t&dt=bd&dt=rm&q=` + encodeURIComponent(word);

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Google Translate returned status ${res.status}`);
  }

  const data = await res.json();
  const desiredPos = normalizePos(pos);

  let translation = "";
  let romanization = "";

  if (Array.isArray(data[0])) {
    const rmSeg = data[0].find(
      (seg) => Array.isArray(seg) && typeof seg[3] === "string" && seg[3].trim()
    );
    if (rmSeg) {
      romanization = rmSeg[3].trim();
    }
  }

  if (Array.isArray(data[1]) && data[1].length) {
    let matchedGroup = desiredPos
      ? data[1].find((group) => String(group[0] || "").toLowerCase() === desiredPos)
      : null;

    if (!matchedGroup) matchedGroup = data[1][0];

    if (matchedGroup && Array.isArray(matchedGroup[1]) && matchedGroup[1].length) {
      translation = matchedGroup[1].slice(0, 3).join(", ");
    }
  }

  if (!translation && Array.isArray(data[0])) {
    translation = data[0]
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === "string" ? seg[0] : ""))
      .join("")
      .trim();
  }

  return { translation, romanization };
}

async function translateSentence(sentence, sourceLang = "auto", targetLang = "tr") {
  const sl = sourceLang && sourceLang !== "auto" ? sourceLang : "auto";
  const tl = targetLang || "tr";
  const url =
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
      sl
    )}&tl=${encodeURIComponent(tl)}&dt=t&q=` + encodeURIComponent(sentence);

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Translation failed (HTTP ${res.status})`);
  }
  const data = await res.json();
  if (!Array.isArray(data[0])) return "";
  return data[0]
    .map((seg) => (Array.isArray(seg) && typeof seg[0] === "string" ? seg[0] : ""))
    .join("")
    .trim();
}

function pickBestDictionaryExample(entry, word, pos) {
  const desiredPos = normalizePos(pos);
  const wordRegex = buildWordMatchRegex(word, "en");
  const candidates = [];

  for (const meaning of entry?.meanings || []) {
    const meaningPos = normalizePos(meaning.partOfSpeech || "");
    const posMatches = desiredPos && meaningPos === desiredPos;

    for (const def of meaning.definitions || []) {
      if (!def.example) continue;
      const ex = def.example.trim();
      const wordCount = ex.split(/\s+/).length;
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

function isPlaceholderExample(word, example) {
  if (!example) return true;
  const trimmed = example.trim();
  if (!trimmed) return true;
  return trimmed.startsWith(`${word} — `);
}

function buildContextualExample(word, pos, definition, langCode = "en") {
  const cleanDef = String(definition || "")
    .replace(/\.$/, "")
    .trim();

  if (langCode !== "en") {
    return `${word} — ${cleanDef}.`;
  }

  const normPos = normalizePos(pos);
  const trimmedDef = cleanDef.replace(/^(to\s+|a\s+|an\s+|the\s+)/i, "").trim();
  const lowerDef = trimmedDef ? trimmedDef[0].toLowerCase() + trimmedDef.slice(1) : "";

  if (normPos === "noun") {
    return `Recent studies often highlight the ${word} observed in this field, pointing directly to ${lowerDef} as a defining factor.`;
  }
  if (normPos === "verb") {
    return `Under mounting pressure, the committee had to ${word} before the final deadline arrived.`;
  }
  if (normPos === "adjective") {
    return `Observers described the outcome as notably ${word} throughout the entire investigation.`;
  }
  if (normPos === "adverb") {
    return `She responded ${word} throughout the debate, surprising even her closest colleagues.`;
  }
  return `Researchers analyzing the case emphasized the role of ${word} in shaping the final result.`;
}

// ---------- AI Example Sentences for All Languages ----------
function buildExamplesBatchPrompt(entries) {
  const list = entries
    .map((e, idx) => {
      const langName = getLangName(resolveWordLang(e.ref.word, e.fileLang));
      return `${idx + 1}. id="${e.ref.id}" | word="${e.ref.word}" | pos="${e.ref.pos || "any"}" | language="${langName}" | meaning="${e.ref.definition}"`;
    })
    .join("\n");

  return `You are a helpful language teacher.
For each vocabulary word below, write ONE clear, natural, everyday example sentence in the word's own language.

RULES:
1. Keep each sentence simple, natural, and not too complicated so a learner can easily understand how the word is used in real life.
2. You MUST include the exact target word (or a natural grammatical form of it) in the sentence.
3. Write the sentence strictly in the specified language (do NOT add English translations or explanations).
4. Return ONLY valid JSON:
[
  { "id": "...", "example": "..." }
]

WORDS:
${list}`;
}

async function generateExamplesBatch(targetEntries) {
  const BATCH_SIZE = 10;
  for (let i = 0; i < targetEntries.length; i += BATCH_SIZE) {
    if (state.stopEnrichRequested) break;
    const chunk = targetEntries.slice(i, i + BATCH_SIZE);
    const prompt = buildExamplesBatchPrompt(chunk);
    const { text } = await callGeminiApi(prompt, {
      maxOutputTokens: 1024,
      jsonMode: true
    });
    const parsed = extractJsonArray(text);
    if (!parsed) continue;

    for (const item of parsed) {
      const match = chunk.find((e) => e.ref.id === item.id);
      if (!match) continue;
      const ex = String(item.example || "").trim();
      if (ex) {
        match.ref.example = ex;
        match.ref.exampleAiGenerated = true;
      }
    }
    saveState();
  }
}

async function enrichSelectedWords({ singleTarget = null } = {}) {
  const targets = [];

  if (singleTarget) {
    targets.push(singleTarget);
  } else {
    for (const item of state.dailySession.items || []) {
      const file = state.files.find((f) => f.id === item.fileId);
      const ref = file?.words.find((w) => w.id === item.wordId);
      if (ref && (!ref.ipa || !ref.turkish || isPlaceholderExample(ref.word, ref.example))) {
        targets.push({ ref, fileLang: file.lang || "en" });
      }
    }
  }

  if (!targets.length) {
    setStatus("All of today's words are already enriched!");
    return;
  }

  state.isEnriching = true;
  state.stopEnrichRequested = false;
  enrichBtn.textContent = "Stop Enriching";

  try {
    await enrichWithTranslateAndDictionary(targets);

    const hasAiRoute = Boolean(AI_PROXY_URL || (state.settings.geminiApiKey || "").trim());
    if (hasAiRoute && !state.stopEnrichRequested) {
      const needExamples = targets.filter(
        (t) => !t.ref.exampleAiGenerated && isPlaceholderExample(t.ref.word, t.ref.example)
      );
      if (needExamples.length) {
        setStatus(`Generating example sentences (${needExamples.length} word(s))...`);
        await generateExamplesBatch(needExamples);
      }
    }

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
  }
}

async function enrichSingleWordLookup({ ref: w, fileLang }, targetLang) {
  const wordLang = resolveWordLang(w.word, fileLang);
  const tasks = [];

  if (!w.turkish || (!w.ipa && wordLang !== "en")) {
    tasks.push(
      fetchGoogleTranslate(
        w.word,
        w.pos,
        fileLang === "auto" ? "auto" : wordLang,
        targetLang
      )
        .then(({ translation, romanization }) => {
          if (!w.turkish && translation) {
            w.turkish = translation;
            w.turkishLang = targetLang;
          }
          if (!w.ipa && romanization && romanization.toLowerCase() !== w.word.toLowerCase()) {
            w.ipa = romanization;
          }
        })
        .catch((err) => {
          console.warn(`Google Translate failed for "${w.word}":`, err);
        })
    );
  }

  if (wordLang === "en" && (!w.ipa || isPlaceholderExample(w.word, w.example))) {
    tasks.push(
      (async () => {
        const lookupCandidates = [w.word];
        if (w.word.includes(" ")) lookupCandidates.push(w.word.split(/\s+/)[0]);

        for (const candidate of lookupCandidates) {
          if (w.ipa && !isPlaceholderExample(w.word, w.example)) break;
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

              if (isPlaceholderExample(w.word, w.example)) {
                const bestExample = pickBestDictionaryExample(entry, w.word, w.pos);
                if (bestExample) {
                  w.example = bestExample;
                  w.exampleAiGenerated = true;
                }
              }
            }
          } catch (_) {}
        }

        if (!w.ipa) w.ipa = `/${w.word}/`;
      })()
    );
  }

  await Promise.all(tasks);

  if (!w.example) {
    w.example = buildContextualExample(w.word, w.pos, w.definition, wordLang);
  }
}

async function enrichWithTranslateAndDictionary(targetEntries) {
  const targetLang = state.settings.targetLang || "tr";
  const CONCURRENCY = 5;

  for (let i = 0; i < targetEntries.length; i += CONCURRENCY) {
    if (state.stopEnrichRequested) break;
    const batch = targetEntries.slice(i, i + CONCURRENCY);
    const endIdx = Math.min(i + batch.length, targetEntries.length);
    setStatus(`Translating & fetching context (${endIdx}/${targetEntries.length})...`);

    await Promise.all(batch.map((entry) => enrichSingleWordLookup(entry, targetLang)));
    saveState();
    renderStudyStage();
  }
}

// ---------- Step 4: Fast One-at-a-Time Question Generator ----------
function buildSingleSatPrompt(wordObj) {
  return `You are an official Digital SAT Reading & Writing item writer.
Write ONE authentic SAT "Words in Context" question for this English word:
- Word: "${wordObj.word}"
- Part of speech: "${wordObj.pos || "any"}"
- Meaning: "${wordObj.definition}"

STYLE EXAMPLE:
Word: "dogmatic"
Passage: "Rejecting the premise that the literary magazine Ebony and Topaz (1927) should present a unified vision of Black American identity, editor Charles S. Johnson fostered his contributors’ diverse perspectives by promoting their authorial autonomy. Johnson’s self-effacement diverged from the editorial stances of W.E.B. Du Bois and Alain Locke, whose decisions for their publications were more ______."
Distractors: ["proficient", "ambiguous", "unpretentious"]

STRICT RULES:
1. Write 2–3 sophisticated academic, historical, scientific, or literary sentences in English.
2. NEVER define the word directly, NEVER use dashes to explain the meaning, and NEVER include the target word itself in the passage.
3. Use strong logical contrast or context clues so ONLY the target word completes the blank (written as exactly six underscores: ______).
4. Provide 3 plausible English distractors of the SAME part of speech that do NOT fit.
5. Return ONLY valid JSON:
{ "passage": "...", "distractors": ["...", "...", "..."] }`;
}

function buildSingleDefaultQuestionPrompt(wordObj, langName, level) {
  const levelGuide =
    level === "easy"
      ? "EASY (A1–A2 beginner): 1 short, clear, everyday sentence using basic vocabulary and simple grammar."
      : level === "medium"
      ? "MEDIUM (B1 intermediate): 1–2 natural, clear everyday sentences with moderate vocabulary and clear context clues."
      : "HARD (B2–C1 upper-intermediate): 1–2 thoughtful, natural sentences with richer vocabulary and nuanced context clues, readable and not overly dense.";

  return `Create ONE fill-in-the-blank multiple-choice question.
- Target word: "${wordObj.word}"
- Part of speech: "${wordObj.pos || "any"}"
- Language: "${langName}"
- Meaning: "${wordObj.definition}"
- Level: ${levelGuide}

STRICT RULES:
1. Write strictly in ${langName}.
2. Replace the target word with exactly six underscores: ______.
3. NEVER define the word in dashes/parentheses, and NEVER include the target word itself.
4. Provide 3 plausible distractors in ${langName} of the SAME part of speech that do NOT fit.
5. Return ONLY valid JSON:
{ "passage": "...", "distractors": ["...", "...", "..."] }`;
}

function extractJsonArray(rawText) {
  const cleaned = String(rawText || "")
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

function extractJsonObject(rawText) {
  const cleaned = String(rawText || "")
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

async function generateSingleStep4Question(wordObj, mode, level = "easy") {
  const hasProxy = Boolean(AI_PROXY_URL);
  const apiKey = (state.settings.geminiApiKey || "").trim();
  if (!hasProxy && !apiKey) {
    state.satError = "Configure AI_PROXY_URL or enter a local Gemini API key in AI Setup.";
    renderStudyStage();
    geminiApiKeyInput?.focus();
    return;
  }

  const ref = findWordRef(wordObj.fileId, wordObj.id);
  if (!ref) return;

  const langCode = resolveWordLang(wordObj.word, wordObj.fileLang);
  const langName = getLangName(langCode);

  state.isGeneratingSat = true;
  state.satError = "";
  renderStudyStage();

  try {
    const prompt =
      mode === "sat"
        ? buildSingleSatPrompt(ref)
        : buildSingleDefaultQuestionPrompt(ref, langName, level);

    const { text } = await callGeminiApi(prompt, {
      maxOutputTokens: 450,
      jsonMode: true
    });
    const parsed = extractJsonObject(text);

    const passage = String(parsed?.passage || "").trim();
    if (!passage || !/_{3,}/.test(passage)) {
      throw new Error("The AI returned an unexpected format. Please click Generate again.");
    }

    const distractors = Array.isArray(parsed.distractors)
      ? parsed.distractors.map((d) => String(d || "").trim()).filter(Boolean).slice(0, 3)
      : [];

    if (mode === "sat") {
      ref.satPassage = passage;
      ref.satAiGenerated = true;
      if (distractors.length >= 3) {
        ref.satDistractors = distractors;
      }
    } else {
      if (!ref.defaultQuestions || typeof ref.defaultQuestions !== "object") {
        ref.defaultQuestions = {};
      }
      ref.defaultQuestions[level] = {
        passage,
        distractors
      };
    }

    delete state.satResults[ref.id];
    saveState();
  } catch (err) {
    console.error("Question generation failed:", err);
    state.satError = err.message || "Could not generate question.";
  } finally {
    state.isGeneratingSat = false;
    renderStudyStage();
  }
}

// ---------- Step 5: Level-Scaled Reading Passage & Comprehension Quiz ----------
function buildReadingPrompt(words, preset, topic, langCode) {
  const langName = getLangName(langCode);
  const wordLines = words
    .map(
      (w, idx) =>
        `${idx + 1}. "${w.word}"${w.pos ? ` (${w.pos})` : ""} — meaning: ${w.definition}`
    )
    .join("\n");

  const topicInstruction = topic
    ? `Focus the passage specifically on this topic: ${topic}.`
    : "Choose a compelling subject that allows all of the target words to fit smoothly and logically.";

  const paragraphCountHint =
    preset.id === "beginner"
      ? "4 to 5 short, easy-to-follow paragraphs"
      : preset.id === "intermediate"
      ? "5 to 6 clear paragraphs"
      : "6 to 8 well-developed paragraphs";

  return `You are an expert language teacher and writer.
Write a single cohesive reading passage in ${langName}.

REQUIREMENTS:
1. LENGTH: Aim for ${preset.targetRange} (at least ${preset.minWords} words).
2. LEVEL & STYLE (${preset.label}): ${preset.styleInstruction}
3. TOPIC: ${topicInstruction}
4. VOCABULARY INTEGRATION: Naturally incorporate EVERY SINGLE word from the list below at least 1–2 times across different paragraphs. Use the exact word (or natural grammatical inflections) in contexts that match its meaning. Do NOT skip any word.
5. FORMATTING:
  - First line MUST be: TITLE: <Your Compelling Title>
  - Follow with a blank line and ${paragraphCountHint} of pure prose.
  - Do NOT bold, italicize, underline, quote, or add asterisks around the vocabulary words.
  - Do NOT include bullet points, vocabulary lists, word counts, or any intro/outro notes.

TARGET VOCABULARY LIST (${words.length} words — ALL MUST APPEAR):
${wordLines}`;
}

function buildReadingContinuationPrompt(lastParagraph, missingWords, wordsNeeded, langCode, preset) {
  const langName = getLangName(langCode);
  const minChunk = preset.id === "beginner" ? 90 : 180;
  const targetAdd = Math.max(minChunk, wordsNeeded + 50);
  const missingBlock = missingWords.length
    ? `REQUIRED WORDS TO WEAVE IN NATURALLY:\n${missingWords
        .map((w, i) => `${i + 1}. "${w.word}"${w.pos ? ` (${w.pos})` : ""} — meaning: ${w.definition}`)
        .join("\n")}`
    : "Deepen the discussion and conclude the passage smoothly.";

  return `Continue the reading passage in ${langName} seamlessly from the paragraph below while matching "${preset.label}".

RULES:
1. Write 1–2 new continuation paragraphs totaling about ${targetAdd} words.
2. Do NOT repeat the title or rewrite earlier paragraphs—output ONLY the new continuation paragraphs.
3. Naturally incorporate every required word listed below in clear context.
4. No bolding, no asterisks, no bullet points, no meta-commentary.

${missingBlock}

PREVIOUS PARAGRAPH:
${lastParagraph}`;
}

function buildPassageComprehensionPrompt(passageObj, preset) {
  const langName = passageObj.languageName || getLangName(passageObj.language || "en");
  const levelRules =
    preset.id === "beginner"
      ? "Ask 3 straightforward, literal comprehension questions about clear facts and events explicitly stated in the passage. Keep questions and options simple and beginner-friendly."
      : preset.id === "intermediate"
      ? "Ask 4 clear multiple-choice questions covering main idea, supporting details, and direct inference from the passage."
      : preset.id === "sat"
      ? "Ask 4 rigorous SAT-style reading comprehension multiple-choice questions testing central claim, textual evidence/reasoning, logical inference, and contextual usage in the passage."
      : "Ask 4 analytical multiple-choice questions testing main argument/thesis, supporting evidence, nuance/implication, and contextual meaning within the passage.";

  const fullPassageText = (passageObj.paragraphs || []).join("\n\n");

  return `You are a reading comprehension question writer.
Based ONLY on the reading passage below, write multiple-choice questions in ${langName}.

LEVEL & DIFFICULTY (${preset.label}):
${levelRules}

STRICT RULES:
1. Write questions, options, and brief explanations strictly in ${langName}.
2. Provide 4 options per question ("options": ["...", "...", "...", "..."]) and set "correctIndex" (0, 1, 2, or 3).
3. Ensure every option uses clean, consistent sentence/phrase casing (do NOT make only the right answer capitalized).
4. Return ONLY valid JSON array:
[
  {
    "question": "...",
    "options": ["...", "...", "...", "..."],
    "correctIndex": 0,
    "explanation": "..."
  }
]

PASSAGE TITLE: ${passageObj.title}
PASSAGE TEXT:
${fullPassageText}`;
}

// Routes through AI_PROXY_URL when configured, or falls back to local Gemini API key
async function callGeminiApi(prompt, { maxOutputTokens = 2048, jsonMode = false } = {}) {
  if (AI_PROXY_URL) {
    const res = await fetch(AI_PROXY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, maxOutputTokens, jsonMode })
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        payload?.error?.message || payload?.error || `AI proxy error (HTTP ${res.status})`
      );
    }
    const text = String(payload?.text || "").trim();
    if (!text) {
      throw new Error("AI proxy returned an empty response.");
    }
    return { text, model: payload?.model || "backend-proxy" };
  }

  const apiKey = (state.settings.geminiApiKey || "").trim();
  if (!apiKey) {
    throw new Error("Configure AI_PROXY_URL or enter a local Gemini API key in AI Setup.");
  }

  let lastError = "Could not reach Gemini API.";

  const modelsToTry = cachedWorkingGeminiModel
    ? [cachedWorkingGeminiModel, ...GEMINI_FREE_MODELS.filter((m) => m !== cachedWorkingGeminiModel)]
    : GEMINI_FREE_MODELS;

  const generationConfig = { maxOutputTokens };
  if (jsonMode) {
    generationConfig.responseMimeType = "application/json";
  }

  for (const model of modelsToTry) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        apiKey
      )}`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig
        })
      });

      const payload = await res.json().catch(() => ({}));

      if (!res.ok) {
        const msg = payload?.error?.message || `HTTP ${res.status}`;
        lastError = `${model}: ${msg}`;
        if (res.status === 400 && /api key|invalid/i.test(msg)) {
          throw new Error("Invalid Gemini API key. Double-check your key in AI Setup.");
        }
        if (res.status === 401 || res.status === 403) {
          throw new Error(`API key rejected (${msg}).`);
        }
        if (model === cachedWorkingGeminiModel) {
          cachedWorkingGeminiModel = null;
        }
        continue;
      }

      const text = (payload?.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || "")
        .join("")
        .trim();

      if (text) {
        cachedWorkingGeminiModel = model;
        return { text, model };
      }
      lastError = `${model} returned an empty response.`;
    } catch (err) {
      if (/Invalid Gemini API key|API key rejected/i.test(err.message)) {
        throw err;
      }
      lastError = err.message || lastError;
    }
  }

  throw new Error(lastError);
}

function parseGeneratedReading(rawText, fallbackTitle) {
  const cleaned = String(rawText || "")
    .replace(/\r\n/g, "\n")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .trim();

  const lines = cleaned.split("\n");
  let title = fallbackTitle;
  let bodyStartIdx = 0;

  if (lines[0] && /^TITLE\s*:/i.test(lines[0])) {
    title = lines[0].replace(/^TITLE\s*:/i, "").replace(/^#+\s*/, "").trim() || fallbackTitle;
    bodyStartIdx = 1;
  } else if (lines[0] && /^#\s+/.test(lines[0])) {
    title = lines[0].replace(/^#+\s*/, "").trim() || fallbackTitle;
    bodyStartIdx = 1;
  }

  const bodyText = lines.slice(bodyStartIdx).join("\n").trim();
  const paragraphs = bodyText
    .split(/\n\s*\n+/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 0);

  return { title, paragraphs };
}

function countPassageWords(paragraphs, langCode = "en") {
  const joined = paragraphs.join(" ").trim();
  if (!joined) return 0;
  if (langCode === "zh" || langCode === "ja") {
    return joined.replace(/\s+/g, "").length;
  }
  return joined.split(/\s+/).filter(Boolean).length;
}

async function generateReadingPassage() {
  const hasProxy = Boolean(AI_PROXY_URL);
  const apiKey = (state.settings.geminiApiKey || "").trim();
  if (!hasProxy && !apiKey) {
    state.readingError = "Configure AI_PROXY_URL or enter a local Gemini API key in AI Setup first.";
    renderStudyStage();
    geminiApiKeyInput?.focus();
    return;
  }

  const words = getActiveWords(5);
  if (!words.length) return;

  const langCode =
    state.readingLangOverride && state.readingLangOverride !== "auto"
      ? state.readingLangOverride
      : getDominantActiveLanguage(words);

  const preset = getReadingPreset(state.readingStyle, langCode);
  state.readingStyle = preset.id;

  state.isGeneratingReading = true;
  state.readingStatusMsg = `Generating ${preset.badge} passage...`;
  state.readingError = "";
  state.quizError = "";
  state.selectedReadingWordId = null;
  renderStudyStage();

  try {
    const prompt = buildReadingPrompt(words, preset, state.readingTopic.trim(), langCode);
    const initialTokens =
      preset.id === "beginner" ? 1100 : preset.id === "intermediate" ? 1800 : 2500;
    let { text, model } = await callGeminiApi(prompt, { maxOutputTokens: initialTokens });
    let { title, paragraphs } = parseGeneratedReading(text, preset.fallbackTitle);

    if (!paragraphs.length) {
      throw new Error("The AI returned an empty passage. Please try generating again.");
    }

    const currentCount = countPassageWords(paragraphs, langCode);
    const { counts } = analyzeAndHighlightPassage(paragraphs, words);
    const missingWords = words.filter((w) => (counts[w.id] || 0) === 0);

    if (currentCount < preset.minWords || missingWords.length > 0) {
      state.readingStatusMsg =
        currentCount < preset.minWords
          ? `Adding continuation paragraphs (${currentCount}/${preset.minWords} words)...`
          : `Adding ${missingWords.length} remaining word(s)...`;
      renderStudyStage();

      const contPrompt = buildReadingContinuationPrompt(
        paragraphs[paragraphs.length - 1],
        missingWords,
        Math.max(0, preset.minWords + 20 - currentCount),
        langCode,
        preset
      );
      const contTokens = preset.id === "beginner" ? 500 : 900;
      const cont = await callGeminiApi(contPrompt, { maxOutputTokens: contTokens });
      const parsedCont = parseGeneratedReading(cont.text, "");
      if (parsedCont.paragraphs.length) {
        paragraphs = [...paragraphs, ...parsedCont.paragraphs];
        model = cont.model || model;
      }
    }

    state.dailySession.readingPassage = {
      title,
      style: preset.id,
      styleLabel: preset.badge,
      topic: state.readingTopic.trim(),
      language: langCode,
      languageName: getLangName(langCode),
      paragraphs,
      wordCount: countPassageWords(paragraphs, langCode),
      modelUsed: model,
      generatedAt: new Date().toISOString(),
      wordIdsSignature: getDailyWordIdsSignature(),
      questions: [],
      quizAnswers: {}
    };

    saveState();
  } catch (err) {
    console.error("Reading generation failed:", err);
    state.readingError = err.message || "Failed to generate passage.";
  } finally {
    state.isGeneratingReading = false;
    state.readingStatusMsg = "";
    renderStudyStage();
  }
}

async function generatePassageComprehensionQuiz() {
  const passage = state.dailySession.readingPassage;
  if (!passage || !Array.isArray(passage.paragraphs) || !passage.paragraphs.length) return;

  const hasProxy = Boolean(AI_PROXY_URL);
  const apiKey = (state.settings.geminiApiKey || "").trim();
  if (!hasProxy && !apiKey) {
    state.quizError =
      "Configure AI_PROXY_URL or enter a local Gemini API key in AI Setup to generate comprehension questions.";
    renderStudyStage();
    geminiApiKeyInput?.focus();
    return;
  }

  const preset = getReadingPreset(passage.style || state.readingStyle, passage.language || "en");

  state.isGeneratingQuiz = true;
  state.quizError = "";
  renderStudyStage();

  try {
    const prompt = buildPassageComprehensionPrompt(passage, preset);
    const { text } = await callGeminiApi(prompt, {
      maxOutputTokens: 1400,
      jsonMode: true
    });
    const parsed = extractJsonArray(text);
    if (!parsed || !parsed.length) {
      throw new Error("Could not parse comprehension questions. Please try again.");
    }

    const normalizedQuestions = parsed
      .map((item) => {
        const qText = String(item?.question || "").trim();
        const opts = Array.isArray(item?.options)
          ? item.options.map((o) => String(o || "").trim()).filter(Boolean).slice(0, 4)
          : [];
        const rawIdx = Number(item?.correctIndex);
        const correctIndex =
          Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < opts.length ? rawIdx : 0;
        const explanation = String(item?.explanation || "").trim();

        if (!qText || opts.length < 2) return null;
        return {
          question: qText,
          options: opts,
          correctIndex,
          explanation
        };
      })
      .filter(Boolean);

    if (!normalizedQuestions.length) {
      throw new Error("No valid multiple-choice questions returned. Please try again.");
    }

    passage.questions = normalizedQuestions;
    passage.quizAnswers = {};
    saveState();
  } catch (err) {
    console.error("Comprehension quiz generation failed:", err);
    state.quizError = err.message || "Could not generate comprehension questions.";
  } finally {
    state.isGeneratingQuiz = false;
    renderStudyStage();
  }
}

async function fetchLookupWordTranslation(wordObj) {
  if (!wordObj) return;
  const targetLang = state.settings.targetLang || "tr";
  const wordLang = resolveWordLang(wordObj.word, wordObj.fileLang);

  state.lookupTranslatingId = wordObj.id;
  renderStudyStage();

  try {
    const { translation, romanization } = await fetchGoogleTranslate(
      wordObj.word,
      wordObj.pos,
      wordObj.fileLang === "auto" ? "auto" : wordLang,
      targetLang
    );

    const ref = findWordRef(wordObj.fileId, wordObj.id);
    if (ref) {
      if (translation) {
        ref.turkish = translation;
        ref.turkishLang = targetLang;
      }
      if (!ref.ipa && romanization && romanization.toLowerCase() !== ref.word.toLowerCase()) {
        ref.ipa = romanization;
      }
      saveState();
    }
  } catch (err) {
    console.warn("Lookup bar translation failed:", err);
  } finally {
    state.lookupTranslatingId = null;
    renderStudyStage();
  }
}

function findStep5LookupWord(wordId, words) {
  const fromDaily = words.find((w) => w.id === wordId);
  if (fromDaily) return fromDaily;

  for (const f of state.files) {
    if (!Array.isArray(f?.words)) continue;
    const found = f.words.find((w) => w.id === wordId);
    if (found) {
      return {
        ...found,
        srs: ensureSrs(found),
        fileName: f.name,
        fileId: f.id,
        fileLang: f.lang || "en"
      };
    }
  }
  return null;
}

function analyzeAndHighlightPassage(paragraphs, words) {
  const counts = {};
  words.forEach((w) => {
    counts[w.id] = 0;
  });

  const extraHighlightWords = [];
  const seenIds = new Set(words.map((w) => w.id));
  for (const f of state.files) {
    if (!f?.isHighlightsDeck || !Array.isArray(f.words)) continue;
    for (const hw of f.words) {
      if (!hw?.word || seenIds.has(hw.id)) continue;
      seenIds.add(hw.id);
      extraHighlightWords.push({
        ...hw,
        fileId: f.id,
        fileLang: f.lang || "en",
        isUserHighlight: true
      });
    }
  }

  const allMatchableWords = [...words, ...extraHighlightWords].sort(
    (a, b) => b.word.length - a.word.length
  );

  const matchers = allMatchableWords.map((w) => {
    const langCode = resolveWordLang(w.word, w.fileLang);
    return {
      wordObj: w,
      regex: w.isUserHighlight
        ? buildWordFamilyRegex(w.word, langCode, true)
        : buildWordMatchRegex(w.word, langCode, true)
    };
  });

  const highlightedParagraphs = paragraphs.map((para) => {
    const spans = [];

    for (const { wordObj, regex } of matchers) {
      regex.lastIndex = 0;
      let m;
      while ((m = regex.exec(para)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        const overlaps = spans.some((s) => !(end <= s.start || start >= s.end));
        if (!overlaps) {
          spans.push({
            start,
            end,
            text: m[0],
            wordId: wordObj.id,
            isUserHighlight: Boolean(wordObj.isUserHighlight)
          });
          if (!wordObj.isUserHighlight) {
            counts[wordObj.id] = (counts[wordObj.id] || 0) + 1;
          }
        }
        if (m[0].length === 0) regex.lastIndex++;
      }
    }

    spans.sort((a, b) => a.start - b.start);

    let out = "";
    let cursor = 0;
    for (const span of spans) {
      out += escapeHtml(para.slice(cursor, span.start));
      const isSelected = state.selectedReadingWordId === span.wordId;
      const cls = span.isUserHighlight
        ? `reading-highlight teal-user-highlight${isSelected ? " active" : ""}`
        : `reading-highlight${isSelected ? " active" : ""}`;
      out += `<button type="button" class="${cls}" data-reading-word-id="${escapeHtml(
        span.wordId
      )}">${escapeHtml(span.text)}</button>`;
      cursor = span.end;
    }
    out += escapeHtml(para.slice(cursor));
    return out;
  });

  return { highlightedParagraphs, counts };
}

// ---------- Sidebar Rendering ----------
function renderAll() {
  renderStreakUI();
  renderFriendsUI();
  renderNudgeBanner();
  renderFileList();
  renderHighlightsList();
  renderProgressStats();
  renderStudyStage();
}

function buildLanguageOptionsHtml(selectedCode) {
  return Object.entries(LANGUAGES)
    .map(
      ([code, info]) =>
        `<option value="${escapeHtml(code)}" ${code === selectedCode ? "selected" : ""}>${escapeHtml(
          info.name
        )}</option>`
    )
    .join("");
}

function renderFileList() {
  const activeWords = getActiveWords(1);
  selectedCountEl.textContent = `${activeWords.length} today`;

  const uploadedFiles = state.files.filter((f) => !f.isHighlightsDeck);

  if (!uploadedFiles.length) {
    fileListEl.innerHTML = `<p class="muted-text">No files uploaded yet.</p>`;
    return;
  }

  fileListEl.innerHTML = uploadedFiles
    .map(
      (file) => `
      <div class="file-item">
        <div class="file-item-top">
          <label>
            <input type="checkbox" data-file-id="${escapeHtml(file.id)}" ${file.checked ? "checked" : ""} />
            <div class="file-meta">
              <span class="file-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span>
              <span class="file-count">${file.words.length} total words</span>
            </div>
          </label>
          <button class="delete-file-btn" data-delete-id="${escapeHtml(file.id)}" title="Remove file" type="button">✕</button>
        </div>
        <div class="file-lang-row">
          <span class="file-lang-label">Pronunciation / Lang:</span>
          <select class="file-lang-select" data-lang-file-id="${escapeHtml(file.id)}">
            ${buildLanguageOptionsHtml(file.lang || "en")}
          </select>
        </div>
      </div>
    `
    )
    .join("");

  bindFileItemHandlers(fileListEl);
}

function renderHighlightsList() {
  if (!highlightsFileListEl || !highlightsCountBadgeEl) return;

  const highlightDecks = state.files.filter((f) => f.isHighlightsDeck);
  const totalSaved = highlightDecks.reduce(
    (sum, d) => sum + (Array.isArray(d.words) ? d.words.length : 0),
    0
  );
  highlightsCountBadgeEl.textContent = `${totalSaved} word${totalSaved === 1 ? "" : "s"}`;

  if (!highlightDecks.length) {
    highlightsFileListEl.innerHTML = `<p class="muted-text small-note">Hold and drag across any word while studying or reading to highlight and save it by language.</p>`;
    return;
  }

  highlightsFileListEl.innerHTML = highlightDecks
    .map(
      (deck) => `
      <div class="file-item">
        <div class="file-item-top">
          <label>
            <input type="checkbox" data-file-id="${escapeHtml(deck.id)}" ${deck.checked ? "checked" : ""} />
            <div class="file-meta">
              <span class="file-name" title="${escapeHtml(deck.name)}">${escapeHtml(getLangName(deck.lang || "en"))}</span>
              <span class="file-count">${deck.words.length} highlighted word${deck.words.length === 1 ? "" : "s"}</span>
            </div>
          </label>
          <button class="delete-file-btn" data-delete-id="${escapeHtml(deck.id)}" title="Remove highlights file" type="button">✕</button>
        </div>
      </div>
    `
    )
    .join("");

  bindFileItemHandlers(highlightsFileListEl);
}

function bindFileItemHandlers(containerEl) {
  containerEl.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    cb.addEventListener("change", () => {
      const target = state.files.find((f) => f.id === cb.dataset.fileId);
      if (target) target.checked = cb.checked;
      syncDailySession();
      state.currentIndex = 0;
      state.isFlipped = false;
      renderAll();
    });
  });

  containerEl.querySelectorAll(".file-lang-select").forEach((sel) => {
    sel.addEventListener("change", () => {
      const target = state.files.find((f) => f.id === sel.dataset.langFileId);
      if (target) {
        target.lang = sel.value || "en";
        saveState();
        renderStudyStage();
      }
    });
  });

  containerEl.querySelectorAll(".delete-file-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.files = state.files.filter((f) => f.id !== btn.dataset.deleteId);
      syncDailySession();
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
  hideSelectionPopover();
  state.currentStep = step;
  state.currentIndex = 0;
  state.isFlipped = false;
  state.satError = "";
  state.quizError = "";

  stepTabs.forEach((tab) => {
    tab.classList.toggle("active", Number(tab.dataset.step) === step);
  });

  renderStudyStage();
}

function nextCard() {
  const words = getActiveWords();
  if (!words.length) return;
  if (state.currentIndex < words.length - 1) {
    hideSelectionPopover();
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
    hideSelectionPopover();
    state.currentIndex--;
    state.isFlipped = false;
    state.satError = "";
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

  const langLabel = getLangName(resolveWordLang(w.word, w.fileLang));

  return `
    <div class="card-meta-bar">
      <div class="card-meta-left">
        <span class="queue-pill ${badgeClass}">${badgeText}</span>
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
          <p class="muted-text">Open the ☰ menu to upload a word list or load the sample deck, then tick a file to start studying.</p>
        </div>
      `;
    }
    return;
  }

  if (state.currentStep === 5) {
    renderStep5(words);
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

// STEP 1: Introduce the word
function renderStep1(w, total) {
  const wordLang = resolveWordLang(w.word, w.fileLang);
  const targetLangName = getLangName(state.settings.targetLang || "tr");
  const needsEnrich =
    !w.turkish || isPlaceholderExample(w.word, w.example) || (wordLang === "en" && !w.ipa);
  const ipaDisplay = w.ipa || (wordLang === "en" ? "(Click 'Fetch Translation & Details' below)" : "");
  const translationText =
    w.turkish || "Not translated yet — click the button above or 'Enrich Today's Words'";
  const hasRealExample = Boolean(w.example && !isPlaceholderExample(w.word, w.example));
  const example = hasRealExample
    ? highlightTargetWord(w.example, w.word, wordLang)
    : "No example sentence yet — click 'Fetch Translation & Details' or 'Enrich Today's Words'.";

  // Pre-warm Gemini native pronunciation in the background
  prefetchAiPronunciation(w.word, w.fileLang, "word");

  studyStageEl.innerHTML = `
    ${renderCardMetaBar(w)}
    <article class="study-card">
      <div class="word-header">
        <div class="word-title-row">
          <h2 class="word-title">${escapeHtml(w.word)}</h2>
          ${w.pos ? `<span class="pos-pill">(${escapeHtml(w.pos)})</span>` : ""}
          <button id="speakBtn" class="speak-btn" title="Pronounce in ${escapeHtml(getLangName(wordLang))} with Gemini AI" type="button">🔊</button>
        </div>
        ${ipaDisplay ? `<div class="word-ipa">${escapeHtml(ipaDisplay)}</div>` : ""}
        ${
          needsEnrich
            ? `<button id="enrichSingleBtn" class="btn btn-secondary" style="margin-top:12px;" type="button">Fetch Translation &amp; Details</button>`
            : ""
        }
      </div>

      <div class="card-section">
        <div class="section-label">Meaning (From File)</div>
        <p class="definition-text">${escapeHtml(w.definition)}</p>
      </div>

      <div class="card-section">
        <div class="section-label">${escapeHtml(targetLangName)} Translation</div>
        <div class="turkish-text">${escapeHtml(translationText)}</div>
      </div>

      <div class="card-section">
        <div class="word-title-row" style="gap:8px;margin-bottom:6px;">
          <div class="section-label" style="margin:0;">Example Sentence</div>
          ${
            hasRealExample
              ? `<button id="speakExampleBtn" class="speak-btn" style="width:28px;height:28px;font-size:0.9rem;" title="Pronounce example sentence with Gemini AI" type="button">🔊</button>`
              : ""
          }
        </div>
        <p class="example-text">${example}</p>
      </div>
    </article>

    ${renderNavBar(total, "Proceed to Step 2: Flashcards →")}
  `;

  const speakBtnEl = document.getElementById("speakBtn");
  speakBtnEl?.addEventListener("click", () => speakWord(w.word, w.fileLang, speakBtnEl));
  const speakExBtn = document.getElementById("speakExampleBtn");
  speakExBtn?.addEventListener("click", () => {
    speakSentence(w.example, w.fileLang, speakExBtn);
  });
  document.getElementById("enrichSingleBtn")?.addEventListener("click", () => {
    const ref = findWordRef(w.fileId, w.id);
    if (ref && !state.isEnriching) {
      enrichSelectedWords({ singleTarget: { ref, fileLang: w.fileLang } });
    }
  });
  bindNavButtons();
}

// STEP 2: Flashcards + Dedicated "Flip!" Button + Pronunciation on Both Sides
function renderStep2(w, total) {
  const wordLang = resolveWordLang(w.word, w.fileLang);
  const targetLangName = getLangName(state.settings.targetLang || "tr");
  const translationText = w.turkish || "Not translated yet — click 'Enrich Today's Words'";
  const example =
    w.example && !isPlaceholderExample(w.word, w.example)
      ? highlightTargetWord(w.example, w.word, wordLang)
      : "No example sentence yet.";

  const today = getLocalDateStr(0);
  const hadMistakeToday = w.srs.mistakeOnDate === today;
  const currentDiff = w.srs.difficulty;

  prefetchAiPronunciation(w.word, w.fileLang, "word");

  studyStageEl.innerHTML = `
    ${renderCardMetaBar(w)}
    <div class="flashcard-scene" id="flashcardScene">
      <div class="flashcard ${state.isFlipped ? "is-flipped" : ""}">
        <div class="flashcard-face flashcard-front">
          <div class="section-label">Word</div>
          <div class="word-title-row" style="justify-content:center;">
            <h2 class="word-title">${escapeHtml(w.word)}</h2>
            ${w.pos ? `<span class="pos-pill">(${escapeHtml(w.pos)})</span>` : ""}
            <button id="flashcardSpeakBtn" class="speak-btn" title="Pronounce in ${escapeHtml(getLangName(wordLang))} with Gemini AI" type="button">🔊</button>
          </div>
          ${w.ipa ? `<div class="word-ipa">${escapeHtml(w.ipa)}</div>` : ""}
          <p class="flip-hint">Use the "Flip!" button below or press Space to flip</p>
        </div>

        <div class="flashcard-face flashcard-back">
          <div class="flashcard-back-header">
            <div class="word-title-row">
              <span class="flashcard-back-word">${escapeHtml(w.word)}</span>
              ${w.pos ? `<span class="pos-pill">(${escapeHtml(w.pos)})</span>` : ""}
            </div>
            <button id="flashcardBackSpeakBtn" class="speak-btn" title="Pronounce in ${escapeHtml(getLangName(wordLang))} with Gemini AI" type="button">🔊</button>
          </div>
          <div class="card-section">
            <div class="section-label">Meaning</div>
            <p class="definition-text">${escapeHtml(w.definition)}</p>
          </div>
          <div class="card-section">
            <div class="section-label">${escapeHtml(targetLangName)} Translation</div>
            <div class="turkish-text">${escapeHtml(translationText)}</div>
          </div>
          <div class="card-section">
            <div class="section-label">Example Sentence</div>
            <p class="example-text">${example}</p>
          </div>
        </div>
      </div>
    </div>

    <div class="flashcard-actions">
      <button id="flipCardBtn" class="btn btn-primary flip-btn" type="button">
        Flip!
      </button>
    </div>

    <div class="difficulty-panel">
      <div class="difficulty-header">
        <span class="section-label" style="margin:0;">Rate Difficulty (Applies if answered right in Steps 3 &amp; 4)</span>
        <span class="schedule-pill">${currentDiff ? `Selected: ${currentDiff.toUpperCase()}` : "Pick a level"}</span>
      </div>

      <div class="difficulty-buttons">
        <button class="diff-btn easy ${currentDiff === "easy" ? "selected" : ""}" data-diff="easy" type="button">
          <span>Easy</span>
          <small>Spaced ~5–7+ days</small>
        </button>
        <button class="diff-btn medium ${currentDiff === "medium" ? "selected" : ""}" data-diff="medium" type="button">
          <span>Medium</span>
          <small>Spaced ~2–4 days</small>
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

  const frontSpeakBtn = document.getElementById("flashcardSpeakBtn");
  frontSpeakBtn?.addEventListener("click", () => {
    speakWord(w.word, w.fileLang, frontSpeakBtn);
  });

  const backSpeakBtn = document.getElementById("flashcardBackSpeakBtn");
  backSpeakBtn?.addEventListener("click", () => {
    speakWord(w.word, w.fileLang, backSpeakBtn);
  });

  document.getElementById("flipCardBtn")?.addEventListener("click", () => {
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

// STEP 3: Manual Writing (Unicode-Safe)
function renderStep3(w, total) {
  const wordLang = resolveWordLang(w.word, w.fileLang);
  const langName = getLangName(wordLang);
  const targetLangName = getLangName(state.settings.targetLang || "tr");

  const ws = state.writeResults[w.id] || {
    answered: false,
    correct: false,
    userInput: "",
    showHint: false
  };

  const maskedHint = w.word
    .split(" ")
    .map((part) => {
      const chars = Array.from(part);
      return chars[0] + (chars.length > 1 ? " " + "_ ".repeat(chars.length - 1).trim() : "");
    })
    .join("   ");

  studyStageEl.innerHTML = `
    ${renderCardMetaBar(w)}
    <article class="study-card">
      <div class="section-label">
        Type the ${escapeHtml(langName)} word matching this meaning ${w.pos ? `(${escapeHtml(w.pos)})` : ""}
      </div>
      <p class="definition-text">${escapeHtml(w.definition)}</p>

      <form id="writeForm" class="write-form">
        <input
          type="text"
          id="writeInput"
          class="write-input"
          placeholder="Type the ${escapeHtml(langName)} word here..."
          value="${escapeHtml(ws.userInput)}"
          autocomplete="off"
          ${ws.answered ? "disabled" : ""}
        />
        <button class="btn btn-primary" type="submit" ${ws.answered ? "disabled" : ""}>Check</button>
      </form>

      ${
        !ws.answered
          ? `<div class="hint-box">
              <button id="hintBtn" class="btn btn-ghost btn-sm" type="button">Show Hint</button>
              ${
                ws.showHint
                  ? `<span>Starts with: <strong>${escapeHtml(maskedHint)}</strong>${
                      w.turkish ? ` • ${escapeHtml(targetLangName)}: <strong>${escapeHtml(w.turkish)}</strong>` : ""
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

    ${renderNavBar(total, "Proceed to Step 4: Questions →")}
  `;

  const inputEl = document.getElementById("writeInput");
  if (!ws.answered) inputEl.focus();

  document.getElementById("writeForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (ws.answered) return;

    const val = inputEl.value.trim();
    const cleanedVal = splitWordAndPos(val).word.normalize("NFC").toLowerCase();
    const expectedVal = w.word.normalize("NFC").toLowerCase();
    const isCorrect = cleanedVal === expectedVal;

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

    checkAndUpdateDailyStreak();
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

// STEP 4: Questions
function renderStep4(w, todayWords, allCheckedWords) {
  const wordLang = resolveWordLang(w.word, w.fileLang);
  const isEnglish = wordLang === "en";
  const effectiveMode = isEnglish ? state.questionMode : "default";
  const level = state.defaultQuestionLevel || "easy";
  const targetLang = state.settings.targetLang || "tr";
  const targetLangName = getLangName(targetLang);

  let customDistractors = w.satDistractors || [];
  let passageRaw = "";
  let hasGeneratedCurrent = false;

  if (effectiveMode === "sat") {
    if (w.satPassage && !/—defined as /i.test(w.satPassage)) {
      passageRaw = w.satPassage;
      hasGeneratedCurrent = Boolean(w.satAiGenerated);
    }
  } else {
    const defQ = w.defaultQuestions?.[level];
    if (defQ?.passage) {
      passageRaw = defQ.passage;
      if (Array.isArray(defQ.distractors) && defQ.distractors.length) {
        customDistractors = defQ.distractors;
      }
      hasGeneratedCurrent = true;
    }
  }

  let isPlaceholderPassage = false;
  const levelCap = level.charAt(0).toUpperCase() + level.slice(1);
  if (!passageRaw) {
    const wordRegex = buildWordMatchRegex(w.word, wordLang);
    if (w.example && !isPlaceholderExample(w.word, w.example) && wordRegex.test(w.example)) {
      passageRaw = w.example.replace(wordRegex, "______");
    } else {
      isPlaceholderPassage = true;
      passageRaw =
        effectiveMode === "sat"
          ? "Click 'Generate SAT Question' above to create an authentic SAT context passage for this word: ______."
          : `Click 'Generate ${levelCap} Question' above to create a ${level} multiple-choice sentence in ${getLangName(wordLang)}: ______.`;
    }
  }

  if (!state.satResults[w.id]) {
    const wordWithDistractors = { ...w, satDistractors: customDistractors };
    state.satResults[w.id] = {
      answered: false,
      selected: null,
      correct: false,
      options: buildSatOptions(
        wordWithDistractors,
        allCheckedWords.length >= 4 ? allCheckedWords : todayWords,
        todayWords
      )
    };
  }

  const ss = state.satResults[w.id];
  const hasAiRoute = Boolean(AI_PROXY_URL || (state.settings.geminiApiKey || "").trim());
  const normalizedTargetLabel = normalizeChoiceCasing(w.word);

  const displayBlank = ss.answered
    ? escapeHtml(normalizedTargetLabel)
    : "&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;";
  const formattedPassage = escapeHtml(passageRaw).replace(
    /_{3,}/g,
    `<span class="sat-blank">${displayBlank}</span>`
  );
  const spokenQuestionText = passageRaw.replace(
    /_{3,}/g,
    ss.answered ? normalizedTargetLabel : "blank"
  );

  const transKey = `${w.id}::${effectiveMode}::${level}::${targetLang}`;
  const transState = state.questionTranslations[transKey] || {
    loading: false,
    text: "",
    error: "",
    visible: false
  };

  const letters = ["a)", "b)", "c)", "d)"];

  studyStageEl.innerHTML = `
    ${renderCardMetaBar(w)}
    <article class="study-card">
      <div class="question-toolbar">
        <div class="question-toolbar-top">
          <div class="mode-toggle-group" role="group" aria-label="Question mode">
            <button
              id="modeSatBtn"
              class="mode-btn ${effectiveMode === "sat" ? "active" : ""}"
              type="button"
              ${!isEnglish ? "disabled title='SAT Style is only available for English word lists'" : ""}
            >
              SAT Style
            </button>
            <button
              id="modeDefaultBtn"
              class="mode-btn ${effectiveMode === "default" ? "active" : ""}"
              type="button"
            >
              Default
            </button>
          </div>

          <button id="generateSatBtn" class="btn btn-secondary btn-sm" type="button" ${
            state.isGeneratingSat ? "disabled" : ""
          }>
            ${
              state.isGeneratingSat
                ? "Generating Question..."
                : effectiveMode === "sat"
                ? hasGeneratedCurrent
                  ? "Regenerate SAT Question"
                  : "Generate SAT Question"
                : hasGeneratedCurrent
                ? `Regenerate ${levelCap} Question`
                : `Generate ${levelCap} Question`
            }
          </button>
        </div>

        ${
          effectiveMode === "default"
            ? `<div class="level-row">
                <div class="level-toggle-group" role="group" aria-label="Sentence difficulty">
                  <span class="level-label">Level:</span>
                  <button class="level-btn ${level === "easy" ? "active" : ""}" data-qlevel="easy" type="button">Easy</button>
                  <button class="level-btn ${level === "medium" ? "active" : ""}" data-qlevel="medium" type="button">Medium</button>
                  <button class="level-btn ${level === "hard" ? "active" : ""}" data-qlevel="hard" type="button">Hard (B2–C1)</button>
                </div>
                ${
                  !isEnglish
                    ? `<span class="small-note muted-text" style="margin:0;">SAT Style is English-only</span>`
                    : ""
                }
              </div>`
            : ""
        }
      </div>

      ${
        !hasAiRoute && !hasGeneratedCurrent
          ? `<div class="reading-notice" style="margin-bottom:14px;">
              <span>Configure <strong>AI_PROXY_URL</strong> or add a local Gemini API key in the <strong>☰ AI Setup</strong> menu to generate questions.</span>
              <button id="focusSatKeyBtn" class="btn btn-secondary btn-sm" type="button">Open AI Setup</button>
            </div>`
          : ""
      }

      ${
        state.satError
          ? `<div class="write-feedback feedback-wrong" style="margin-top:0;margin-bottom:14px;">${escapeHtml(
              state.satError
            )}</div>`
          : ""
      }

      <p class="sat-passage">${formattedPassage}</p>

      ${
        !isPlaceholderPassage
          ? `<div class="question-translate-row">
              <button id="translateQuestionBtn" class="btn btn-ghost btn-sm" type="button" ${
                transState.loading ? "disabled" : ""
              }>
                ${
                  transState.loading
                    ? "Translating..."
                    : transState.visible
                    ? "Hide Translation"
                    : `Translate to ${escapeHtml(targetLangName)}`
                }
              </button>
              <button
                id="speakQuestionBtn"
                class="speak-btn"
                style="width:30px;height:30px;font-size:0.92rem;"
                title="Pronounce question sentence with Gemini AI"
                type="button"
              >🔊</button>
            </div>`
          : ""
      }

      ${
        transState.visible && (transState.text || transState.error)
          ? `<div class="question-translation-box">
              ${
                transState.error
                  ? `<span style="color:var(--danger);">${escapeHtml(transState.error)}</span>`
                  : `<strong>${escapeHtml(targetLangName)}:</strong> ${escapeHtml(transState.text)}`
              }
            </div>`
          : ""
      }

      <p class="sat-prompt">Which choice completes the text with the most logical and precise word?</p>

      <div class="sat-options">
        ${ss.options
          .map((opt, idx) => {
            let cls = "sat-option-btn";
            if (ss.answered) {
              if (opt.normalize("NFC").toLowerCase() === w.word.normalize("NFC").toLowerCase())
                cls += " correct";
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

    ${renderNavBar(todayWords.length, "Proceed to Step 5: Reading →")}
  `;

  document.getElementById("modeSatBtn")?.addEventListener("click", () => {
    if (!isEnglish || state.questionMode === "sat") return;
    state.questionMode = "sat";
    state.satError = "";
    if (state.satResults[w.id] && !state.satResults[w.id].answered) {
      delete state.satResults[w.id];
    }
    renderStudyStage();
  });

  document.getElementById("modeDefaultBtn")?.addEventListener("click", () => {
    if (state.questionMode === "default") return;
    state.questionMode = "default";
    state.satError = "";
    if (state.satResults[w.id] && !state.satResults[w.id].answered) {
      delete state.satResults[w.id];
    }
    renderStudyStage();
  });

  studyStageEl.querySelectorAll(".level-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextLevel = btn.dataset.qlevel;
      if (!nextLevel || state.defaultQuestionLevel === nextLevel) return;
      state.defaultQuestionLevel = nextLevel;
      state.satError = "";
      if (state.satResults[w.id] && !state.satResults[w.id].answered) {
        delete state.satResults[w.id];
      }
      renderStudyStage();
    });
  });

  document.getElementById("generateSatBtn")?.addEventListener("click", () => {
    generateSingleStep4Question(w, effectiveMode, level);
  });

  document.getElementById("translateQuestionBtn")?.addEventListener("click", async () => {
    const existing = state.questionTranslations[transKey];
    if (existing && existing.text) {
      existing.visible = !existing.visible;
      renderStudyStage();
      return;
    }

    state.questionTranslations[transKey] = {
      loading: true,
      text: "",
      error: "",
      visible: true
    };
    renderStudyStage();

    try {
      const textToTranslate = passageRaw.replace(/_{3,}/g, "____");
      const translated = await translateSentence(textToTranslate, wordLang, targetLang);
      state.questionTranslations[transKey] = {
        loading: false,
        text: translated || "Could not translate this sentence.",
        error: "",
        visible: true
      };
    } catch (err) {
      state.questionTranslations[transKey] = {
        loading: false,
        text: "",
        error: err.message || "Translation failed.",
        visible: true
      };
    }
    renderStudyStage();
  });

  const speakQBtn = document.getElementById("speakQuestionBtn");
  speakQBtn?.addEventListener("click", () => {
    speakSentence(spokenQuestionText, w.fileLang, speakQBtn);
  });

  document.getElementById("focusSatKeyBtn")?.addEventListener("click", () => {
    setNavDrawerOpen(true);
    setTimeout(() => {
      geminiApiKeyInput?.scrollIntoView({ behavior: "smooth", block: "center" });
      geminiApiKeyInput?.focus();
    }, 180);
  });

  studyStageEl.querySelectorAll(".sat-option-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (ss.answered) return;
      const choice = btn.dataset.option;
      const isCorrect =
        choice.normalize("NFC").toLowerCase() === w.word.normalize("NFC").toLowerCase();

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

      checkAndUpdateDailyStreak();
      renderProgressStats();
      renderStudyStage();
    });
  });

  bindNavButtons();
}

function renderPassageQuizCard(passage) {
  const questions = Array.isArray(passage.questions) ? passage.questions : [];
  const quizAnswers =
    passage.quizAnswers && typeof passage.quizAnswers === "object" ? passage.quizAnswers : {};
  const preset = getReadingPreset(passage.style || state.readingStyle, passage.language || "en");

  const answeredCount = questions.filter((_, idx) => Number.isInteger(quizAnswers[idx])).length;
  const correctCount = questions.filter(
    (q, idx) => Number.isInteger(quizAnswers[idx]) && quizAnswers[idx] === q.correctIndex
  ).length;

  const letters = ["a)", "b)", "c)", "d)"];

  const questionsHtml = questions
    .map((q, qIdx) => {
      const chosenIdx = quizAnswers[qIdx];
      const hasAnswered = Number.isInteger(chosenIdx);
      const isRight = hasAnswered && chosenIdx === q.correctIndex;

      return `
        <div class="card-section" style="padding-top:14px;border-top:${
          qIdx === 0 ? "none" : "1px solid var(--border)"
        };">
          <p class="sat-prompt" style="margin-bottom:10px;color:var(--text);">
            ${qIdx + 1}. ${escapeHtml(q.question)}
          </p>
          <div class="sat-options">
            ${q.options
              .map((opt, oIdx) => {
                let cls = "sat-option-btn";
                if (hasAnswered) {
                  if (oIdx === q.correctIndex) cls += " correct";
                  else if (oIdx === chosenIdx) cls += " wrong";
                }
                return `
                  <button
                    class="${cls}"
                    data-quiz-q="${qIdx}"
                    data-quiz-opt="${oIdx}"
                    ${hasAnswered ? "disabled" : ""}
                    type="button"
                  >
                    <span class="sat-option-letter">${letters[oIdx] || `${oIdx + 1})`}</span>
                    <span>${escapeHtml(opt)}</span>
                  </button>
                `;
              })
              .join("")}
          </div>
          ${
            hasAnswered
              ? `<div class="write-feedback ${isRight ? "feedback-correct" : "feedback-wrong"}" style="margin-top:10px;">
                  ${
                    isRight
                      ? "Correct!"
                      : `Incorrect — right answer: ${escapeHtml(q.options[q.correctIndex] || "")}.`
                  }
                  ${
                    q.explanation
                      ? ` <span style="display:block;margin-top:4px;font-size:0.86rem;">${escapeHtml(
                          q.explanation
                        )}</span>`
                      : ""
                  }
                </div>`
              : ""
          }
        </div>
      `;
    })
    .join("");

  return `
    <article id="passageQuizCard" class="study-card">
      <div class="sat-header-row" style="margin-bottom:10px;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <h3 style="margin:0;font-size:1.15rem;">Passage Comprehension</h3>
          <span class="sat-tag">${escapeHtml(preset.badge)}</span>
          ${
            questions.length
              ? `<span class="schedule-pill">Score: ${correctCount} / ${questions.length} (${answeredCount} answered)</span>`
              : ""
          }
        </div>
        <button id="generateQuizBtn" class="btn btn-secondary btn-sm" type="button" ${
          state.isGeneratingQuiz ? "disabled" : ""
        }>
          ${
            state.isGeneratingQuiz
              ? "Generating Questions..."
              : questions.length
              ? "Regenerate Questions"
              : "Generate Questions"
          }
        </button>
      </div>

      ${
        state.quizError
          ? `<div class="write-feedback feedback-wrong" style="margin-top:0;margin-bottom:12px;">${escapeHtml(
              state.quizError
            )}</div>`
          : ""
      }

      ${
        questions.length
          ? questionsHtml
          : `<p class="muted-text" style="margin:0;">
              Click <strong>Generate Questions</strong> to create ${escapeHtml(
                preset.badge.toLowerCase()
              )} multiple-choice questions about this passage.
            </p>`
      }
    </article>
  `;
}

// STEP 5: Level-Scaled AI Reading Passage
function renderStep5(words) {
  const passage = state.dailySession.readingPassage;
  const hasAiRoute = Boolean(AI_PROXY_URL || (state.settings.geminiApiKey || "").trim());
  const currentSig = getDailyWordIdsSignature();
  const isStale = Boolean(
    passage && passage.wordIdsSignature && passage.wordIdsSignature !== currentSig
  );
  const dominantLang = getDominantActiveLanguage(words);
  const effectiveLang =
    state.readingLangOverride && state.readingLangOverride !== "auto"
      ? state.readingLangOverride
      : dominantLang;
  const isEnglishPassage = effectiveLang === "en";

  const activePreset = getReadingPreset(state.readingStyle, effectiveLang);
  if (state.readingStyle !== activePreset.id) {
    state.readingStyle = activePreset.id;
  }

  const presetOptionsHtml = ["beginner", "intermediate", "advanced", "scientific"]
    .concat(isEnglishPassage ? ["sat"] : [])
    .map((key) => {
      const p = READING_PRESETS[key];
      return `<option value="${escapeHtml(p.id)}" ${
        activePreset.id === p.id ? "selected" : ""
      }>${escapeHtml(p.label)}</option>`;
    })
    .join("");

  let analysis = null;
  let coveredCount = 0;

  if (passage && Array.isArray(passage.paragraphs) && passage.paragraphs.length) {
    analysis = analyzeAndHighlightPassage(passage.paragraphs, words);
    coveredCount = words.filter((w) => (analysis.counts[w.id] || 0) > 0).length;
    const pct = Math.round((coveredCount / words.length) * 100);
    progressBarFill.style.width = `${pct}%`;
    progressText.textContent = `${coveredCount} / ${words.length} words in passage`;
  } else {
    progressBarFill.style.width = "0%";
    progressText.textContent = `0 / ${words.length} words in passage`;
  }

  const selectedWord = state.selectedReadingWordId
    ? findStep5LookupWord(state.selectedReadingWordId, words)
    : null;
  const targetLang = state.settings.targetLang || "tr";
  const targetLangName = getLangName(targetLang);
  const isTranslatingLookup = Boolean(selectedWord && state.lookupTranslatingId === selectedWord.id);
  const hasCurrentLangTranslation = Boolean(
    selectedWord?.turkish && (!selectedWord.turkishLang || selectedWord.turkishLang === targetLang)
  );

  const selectedWordLang = selectedWord
    ? resolveWordLang(selectedWord.word, passage?.language || selectedWord.fileLang)
    : "en";
  const isSelectedInHighlights = selectedWord
    ? Boolean(findWordInHighlightsDeck(selectedWord.word, selectedWordLang).wordObj)
    : false;

  if (selectedWord) {
    prefetchAiPronunciation(selectedWord.word, passage?.language || selectedWord.fileLang, "word");
  }

  const lookupBarHtml = selectedWord
    ? `
      <div id="readingLookupBar" class="reading-lookup-bar">
        <div class="lookup-top">
          <div class="lookup-word-group">
            <span class="lookup-word">${escapeHtml(selectedWord.word)}</span>
            ${selectedWord.pos ? `<span class="pos-pill">(${escapeHtml(selectedWord.pos)})</span>` : ""}
            ${
              selectedWord.ipa
                ? `<span class="muted-text" style="font-size:0.86rem;">${escapeHtml(
                    selectedWord.ipa
                  )}</span>`
                : ""
            }
            <button id="lookupSpeakBtn" class="speak-btn" style="width:32px;height:32px;font-size:0.95rem;" title="Pronounce word with Gemini AI" type="button">🔊</button>
            <button id="lookupTranslateBtn" class="btn btn-secondary btn-sm" type="button" ${
              isTranslatingLookup ? "disabled" : ""
            }>
              ${isTranslatingLookup ? "Translating..." : `Translate (${escapeHtml(targetLangName)})`}
            </button>
            <button
              id="lookupSaveHighlightBtn"
              class="btn ${isSelectedInHighlights ? "btn-ghost" : "btn-primary"} btn-sm"
              type="button"
            >
              ${
                isSelectedInHighlights
                  ? `Saved in Highlights (${escapeHtml(getLangName(selectedWordLang))}) ✓`
                  : `Save to Highlights (${escapeHtml(getLangName(selectedWordLang))})`
              }
            </button>
          </div>
          <button id="closeLookupBtn" class="btn btn-ghost btn-sm" type="button">✕</button>
        </div>
        <p class="lookup-meaning">${escapeHtml(selectedWord.definition)}</p>
        <p class="lookup-translation">
          ${
            isTranslatingLookup
              ? `Translating into ${escapeHtml(targetLangName)}...`
              : hasCurrentLangTranslation
              ? `${escapeHtml(targetLangName)}: ${escapeHtml(selectedWord.turkish)}`
              : `No ${escapeHtml(targetLangName)} translation yet — click Translate above.`
          }
        </p>
      </div>
    `
    : "";

  const passageBadgeText =
    passage?.styleLabel ||
    getReadingPreset(passage?.style || "scientific", passage?.language || "en").badge;

  studyStageEl.innerHTML = `
    <div class="reading-controls-card">
      <div class="reading-controls-grid">
        <div class="control-group">
          <label for="readingStyleSelect">Level &amp; Style</label>
          <select id="readingStyleSelect" class="select-input">
            ${presetOptionsHtml}
          </select>
        </div>

        <div class="control-group">
          <label for="readingTopicInput">Topic (Optional)</label>
          <input
            type="text"
            id="readingTopicInput"
            class="text-input"
            placeholder="e.g. daily routines, travel, science..."
            value="${escapeHtml(state.readingTopic)}"
          />
        </div>

        <div class="control-group">
          <label for="readingLangSelect">Passage Language</label>
          <select id="readingLangSelect" class="select-input">
            <option value="auto" ${state.readingLangOverride === "auto" ? "selected" : ""}>Auto (${escapeHtml(getLangName(dominantLang))})</option>
            ${Object.entries(LANGUAGES)
              .filter(([code]) => code !== "auto")
              .map(
                ([code, info]) =>
                  `<option value="${escapeHtml(code)}" ${
                    state.readingLangOverride === code ? "selected" : ""
                  }>${escapeHtml(info.name)}</option>`
              )
              .join("")}
          </select>
        </div>
      </div>

      <div class="reading-actions-row">
        <span class="small-note muted-text" style="margin:0;">
          Target: <strong>${escapeHtml(activePreset.targetRange)}</strong> weaving in all <strong>${words.length}</strong> of today's words in context.
          ${!isEnglishPassage ? " (SAT passage is English-only)" : ""}
        </span>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${
            passage
              ? `<button id="toggleHighlightsBtn" class="btn btn-ghost btn-sm" type="button">
                  ${state.hideReadingHighlights ? "Show Highlights" : "Hide Highlights"}
                </button>`
              : ""
          }
          <button id="generateReadingBtn" class="btn btn-primary" type="button" ${
            state.isGeneratingReading ? "disabled" : ""
          }>
            ${
              state.isGeneratingReading
                ? escapeHtml(state.readingStatusMsg || "Generating Passage...")
                : passage
                ? "Regenerate Passage"
                : "Generate Passage with AI"
            }
          </button>
        </div>
      </div>

      ${
        !hasAiRoute
          ? `<div class="reading-notice">
              <span>Configure <strong>AI_PROXY_URL</strong> or enter a local Gemini API key in the <strong>☰ AI Setup</strong> menu to generate passages.</span>
              <button id="focusApiKeyBtn" class="btn btn-secondary btn-sm" type="button">Open AI Setup</button>
            </div>`
          : ""
      }

      ${
        isStale
          ? `<div class="reading-notice">
              <span>Today's word queue changed after this passage was generated.</span>
              <button id="regenStaleBtn" class="btn btn-secondary btn-sm" type="button">Update Passage</button>
            </div>`
          : ""
      }

      ${
        state.readingError
          ? `<div class="write-feedback feedback-wrong" style="margin-top:0;">${escapeHtml(
              state.readingError
            )}</div>`
          : ""
      }
    </div>

    ${lookupBarHtml}

    ${
      passage && analysis
        ? `
          <article class="reading-article-card">
            <div class="reading-article-header">
              <div class="reading-badges">
                <span class="queue-pill new">${escapeHtml(passageBadgeText)}</span>
                <span class="lang-pill">${escapeHtml(passage.languageName || "English")}</span>
                <span class="schedule-pill">${passage.wordCount} words</span>
                ${
                  passage.modelUsed
                    ? `<span class="schedule-pill">${escapeHtml(passage.modelUsed)}</span>`
                    : ""
                }
              </div>
              <h2 class="reading-title">${escapeHtml(passage.title)}</h2>
            </div>

            <div class="reading-body ${state.hideReadingHighlights ? "highlights-hidden" : ""}">
              ${analysis.highlightedParagraphs.map((p) => `<p>${p}</p>`).join("")}
            </div>
          </article>

          ${renderPassageQuizCard(passage)}

          <div class="usage-tracker-card">
            <div class="usage-tracker-header">
              <span class="section-label" style="margin:0;">Daily Word Tracker (Click any word for definition, translation &amp; Highlights)</span>
              <span class="schedule-pill">${coveredCount} / ${words.length} covered</span>
            </div>
            <div class="usage-chips">
              ${words
                .map((w) => {
                  const count = analysis.counts[w.id] || 0;
                  const cls = count >= 2 ? "ok" : count === 1 ? "low" : "missing";
                  return `
                    <button type="button" class="usage-chip ${cls}" data-chip-word-id="${escapeHtml(
                    w.id
                  )}">
                      <span>${escapeHtml(w.word)}</span>
                      <span class="usage-count">×${count}</span>
                    </button>
                  `;
                })
                .join("")}
            </div>
          </div>
        `
        : `
          <div class="study-card empty-state">
            <h3>Contextual Reading Practice</h3>
            <p class="muted-text">
              Generate a level-matched passage (${escapeHtml(
                activePreset.targetRange
              )}) weaving all <strong>${words.length}</strong> of today's daily words into natural context. Highlight any word while reading to save it to your language Highlights deck and tick it to study.
            </p>
          </div>
        `
    }

    <div class="nav-controls">
      <button id="backToStep4Btn" class="btn btn-ghost" type="button">← Back to Step 4</button>
      <div class="nav-right">
        <button id="restartStep1Btn" class="btn btn-primary" type="button">Restart from Step 1</button>
      </div>
    </div>
  `;

  document.getElementById("readingStyleSelect")?.addEventListener("change", (e) => {
    state.readingStyle = e.target.value;
    renderStudyStage();
  });

  document.getElementById("readingTopicInput")?.addEventListener("input", (e) => {
    state.readingTopic = e.target.value;
  });

  document.getElementById("readingLangSelect")?.addEventListener("change", (e) => {
    state.readingLangOverride = e.target.value;
    const nextLang =
      state.readingLangOverride && state.readingLangOverride !== "auto"
        ? state.readingLangOverride
        : dominantLang;
    if (nextLang !== "en" && state.readingStyle === "sat") {
      state.readingStyle = "scientific";
    }
    renderStudyStage();
  });

  document.getElementById("generateReadingBtn")?.addEventListener("click", generateReadingPassage);
  document.getElementById("regenStaleBtn")?.addEventListener("click", generateReadingPassage);

  document.getElementById("toggleHighlightsBtn")?.addEventListener("click", () => {
    state.hideReadingHighlights = !state.hideReadingHighlights;
    renderStudyStage();
  });

  document.getElementById("focusApiKeyBtn")?.addEventListener("click", () => {
    setNavDrawerOpen(true);
    setTimeout(() => {
      geminiApiKeyInput?.scrollIntoView({ behavior: "smooth", block: "center" });
      geminiApiKeyInput?.focus();
    }, 180);
  });

  const lookupSpeakBtnEl = document.getElementById("lookupSpeakBtn");
  lookupSpeakBtnEl?.addEventListener("click", () => {
    if (selectedWord) {
      speakWord(selectedWord.word, passage?.language || selectedWord.fileLang, lookupSpeakBtnEl);
    }
  });

  document.getElementById("lookupTranslateBtn")?.addEventListener("click", () => {
    if (selectedWord) fetchLookupWordTranslation(selectedWord);
  });

  document.getElementById("lookupSaveHighlightBtn")?.addEventListener("click", () => {
    if (!selectedWord) return;
    if (isSelectedInHighlights) {
      removeCrossPageHighlight(selectedWord.word);
      setUploadStatus(
        `Removed "${selectedWord.word}" from Highlights (${getLangName(selectedWordLang)}).`
      );
    } else {
      const saved = saveWordToLanguageHighlightsDeck(selectedWord.word, selectedWordLang, {
        checkDeck: true
      });
      if (saved) {
        state.selectedReadingWordId = saved.wordObj.id;
        renderStudyStage();
        setUploadStatus(
          `Saved "${selectedWord.word}" to Highlights (${getLangName(selectedWordLang)}) — checked for study.`
        );
      }
    }
  });

  document.getElementById("closeLookupBtn")?.addEventListener("click", () => {
    state.selectedReadingWordId = null;
    renderStudyStage();
  });

  const handleStep5WordSelection = (wordId) => {
    state.selectedReadingWordId = wordId;
    renderStudyStage();
    const target = findStep5LookupWord(wordId, words);
    const activeTargetLang = state.settings.targetLang || "tr";
    const needsTrans =
      target &&
      (!target.turkish || (target.turkishLang && target.turkishLang !== activeTargetLang));
    if (needsTrans && state.lookupTranslatingId !== target.id) {
      fetchLookupWordTranslation(target);
    }
  };

  studyStageEl.querySelectorAll(".reading-highlight").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 1) return;
      handleStep5WordSelection(btn.dataset.readingWordId);
    });
  });

  studyStageEl.querySelectorAll(".usage-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const targetId = chip.dataset.chipWordId;
      handleStep5WordSelection(targetId);
      const firstHit = Array.from(studyStageEl.querySelectorAll(".reading-highlight")).find(
        (el) => el.dataset.readingWordId === targetId
      );
      if (firstHit) {
        firstHit.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
  });

  document
    .getElementById("generateQuizBtn")
    ?.addEventListener("click", generatePassageComprehensionQuiz);

  studyStageEl.querySelectorAll("[data-quiz-q]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!passage) return;
      const qIdx = Number(btn.dataset.quizQ);
      const optIdx = Number(btn.dataset.quizOpt);
      if (!Number.isInteger(qIdx) || !Number.isInteger(optIdx)) return;

      if (!passage.quizAnswers || typeof passage.quizAnswers !== "object") {
        passage.quizAnswers = {};
      }
      if (Number.isInteger(passage.quizAnswers[qIdx])) return;

      passage.quizAnswers[qIdx] = optIdx;
      saveState();
      renderStudyStage();
    });
  });

  document.getElementById("backToStep4Btn")?.addEventListener("click", () => switchStep(4));
  document.getElementById("restartStep1Btn")?.addEventListener("click", () => switchStep(1));
}

function normalizeChoiceCasing(choice) {
  const clean = String(choice || "").trim();
  if (!clean) return "";
  if (/^[\p{Lu}]{2,4}$/u.test(clean)) return clean;
  return clean.toLowerCase();
}

function buildSatOptions(targetWordObj, wordPool, todayWords = []) {
  const distractors = [];
  const seenLower = new Set();
  const targetLower = targetWordObj.word.normalize("NFC").toLowerCase();
  const targetLang = resolveWordLang(targetWordObj.word, targetWordObj.fileLang);

  const addCandidate = (rawWord) => {
    if (distractors.length >= 3) return false;
    const trimmed = String(rawWord || "").trim();
    if (!trimmed) return false;
    const normKey = trimmed.normalize("NFC").toLowerCase();
    if (normKey === targetLower || seenLower.has(normKey)) return false;
    seenLower.add(normKey);
    distractors.push(trimmed);
    return true;
  };

  const todaySameLang = shuffleArray(
    (Array.isArray(todayWords) ? todayWords : []).filter(
      (item) =>
        item.word.normalize("NFC").toLowerCase() !== targetLower &&
        resolveWordLang(item.word, item.fileLang) === targetLang
    )
  );

  for (const item of todaySameLang) {
    if (distractors.length >= 3) break;
    if (targetWordObj.pos && item.pos && item.pos === targetWordObj.pos) {
      addCandidate(item.word);
    }
  }

  for (const item of todaySameLang) {
    if (distractors.length >= 3) break;
    addCandidate(item.word);
  }

  if (distractors.length < 2) {
    for (const item of shuffleArray(Array.isArray(todayWords) ? todayWords : [])) {
      if (distractors.length >= 3) break;
      addCandidate(item.word);
    }
  }

  const sameLangPool = shuffleArray(
    (Array.isArray(wordPool) ? wordPool : []).filter(
      (item) =>
        item.word.normalize("NFC").toLowerCase() !== targetLower &&
        resolveWordLang(item.word, item.fileLang) === targetLang
    )
  );
  for (const item of sameLangPool) {
    if (distractors.length >= 3) break;
    addCandidate(item.word);
  }

  for (const w of shuffleArray(FALLBACK_DISTRACTORS)) {
    if (distractors.length >= 3) break;
    if (targetLang === "en") addCandidate(w);
  }

  return shuffleArray([targetWordObj.word, ...distractors.slice(0, 3)]).map(normalizeChoiceCasing);
}

// ---------- Shared Navigation Bar ----------
function renderNavBar(total, endLabel) {
  const isLast = state.currentIndex === total - 1;
  return `
    <div class="nav-controls">
      <button id="prevBtn" class="btn btn-ghost" type="button" ${
        state.currentIndex === 0 ? "disabled" : ""
      }>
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

function bindNavButtons() {
  document.getElementById("prevBtn")?.addEventListener("click", prevCard);
  document.getElementById("nextBtn")?.addEventListener("click", nextCard);
}

// ---------- Unicode-Safe Matching & Utilities ----------
function buildWordMatchRegex(word, langCode = "en", globalFlag = false) {
  const escaped = escapeRegex(String(word || "").trim());
  const flags = globalFlag ? "giu" : "iu";

  if (langCode === "ko" || langCode === "ja" || langCode === "zh") {
    return new RegExp(`(${escaped})`, flags);
  }

  const chars = Array.from(word.trim());
  if (chars.length >= 4 && !word.includes(" ")) {
    return new RegExp(
      `(?<![\\p{L}\\p{M}])(${escaped}[\\p{L}\\p{M}]{0,4})(?![\\p{L}\\p{M}])`,
      flags
    );
  }

  return new RegExp(`(?<![\\p{L}\\p{M}])(${escaped})(?![\\p{L}\\p{M}])`, flags);
}

function highlightTargetWord(sentence, word, langCode = "en") {
  const safeSentence = escapeHtml(sentence);
  const savedTerms = getAllHighlightedTermsLower();
  const targetLower = String(word || "").normalize("NFC").toLowerCase();

  const termsToWrap = new Map();
  termsToWrap.set(targetLower, "highlight-word");
  for (const hlTerm of savedTerms) {
    if (!termsToWrap.has(hlTerm)) {
      termsToWrap.set(hlTerm, "teal-user-highlight");
    }
  }

  const ordered = Array.from(termsToWrap.entries()).sort((a, b) => b[0].length - a[0].length);
  const matchers = ordered.map(([termStr, clsName]) => ({
    clsName,
    regex: buildWordMatchRegex(termStr, langCode, true)
  }));

  const spans = [];
  for (const { clsName, regex } of matchers) {
    regex.lastIndex = 0;
    let m;
    while ((m = regex.exec(safeSentence)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const overlaps = spans.some((s) => !(end <= s.start || start >= s.end));
      if (!overlaps) {
        spans.push({ start, end, text: m[0], clsName });
      }
      if (m[0].length === 0) regex.lastIndex++;
    }
  }

  spans.sort((a, b) => a.start - b.start);

  let out = "";
  let cursor = 0;
  for (const span of spans) {
    out += safeSentence.slice(cursor, span.start);
    out += `<span class="${span.clsName}">${span.text}</span>`;
    cursor = span.end;
  }
  out += safeSentence.slice(cursor);
  return out;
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
