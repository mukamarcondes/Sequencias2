const SAMPLE_DATA_PATH = "../tmp_lotofacil_raw.txt";
const OFFICIAL_API_URL = "https://servicebus2.caixa.gov.br/portaldeloterias/api/lotofacil";
const PREDICTION_HISTORY_KEY = "lotofacilPredictionHistoryV2";
const MANUAL_BET_HISTORY_KEY = "lotofacilManualBetHistoryV1";
const OFFICIAL_SYNC_KEY = "lotofacilOfficialSyncV2";
const AUTO_SYNC_INTERVAL_MS = 60000;
const DB_TABLES = {
  contests: "lotofacil_concursos",
  systemBets: "lotofacil_apostas_sistema",
  manualBets: "lotofacil_apostas_manuais",
  syncLog: "lotofacil_sync_log"
};
const WEIGHT_PROFILES = [
  { id: "equilibrado", label: "Equilibrado", historical: 0.36, recent: 0.34, cycle: 0.18, delay: 0.12, total: 35, recentScore: 25, probability: 25, delayScore: 15 },
  { id: "recente", label: "Foco no Recente", historical: 0.24, recent: 0.45, cycle: 0.18, delay: 0.13, total: 26, recentScore: 34, probability: 25, delayScore: 15 },
  { id: "ciclico", label: "Foco em Ciclos", historical: 0.28, recent: 0.26, cycle: 0.28, delay: 0.18, total: 28, recentScore: 20, probability: 22, delayScore: 30 },
  { id: "estavel", label: "Foco em Estabilidade", historical: 0.40, recent: 0.24, cycle: 0.18, delay: 0.18, total: 38, recentScore: 18, probability: 24, delayScore: 20 }
];
const NUMBER_POOL = Array.from({ length: 25 }, (_, index) => index + 1);
const WEEKDAY_LABELS = ["Domingo", "Segunda", "Terca", "Quarta", "Quinta", "Sexta", "Sabado"];
const ROWS = [[1,2,3,4,5],[6,7,8,9,10],[11,12,13,14,15],[16,17,18,19,20],[21,22,23,24,25]];
const COLS = [[1,6,11,16,21],[2,7,12,17,22],[3,8,13,18,23],[4,9,14,19,24],[5,10,15,20,25]];

const elements = {
  resultsInput: document.getElementById("resultsInput"),
  fileInput: document.getElementById("fileInput"),
  limitInput: document.getElementById("limitInput"),
  recentWindowInput: document.getElementById("recentWindowInput"),
  referenceContestInput: document.getElementById("referenceContestInput"),
  startDateInput: document.getElementById("startDateInput"),
  endDateInput: document.getElementById("endDateInput"),
  specialDatesInput: document.getElementById("specialDatesInput"),
  eventFilterInput: document.getElementById("eventFilterInput"),
  btnAnalyze: document.getElementById("btnAnalyze"),
  btnSyncOfficial: document.getElementById("btnSyncOfficial"),
  btnReset: document.getElementById("btnReset"),
  btnLoadSample: document.getElementById("btnLoadSample"),
  btnSaveManualBet: document.getElementById("btnSaveManualBet"),
  statusMessage: document.getElementById("statusMessage"),
  manualBetStatus: document.getElementById("manualBetStatus"),
  manualTargetContest: document.getElementById("manualTargetContest"),
  manualSequencesInput: document.getElementById("manualSequencesInput"),
  manualBetHistory: document.getElementById("manualBetHistory"),
  backtestSummary: document.getElementById("backtestSummary"),
  backtestCharts: document.getElementById("backtestCharts"),
  backtestStartDateInput: document.getElementById("backtestStartDateInput"),
  backtestEndDateInput: document.getElementById("backtestEndDateInput"),
  backtestMinTrainInput: document.getElementById("backtestMinTrainInput"),
  summaryContests: document.getElementById("summaryContests"),
  summaryDateRange: document.getElementById("summaryDateRange"),
  summaryStrong: document.getElementById("summaryStrong"),
  summaryTrend: document.getElementById("summaryTrend"),
  finalReport: document.getElementById("finalReport"),
  lastComparison: document.getElementById("lastComparison"),
  automationSummary: document.getElementById("automationSummary"),
  predictionHistory: document.getElementById("predictionHistory"),
  numberHighlights: document.getElementById("numberHighlights"),
  numberTableBody: document.getElementById("numberTableBody"),
  setAnalysis: document.getElementById("setAnalysis"),
  timeAnalysis: document.getElementById("timeAnalysis"),
  chartsArea: document.getElementById("chartsArea"),
  liveMonitorStatus: document.getElementById("liveMonitorStatus"),
  liveMonitorMeta: document.getElementById("liveMonitorMeta"),
  liveLastContest: document.getElementById("liveLastContest"),
  liveLastContestMeta: document.getElementById("liveLastContestMeta"),
  liveNextAction: document.getElementById("liveNextAction"),
  liveNextActionMeta: document.getElementById("liveNextActionMeta")
};

const weekdayCheckboxes = Array.from(document.querySelectorAll(".weekday-filter input[type='checkbox']"));
let latestOfficialResult = null;
let autoSyncHandle = null;

function formatNumber(number) {
  return String(number).padStart(2, "0");
}

function hasRemoteDb() {
  return Boolean(window.appDb && typeof window.appDb.list === "function");
}

async function dbListSafe(table, options = {}) {
  if (!hasRemoteDb()) return [];
  try {
    return await window.appDb.list(table, options);
  } catch (error) {
    console.warn(`Falha ao ler ${table} no Supabase`, error);
    return [];
  }
}

async function dbUpsertByField(table, field, value, payload) {
  if (!hasRemoteDb()) return null;
  try {
    const existing = await window.appDb.list(table, {
      pageSize: 1,
      filters: {
        [field]: `eq.${value}`
      }
    });

    if (existing.length) {
      return await window.appDb.update(table, { [field]: `eq.${value}` }, payload);
    }

    return await window.appDb.insert(table, payload);
  } catch (error) {
    console.warn(`Falha ao gravar ${table} no Supabase`, error);
    return null;
  }
}

async function dbInsertSafe(table, payload) {
  if (!hasRemoteDb()) return null;
  try {
    return await window.appDb.insert(table, payload);
  } catch (error) {
    console.warn(`Falha ao inserir em ${table} no Supabase`, error);
    return null;
  }
}

