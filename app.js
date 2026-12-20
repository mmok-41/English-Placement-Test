const levelOrder = ["A1", "A2", "B1", "B2", "C1", "C2"];
const skillsList = ["Grammar", "Vocabulary", "Listening", "Reading", "Pronunciation"];

let timerEnabled = false;
let remainingSeconds = 0;
let timerInterval = null;

let modeType = null; // "adaptive" | "level"
let currentLevelKey = "A1";
let activeQuestions = [];
let currentIndex = 0;
let userAnswers = [];
let recommendedKey = "A1";
let speechRate = 1.0;
let activeRecognition = null;
let isListeningMic = false;

// إعدادات الاختبار التكيفي (40 سؤالاً)
const adaptiveMaxSteps = EXAM_CONFIG.placement.questionCount;
let adaptiveLevelIndex = 1; // يبدأ من A2 ويتدرج صعوداً وهبوطاً
let usedAdaptiveIds = new Set();

const homeScreen = document.getElementById("homeScreen");
const quizScreen = document.getElementById("quizScreen");
const resultScreen = document.getElementById("resultScreen");

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function prepareQuestion(item) {
  const correctText = item.options[item.answer];
  const shuffledOptions = shuffleArray(item.options);
  return {
    ...item,
    options: shuffledOptions,
    answer: shuffledOptions.indexOf(correctText)
  };
}

function getSeenIds() {
  try {
    return JSON.parse(localStorage.getItem("ef_seen_question_ids_v2") || "[]");
  } catch (_) {
    return [];
  }
}

function markQuestionsSeen(items) {
  const seen = new Set(getSeenIds());
  items.forEach((q) => seen.add(q.id));
  localStorage.setItem("ef_seen_question_ids_v2", JSON.stringify([...seen]));
}

function pickNonRepeatingQuestions(levelKey, count) {
  const seen = new Set(getSeenIds());
  const all = questionBank[levelKey];
  let unseen = shuffleArray(all.filter((q) => !seen.has(q.id)));

  if (unseen.length < count) {
    const remainingFromOthers = getSeenIds().filter((id) => !all.some((q) => q.id === id));
    localStorage.setItem("ef_seen_question_ids_v2", JSON.stringify(remainingFromOthers));
    const alreadyPickedIds = new Set(unseen.map((q) => q.id));
    const refill = shuffleArray(all.filter((q) => !alreadyPickedIds.has(q.id)));
    unseen = [...unseen, ...refill];
  }

  return unseen.slice(0, count).map((q) => prepareQuestion({ ...q, levelKey }));
}

function toggleTimerSetting() {
  timerEnabled = !timerEnabled;
  const btn = document.getElementById("timerToggleBtn");
  const label = document.getElementById("timerStateLabel");
  if (timerEnabled) {
    btn.classList.add("active");
    btn.textContent = "إلغاء تفعيل المؤقت";
    label.textContent = "مفعّل (30 د للشامل، 10 د لـ A1/A2، 15 د لـ B1/B2، 20 د لـ C1/C2)";
  } else {
    btn.classList.remove("active");
    btn.textContent = "تفعيل المؤقت";
    label.textContent = "معطّل (راحة كاملة بدون وقت)";
  }
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  document.getElementById("timerDisplay").classList.add("hidden");
}

function formatTime(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function startTimerIfEnabled(minutes) {
  stopTimer();
  if (!timerEnabled) return;

  remainingSeconds = minutes * 60;
  const display = document.getElementById("timerDisplay");
  display.classList.remove("hidden");
  display.textContent = `⏱ ${formatTime(remainingSeconds)}`;

  timerInterval = setInterval(() => {
    remainingSeconds--;
    display.textContent = `⏱ ${formatTime(Math.max(0, remainingSeconds))}`;
    if (remainingSeconds <= 0) {
      stopTimer();
      finishExam();
    }
  }, 1000);
}

function setSpeed(rate) {
  speechRate = rate;
  document.getElementById("speedNormalBtn").classList.toggle("active", rate === 1.0);
  document.getElementById("speedSlowBtn").classList.toggle("active", rate === 0.75);
}

function stopAudioAndMic() {
  window.speechSynthesis?.cancel();
  if (activeRecognition && isListeningMic) {
    try {
      activeRecognition.stop();
    } catch (_) {}
  }
  isListeningMic = false;
  const micBtn = document.getElementById("micBtn");
  if (micBtn) {
    micBtn.classList.remove("listening");
    micBtn.textContent = "🎤 تشغيل الميكروفون للتحدث";
  }
}

function loadSavedBadge() {
  const saved = localStorage.getItem("ef_last_level_badge_v2");
  const badge = document.getElementById("savedStatus");
  badge.innerHTML = saved
    ? `آخر مستوى محفوظ: <strong>${saved}</strong>`
    : `آخر مستوى محفوظ: <strong>غير محدد</strong>`;
}

function getHistory() {
  try {
    return JSON.parse(localStorage.getItem("ef_exam_history_v2") || "[]");
  } catch (_) {
    return [];
  }
}

function saveHistoryEntry(entry) {
  const list = getHistory();
  list.unshift(entry);
  localStorage.setItem("ef_exam_history_v2", JSON.stringify(list.slice(0, 20)));
  renderHistory();
}

function clearHistory() {
  localStorage.removeItem("ef_exam_history_v2");
  renderHistory();
}

function renderHistory() {
  const tbody = document.getElementById("historyBody");
  const list = getHistory();
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; color:var(--muted);">لا توجد محاولات مسجلة بعد.</td></tr>`;
    return;
  }

  tbody.innerHTML = list
    .map(
      (row) => `
      <tr>
        <td>${row.examName}</td>
        <td><strong>${row.scoreText}</strong></td>
        <td>${row.statusLabel}</td>
        <td>${row.dateStr}</td>
      </tr>
    `
    )
    .join("");
}

function showScreen(screen) {
  homeScreen.classList.add("hidden");
  quizScreen.classList.add("hidden");
  resultScreen.classList.add("hidden");
  screen.classList.remove("hidden");
}

function goHome() {
  stopTimer();
  stopAudioAndMic();
  loadSavedBadge();
  renderHistory();
  showScreen(homeScreen);
}

function pickNextAdaptiveQuestion(lvlIdx) {
  const key = levelOrder[lvlIdx];
  const candidates = questionBank[key].filter((q) => !usedAdaptiveIds.has(q.id));
  const pool = candidates.length ? candidates : questionBank[key];
  const chosen = shuffleArray(pool)[0];
  usedAdaptiveIds.add(chosen.id);
  return prepareQuestion({ ...chosen, levelKey: key });
}

function startPlacementAdaptive() {
  stopAudioAndMic();
  modeType = "adaptive";
  adaptiveLevelIndex = 1; // يبدأ من A2
  usedAdaptiveIds = new Set();
  activeQuestions = [pickNextAdaptiveQuestion(adaptiveLevelIndex)];
  userAnswers = [];
  currentIndex = 0;

  document.getElementById("examLabel").textContent =
    `امتحان تحديد المستوى الشامل (${adaptiveMaxSteps} سؤالاً)`;
  showScreen(quizScreen);
  startTimerIfEnabled(EXAM_CONFIG.placement.durationMinutes);
  renderQuestion();
}

function startLevelExam(key) {
  stopAudioAndMic();
  modeType = "level";
  currentLevelKey = key;
  const cfg = EXAM_CONFIG[key];

  activeQuestions = pickNonRepeatingQuestions(key, cfg.questionCount);
  markQuestionsSeen(activeQuestions);
  userAnswers = new Array(activeQuestions.length).fill(null);
  currentIndex = 0;

  document.getElementById("examLabel").textContent =
    `اختبار ${cfg.name} (${cfg.cefr}) — ${cfg.questionCount} سؤالاً`;
  showScreen(quizScreen);
  startTimerIfEnabled(cfg.durationMinutes);
  renderQuestion();
}

function retryCurrentMode() {
  if (modeType === "adaptive") {
    startPlacementAdaptive();
  } else {
    startLevelExam(currentLevelKey);
  }
}

function renderQuestion() {
  stopAudioAndMic();
  const item = activeQuestions[currentIndex];
  const totalDisplay = modeType === "adaptive" ? adaptiveMaxSteps : activeQuestions.length;

  document.getElementById("questionCounter").textContent =
    `السؤال ${currentIndex + 1} من ${totalDisplay}`;
  document.getElementById("progressFill").style.width =
    `${((currentIndex + 1) / totalDisplay) * 100}%`;

  document.getElementById("skillBadge").textContent = item.skill;
  const qLevel = item.levelKey || currentLevelKey;
  document.getElementById("cefrBadge").textContent = `CEFR: ${qLevel}`;

  const passageBox = document.getElementById("passageBox");
  if (item.passage) {
    passageBox.classList.remove("hidden");
    passageBox.textContent = item.passage;
  } else {
    passageBox.classList.add("hidden");
    passageBox.textContent = "";
  }

  document.getElementById("questionText").textContent = `${currentIndex + 1}. ${item.q}`;

  const audioPanel = document.getElementById("audioPanel");
  const listenBtn = document.getElementById("listenBtn");
  const micBtn = document.getElementById("micBtn");
  const feedback = document.getElementById("speechFeedback");
  feedback.textContent = "";

  if (item.spokenText || item.targetWord) {
    audioPanel.classList.remove("hidden");
    listenBtn.classList.toggle("hidden", !item.spokenText);
    micBtn.classList.toggle("hidden", !item.targetWord);

    if (item.targetWord) {
      feedback.textContent = `الكلمة للتحدث: "${item.targetWord}" — شغّل الميكروفون للتحدث أو استمع أولاً (السرعة: ${speechRate}x).`;
    } else {
      feedback.textContent = `اضغط على الاستماع لسماع المقطع (السرعة الحالية: ${speechRate}x).`;
    }
  } else {
    audioPanel.classList.add("hidden");
  }

  const optionsList = document.getElementById("optionsList");
  optionsList.innerHTML = "";

  const selectedVal = userAnswers[currentIndex] !== undefined ? userAnswers[currentIndex] : null;
  item.options.forEach((opt, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "option-btn" + (selectedVal === idx ? " selected" : "");
    btn.textContent = opt;
    btn.onclick = () => {
      userAnswers[currentIndex] = idx;
      renderQuestion();
    };
    optionsList.appendChild(btn);
  });

  const isLast =
    modeType === "adaptive"
      ? currentIndex === adaptiveMaxSteps - 1
      : currentIndex === activeQuestions.length - 1;

  document.getElementById("nextBtn").textContent =
    isLast ? "إنهاء وعرض النتيجة" : "التالي";
}