function parseDateBr(text) {
  if (!text) return null;
  const [day, month, year] = text.split("/").map(Number);
  if (!day || !month || !year) return null;
  const date = new Date(year, month - 1, day, 12, 0, 0);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDateBr(date) {
  return date instanceof Date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString("pt-BR") : "-";
}

function formatDateTimeIso(iso) {
  if (!iso) return "-";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("pt-BR");
}

function formatPercent(value) {
  return `${(value * 100).toFixed(1)}%`;
}

function average(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalize(value, min, max) {
  return max === min ? 0 : (value - min) / (max - min);
}

function getWeekKey(date) {
  if (!(date instanceof Date)) return "";
  const copy = new Date(date);
  const day = copy.getDay();
  const diff = copy.getDate() - day;
  const start = new Date(copy.setDate(diff));
  return `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;
}

function parseSpecialDates(rawText) {
  return rawText.split(/\r?\n/).map((line) => parseDateBr(line.trim())).filter(Boolean);
}

function parseResults(rawText) {
  return rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^(\d+)\s*-\s*(\d{2}\/\d{2}\/\d{4})\s*-\s*([\d\s]+)$/);
      if (!match) return null;
      const contest = Number(match[1]);
      const date = parseDateBr(match[2]);
      const numbers = match[3].trim().split(/\s+/).map(Number).filter((n) => n >= 1 && n <= 25).sort((a, b) => a - b);
      if (!contest || !date || numbers.length !== 15) return null;
      return { contest, date, dateText: match[2], numbers, weekday: date.getDay(), weekKey: getWeekKey(date) };
    })
    .filter(Boolean)
    .sort((a, b) => b.contest - a.contest);
}

function contestToLine(contest) {
  return `${contest.contest} - ${contest.dateText} - ${contest.numbers.map((n) => String(n).padStart(2, "0")).join(" ")}`;
}

function loadJsonStorage(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) || JSON.stringify(fallback));
  } catch {
    return fallback;
  }
}

function saveJsonStorage(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function loadPredictionHistory() {
  return loadJsonStorage(PREDICTION_HISTORY_KEY, []);
}

function savePredictionHistory(history) {
  saveJsonStorage(PREDICTION_HISTORY_KEY, history);
}

function loadManualBetHistory() {
  return loadJsonStorage(MANUAL_BET_HISTORY_KEY, []);
}

function saveManualBetHistory(history) {
  saveJsonStorage(MANUAL_BET_HISTORY_KEY, history);
}

function loadSyncMeta() {
  return loadJsonStorage(OFFICIAL_SYNC_KEY, {});
}

function saveSyncMeta(meta) {
  saveJsonStorage(OFFICIAL_SYNC_KEY, meta);
}

async function persistOfficialContest(contest) {
  if (!contest) return;
  await dbUpsertByField(DB_TABLES.contests, "concurso", contest.contest, {
    concurso: contest.contest,
    data_apuracao: contest.date.toISOString().slice(0, 10),
    data_apuracao_texto: contest.dateText,
    numeros: contest.numbers,
    fonte: "caixa",
    updated_at: new Date().toISOString()
  });
}

async function persistSystemSnapshot(snapshot) {
  if (!snapshot) return;
  await dbUpsertByField(DB_TABLES.systemBets, "concurso_alvo", snapshot.targetContest, {
    concurso_alvo: snapshot.targetContest,
    concurso_origem: snapshot.sourceContest,
    data_origem_texto: snapshot.sourceDate,
    gerada_em: snapshot.generatedAt,
    aposta_15: snapshot.systemBet15 || [],
    top_4: snapshot.strongestNumbers,
    top_10: snapshot.topTenNumbers,
    combinacoes: snapshot.combinations || [],
    status: snapshot.evaluation ? "avaliada" : "pendente",
    resultado_concurso: snapshot.evaluation?.resultContest || null,
    acertos_15: snapshot.evaluation?.hitCountSystemBet || null,
    percentual_acerto: snapshot.evaluation ? Number((((snapshot.evaluation.hitCountSystemBet || 0) / 15) * 100).toFixed(2)) : null,
    acertos_top_4: snapshot.evaluation?.hitCountStrong || null,
    acertos_top_10: snapshot.evaluation?.hitCountTopTen || null,
    acertos_combinacao: snapshot.evaluation?.bestCombination || null,
    updated_at: new Date().toISOString()
  });
}

async function persistManualBet(entry) {
  if (!entry) return;
  if (entry.id && !String(entry.id).includes("-manual-")) {
    await dbUpsertByField(DB_TABLES.manualBets, "id", entry.id, {
      concurso_alvo: entry.targetContest,
      usuario_nome: entry.userName || "manual",
      criada_em: entry.createdAt,
      numeros: entry.numbers,
      status: entry.evaluation ? "avaliada" : "pendente",
      resultado_concurso: entry.evaluation?.resultContest || null,
      acertos: entry.evaluation?.hitCount || null,
      percentual_acerto: entry.evaluation ? Number(((entry.evaluation.hitCount / 15) * 100).toFixed(2)) : null,
      numeros_acertados: entry.evaluation?.hitNumbers || [],
      updated_at: new Date().toISOString()
    });
    return;
  }

  await dbInsertSafe(DB_TABLES.manualBets, {
    concurso_alvo: entry.targetContest,
    usuario_nome: entry.userName || "manual",
    criada_em: entry.createdAt,
    numeros: entry.numbers,
    status: entry.evaluation ? "avaliada" : "pendente",
    resultado_concurso: entry.evaluation?.resultContest || null,
    acertos: entry.evaluation?.hitCount || null,
    percentual_acerto: entry.evaluation ? Number(((entry.evaluation.hitCount / 15) * 100).toFixed(2)) : null,
    numeros_acertados: entry.evaluation?.hitNumbers || []
  });
}

async function persistSyncLog(status, message, contestNumber = null) {
  await dbInsertSafe(DB_TABLES.syncLog, {
    ultima_checada_em: new Date().toISOString(),
    ultimo_concurso_sync: contestNumber,
    status,
    mensagem: message
  });
}

function getSelectedWeekdays() {
  return weekdayCheckboxes.filter((checkbox) => checkbox.checked).map((checkbox) => Number(checkbox.value));
}

function getFilters() {
  return {
    limit: Number(elements.limitInput.value) || 300,
    recentWindow: clamp(Number(elements.recentWindowInput.value) || 15, 5, 200),
    startDate: elements.startDateInput.value ? new Date(`${elements.startDateInput.value}T12:00:00`) : null,
    endDate: elements.endDateInput.value ? new Date(`${elements.endDateInput.value}T12:00:00`) : null,
    weekdays: getSelectedWeekdays(),
    specialDates: parseSpecialDates(elements.specialDatesInput.value.trim()),
    eventFilter: elements.eventFilterInput.value,
    referenceContest: Number(elements.referenceContestInput.value) || null,
    backtestStartDate: elements.backtestStartDateInput.value ? new Date(`${elements.backtestStartDateInput.value}T12:00:00`) : null,
    backtestEndDate: elements.backtestEndDateInput.value ? new Date(`${elements.backtestEndDateInput.value}T12:00:00`) : null,
    backtestMinTrain: clamp(Number(elements.backtestMinTrainInput.value) || 30, 20, 300)
  };
}

function normalizeOfficialResult(payload) {
  if (!payload || !payload.numero || !Array.isArray(payload.listaDezenas)) return null;
  const date = parseDateBr(payload.dataApuracao);
  if (!date) return null;
  return {
    contest: Number(payload.numero),
    date,
    dateText: payload.dataApuracao,
    numbers: payload.listaDezenas.map(Number).sort((a, b) => a - b),
    weekday: date.getDay(),
    weekKey: getWeekKey(date),
    nextContest: Number(payload.numeroConcursoProximo) || Number(payload.numero) + 1
  };
}

function mergeContestIntoInput(rawText, contest) {
  const parsed = parseResults(rawText);
  if (parsed.some((item) => item.contest === contest.contest)) return rawText.trim();
  return [contest, ...parsed].sort((a, b) => b.contest - a.contest).map(contestToLine).join("\n");
}

function markHolidayWeeks(contests, specialDates) {
  const weekKeys = new Set(specialDates.map((date) => getWeekKey(date)));
  return contests.map((contest) => ({ ...contest, isHolidayWeek: weekKeys.has(contest.weekKey) }));
}

function filterContests(contests, filters) {
  let filtered = markHolidayWeeks(contests, filters.specialDates);
  if (filters.startDate) filtered = filtered.filter((contest) => contest.date >= filters.startDate);
  if (filters.endDate) filtered = filtered.filter((contest) => contest.date <= filters.endDate);
  if (filters.weekdays.length) filtered = filtered.filter((contest) => filters.weekdays.includes(contest.weekday));
  if (filters.eventFilter === "holidayWeek") filtered = filtered.filter((contest) => contest.isHolidayWeek);
  if (filters.eventFilter === "regularWeek") filtered = filtered.filter((contest) => !contest.isHolidayWeek);
  return filtered.slice(0, filters.limit);
}

function getOccurrences(contests, number) {
  const indexes = [];
  contests.forEach((contest, index) => {
    if (contest.numbers.includes(number)) indexes.push(index);
  });
  return indexes;
}

function buildNumberAnalysis(contests, recentWindow, weights = WEIGHT_PROFILES[0]) {
  const recent = contests.slice(0, recentWindow);
  const weeklySpan = new Set(contests.map((contest) => contest.weekKey)).size || 1;
  const monthlySpan = new Set(contests.map((contest) => `${contest.date.getFullYear()}-${contest.date.getMonth() + 1}`)).size || 1;
  return NUMBER_POOL.map((number) => {
    const occurrences = getOccurrences(contests, number);
    const totalFrequency = occurrences.length;
    const recentFrequency = recent.filter((contest) => contest.numbers.includes(number)).length;
    const delay = occurrences.length ? occurrences[0] : contests.length;
    const gaps = occurrences.slice(0, -1).map((index, gapIndex) => occurrences[gapIndex] - occurrences[gapIndex + 1]);
    const averageGap = average(gaps);
    const cycleStatus = gaps.length ? (delay <= averageGap ? "ativo" : delay <= averageGap * 1.35 ? "neutro" : "rompido") : "indefinido";
    const historicalProbability = contests.length ? totalFrequency / contests.length : 0;
    const recentProbability = recentWindow ? recentFrequency / recentWindow : 0;
    const delayPenalty = gaps.length ? clamp(delay / Math.max(averageGap || 1, 1), 0, 2) : 1;
    return {
      number,
      totalFrequency,
      recentFrequency,
      delay,
      weeklyAverage: totalFrequency / weeklySpan,
      monthlyAverage: totalFrequency / monthlySpan,
      estimatedProbability: historicalProbability * 0.55 + recentProbability * 0.45,
      delayPenalty,
      cycleStatus,
      convergenceScore:
        historicalProbability * weights.historical +
        recentProbability * weights.recent +
        (cycleStatus === "ativo" ? weights.cycle : cycleStatus === "neutro" ? weights.cycle * 0.45 : weights.cycle * 0.12) +
        (delayPenalty <= 1.05 ? weights.delay : delayPenalty <= 1.35 ? weights.delay * 0.5 : weights.delay * 0.1)
    };
  }).sort((a, b) => b.convergenceScore - a.convergenceScore || b.totalFrequency - a.totalFrequency);
}

function enrichScores(analysis, weights = WEIGHT_PROFILES[0]) {
  const totalValues = analysis.map((item) => item.totalFrequency);
  const recentValues = analysis.map((item) => item.recentFrequency);
  const probabilityValues = analysis.map((item) => item.estimatedProbability);
  const delayRatioValues = analysis.map((item) => 1 / Math.max(item.delayPenalty, 0.1));
  const totalMin = Math.min(...totalValues);
  const totalMax = Math.max(...totalValues);
  const recentMin = Math.min(...recentValues);
  const recentMax = Math.max(...recentValues);
  const probabilityMin = Math.min(...probabilityValues);
  const probabilityMax = Math.max(...probabilityValues);
  const delayMin = Math.min(...delayRatioValues);
  const delayMax = Math.max(...delayRatioValues);
  return analysis.map((item) => ({
    ...item,
    finalScore:
      normalize(item.totalFrequency, totalMin, totalMax) * weights.total +
      normalize(item.recentFrequency, recentMin, recentMax) * weights.recentScore +
      normalize(item.estimatedProbability, probabilityMin, probabilityMax) * weights.probability +
      normalize(1 / Math.max(item.delayPenalty, 0.1), delayMin, delayMax) * weights.delayScore
  })).sort((a, b) => b.finalScore - a.finalScore || b.convergenceScore - a.convergenceScore);
}

function getCombinationSubsets(pool, size, start = 0, current = [], results = []) {
  if (current.length === size) {
    results.push([...current]);
    return results;
  }
  for (let index = start; index < pool.length; index += 1) {
    current.push(pool[index]);
    getCombinationSubsets(pool, size, index + 1, current, results);
    current.pop();
  }
  return results;
}

function buildSetAnalysis(contests, referenceContest) {
  const oddEvenPatterns = {};
  const rowTotals = Array(ROWS.length).fill(0);
  const colTotals = Array(COLS.length).fill(0);
  const repetitionCounts = [];
  contests.forEach((contest, index) => {
    const oddCount = contest.numbers.filter((number) => number % 2 !== 0).length;
    oddEvenPatterns[`${oddCount}i/${15 - oddCount}p`] = (oddEvenPatterns[`${oddCount}i/${15 - oddCount}p`] || 0) + 1;
    ROWS.forEach((row, rowIndex) => { rowTotals[rowIndex] += contest.numbers.filter((number) => row.includes(number)).length; });
    COLS.forEach((col, colIndex) => { colTotals[colIndex] += contest.numbers.filter((number) => col.includes(number)).length; });
    const previous = contests[index + 1];
    if (previous) repetitionCounts.push(contest.numbers.filter((number) => previous.numbers.includes(number)).length);
  });
  const dominantOddEven = Object.entries(oddEvenPatterns).sort((a, b) => b[1] - a[1])[0];
  const reference = referenceContest ? contests.find((contest) => contest.contest === referenceContest) : contests[0];
  const similarGames = reference ? contests.filter((contest) => contest.contest !== reference.contest).map((contest) => {
    const shared = contest.numbers.filter((number) => reference.numbers.includes(number));
    return { contest: contest.contest, dateText: contest.dateText, sharedCount: shared.length, shared };
  }).sort((a, b) => b.sharedCount - a.sharedCount || b.contest - a.contest).slice(0, 5) : [];
  return {
    dominantOddEven: dominantOddEven ? `${dominantOddEven[0]} em ${dominantOddEven[1]} concursos` : "-",
    dominantOddCount: dominantOddEven ? Number(String(dominantOddEven[0]).split("i/")[0]) : null,
    averageRepetition: repetitionCounts.length ? average(repetitionCounts).toFixed(2) : "0.00",
    maxRepetition: repetitionCounts.length ? Math.max(...repetitionCounts) : 0,
    repetitionCounts,
    rowAverages: rowTotals.map((value) => (value / Math.max(contests.length, 1)).toFixed(2)),
    colAverages: colTotals.map((value) => (value / Math.max(contests.length, 1)).toFixed(2)),
    similarGames,
    reference
  };
}

function buildStrongNumberCombinations(analysis, setAnalysis) {
  const candidatePool = analysis.slice(0, 8);
  const targetOddCount = setAnalysis.dominantOddCount;
  const combos = [];
  [2, 3, 4].forEach((size) => {
    getCombinationSubsets(candidatePool, size).forEach((combo) => {
      const numbers = combo.map((item) => item.number).sort((a, b) => a - b);
      const averageScore = average(combo.map((item) => item.finalScore));
      const probabilityMean = average(combo.map((item) => item.estimatedProbability));
      const oddCount = numbers.filter((number) => number % 2 !== 0).length;
      const rowSpread = new Set(numbers.map((number) => Math.floor((number - 1) / 5))).size;
      const colSpread = new Set(numbers.map((number) => (number - 1) % 5)).size;
      const oddBalance = targetOddCount === null ? 0.6 : 1 - Math.min(Math.abs((oddCount / size) - (targetOddCount / 15)), 1);
      combos.push({
        size,
        numbers,
        combinedScore: averageScore * 0.5 + probabilityMean * 100 * 0.22 + rowSpread * 4.5 + colSpread * 4 + oddBalance * 8 + average(combo.map((item) => 1 / Math.max(item.delayPenalty, 1))) * 12
      });
    });
  });
  return combos.sort((a, b) => b.combinedScore - a.combinedScore).slice(0, 6);
}

function buildEquivalentWeekComparison(contests) {
  const holidayContests = contests.filter((contest) => contest.isHolidayWeek);
  if (!holidayContests.length) {
    return { holidayReferenceCount: 0, equivalentSamples: 0, strongestShiftNumbers: [], averageSharedWithEquivalent: 0, descriptions: [] };
  }
  const comparisons = holidayContests.map((contest) => {
    const equivalentHistory = contests.filter((item) => !item.isHolidayWeek && item.weekday === contest.weekday && item.contest < contest.contest).slice(0, 4);
    const numberScores = NUMBER_POOL.map((number) => {
      const holidayHit = contest.numbers.includes(number) ? 1 : 0;
      const baseRate = equivalentHistory.length ? equivalentHistory.filter((item) => item.numbers.includes(number)).length / equivalentHistory.length : 0;
      return { number, delta: holidayHit - baseRate };
    }).sort((a, b) => b.delta - a.delta || a.number - b.number);
    return {
      contest: contest.contest,
      dateText: contest.dateText,
      equivalentHistory,
      numberScores,
      sharedAverage: equivalentHistory.length ? average(equivalentHistory.map((item) => item.numbers.filter((number) => contest.numbers.includes(number)).length)) : 0
    };
  });
  return {
    holidayReferenceCount: holidayContests.length,
    equivalentSamples: comparisons.reduce((sum, item) => sum + item.equivalentHistory.length, 0),
    strongestShiftNumbers: NUMBER_POOL.map((number) => ({ number, delta: average(comparisons.map((comparison) => comparison.numberScores.find((entry) => entry.number === number)?.delta || 0)) })).sort((a, b) => b.delta - a.delta || a.number - b.number).slice(0, 5),
    averageSharedWithEquivalent: average(comparisons.map((item) => item.sharedAverage)),
    descriptions: comparisons.slice(0, 4).map((comparison) => {
      const leaders = comparison.numberScores.filter((item) => item.delta > 0).slice(0, 3).map((item) => `${String(item.number).padStart(2, "0")} (${item.delta.toFixed(2)})`);
      return `C${comparison.contest} em ${comparison.dateText}: media ${comparison.sharedAverage.toFixed(2)} | desvios ${leaders.join(", ") || "sem destaque"}`;
    })
  };
}

function buildTimeAnalysis(contests, analysis, filters) {
  const perWeekday = WEEKDAY_LABELS.map((label, weekday) => {
    const group = contests.filter((contest) => contest.weekday === weekday);
    const highlights = NUMBER_POOL.map((number) => ({ number, frequency: group.filter((contest) => contest.numbers.includes(number)).length })).sort((a, b) => b.frequency - a.frequency || a.number - b.number).slice(0, 5);
    return { label, contests: group.length, highlights };
  }).filter((item) => item.contests > 0);
  const holidayGames = contests.filter((contest) => contest.isHolidayWeek);
  const regularGames = contests.filter((contest) => !contest.isHolidayWeek);
  const holidayTop = holidayGames.length ? buildNumberAnalysis(holidayGames, Math.min(filters.recentWindow, holidayGames.length)) : [];
  const regularTop = regularGames.length ? buildNumberAnalysis(regularGames, Math.min(filters.recentWindow, regularGames.length)) : [];
  return {
    perWeekday,
    holidayGames: holidayGames.length,
    regularGames: regularGames.length,
    holidayLeaders: holidayTop.slice(0, 5).map((item) => item.number),
    regularLeaders: regularTop.slice(0, 5).map((item) => item.number),
    patternShift: holidayTop.slice(0, 5).map((item) => item.number).filter((number) => !regularTop.slice(0, 5).map((item) => item.number).includes(number)),
    equivalentWeeks: buildEquivalentWeekComparison(contests),
    overallTopByDay: analysis.slice(0, 5).map((item) => item.number)
  };
}

function buildTrendText(setAnalysis, timeAnalysis, strongNumbers, strongCombinations) {
  const parts = [];
  if (setAnalysis.dominantOddEven !== "-") parts.push(`padrao ${setAnalysis.dominantOddEven}`);
  if (timeAnalysis.patternShift.length) parts.push(`evento favorece ${timeAnalysis.patternShift.join(", ")}`);
  if (timeAnalysis.equivalentWeeks.strongestShiftNumbers.length) parts.push(`equivalencia puxa ${timeAnalysis.equivalentWeeks.strongestShiftNumbers.slice(0, 3).map((item) => item.number).join(", ")}`);
  if (strongNumbers.length) parts.push(`fortes ${strongNumbers.map((item) => item.number).join(", ")}`);
  if (strongCombinations.length) parts.push(`combo ${strongCombinations[0].numbers.join("-")}`);
  return parts.length ? parts.join(" | ") : "Sem tendencia dominante";
}

function runBacktestForProfile(contests, weights, recentWindow, minTrain = 30) {
  const ordered = [...contests].sort((a, b) => a.contest - b.contest);
  const simulations = [];

  for (let index = minTrain; index < ordered.length; index += 1) {
    const pastWindow = ordered.slice(0, index).sort((a, b) => b.contest - a.contest);
    const targetContest = ordered[index];
    const baseAnalysis = buildNumberAnalysis(pastWindow, Math.min(recentWindow, pastWindow.length), weights);
    const analysis = enrichScores(baseAnalysis, weights);
    const bet15 = analysis.slice(0, 15).map((item) => item.number);
    const hits = bet15.filter((number) => targetContest.numbers.includes(number));
    simulations.push({
      targetContest: targetContest.contest,
      bet15,
      hitCount: hits.length
    });
  }

  const distribution = simulations.reduce((accumulator, item) => {
    accumulator[item.hitCount] = (accumulator[item.hitCount] || 0) + 1;
    return accumulator;
  }, {});

  return {
    profileId: weights.id,
    label: weights.label,
    simulations,
    averageHits: simulations.length ? average(simulations.map((item) => item.hitCount)) : 0,
    bestHit: simulations.length ? Math.max(...simulations.map((item) => item.hitCount)) : 0,
    distribution
  };
}

function runBacktestSuite(contests, recentWindow, filters) {
  const eligible = contests.filter((contest) => {
    if (filters.backtestStartDate && contest.date < filters.backtestStartDate) return false;
    if (filters.backtestEndDate && contest.date > filters.backtestEndDate) return false;
    return true;
  });

  if (!eligible.length) {
    return {
      bestProfile: WEIGHT_PROFILES[0],
      summary: [],
      simulations: [],
      averageHits: 0,
      baseline: null
    };
  }

  const summary = WEIGHT_PROFILES.map((profile) => runBacktestForProfile(eligible, profile, recentWindow, filters.backtestMinTrain))
    .sort((a, b) => b.averageHits - a.averageHits || b.bestHit - a.bestHit);

  const winner = summary[0];
  const baseline = summary.find((item) => item.profileId === WEIGHT_PROFILES[0].id) || null;
  const bestProfile = WEIGHT_PROFILES.find((profile) => profile.id === winner.profileId) || WEIGHT_PROFILES[0];

  return {
    bestProfile,
    summary,
    simulations: winner.simulations,
    averageHits: winner.averageHits,
    baseline
  };
}

function createTags(items) {
  return items.length ? `<div class="tag-list">${items.map((item) => `<span class="tag">${item}</span>`).join("")}</div>` : `<span class="muted">Sem dados suficientes.</span>`;
}

function scoreLabel(score) {
  if (score >= 70) return "score-high";
  if (score >= 45) return "score-mid";
  return "score-low";
}

function getRowIndex(number) {
  return Math.floor((number - 1) / 5);
}

function getColIndex(number) {
  return (number - 1) % 5;
}

function parseTargetOddCount(label) {
  const match = String(label || "").match(/(\d+)\s+impares/i);
  return match ? Number(match[1]) : 8;
}

function buildTop3SystemSequences(analysis, setAnalysis) {
  const templates = [
    { id: "principal", label: "Principal", anchors: 6, poolSize: 18, oddSlack: 1, rowSlack: 1, colSlack: 1, variationBias: 0.05 },
    { id: "balanceada", label: "Balanceada", anchors: 4, poolSize: 20, oddSlack: 1, rowSlack: 1, colSlack: 1, variationBias: 0.22 },
    { id: "variacao", label: "Variacao", anchors: 3, poolSize: 22, oddSlack: 2, rowSlack: 2, colSlack: 2, variationBias: 0.35 }
  ];
  const targetOdd = parseTargetOddCount(setAnalysis?.dominantOddEven);
  const targetRows = (setAnalysis?.rowAverages || [3, 3, 3, 3, 3]).map((value) => Math.round(value || 3));
  const targetCols = (setAnalysis?.colAverages || [3, 3, 3, 3, 3]).map((value) => Math.round(value || 3));
  const existingSignatures = [];

  return templates.map((template, templateIndex) => {
    const pool = analysis.slice(0, template.poolSize);
    const chosen = new Map();
    const rowCounts = [0, 0, 0, 0, 0];
    const colCounts = [0, 0, 0, 0, 0];
    let oddCount = 0;

    pool.slice(0, template.anchors).forEach((item) => {
      if (chosen.has(item.number)) return;
      chosen.set(item.number, item);
      rowCounts[getRowIndex(item.number)] += 1;
      colCounts[getColIndex(item.number)] += 1;
      oddCount += item.number % 2 ? 1 : 0;
    });

    while (chosen.size < 15) {
      let bestCandidate = null;

      pool.forEach((item, index) => {
        if (chosen.has(item.number)) return;
        const rowIndex = getRowIndex(item.number);
        const colIndex = getColIndex(item.number);
        const nextOdd = oddCount + (item.number % 2 ? 1 : 0);
        const oddPenalty = Math.max(0, Math.abs(nextOdd - targetOdd) - template.oddSlack) * 8;
        const rowPenalty = Math.max(0, (rowCounts[rowIndex] + 1) - (targetRows[rowIndex] + template.rowSlack)) * 7;
        const colPenalty = Math.max(0, (colCounts[colIndex] + 1) - (targetCols[colIndex] + template.colSlack)) * 6;
        const rankingPenalty = index * template.variationBias;
        const similarityPenalty = existingSignatures.reduce((penalty, signature) => penalty + (signature.includes(item.number) ? 1.1 : 0), 0);
        const candidateScore = item.finalScore - oddPenalty - rowPenalty - colPenalty - rankingPenalty - similarityPenalty;

        if (!bestCandidate || candidateScore > bestCandidate.candidateScore) {
          bestCandidate = { ...item, candidateScore };
        }
      });

      if (!bestCandidate) break;
      chosen.set(bestCandidate.number, bestCandidate);
      rowCounts[getRowIndex(bestCandidate.number)] += 1;
      colCounts[getColIndex(bestCandidate.number)] += 1;
      oddCount += bestCandidate.number % 2 ? 1 : 0;
    }

    const numbers = [...chosen.keys()].sort((a, b) => a - b).slice(0, 15);
    existingSignatures.push(numbers);
    const averageScore = average(numbers.map((number) => analysis.find((item) => item.number === number)?.finalScore || 0));

    return {
      id: template.id,
      label: `Top ${templateIndex + 1} ${template.label}`,
      numbers,
      score: Number(averageScore.toFixed(2)),
      oddCount,
      evenCount: 15 - oddCount
    };
  }).filter((sequence) => sequence.numbers.length === 15);
}

function buildPredictionSnapshot(analysis, strongNumbers, strongCombinations, sourceContests, setAnalysis) {
  const latestContest = sourceContests[0];
  const targetContest = latestOfficialResult?.nextContest || (latestContest ? latestContest.contest + 1 : null);
  if (!latestContest || !targetContest) return null;
  const top3Sequences = buildTop3SystemSequences(analysis, setAnalysis);
  return {
    id: String(targetContest),
    generatedAt: new Date().toISOString(),
    sourceContest: latestContest.contest,
    sourceDate: latestContest.dateText,
    targetContest,
    systemBet15: analysis.slice(0, 15).map((item) => item.number),
    top3Sequences,
    strongestNumbers: strongNumbers.map((item) => item.number),
    topTenNumbers: analysis.slice(0, 10).map((item) => item.number),
    combinations: strongCombinations.slice(0, 3).map((combo) => ({ size: combo.size, numbers: combo.numbers, score: Number(combo.combinedScore.toFixed(2)) })),
    evaluation: null
  };
}

function upsertPredictionSnapshot(snapshot) {
  if (!snapshot) return loadPredictionHistory();
  const history = loadPredictionHistory();
  const index = history.findIndex((item) => String(item.targetContest) === String(snapshot.targetContest));
  if (index >= 0) {
    history[index] = { ...history[index], ...snapshot, evaluation: history[index].evaluation || snapshot.evaluation };
  } else {
    history.unshift(snapshot);
  }
  savePredictionHistory(history);
  return history;
}

function evaluatePredictionsWithResult(resultContest) {
  const history = loadPredictionHistory().map((entry) => {
    if (String(entry.targetContest) !== String(resultContest.contest) || entry.evaluation) return entry;
    const systemBetHits = (entry.systemBet15 || []).filter((number) => resultContest.numbers.includes(number));
    const top3Results = (entry.top3Sequences || []).map((sequence) => {
      const hits = sequence.numbers.filter((number) => resultContest.numbers.includes(number));
      return {
        ...sequence,
        hits,
        hitCount: hits.length,
        accuracy: Number(((hits.length / 15) * 100).toFixed(1))
      };
    }).sort((a, b) => b.hitCount - a.hitCount || b.score - a.score);
    const strongHits = entry.strongestNumbers.filter((number) => resultContest.numbers.includes(number));
    const topTenHits = entry.topTenNumbers.filter((number) => resultContest.numbers.includes(number));
    const bestCombination = (entry.combinations || []).map((combo) => ({ ...combo, hits: combo.numbers.filter((number) => resultContest.numbers.includes(number)) })).sort((a, b) => b.hits.length - a.hits.length || b.score - a.score)[0] || null;
    return {
      ...entry,
      evaluation: {
        evaluatedAt: new Date().toISOString(),
        resultContest: resultContest.contest,
        resultDate: resultContest.dateText,
        hitCountSystemBet: systemBetHits.length,
        hitSystemBetNumbers: systemBetHits,
        top3Results,
        bestTop3Sequence: top3Results[0] || null,
        hitCountStrong: strongHits.length,
        hitStrongNumbers: strongHits,
        hitCountTopTen: topTenHits.length,
        hitTopTenNumbers: topTenHits,
        bestCombination
      }
    };
  });
  savePredictionHistory(history);
  return history;
}

function parseManualNumbers(rawText) {
  const numbers = rawText.trim().split(/\s+/).map(Number).filter((number) => number >= 1 && number <= 25);
  const unique = [...new Set(numbers)].sort((a, b) => a - b);
  return unique.length === 15 ? unique : [];
}

function parseManualSequenceLines(rawText) {
  return rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => parseManualNumbers(line))
    .filter((numbers) => numbers.length)
    .slice(0, 10);
}

function buildManualUserName(batchId, sequenceIndex) {
  return `manual::${batchId}::${sequenceIndex}`;
}

function parseManualUserName(userName) {
  if (!userName || !String(userName).startsWith("manual::")) {
    return {
      batchId: null,
      sequenceIndex: 1,
      sequenceLabel: "Sequencia 1"
    };
  }

  const [, batchId, rawIndex] = String(userName).split("::");
  const sequenceIndex = Number(rawIndex) || 1;
  return {
    batchId,
    sequenceIndex,
    sequenceLabel: `Sequencia ${sequenceIndex}`
  };
}

function upsertManualBet(entry) {
  const history = loadManualBetHistory();
  const entryKey = entry.id ? String(entry.id) : null;
  const index = entryKey ? history.findIndex((item) => String(item.id) === entryKey) : -1;
  if (index >= 0) {
    history[index] = {
      ...history[index],
      ...entry,
      evaluation: history[index].evaluation || entry.evaluation || null
    };
  } else {
    history.unshift(entry);
  }
  saveManualBetHistory(history);
  return history;
}

function getBestManualSequence(entries) {
  return [...entries]
    .sort((a, b) => (b.evaluation?.hitCount || 0) - (a.evaluation?.hitCount || 0) || (a.sequenceIndex || 99) - (b.sequenceIndex || 99))[0] || null;
}

function getLatestManualBatch(history, evaluated) {
  const filtered = history.filter((entry) => (evaluated ? Boolean(entry.evaluation) : !entry.evaluation));
  if (!filtered.length) return null;

  const groups = filtered.reduce((accumulator, entry) => {
    const key = entry.batchId || `${entry.targetContest}-${entry.createdAt}`;
    if (!accumulator[key]) accumulator[key] = [];
    accumulator[key].push(entry);
    return accumulator;
  }, {});

  return Object.values(groups)
    .sort((a, b) => new Date(b[0].createdAt || 0) - new Date(a[0].createdAt || 0))[0]
    .sort((a, b) => (a.sequenceIndex || 99) - (b.sequenceIndex || 99));
}

function evaluateManualBetsWithResult(resultContest) {
  const history = loadManualBetHistory().map((entry) => {
    if (String(entry.targetContest) !== String(resultContest.contest) || entry.evaluation) return entry;
    const hits = entry.numbers.filter((number) => resultContest.numbers.includes(number));
    return {
      ...entry,
      evaluation: {
        evaluatedAt: new Date().toISOString(),
        resultContest: resultContest.contest,
        resultDate: resultContest.dateText,
        hitCount: hits.length,
        hitNumbers: hits
      }
    };
  });
  saveManualBetHistory(history);
  return history;
}

function renderSummary(contests, strongNumbers, trendText) {
  elements.summaryContests.textContent = String(contests.length);
  elements.summaryDateRange.textContent = contests.length ? `${formatDateBr(contests[contests.length - 1].date)} a ${formatDateBr(contests[0].date)}` : "-";
  elements.summaryStrong.textContent = strongNumbers.length ? strongNumbers.map((item) => String(item.number).padStart(2, "0")).join(" - ") : "-";
  elements.summaryTrend.textContent = trendText || "-";
}

function renderAutomationSummary(history) {
  const syncMeta = loadSyncMeta();
  const evaluated = history.filter((entry) => entry.evaluation);
  const pending = history.filter((entry) => !entry.evaluation);
  const avgSystemBetAccuracy = evaluated.length ? average(evaluated.map((entry) => ((entry.evaluation.hitCountSystemBet || 0) / 15) * 100)).toFixed(1) : "0.0";
  elements.automationSummary.innerHTML = `
    <article class="report-card">
      <strong>Ultima sincronizacao</strong>
      <p>${syncMeta.lastContest ? `Concurso ${syncMeta.lastContest} em ${syncMeta.lastDate}` : "Sem sincronizacao oficial ainda."}</p>
      ${createTags([`Ultima checagem ${formatDateTimeIso(syncMeta.lastSyncAt)}`])}
    </article>
    <article class="report-card">
      <strong>Desempenho medio</strong>
      <p>${evaluated.length} previsoes avaliadas. Media nos fortes: ${evaluated.length ? average(evaluated.map((entry) => entry.evaluation.hitCountStrong)).toFixed(2) : "0.00"}.</p>
      ${createTags([`Pendentes ${pending.length}`, `Top 10 medio ${evaluated.length ? average(evaluated.map((entry) => entry.evaluation.hitCountTopTen)).toFixed(2) : "0.00"}`, `Acuracia 15 nums ${avgSystemBetAccuracy}%`])}
    </article>
    <article class="report-card">
      <strong>Fluxo diario</strong>
      <p>Sincroniza resultado oficial, mede a aposta do dia e salva a nova previsao automaticamente.</p>
      ${createTags(["Sincroniza", "Compara", "Aprende", "Regera"])}
    </article>
  `;
}

function renderLastComparison(history) {
  const latestEvaluated = history.find((entry) => entry.evaluation);
  const pending = history.find((entry) => !entry.evaluation);
  const manualHistory = loadManualBetHistory();
  const latestManualBatch = getLatestManualBatch(manualHistory, true);
  const pendingManualBatch = getLatestManualBatch(manualHistory, false);
  const bestLatestManual = latestManualBatch ? getBestManualSequence(latestManualBatch) : null;
  if (!latestEvaluated && !pending) {
    elements.lastComparison.innerHTML = "";
  }

  const scoreboardCard = latestEvaluated || bestLatestManual
    ? `
      <article class="report-card">
        <strong>Placar do ultimo resultado oficial</strong>
        <p>Comparacao direta entre a aposta principal do sistema, o melhor Top 3 e a sua melhor sequencia prevista.</p>
        ${createTags([
          `Sistema ${latestEvaluated?.evaluation?.hitCountSystemBet ?? 0} acertos`,
          `Melhor Top 3 ${latestEvaluated?.evaluation?.bestTop3Sequence?.hitCount ?? 0} acertos`,
          `Manual ${bestLatestManual?.evaluation?.hitCount ?? 0} acertos`
        ])}
      </article>
    `
    : "";

  elements.lastComparison.innerHTML = [
    scoreboardCard,
    latestEvaluated ? `
      <article class="report-card">
        <strong>Aposta do sistema</strong>
        <p>Concurso ${latestEvaluated.evaluation.resultContest} de ${latestEvaluated.evaluation.resultDate} comparado com a previsao automatica.</p>
        ${createTags([`15 numeros ${latestEvaluated.evaluation.hitCountSystemBet}`, `Acuracia ${(((latestEvaluated.evaluation.hitCountSystemBet || 0) / 15) * 100).toFixed(1)}%`, ...(latestEvaluated.evaluation.hitSystemBetNumbers || []).map((number) => `Sistema acertou ${formatNumber(number)}`)])}
      </article>
      <article class="report-card">
        <strong>Top 3 do sistema</strong>
        <p>${latestEvaluated.evaluation.bestTop3Sequence ? `${latestEvaluated.evaluation.bestTop3Sequence.label} foi a melhor sequencia do sistema nessa rodada.` : "Sem Top 3 registrado nessa previsao."}</p>
        ${createTags((latestEvaluated.evaluation.top3Results || []).length
          ? latestEvaluated.evaluation.top3Results.map((sequence) => `${sequence.label}: ${sequence.hitCount} acertos`)
          : ["Top 3 indisponivel"]) }
      </article>
      <article class="report-card">
        <strong>Melhor combinacao do sistema</strong>
        <p>${latestEvaluated.evaluation.bestCombination ? `${latestEvaluated.evaluation.bestCombination.numbers.join("-")} fez ${latestEvaluated.evaluation.bestCombination.hits.length} acertos.` : "Sem combinacao registrada."}</p>
        ${createTags(latestEvaluated.evaluation.bestCombination?.hits?.length ? latestEvaluated.evaluation.bestCombination.hits.map((number) => `Saiu ${formatNumber(number)}`) : ["Sem acertos na combinacao"])}
      </article>
    ` : "",
    latestManualBatch ? `
      <article class="report-card">
        <strong>Minhas sequencias avaliadas</strong>
        <p>Comparacao entre as sequencias que voce previu para o concurso ${bestLatestManual?.evaluation?.resultContest || latestManualBatch[0].targetContest}.</p>
        ${createTags(latestManualBatch.map((entry) => `${entry.sequenceLabel || "Sequencia"}: ${entry.evaluation?.hitCount || 0} acertos`))}
      </article>
      <article class="report-card">
        <strong>Melhor sequencia manual</strong>
        <p>${bestLatestManual ? `${bestLatestManual.sequenceLabel} foi a melhor das suas previsoes.` : "Nenhuma sequencia manual avaliada."}</p>
        ${createTags(bestLatestManual?.evaluation?.hitNumbers?.length ? bestLatestManual.evaluation.hitNumbers.map((number) => `Manual acertou ${formatNumber(number)}`) : ["Manual sem acertos"])}
      </article>
    ` : "",
    pending ? `
      <article class="report-card">
        <strong>Nova aposta do sistema</strong>
        <p>Previsao pronta para o concurso ${pending.targetContest} gerada em ${formatDateTimeIso(pending.generatedAt)}.</p>
        ${createTags((pending.systemBet15 || pending.strongestNumbers).map((number) => `Sistema ${formatNumber(number)}`))}
      </article>
      <article class="report-card">
        <strong>Top 3 aguardando resultado</strong>
        <p>As tres sequencias mais fortes do sistema para o concurso ${pending.targetContest}.</p>
        ${createTags((pending.top3Sequences || []).length
          ? pending.top3Sequences.map((sequence) => `${sequence.label}: ${sequence.numbers.map(formatNumber).join("-")}`)
          : ["Top 3 indisponivel"])}
      </article>
    ` : "",
    pendingManualBatch ? `
      <article class="report-card">
        <strong>Minhas sequencias aguardando resultado</strong>
        <p>Suas previsoes estao salvas para o concurso ${pendingManualBatch[0].targetContest}.</p>
        ${createTags(pendingManualBatch.map((entry) => `${entry.sequenceLabel || "Sequencia"}: ${entry.numbers.map(formatNumber).join("-")}`))}
      </article>
    ` : "",
    latestOfficialResult ? `
      <article class="report-card">
        <strong>Ultimo resultado oficial</strong>
        <p>Concurso ${latestOfficialResult.contest} em ${latestOfficialResult.dateText}.</p>
        ${createTags(latestOfficialResult.numbers.map((number) => formatNumber(number)))}
      </article>
    ` : ""
  ].join("") || `<div class="empty-state">Ainda nao ha previsoes suficientes para comparar.</div>`;
}

function renderPredictionHistory(history) {
  if (!history.length) {
    elements.predictionHistory.innerHTML = `<div class="empty-state">Nenhuma previsao registrada ainda.</div>`;
    return;
  }
  elements.predictionHistory.innerHTML = history.slice(0, 8).map((entry) => `
    <article class="analysis-card">
      <strong>
        Concurso alvo ${entry.targetContest}
        <small class="${entry.evaluation ? "history-hit" : "history-pending"}">${entry.evaluation ? `Avaliacao concluida em ${entry.evaluation.resultContest}` : "Aguardando resultado oficial"}</small>
      </strong>
      <p>Gerada em ${formatDateTimeIso(entry.generatedAt)} a partir do concurso ${entry.sourceContest}.</p>
      ${createTags((entry.systemBet15 || entry.strongestNumbers).map((number) => `N${formatNumber(number)}`))}
      <p>${entry.evaluation ? `15 numeros: ${entry.evaluation.hitCountSystemBet} acertos (${(((entry.evaluation.hitCountSystemBet || 0) / 15) * 100).toFixed(1)}%) | Melhor Top 3: ${entry.evaluation.bestTop3Sequence?.hitCount || 0}` : `Top 3 ${(entry.top3Sequences || []).map((sequence) => `${sequence.label}: ${sequence.numbers.map(formatNumber).join("-")}`).join(" | ") || "ainda nao gerado"}`}</p>
    </article>
  `).join("");
}

function renderManualBetHistory(history) {
  if (!history.length) {
    elements.manualBetHistory.innerHTML = `<div class="empty-state">Nenhuma previsao manual registrada ainda.</div>`;
    return;
  }
  elements.manualBetHistory.innerHTML = history.slice(0, 6).map((entry) => `
    <article class="analysis-card">
      <div class="sequence-title">
        <strong>
          ${entry.sequenceLabel || "Sequencia manual"} para o concurso ${entry.targetContest}
          <small class="${entry.evaluation ? "history-hit" : "history-pending"}">${entry.evaluation ? `Avaliacao: ${entry.evaluation.hitCount} acertos` : "Aguardando resultado oficial"}</small>
        </strong>
        <span class="sequence-badge">${entry.sequenceLabel || "Seq"}</span>
      </div>
      <p>Salva em ${formatDateTimeIso(entry.createdAt)}.</p>
      ${createTags(entry.numbers.map((number) => `N${formatNumber(number)}`))}
      <p>${entry.evaluation ? `Numeros acertados: ${entry.evaluation.hitNumbers.map((number) => formatNumber(number)).join(", ") || "nenhum"}` : "Sequencia manual pendente de comparacao."}</p>
    </article>
  `).join("");
}

function renderBacktestSummary(backtest) {
  if (!backtest.summary.length) {
    elements.backtestSummary.innerHTML = `<div class="empty-state">Sao necessarios pelo menos 40 concursos filtrados para rodar o backtest historico.</div>`;
    return;
  }

  const winner = backtest.summary[0];
  const baseline = backtest.baseline;
  const gain = baseline ? (winner.averageHits - baseline.averageHits).toFixed(2) : "0.00";
  const distributionTags = Object.entries(winner.distribution)
    .sort((a, b) => Number(b[0]) - Number(a[0]))
    .slice(0, 8)
    .map(([hits, count]) => `${hits} acertos: ${count}`);

  elements.backtestSummary.innerHTML = `
    <article class="report-card">
      <strong>Melhor perfil atual</strong>
      <p>O sistema escolheu o perfil com melhor media historica no backtest.</p>
      ${createTags([winner.label, `Media ${winner.averageHits.toFixed(2)}`, `Pico ${winner.bestHit}`])}
    </article>
    <article class="report-card">
      <strong>Vencedor x padrao</strong>
      <p>Comparacao direta entre o perfil vencedor do backtest e o perfil equilibrado padrao.</p>
      ${createTags([
        `Vencedor ${winner.label}: ${winner.averageHits.toFixed(2)}`,
        baseline ? `Padrao ${baseline.label}: ${baseline.averageHits.toFixed(2)}` : "Padrao indisponivel",
        `Ganho ${gain}`
      ])}
    </article>
    <article class="report-card">
      <strong>Ranking de perfis</strong>
      <p>Comparativo entre os pesos avaliados concurso a concurso.</p>
      ${createTags(backtest.summary.map((item) => `${item.label}: ${item.averageHits.toFixed(2)}`))}
    </article>
    <article class="report-card">
      <strong>Distribuicao do perfil vencedor</strong>
      <p>Frequencia dos acertos obtidos no historico testado.</p>
      ${createTags(distributionTags)}
    </article>
    <article class="report-card">
      <strong>Janela do backtest</strong>
      <p>Quantidade de simulacoes validas consideradas no ajuste do sistema.</p>
      ${createTags([
        `Simulacoes ${winner.simulations.length}`,
        `Media ${winner.averageHits.toFixed(2)}`,
        `Melhor pico ${winner.bestHit}`
      ])}
    </article>
  `;
}

function buildCumulativeAverageSeries(simulations) {
  const series = [];
  let total = 0;
  simulations.forEach((item, index) => {
    total += item.hitCount;
    series.push({
      label: String(item.targetContest),
      value: Number((total / (index + 1)).toFixed(2))
    });
  });
  return series;
}

function buildHitDistribution(simulations) {
  return [10, 11, 12, 13, 14, 15].map((hits) => ({
    label: String(hits),
    value: simulations.filter((item) => item.hitCount === hits).length
  }));
}

function createComparisonBars(title, description, leftLabel, leftValue, rightLabel, rightValue) {
  const max = Math.max(leftValue, rightValue, 1);
  return `
    <article class="chart-card">
      <strong>${title}</strong>
      <p>${description}</p>
      <div class="bars">
        <div class="bar-row">
          <span>${leftLabel}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${(leftValue / max) * 100}%"></div></div>
          <span>${leftValue.toFixed(2)}</span>
        </div>
        <div class="bar-row">
          <span>${rightLabel}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${(rightValue / max) * 100}%; background: linear-gradient(90deg, #18b364, #0ea75a);"></div></div>
          <span>${rightValue.toFixed(2)}</span>
        </div>
      </div>
    </article>
  `;
}

function renderBacktestCharts(backtest) {
  if (!backtest.summary.length) {
    elements.backtestCharts.innerHTML = "";
    return;
  }

  const winner = backtest.summary[0];
  const baseline = backtest.baseline;
  const curveItems = buildCumulativeAverageSeries(winner.simulations).filter((_, index, array) => {
    const step = Math.max(1, Math.floor(array.length / 10));
    return index % step === 0 || index === array.length - 1;
  });
  const hitDistribution = buildHitDistribution(winner.simulations).filter((item) => item.value > 0);

  elements.backtestCharts.innerHTML = [
    createBarChart(
      "Curva da media de acertos",
      "Evolucao acumulada da media de acertos do perfil vencedor ao longo do backtest.",
      curveItems,
      (value) => value.toFixed(2)
    ),
    createBarChart(
      "Distribuicao 10 a 15 acertos",
      "Quantidade de ocorrencias por faixa de acerto no backtest do perfil vencedor.",
      hitDistribution
    ),
    baseline
      ? createComparisonBars(
          "Vencedor x padrao",
          "Comparacao direta da media historica entre o perfil vencedor e o perfil equilibrado padrao.",
          baseline.label,
          baseline.averageHits,
          winner.label,
          winner.averageHits
        )
      : ""
  ].join("");
}

function renderReport(contests, analysis, setAnalysis, timeAnalysis, strongNumbers, strongCombinations, backtest) {
  const evaluatedHistory = loadPredictionHistory().filter((entry) => entry.evaluation);
  const predictiveAccuracy = evaluatedHistory.length ? average(evaluatedHistory.map((entry) => ((entry.evaluation.hitCountSystemBet || 0) / 15) * 100)).toFixed(1) : "0.0";
  const winner = backtest?.summary?.[0];
  const gain = winner && backtest?.baseline ? (winner.averageHits - backtest.baseline.averageHits).toFixed(2) : "0.00";
  const top3Sequences = buildTop3SystemSequences(analysis, setAnalysis);
  elements.finalReport.innerHTML = `
    <article class="report-card">
      <strong>Aposta principal do dia</strong>
      <p>Os 15 numeros da aposta do sistema para o proximo concurso.</p>
      ${createTags(analysis.slice(0, 15).map((item) => `N${formatNumber(item.number)}`))}
    </article>
    <article class="report-card">
      <strong>Porcentagem de acerto da previsao</strong>
      <p>Media historica da aposta completa do sistema nas previsoes ja avaliadas.</p>
      ${createTags([`Acuracia media ${predictiveAccuracy}%`, `Top 4 ${strongNumbers.map((item) => formatNumber(item.number)).join("-")}`, winner ? `Perfil ${winner.label}` : "Perfil padrao", `Ganho vs padrao ${gain}`])}
    </article>
    ${top3Sequences.map((sequence) => `
      <article class="report-card">
        <strong>${sequence.label}</strong>
        <p>Sequencia candidata do sistema para o proximo concurso com score medio ${sequence.score.toFixed(2)}.</p>
        ${createTags([`Impares ${sequence.oddCount}`, `Pares ${sequence.evenCount}`, ...sequence.numbers.map((number) => `N${formatNumber(number)}`)])}
      </article>
    `).join("")}
    <article class="report-card">
      <strong>Comparacao pronta</strong>
      <p>Salve suas sequencias previstas e o sistema vai comparar a sua melhor leitura com o Top 3 quando sair o resultado oficial.</p>
      ${createTags(top3Sequences.map((sequence) => `${sequence.label}: ${sequence.numbers.slice(0, 5).map(formatNumber).join("-")}...`))}
    </article>
    <article class="report-card">
      <strong>Motivos principais</strong>
      <p>Padrao impar/par: ${setAnalysis.dominantOddEven}. Repeticao media do concurso anterior: ${setAnalysis.averageRepetition}. Tendencia: ${buildTrendText(setAnalysis, timeAnalysis, strongNumbers, strongCombinations)}.</p>
      ${createTags(timeAnalysis.equivalentWeeks.strongestShiftNumbers.map((item) => `Equiv ${formatNumber(item.number)} (${item.delta.toFixed(2)})`))}
    </article>
  `;
}

function renderHighlights(strongNumbers) {
  elements.numberHighlights.innerHTML = strongNumbers.map((item, index) => `
    <article class="highlight-card">
      <strong>${index + 1}. Numero ${String(item.number).padStart(2, "0")}</strong>
      <p>Probabilidade estimada ${formatPercent(item.estimatedProbability)} com score ${item.finalScore.toFixed(1)}.</p>
      ${createTags([`Freq ${item.totalFrequency}`, `Recente ${item.recentFrequency}`, `Atraso ${item.delay}`, `Ciclo ${item.cycleStatus}`])}
    </article>
  `).join("");
}

function renderSetAnalysis(setAnalysis) {
  elements.setAnalysis.innerHTML = `
    <article class="analysis-card">
      <strong>Impares x pares</strong>
      <p>${setAnalysis.dominantOddEven}</p>
    </article>
    <article class="analysis-card">
      <strong>Linhas do volante</strong>
      <p>${setAnalysis.rowAverages.map((value, index) => `L${index + 1}: ${value}`).join(" | ")}</p>
    </article>
    <article class="analysis-card">
      <strong>Colunas do volante</strong>
      <p>${setAnalysis.colAverages.map((value, index) => `C${index + 1}: ${value}`).join(" | ")}</p>
    </article>
    <article class="analysis-card">
      <strong>Repeticoes</strong>
      <p>Media ${setAnalysis.averageRepetition} e pico ${setAnalysis.maxRepetition}.</p>
    </article>
    <article class="analysis-card">
      <strong>Jogos similares</strong>
      <p>${setAnalysis.reference ? `Referencia ${setAnalysis.reference.contest}.` : "Sem referencia."}<br>${setAnalysis.similarGames.map((game) => `C${game.contest}: ${game.sharedCount}`).join(" | ") || "Sem dados."}</p>
    </article>
  `;
}

function renderTimeAnalysis(timeAnalysis) {
  const weekdayCards = timeAnalysis.perWeekday.map((item) => `
    <article class="analysis-card">
      <strong>${item.label}</strong>
      <p>${item.contests} concursos filtrados.</p>
      ${createTags(item.highlights.map((entry) => `${String(entry.number).padStart(2, "0")} (${entry.frequency})`))}
    </article>
  `).join("");
  const eventCards = `
    <article class="analysis-card">
      <strong>Semanas com evento</strong>
      <p>${timeAnalysis.holidayGames} concursos em semanas especiais.</p>
      ${createTags(timeAnalysis.holidayLeaders.map((number) => `N${String(number).padStart(2, "0")}`))}
    </article>
    <article class="analysis-card">
      <strong>Semanas normais</strong>
      <p>${timeAnalysis.regularGames} concursos regulares.</p>
      ${createTags(timeAnalysis.regularLeaders.map((number) => `N${String(number).padStart(2, "0")}`))}
    </article>
    <article class="analysis-card">
      <strong>Equivalencia anterior</strong>
      <p>${timeAnalysis.equivalentWeeks.holidayReferenceCount} concursos com evento comparados com ${timeAnalysis.equivalentWeeks.equivalentSamples} amostras equivalentes.</p>
      ${createTags(timeAnalysis.equivalentWeeks.strongestShiftNumbers.map((item) => `N${String(item.number).padStart(2, "0")} (${item.delta.toFixed(2)})`))}
    </article>
  `;
  elements.timeAnalysis.innerHTML = weekdayCards + eventCards;
}

function createBarChart(title, description, items, formatter = (value) => value) {
  const max = Math.max(...items.map((item) => item.value), 1);
  return `
    <article class="chart-card">
      <strong>${title}</strong>
      <p>${description}</p>
      <div class="bars">
        ${items.map((item) => `
          <div class="bar-row">
            <span>${item.label}</span>
            <div class="bar-track"><div class="bar-fill" style="width:${(item.value / max) * 100}%"></div></div>
            <span>${formatter(item.value)}</span>
          </div>
        `).join("")}
      </div>
    </article>
  `;
}

function renderCharts(analysis, setAnalysis) {
  const repetitionDistribution = Array.from({ length: 16 }, (_, count) => ({ label: String(count), value: setAnalysis.repetitionCounts.filter((item) => item === count).length })).filter((item) => item.value > 0);
  elements.chartsArea.innerHTML = [
    createBarChart("Frequencia total", "Numeros com maior presenca no periodo.", analysis.slice(0, 8).map((item) => ({ label: String(item.number).padStart(2, "0"), value: item.totalFrequency }))),
    createBarChart("Atraso controlado", "Menores atrasos entre os mais fortes.", [...analysis].sort((a, b) => a.delay - b.delay || b.finalScore - a.finalScore).slice(0, 8).map((item) => ({ label: String(item.number).padStart(2, "0"), value: item.delay }))),
    createBarChart("Score final", "Convergencia consolidada da leitura.", analysis.slice(0, 8).map((item) => ({ label: String(item.number).padStart(2, "0"), value: Number(item.finalScore.toFixed(1)) })), (value) => value.toFixed(1)),
    repetitionDistribution.length ? createBarChart("Repeticao do anterior", "Distribuicao das repeticoes do concurso anterior.", repetitionDistribution) : ""
  ].join("");
}

function renderNumberTable(analysis) {
  elements.numberTableBody.innerHTML = analysis.map((item) => `
    <tr>
      <td><strong>${String(item.number).padStart(2, "0")}</strong></td>
      <td>${item.totalFrequency}</td>
      <td>${item.recentFrequency}</td>
      <td>${item.delay}</td>
      <td>${item.weeklyAverage.toFixed(2)}</td>
      <td>${item.monthlyAverage.toFixed(2)}</td>
      <td>${formatPercent(item.estimatedProbability)}</td>
      <td>${item.cycleStatus}</td>
      <td><span class="score-badge ${scoreLabel(item.finalScore)}">${item.finalScore.toFixed(1)}</span></td>
    </tr>
  `).join("");
}

function updateLiveStatus() {
  const syncMeta = loadSyncMeta();
  elements.liveMonitorStatus.textContent = autoSyncHandle ? "Monitoramento automatico ativo" : "Monitoramento inativo";
  elements.liveMonitorMeta.textContent = syncMeta.lastSyncAt ? `Ultima checagem em ${formatDateTimeIso(syncMeta.lastSyncAt)}.` : "Aguardando primeira checagem oficial.";
  elements.liveLastContest.textContent = latestOfficialResult ? `Concurso ${latestOfficialResult.contest}` : "-";
  elements.liveLastContestMeta.textContent = latestOfficialResult ? `${latestOfficialResult.dateText} | numeros ${latestOfficialResult.numbers.map((n) => String(n).padStart(2, "0")).join(" ")}` : "Nenhum resultado sincronizado ainda.";
  const history = loadPredictionHistory();
  const pending = history.find((entry) => !entry.evaluation);
  elements.liveNextAction.textContent = pending ? `Acompanhar concurso ${pending.targetContest}` : "Gerar proxima aposta";
  elements.liveNextActionMeta.textContent = pending ? `Aposta do dia registrada em ${formatDateTimeIso(pending.generatedAt)}.` : "Sincronize ou gere a primeira previsao.";
}

function clearOutputs() {
  elements.automationSummary.innerHTML = `<div class="empty-state">Aguardando sincronizacao automatica ou manual.</div>`;
  elements.backtestSummary.innerHTML = `<div class="empty-state">O backtest historico aparecera aqui quando houver base suficiente.</div>`;
  elements.backtestCharts.innerHTML = "";
  elements.finalReport.innerHTML = `<div class="empty-state">A proxima aposta gerada aparecera aqui.</div>`;
  elements.lastComparison.innerHTML = `<div class="empty-state">A comparacao da aposta do dia com o ultimo resultado aparecera aqui.</div>`;
  elements.predictionHistory.innerHTML = `<div class="empty-state">Nenhuma previsao registrada ainda.</div>`;
  elements.manualBetHistory.innerHTML = `<div class="empty-state">Nenhuma previsao manual registrada ainda.</div>`;
  elements.numberHighlights.innerHTML = "";
  elements.numberTableBody.innerHTML = "";
  elements.setAnalysis.innerHTML = "";
  elements.timeAnalysis.innerHTML = "";
  elements.chartsArea.innerHTML = "";
  renderSummary([], [], "-");
  updateLiveStatus();
}

function updateStatus(message, isError = false) {
  elements.statusMessage.textContent = message;
  elements.statusMessage.style.color = isError ? "var(--danger)" : "var(--muted)";
}

async function hydrateFromSupabase() {
  if (!hasRemoteDb()) return;

  const [remoteContests, remoteSystemBets, remoteManualBets] = await Promise.all([
    dbListSafe(DB_TABLES.contests, { order: "concurso.desc", pageSize: 400 }),
    dbListSafe(DB_TABLES.systemBets, { order: "concurso_alvo.desc", pageSize: 120 }),
    dbListSafe(DB_TABLES.manualBets, { order: "criada_em.desc", pageSize: 120 })
  ]);

  if (remoteContests.length && !elements.resultsInput.value.trim()) {
    const text = remoteContests
      .sort((a, b) => Number(b.concurso) - Number(a.concurso))
      .map((item) => `${item.concurso} - ${item.data_apuracao_texto} - ${(item.numeros || []).map((number) => String(number).padStart(2, "0")).join(" ")}`)
      .join("\n");
    elements.resultsInput.value = text;
  }

  if (remoteSystemBets.length) {
    const history = remoteSystemBets.map((item) => ({
      id: String(item.concurso_alvo),
      generatedAt: item.gerada_em || item.created_at,
      sourceContest: item.concurso_origem,
      sourceDate: item.data_origem_texto,
      targetContest: item.concurso_alvo,
      systemBet15: item.aposta_15 || [],
      top3Sequences: item.top_3_apostas || [],
      strongestNumbers: item.top_4 || [],
      topTenNumbers: item.top_10 || [],
      combinations: item.combinacoes || [],
      evaluation: item.resultado_concurso ? {
        resultContest: item.resultado_concurso,
        hitCountSystemBet: item.acertos_15 || 0,
        hitCountStrong: item.acertos_top_4 || 0,
        hitCountTopTen: item.acertos_top_10 || 0,
        bestCombination: item.acertos_combinacao || null
      } : null
    }));
    savePredictionHistory(history);
  }

  if (remoteManualBets.length) {
    const history = remoteManualBets.map((item) => ({
      ...parseManualUserName(item.usuario_nome),
      id: item.id,
      targetContest: item.concurso_alvo,
      createdAt: item.criada_em || item.created_at,
      userName: item.usuario_nome || "manual",
      numbers: item.numeros || [],
      evaluation: item.resultado_concurso ? {
        resultContest: item.resultado_concurso,
        hitCount: item.acertos || 0,
        hitNumbers: item.numeros_acertados || []
      } : null
    }));
    saveManualBetHistory(history);
  }
}

async function syncOfficialResult({ silent = false } = {}) {
  if (!silent) updateStatus("Sincronizando o resultado oficial...");
  try {
    const response = await fetch(OFFICIAL_API_URL, { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`Falha na API oficial (${response.status})`);
    const payload = await response.json();
    const normalized = normalizeOfficialResult(payload);
    if (!normalized) throw new Error("Resposta oficial invalida.");
    latestOfficialResult = normalized;
    elements.resultsInput.value = mergeContestIntoInput(elements.resultsInput.value.trim(), normalized);
    await persistOfficialContest(normalized);
    saveSyncMeta({ lastSyncAt: new Date().toISOString(), lastContest: normalized.contest, lastDate: normalized.dateText, nextContest: normalized.nextContest });
    const history = evaluatePredictionsWithResult(normalized);
    const manualHistory = evaluateManualBetsWithResult(normalized);
    await Promise.all([
      ...history.filter((entry) => entry.evaluation?.resultContest === normalized.contest).map((entry) => persistSystemSnapshot(entry)),
      ...manualHistory.filter((entry) => entry.evaluation?.resultContest === normalized.contest).map((entry) => persistManualBet(entry)),
      persistSyncLog("sucesso", `Concurso ${normalized.contest} sincronizado com sucesso.`, normalized.contest)
    ]);
    renderAutomationSummary(history);
    renderLastComparison(history);
    renderPredictionHistory(history);
    renderManualBetHistory(manualHistory);
    elements.manualTargetContest.value = String(normalized.nextContest);
    updateLiveStatus();
    if (!silent) updateStatus(`Resultado oficial sincronizado: concurso ${normalized.contest}.`);
    return normalized;
  } catch (error) {
    console.error(error);
    await persistSyncLog("erro", error.message || "Falha na sincronizacao oficial.", null);
    updateLiveStatus();
    if (!silent) updateStatus("Nao foi possivel sincronizar o resultado oficial agora.", true);
    return null;
  }
}

function runAnalysis() {
  const rawText = elements.resultsInput.value.trim();
  if (!rawText) {
    clearOutputs();
    updateStatus("Cole uma base ou carregue o arquivo de exemplo.", true);
    return;
  }
  const parsed = parseResults(rawText);
  if (!parsed.length) {
    clearOutputs();
    updateStatus("Nenhuma linha valida foi reconhecida na base.", true);
    return;
  }
  const filters = getFilters();
  const contests = filterContests(parsed, filters);
  if (!contests.length) {
    clearOutputs();
    updateStatus("Os filtros removeram todos os concursos.", true);
    return;
  }
  const backtest = runBacktestSuite(contests, Math.min(filters.recentWindow, contests.length), filters);
  const selectedWeights = backtest.bestProfile || WEIGHT_PROFILES[0];
  const baseAnalysis = buildNumberAnalysis(contests, Math.min(filters.recentWindow, contests.length), selectedWeights);
  const analysis = enrichScores(baseAnalysis, selectedWeights);
  const strongNumbers = analysis.slice(0, 4);
  const setAnalysis = buildSetAnalysis(contests, filters.referenceContest);
  const strongCombinations = buildStrongNumberCombinations(analysis, setAnalysis);
  const timeAnalysis = buildTimeAnalysis(contests, analysis, filters);
  const trendText = buildTrendText(setAnalysis, timeAnalysis, strongNumbers, strongCombinations);
  const snapshot = buildPredictionSnapshot(analysis, strongNumbers, strongCombinations, contests, setAnalysis);
  const history = upsertPredictionSnapshot(snapshot);
  persistSystemSnapshot(snapshot);

  renderSummary(contests, strongNumbers, trendText);
  renderBacktestSummary(backtest);
  renderBacktestCharts(backtest);
  renderReport(contests, analysis, setAnalysis, timeAnalysis, strongNumbers, strongCombinations, backtest);
  renderLastComparison(history);
  renderAutomationSummary(history);
  renderPredictionHistory(history);
  renderHighlights(strongNumbers);
  renderSetAnalysis(setAnalysis);
  renderTimeAnalysis(timeAnalysis);
  renderCharts(analysis, setAnalysis);
  renderNumberTable(analysis);
  updateLiveStatus();
  updateStatus(`Nova aposta do dia gerada para o concurso ${snapshot?.targetContest || "-"}.`);
}

async function loadSampleData() {
  updateStatus("Carregando base exemplo...");
  try {
    const response = await fetch(SAMPLE_DATA_PATH);
    if (!response.ok) throw new Error(`Falha ao carregar base (${response.status})`);
    const text = await response.text();
    elements.resultsInput.value = text.trim();
    await syncOfficialResult({ silent: true });
    runAnalysis();
  } catch (error) {
    console.error(error);
    updateStatus("Nao foi possivel carregar a base exemplo.", true);
  }
}

function startAutoSync() {
  if (autoSyncHandle) clearInterval(autoSyncHandle);
  autoSyncHandle = setInterval(async () => {
    const previousContest = latestOfficialResult?.contest || loadSyncMeta().lastContest || null;
    const synced = await syncOfficialResult({ silent: true });
    if (synced && String(synced.contest) !== String(previousContest)) {
      runAnalysis();
    }
  }, AUTO_SYNC_INTERVAL_MS);
  updateLiveStatus();
}

elements.btnAnalyze.addEventListener("click", runAnalysis);
elements.btnLoadSample.addEventListener("click", loadSampleData);
elements.btnSyncOfficial.addEventListener("click", async () => {
  const synced = await syncOfficialResult();
  if (synced) runAnalysis();
});
elements.btnReset.addEventListener("click", () => {
  elements.limitInput.value = "120";
  elements.recentWindowInput.value = "15";
  elements.referenceContestInput.value = "";
  elements.startDateInput.value = "";
  elements.endDateInput.value = "";
  elements.specialDatesInput.value = "";
  elements.eventFilterInput.value = "all";
  weekdayCheckboxes.forEach((checkbox) => { checkbox.checked = true; });
  updateStatus("Filtros limpos. A base foi mantida.");
});
elements.fileInput.addEventListener("change", async (event) => {
  const [file] = event.target.files || [];
  if (!file) return;
  elements.resultsInput.value = (await file.text()).trim();
  updateStatus(`Arquivo "${file.name}" carregado.`);
});
elements.btnSaveManualBet.addEventListener("click", () => {
  const targetContest = Number(elements.manualTargetContest.value || latestOfficialResult?.nextContest || 0);
  const sequences = parseManualSequenceLines(elements.manualSequencesInput.value);
  if (!targetContest || !sequences.length) {
    elements.manualBetStatus.textContent = "Informe um concurso alvo e pelo menos uma sequencia valida com 15 numeros.";
    elements.manualBetStatus.style.color = "var(--danger)";
    return;
  }
  const batchId = `${targetContest}-${Date.now()}`;
  const createdAt = new Date().toISOString();
  let history = loadManualBetHistory();

  sequences.forEach((numbers, index) => {
    const entry = {
      id: `${targetContest}-manual-${Date.now()}-${index + 1}`,
      batchId,
      sequenceIndex: index + 1,
      sequenceLabel: `Sequencia ${index + 1}`,
      targetContest,
      createdAt,
      userName: buildManualUserName(batchId, index + 1),
      numbers,
      evaluation: null
    };
    history = upsertManualBet(entry);
    persistManualBet(entry);
  });

  renderManualBetHistory(history);
  renderLastComparison(loadPredictionHistory());
  elements.manualBetStatus.textContent = `${sequences.length} sequencia(s) salvas para o concurso ${targetContest}.`;
  elements.manualBetStatus.style.color = "var(--muted)";
  elements.manualSequencesInput.value = "";
});

clearOutputs();
renderAutomationSummary(loadPredictionHistory());
renderLastComparison(loadPredictionHistory());
renderPredictionHistory(loadPredictionHistory());
renderManualBetHistory(loadManualBetHistory());
startAutoSync();
hydrateFromSupabase().finally(() => {
  loadSampleData();
});