function playListening() {
  const item = activeQuestions[currentIndex];
  const textToSpeak = item.spokenText || item.targetWord;
  if (!textToSpeak) return;

  if (!("speechSynthesis" in window)) {
    document.getElementById("speechFeedback").textContent =
      "ميزة النطق الصوتي غير مدعومة في هذا المتصفح.";
    return;
  }

  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(textToSpeak);
  utterance.lang = "en-US";
  utterance.rate = speechRate;
  window.speechSynthesis.speak(utterance);
}

function toggleMicrophone() {
  const item = activeQuestions[currentIndex];
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const feedback = document.getElementById("speechFeedback");
  const micBtn = document.getElementById("micBtn");

  if (!SpeechRecognition) {
    feedback.textContent =
      "الميكروفون للتعرف الصوتي غير مدعوم في هذا المتصفح؛ جرّب Chrome أو Edge أو أجب مباشرة على السؤال.";
    return;
  }

  if (isListeningMic && activeRecognition) {
    activeRecognition.stop();
    return;
  }

  const recognition = new SpeechRecognition();
  activeRecognition = recognition;
  recognition.lang = "en-US";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  isListeningMic = true;
  micBtn.classList.add("listening");
  micBtn.textContent = "⏹ إيقاف الميكروفون";
  feedback.textContent = `الميكروفون يعمل الآن... انطق "${item.targetWord}" بوضوح.`;

  recognition.onresult = (event) => {
    const heard = event.results[0][0].transcript.toLowerCase().trim();
    const target = item.targetWord.toLowerCase().trim();
    const matched = heard.includes(target) || target.includes(heard);
    feedback.textContent = matched
      ? `سمعناك تقول: "${heard}" — واضح 👍 اختر الآن إجابة السؤال بالأسفل.`
      : `سمعناك تقول: "${heard}" — أعد المحاولة أو استمع للكلمة ثم اختر الإجابة.`;
  };

  recognition.onerror = () => {
    feedback.textContent =
      "تعذر التقاط الصوت؛ تأكد من السماح للمتصفح بالوصول إلى الميكروفون.";
  };

  recognition.onend = () => {
    isListeningMic = false;
    micBtn.classList.remove("listening");
    micBtn.textContent = "🎤 تشغيل الميكروفون للتحدث";
  };

  try {
    recognition.start();
  } catch (_) {
    isListeningMic = false;
    micBtn.classList.remove("listening");
    micBtn.textContent = "🎤 تشغيل الميكروفون للتحدث";
  }
}

function nextQuestion() {
  const chosen = userAnswers[currentIndex];
  if (chosen === null || chosen === undefined) {
    alert("اختر إجابة أولاً قبل المتابعة.");
    return;
  }

  if (modeType === "adaptive") {
    const currentItem = activeQuestions[currentIndex];
    const isCorrect = chosen === currentItem.answer;

    if (isCorrect) {
      adaptiveLevelIndex = Math.min(levelOrder.length - 1, adaptiveLevelIndex + 1);
    } else {
      adaptiveLevelIndex = Math.max(0, adaptiveLevelIndex - 1);
    }

    if (currentIndex < adaptiveMaxSteps - 1) {
      currentIndex++;
      activeQuestions.push(pickNextAdaptiveQuestion(adaptiveLevelIndex));
      renderQuestion();
    } else {
      finishExam();
    }
    return;
  }

  if (currentIndex < activeQuestions.length - 1) {
    currentIndex++;
    renderQuestion();
  } else {
    finishExam();
  }
}

function finishExam() {
  stopTimer();
  stopAudioAndMic();

  const answeredCount = activeQuestions.length;
  let score = 0;

  const skillStats = {};
  skillsList.forEach((sk) => {
    skillStats[sk] = { correct: 0, total: 0 };
  });

  const reviewList = document.getElementById("reviewList");
  reviewList.innerHTML = "";

  activeQuestions.forEach((item, idx) => {
    const chosen = userAnswers[idx] !== undefined ? userAnswers[idx] : null;
    const isCorrect = chosen !== null && chosen === item.answer;
    if (isCorrect) score++;

    if (skillStats[item.skill]) {
      skillStats[item.skill].total++;
      if (isCorrect) skillStats[item.skill].correct++;
    }

    const div = document.createElement("div");
    div.className = `review-item ${isCorrect ? "ok" : "bad"}`;
    const chosenText = chosen !== null ? item.options[chosen] : "لم تتم الإجابة";
    const correctText = item.options[item.answer];
    const itemCefr = item.levelKey || currentLevelKey;

    div.innerHTML = `
      <div style="direction:ltr; text-align:left; font-weight:600;">[${item.skill} • ${itemCefr}] ${idx + 1}. ${item.q}</div>
      <div>إجابتك: <strong>${chosenText}</strong> ${isCorrect ? "✅" : `❌ (الصحيحة: <strong>${correctText}</strong>)`}</div>
      <div class="explanation-text">الشرح: ${item.explanation}</div>
    `;
    reviewList.appendChild(div);
  });

  const skillsBreakdown = document.getElementById("skillsBreakdown");
  skillsBreakdown.innerHTML = "";
  const weakSkills = [];
  const strongSkills = [];

  skillsList.forEach((sk) => {
    const st = skillStats[sk];
    if (!st.total) return;
    const pct = Math.round((st.correct / st.total) * 100);
    if (pct < 50) weakSkills.push(sk);
    else if (pct >= 75) strongSkills.push(sk);

    const card = document.createElement("div");
    card.className = "skill-card";
    card.innerHTML = `
      <div class="skill-card-title">${sk}</div>
      <div class="skill-card-score">${st.correct} / ${st.total} (${pct}%)</div>
    `;
    skillsBreakdown.appendChild(card);
  });

  const percentage = answeredCount > 0 ? Math.round((score / answeredCount) * 100) : 0;
  const scoreText = `${score} / ${answeredCount} (${percentage}%)`;
  document.getElementById("scoreText").textContent = scoreText;

  const goRecBtn = document.getElementById("goRecommendedBtn");
  const badge = document.getElementById("recommendedBadge");
  const msg = document.getElementById("resultMessage");

  let statusLabel = "";
  let examName = "";

  if (modeType === "adaptive") {
    recommendedKey = levelOrder[adaptiveLevelIndex];
    const cfg = EXAM_CONFIG[recommendedKey];
    statusLabel = `${cfg.name} (${cfg.cefr})`;
    examName = "تحديد المستوى الشامل (40 سؤالاً)";

    badge.textContent = `المستوى المقترح: ${statusLabel}`;
    const weakText = weakSkills.length ? `ركّز على تحسين: ${weakSkills.join("، ")}.` : "أداء متوازن عبر المهارات.";
    const strongText = strongSkills.length ? `نقاط قوة واضحة في: ${strongSkills.join("، ")}.` : "";
    msg.textContent = `${strongText} ${weakText}`.trim();

    goRecBtn.classList.remove("hidden");
    localStorage.setItem("ef_last_level_badge_v2", statusLabel);
  } else {
    const cfg = EXAM_CONFIG[currentLevelKey];
    const passed = percentage >= 70;
    statusLabel = passed ? `ناجح في ${cfg.name} (${cfg.cefr})` : `مراجعة ${cfg.name} (${cfg.cefr})`;
    examName = `${cfg.name} (${cfg.cefr})`;

    badge.textContent = statusLabel;
    msg.textContent = passed
      ? "ممتاز! يمكنك الانتقال لمستوى أعلى أو إعادة المحاولة بأسئلة جديدة."
      : "راجع الشروحات أسفل كل سؤال وأعد المحاولة لتحسين درجتك.";

    goRecBtn.classList.add("hidden");
    localStorage.setItem("ef_last_level_badge_v2", `${cfg.name} (${cfg.cefr})`);
  }

  const now = new Date();
  const dateStr = now.toLocaleDateString("ar-LY", {
    year: "numeric",
    month: "short",
    day: "numeric"
  });

  saveHistoryEntry({
    examName,
    scoreText,
    statusLabel,
    dateStr
  });

  loadSavedBadge();
  showScreen(resultScreen);
}

function startRecommended() {
  startLevelExam(recommendedKey);
}

loadSavedBadge();
renderHistory();