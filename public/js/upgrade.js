import {
    renderLayout,
    findElement,
    findElements,
    requestApi,
    loadSeasons,
    localStore,
    showToast,
    openPlayerPicker,
    formatBP,
    formatNumber,
    getPlayerActionUrl,
    getPlayerFaceUrl,
    escapeHtml,
    MAX_GRADE,
    OVR_BONUS_BY_GRADE,
    OFFICIAL_SUCCESS_RATES,
} from './common.js';

await renderLayout();
const Chart = window.Chart;
Chart.defaults.color = '#8d9bab';
Chart.defaults.borderColor = '#1f2a36';

// 단계 n → n+1 성공 확률 (강화 부스트 게이지 100% 기준) — 넥슨 공식 공지(26.4 기준) 값, 화면에서 수정 가능
const DEFAULT_SUCCESS_RATES = OFFICIAL_SUCCESS_RATES;
const RATE_STORAGE_KEY = 'rates13'; // 10강 시절 저장값과 섞이지 않도록 새 키 사용
// 부스트 게이지는 10% 단위 (실제 확률 = 기준 확률 × 게이지 %)
const MAX_GAUGE = 10;
const GAUGE_PERCENT_PER_STEP = 10;
const MAX_LOG_COUNT = 100;
const SIMULATION_RUNS = 10000;
const MAX_TRIES_PER_RUN = 20000;
const MAX_AUTO_TRIES = 5000;
const LOG_PREVIEW_COUNT = 12; // 기록은 내부 스크롤 대신 미리보기 + 전체 보기

const getCardTier = (grade) => (grade >= 11 ? 'platinum' : grade >= 8 ? 'gold' : grade >= 5 ? 'silver' : grade >= 2 ? 'bronze' : 'none');
const readSavedRates = () => {
    const savedRates = localStore.get(RATE_STORAGE_KEY, null);
    return Array.isArray(savedRates) && savedRates.length === MAX_GRADE - 1 ? savedRates : DEFAULT_SUCCESS_RATES.slice();
};

const simulatorState = {
    successRates: readSavedRates(),
    currentGrade: 1,
    gaugeCount: MAX_GAUGE,
    upgradeLog: [],
    totalTries: 0,
    successCount: 0,
    failCount: 0,
    selectedPlayer: null,
    selectedPlayerPrices: [], // 강화 단계별 BP 시세 (데이터센터)
    selectedPlayerBaseOvr: 0,
    showAllLog: false,
};

/** 현재 단계에서 다음 단계로 갈 실제 성공 확률(%) = 기준 확률 × 게이지 비율 */
const getSuccessRate = (grade) => {
    if (grade >= MAX_GRADE) return 0;
    return Math.min(100, (simulatorState.successRates[grade - 1] * simulatorState.gaugeCount) / MAX_GAUGE);
};

// ---------- 탭 ----------
findElement('#up-tabs').onclick = (event) => {
    const tabButton = event.target.closest('button');
    if (!tabButton) return;
    findElements('#up-tabs button').forEach((button) => button.classList.toggle('on', button === tabButton));
    findElements('[data-p]').forEach((panel) => panel.classList.toggle('hide', panel.dataset.p !== tabButton.dataset.t));
};

// ---------- 단계 / 게이지 선택 ----------
const gradeStepContainer = findElement('#steps');
gradeStepContainer.innerHTML = Array.from({ length: MAX_GRADE }, (_, gradeIndex) => `<button data-grade="${gradeIndex + 1}">${gradeIndex + 1}</button>`).join('');
gradeStepContainer.onclick = (event) => {
    const gradeButton = event.target.closest('button');
    if (!gradeButton) return;
    simulatorState.currentGrade = Number(gradeButton.dataset.grade);
    renderSimulator();
};

const gaugeContainer = findElement('#gauge');
gaugeContainer.innerHTML = Array.from(
    { length: MAX_GAUGE },
    (_, gaugeIndex) => `<button data-gauge="${gaugeIndex + 1}" aria-label="게이지 ${(gaugeIndex + 1) * GAUGE_PERCENT_PER_STEP}%"></button>`,
).join('');
gaugeContainer.onclick = (event) => {
    const gaugeButton = event.target.closest('button');
    if (!gaugeButton) return;
    simulatorState.gaugeCount = Number(gaugeButton.dataset.gauge);
    renderSimulator();
};

const createGradeOptionsHtml = (fromGrade, toGrade, selectedGrade) =>
    Array.from({ length: toGrade - fromGrade + 1 }, (_, offset) => {
        const grade = fromGrade + offset;
        return `<option value="${grade}" ${grade === selectedGrade ? 'selected' : ''}>${grade}강</option>`;
    }).join('');
findElement('#target').innerHTML = createGradeOptionsHtml(2, MAX_GRADE, 8);
findElement('#e-from').innerHTML = createGradeOptionsHtml(1, MAX_GRADE - 1, 1);
findElement('#e-to').innerHTML = createGradeOptionsHtml(2, MAX_GRADE, 8);

function renderSimulator() {
    const { currentGrade, gaugeCount, totalTries, successCount, failCount } = simulatorState;

    findElements('#steps button').forEach((gradeButton) => {
        const buttonGrade = Number(gradeButton.dataset.grade);
        gradeButton.className = buttonGrade <= currentGrade ? `on grade-${buttonGrade}` : '';
        if (buttonGrade === currentGrade) gradeButton.classList.add('cur');
    });
    findElements('#gauge button').forEach((gaugeButton) => gaugeButton.classList.toggle('on', Number(gaugeButton.dataset.gauge) <= gaugeCount));
    findElement('#gauge-v').textContent = `${gaugeCount * GAUGE_PERCENT_PER_STEP}%`;

    findElement('#fc-card').dataset.tier = getCardTier(currentGrade);
    const gradeBadge = findElement('#card-grade');
    gradeBadge.className = `gr grade grade-${currentGrade}`;
    gradeBadge.textContent = currentGrade;
    findElement('#card-ovr').textContent = simulatorState.selectedPlayerBaseOvr
        ? simulatorState.selectedPlayerBaseOvr + OVR_BONUS_BY_GRADE[currentGrade - 1]
        : `+${OVR_BONUS_BY_GRADE[currentGrade - 1]}`;
    findElement('#card-ovr-label').textContent = simulatorState.selectedPlayerBaseOvr ? 'OVR' : 'OVR 보너스';
    const currentGradePrice = simulatorState.selectedPlayerPrices[currentGrade - 1];
    findElement('#card-price').textContent = currentGradePrice ? `${currentGrade}강 시세 ${formatBP(currentGradePrice)}` : '';
    const currentRate = getSuccessRate(currentGrade);
    findElement('#rate-now').textContent = currentGrade >= MAX_GRADE ? 'MAX' : `${+currentRate.toFixed(2)}%`;
    findElement('#rate-ring').style.setProperty('--rate', currentGrade >= MAX_GRADE ? 100 : currentRate);
    findElement('#rate-ring').dataset.tier = getCardTier(Math.min(MAX_GRADE, currentGrade + 1));
    findElement('#rate-step').innerHTML =
        currentGrade >= MAX_GRADE
            ? `<span class="grade grade-${MAX_GRADE}">${MAX_GRADE}</span> 최고 단계`
            : `<span class="grade grade-${currentGrade}">${currentGrade}</span><span class="up-arrow">→</span><span class="grade grade-${currentGrade + 1}">${currentGrade + 1}</span>`;
    findElement('#rate-hint').textContent = currentGrade < MAX_GRADE && currentRate > 0 ? `평균 ${(100 / currentRate).toFixed(1)}회에 1번` : '';
    findElement('#do-one').disabled = currentGrade >= MAX_GRADE;
    findElements('.price-strip > span').forEach((priceCell, priceIndex) => priceCell.classList.toggle('cur', priceIndex + 1 === currentGrade));

    findElement('#s-total').textContent = formatNumber(totalTries);
    findElement('#s-ok').textContent = formatNumber(successCount);
    findElement('#s-fail').textContent = formatNumber(failCount);
    const successPercent = totalTries ? ((successCount / totalTries) * 100).toFixed(1) : 0;
    findElement('#s-rate').innerHTML = `${successPercent}<small>%</small>`;
}

function renderUpgradeLog() {
    const logBody = findElement('#log');
    if (!simulatorState.upgradeLog.length) {
        logBody.innerHTML = '<tr><td colspan="5" class="muted" style="text-align:center;padding:30px">아직 기록이 없어요</td></tr>';
        findElement('#log-more').classList.add('hide');
        findElement('#log-count').textContent = `최근 ${MAX_LOG_COUNT}건까지`;
        return;
    }
    const moreButton = findElement('#log-more');
    const hiddenCount = simulatorState.upgradeLog.length - LOG_PREVIEW_COUNT;
    moreButton.classList.toggle('hide', hiddenCount <= 0);
    moreButton.textContent = simulatorState.showAllLog ? '접기' : `전체 기록 보기 (+${hiddenCount}건)`;
    findElement('#log-count').textContent = `${simulatorState.upgradeLog.length}건 · 최근 ${MAX_LOG_COUNT}건까지`;
    const visibleLog = simulatorState.showAllLog ? simulatorState.upgradeLog : simulatorState.upgradeLog.slice(0, LOG_PREVIEW_COUNT);
    logBody.innerHTML = visibleLog
        .map((logEntry) => {
            const nextGrade = Math.min(MAX_GRADE, logEntry.fromGrade + 1);
            return `<tr>
                <td class="dim num">${logEntry.tryNumber}</td>
                <td><span class="grade grade-${logEntry.fromGrade}">${logEntry.fromGrade}</span> → <span class="grade grade-${nextGrade}">${nextGrade}</span></td>
                <td class="num">${+logEntry.successRate.toFixed(2)}%</td>
                <td><span class="badge ${logEntry.isSuccess ? 'win' : 'lose'}">${logEntry.isSuccess ? '성공' : '실패'}</span></td>
                <td><span class="grade grade-${logEntry.resultGrade}">${logEntry.resultGrade}</span></td>
            </tr>`;
        })
        .join('');
}

/** 강화 1회 시도 — 성공 여부 반환 */
function tryUpgradeOnce() {
    const fromGrade = simulatorState.currentGrade;
    const successRate = getSuccessRate(fromGrade);
    const isSuccess = Math.random() * 100 < successRate;
    const dropsOnFail = findElement('#fail-rule').value === 'down';

    if (isSuccess) simulatorState.currentGrade = fromGrade + 1;
    else if (dropsOnFail) simulatorState.currentGrade = Math.max(1, fromGrade - 1);

    simulatorState.totalTries++;
    if (isSuccess) simulatorState.successCount++;
    else simulatorState.failCount++;

    simulatorState.upgradeLog.unshift({
        tryNumber: simulatorState.totalTries,
        fromGrade,
        successRate,
        isSuccess,
        resultGrade: simulatorState.currentGrade,
    });
    if (simulatorState.upgradeLog.length > MAX_LOG_COUNT) simulatorState.upgradeLog.pop();
    return isSuccess;
}

function playResultEffect(isSuccess, message) {
    const cardElement = findElement('#fc-card');
    cardElement.classList.remove('shake', 'flash');
    void cardElement.offsetWidth; // 애니메이션 재시작
    cardElement.classList.add(isSuccess ? 'flash' : 'shake');
    findElement('#flash').innerHTML = `<span class="${isSuccess ? 'win' : 'lose'}">${message}</span>`;
}

findElement('#do-one').onclick = () => {
    if (simulatorState.currentGrade >= MAX_GRADE) return showToast(`이미 최고 단계(${MAX_GRADE}강)예요!`);
    const fromGrade = simulatorState.currentGrade;
    const isSuccess = tryUpgradeOnce();
    const toGrade = simulatorState.currentGrade;
    playResultEffect(isSuccess, isSuccess ? `🎉 강화 성공! ${fromGrade}강 → ${toGrade}강` : `💥 강화 실패… ${fromGrade}강 → ${toGrade}강`);
    renderSimulator();
    renderUpgradeLog();
};

findElement('#do-auto').onclick = () => {
    const targetGrade = Number(findElement('#target').value);
    if (simulatorState.currentGrade >= targetGrade) return showToast('현재 단계가 이미 목표 이상이에요.');
    const ratesUntilTarget = simulatorState.successRates.slice(simulatorState.currentGrade - 1, targetGrade - 1);
    if (ratesUntilTarget.some((successRate) => successRate <= 0)) return showToast('확률이 0%인 단계가 있어요.');

    let tryCount = 0;
    while (simulatorState.currentGrade < targetGrade && tryCount < MAX_AUTO_TRIES) {
        tryUpgradeOnce();
        tryCount++;
    }
    const reachedTarget = simulatorState.currentGrade >= targetGrade;
    playResultEffect(reachedTarget, reachedTarget ? `🏆 ${tryCount.toLocaleString()}번 시도 끝에 ${targetGrade}강 달성!` : `${MAX_AUTO_TRIES.toLocaleString()}회 시도에도 실패했어요…`);
    renderSimulator();
    renderUpgradeLog();
};

findElement('#log-more').onclick = () => {
    simulatorState.showAllLog = !simulatorState.showAllLog;
    renderUpgradeLog();
};

findElement('#do-reset').onclick = () => {
    Object.assign(simulatorState, { currentGrade: 1, upgradeLog: [], totalTries: 0, successCount: 0, failCount: 0 });
    findElement('#flash').innerHTML = '';
    renderSimulator();
    renderUpgradeLog();
};

// ---------- 선수 선택 ----------
/** 선수의 강화 단계별 시세를 불러와 카드/효율 계산기 입력에 반영 */
async function loadSelectedPlayerPrices(player) {
    simulatorState.selectedPlayerPrices = [];
    simulatorState.selectedPlayerBaseOvr = 0;
    try {
        const playerList = await requestApi(`/api/datacenter/players?name=${encodeURIComponent(player.name)}`);
        const matchedPlayer = playerList.find((candidatePlayer) => candidatePlayer.spid === player.spid);
        if (!matchedPlayer || simulatorState.selectedPlayer?.spid !== player.spid) return;
        simulatorState.selectedPlayerPrices = matchedPlayer.bpByGrade;
        simulatorState.selectedPlayerBaseOvr = matchedPlayer.ovr; // 목록은 1강 기준
        fillEfficiencyPrices();
        renderSelectedPlayerPriceStrip();
        renderSimulator();
    } catch {
        showToast('시세 정보를 불러오지 못했어요. 가격은 직접 입력해 주세요.');
    }
}

function renderSelectedPlayerPriceStrip() {
    const priceStripElement = findElement('#price-strip');
    const gradePrices = simulatorState.selectedPlayerPrices;
    if (!gradePrices.some(Boolean)) {
        priceStripElement.innerHTML = '';
        return;
    }
    // 단계 버튼 바로 아래 같은 칸에 맞춰 시세를 놓는다
    priceStripElement.innerHTML = `<div class="price-strip">${gradePrices
        .map((gradePrice, gradeIndex) => `<span class="${gradeIndex + 1 === simulatorState.currentGrade ? 'cur' : ''}" title="${gradeIndex + 1}강 시세"><span class="num">${gradePrice ? formatBP(gradePrice) : '-'}</span></span>`)
        .join('')}</div><div class="dim tiny" style="margin-top:4px">단계별 시세 · 데이터센터</div>`;
}

/** 효율 계산기의 시작 카드 / 완제 시세를 선택 선수 시세로 채운다 */
function fillEfficiencyPrices() {
    const gradePrices = simulatorState.selectedPlayerPrices;
    if (!gradePrices.some(Boolean)) return;
    const fromGrade = Number(findElement('#e-from').value);
    const toGrade = Number(findElement('#e-to').value);
    if (gradePrices[fromGrade - 1]) findElement('#e-base').value = gradePrices[fromGrade - 1].toLocaleString('ko-KR');
    if (gradePrices[toGrade - 1]) findElement('#e-market').value = gradePrices[toGrade - 1].toLocaleString('ko-KR');
}
findElements('#e-from, #e-to').forEach((selectElement) => selectElement.addEventListener('change', fillEfficiencyPrices));

async function selectPlayer(player) {
    simulatorState.selectedPlayer = player;
    loadSelectedPlayerPrices(player);
    const { seasonById } = await loadSeasons();
    const season = seasonById.get(player.seasonId);
    const cardImage = findElement('#card-img');
    cardImage.dataset.fallback = getPlayerFaceUrl(player.pid);
    cardImage.src = getPlayerActionUrl(player.spid);
    findElement('#card-name').textContent = player.name;
    findElement('#card-sub').textContent = season?.longName || '';
    const seasonIcon = findElement('#card-season');
    if (season) {
        seasonIcon.src = season.seasonImg;
        seasonIcon.hidden = false;
    }
}
findElement('#pick-player').onclick = async () => {
    const pickedPlayer = await openPlayerPicker({ title: '강화할 선수 선택' });
    if (pickedPlayer) selectPlayer(pickedPlayer);
};
const urlParams = new URLSearchParams(location.search);
const spidFromUrl = urlParams.get('spid');
const gradeFromUrl = Number(urlParams.get('grade'));
if (gradeFromUrl >= 1 && gradeFromUrl < MAX_GRADE) {
    simulatorState.currentGrade = gradeFromUrl;
    findElement('#e-from').value = String(gradeFromUrl);
    findElement('#e-to').value = String(Math.min(MAX_GRADE, Math.max(gradeFromUrl + 1, 8)));
}
if (spidFromUrl) {
    requestApi(`/api/players/by-spid?ids=${encodeURIComponent(spidFromUrl)}`)
        .then(([player]) => player && selectPlayer(player))
        .catch(() => {});
}

// ---------- 확률표 설정 ----------
function renderRateTable() {
    findElement('#rate-body').innerHTML = simulatorState.successRates
        .map(
            (successRate, rateIndex) => `<tr>
                <td><span class="grade grade-${rateIndex + 1}">${rateIndex + 1}</span> → <span class="grade grade-${rateIndex + 2}">${rateIndex + 2}</span></td>
                <td class="r"><input type="number" min="0" max="100" step="0.1" value="${successRate}" data-rate-index="${rateIndex}"> %</td>
                <td class="r num">+${OVR_BONUS_BY_GRADE[rateIndex + 1]}</td>
                <td class="r num dim">${successRate > 0 ? (100 / successRate).toFixed(1) + '회' : '-'}</td>
            </tr>`,
        )
        .join('');
}
findElement('#rate-body').addEventListener('change', (event) => {
    const rateIndex = event.target.dataset.rateIndex;
    if (rateIndex == null) return;
    const newRate = Math.max(0, Math.min(100, Number(event.target.value) || 0));
    event.target.value = newRate;
    simulatorState.successRates[Number(rateIndex)] = newRate;
    localStore.set(RATE_STORAGE_KEY, simulatorState.successRates);
    renderSimulator();
});
findElement('#rate-reset').onclick = () => {
    simulatorState.successRates = DEFAULT_SUCCESS_RATES.slice();
    localStore.set(RATE_STORAGE_KEY, simulatorState.successRates);
    renderRateTable();
    renderSimulator();
    showToast('기본 확률로 복원했어요');
};

// ---------- 효율 계산기 (몬테카를로 시뮬레이션) ----------
const readNumberInput = (selector) => Number(String(findElement(selector).value).replace(/[^\d.]/g, '')) || 0;
findElements('#e-base, #e-mat, #e-market').forEach((inputElement) =>
    inputElement.addEventListener('input', () => {
        const digits = inputElement.value.replace(/[^\d]/g, '');
        inputElement.value = digits ? Number(digits).toLocaleString('ko-KR') : '';
    }),
);

/** fromGrade → toGrade 까지 걸린 시도 횟수를 SIMULATION_RUNS 번 시뮬레이션 (오름차순 정렬) */
function simulateTryCounts(fromGrade, toGrade, successProbabilityByGrade, dropsOnFail) {
    const tryCounts = new Array(SIMULATION_RUNS);
    let unreachedRuns = 0;
    for (let runIndex = 0; runIndex < SIMULATION_RUNS; runIndex++) {
        let grade = fromGrade;
        let tryCount = 0;
        while (grade < toGrade && tryCount < MAX_TRIES_PER_RUN) {
            tryCount++;
            if (Math.random() < successProbabilityByGrade[grade]) grade++;
            else if (dropsOnFail && grade > 1) grade--;
        }
        if (grade < toGrade) unreachedRuns++;
        tryCounts[runIndex] = tryCount;
    }
    tryCounts.sort((firstCount, secondCount) => firstCount - secondCount);
    return { tryCounts, unreachedRuns };
}

let tryDistributionChart = null;
findElement('#e-run').onclick = () => {
    const fromGrade = Number(findElement('#e-from').value);
    const toGrade = Number(findElement('#e-to').value);
    if (toGrade <= fromGrade) return showToast('목표 단계는 시작 단계보다 높아야 해요.');

    // index = 현재 단계, 값 = 성공 확률(0~1)
    const successProbabilityByGrade = Array.from({ length: MAX_GRADE }, (_, grade) => (grade >= 1 ? getSuccessRate(grade) / 100 : 0));
    if (successProbabilityByGrade.slice(fromGrade, toGrade).some((probability) => probability <= 0)) return showToast('확률이 0%인 단계가 있어요.');

    const dropsOnFail = findElement('#e-fail').value === 'down';
    const baseCardPrice = readNumberInput('#e-base');
    const materialCostPerTry = readNumberInput('#e-mat') * ((simulatorState.gaugeCount * GAUGE_PERCENT_PER_STEP) / 100);
    const marketPrice = readNumberInput('#e-market');

    const { tryCounts, unreachedRuns } = simulateTryCounts(fromGrade, toGrade, successProbabilityByGrade, dropsOnFail);
    const getTryCountAtPercentile = (percentile) => tryCounts[Math.min(SIMULATION_RUNS - 1, Math.floor(percentile * SIMULATION_RUNS))];
    const averageTryCount = tryCounts.reduce((sum, tryCount) => sum + tryCount, 0) / SIMULATION_RUNS;
    const getTotalCost = (tryCount) => baseCardPrice + tryCount * materialCostPerTry;
    const averageCost = getTotalCost(averageTryCount);
    const hasCostInput = baseCardPrice > 0 || materialCostPerTry > 0;

    let verdictHtml = `<div class="verdict"><div class="muted">${materialCostPerTry > 0 ? '완제 시세를' : '<b style="color:var(--text)">1회 시도 재료비</b>를'} 입력하면 <b style="color:var(--text)">직접 강화 vs 완제 구매</b> 판정까지 보여드려요.</div></div>`;
    if (marketPrice > 0 && materialCostPerTry > 0) {
        const savedAmount = marketPrice - averageCost;
        const isUpgradeCheaper = savedAmount >= 0;
        const cheaperRunCount = tryCounts.filter((tryCount) => getTotalCost(tryCount) <= marketPrice).length;
        const cheaperChancePercent = (cheaperRunCount / SIMULATION_RUNS) * 100;
        verdictHtml = `<div class="verdict ${isUpgradeCheaper ? 'good' : 'bad'}">
            <h4>${isUpgradeCheaper ? '✅ 직접 강화가 유리해요' : '🛒 완제 구매가 유리해요'}</h4>
            <div class="muted">평균 기대 비용 <b class="num" style="color:var(--text);font-size:17px">${formatBP(averageCost)}</b> vs 완제 시세 <b class="num" style="color:var(--text);font-size:17px">${formatBP(marketPrice)}</b> → 평균 <b class="${isUpgradeCheaper ? 'win' : 'lose'} num" style="font-size:17px">${formatBP(Math.abs(savedAmount))}</b> ${isUpgradeCheaper ? '절약' : '손해'}</div>
            <div class="muted" style="margin-top:6px">직접 강화했을 때 시세보다 싸게 끝날 확률: <b class="num" style="color:var(--text);font-size:17px">${cheaperChancePercent.toFixed(1)}%</b></div>
        </div>`;
    }

    const costTilesHtml = hasCostInput
        ? `<div class="grid g-3" style="gap:10px">
            <div class="tile"><div class="k">평균 기대 비용</div><div class="v num" style="color:var(--gold)">${formatBP(averageCost)}</div></div>
            <div class="tile"><div class="k">50% 확률로 이 안에</div><div class="v num">${formatBP(getTotalCost(getTryCountAtPercentile(0.5)))}</div></div>
            <div class="tile"><div class="k">90% 확률로 이 안에</div><div class="v num">${formatBP(getTotalCost(getTryCountAtPercentile(0.9)))}</div></div>
        </div>`
        : '';

    findElement('#e-out').innerHTML = `
        <div class="card grid" style="gap:14px">
            <div class="card-title" style="margin:0">${fromGrade}강 → ${toGrade}강 · 부스트 ${simulatorState.gaugeCount * GAUGE_PERCENT_PER_STEP}% · ${SIMULATION_RUNS.toLocaleString()}회 결과</div>
            <div class="grid g-4" style="gap:10px">
                <div class="tile"><div class="k">평균 시도</div><div class="v num">${averageTryCount.toFixed(1)}<small>회</small></div></div>
                <div class="tile"><div class="k">중앙값 (50%)</div><div class="v num">${getTryCountAtPercentile(0.5)}<small>회</small></div></div>
                <div class="tile"><div class="k">운 좋으면 (상위 10%)</div><div class="v num win">${getTryCountAtPercentile(0.1)}<small>회</small></div></div>
                <div class="tile"><div class="k">운 나쁘면 (하위 10%)</div><div class="v num lose">${getTryCountAtPercentile(0.9)}<small>회</small></div></div>
            </div>
            ${costTilesHtml}
            ${verdictHtml}
            ${unreachedRuns ? `<div class="dim" style="font-size:12px">※ ${unreachedRuns}회는 ${MAX_TRIES_PER_RUN.toLocaleString()}회 시도 내 미달성 (상한 처리)</div>` : ''}
            <div><div class="muted" style="font-size:13px;font-weight:600;margin-bottom:6px">시도 횟수 분포</div><div style="height:200px"><canvas id="try-distribution-chart"></canvas></div></div>
        </div>`;

    renderTryDistributionChart(tryCounts, averageTryCount, getTryCountAtPercentile(0.98));
};

function renderTryDistributionChart(sortedTryCounts, averageTryCount, displayMaxTryCount) {
    const bucketCount = 24;
    const bucketWidth = Math.max(1, Math.ceil(displayMaxTryCount / bucketCount));
    const bucketRunCounts = new Array(bucketCount).fill(0);
    for (const tryCount of sortedTryCounts) {
        bucketRunCounts[Math.min(bucketCount - 1, Math.floor((tryCount - 1) / bucketWidth))]++;
    }
    const isAverageBucket = (bucketIndex) => bucketIndex * bucketWidth + 1 <= averageTryCount && averageTryCount <= (bucketIndex + 1) * bucketWidth;
    const createBucketLabel = (bucketIndex) => {
        const rangeStart = bucketIndex * bucketWidth + 1;
        const rangeEnd = (bucketIndex + 1) * bucketWidth;
        const rangeText = bucketWidth > 1 ? `${rangeStart}–${rangeEnd}` : `${rangeStart}`;
        return bucketIndex === bucketCount - 1 ? `${rangeText}+` : rangeText;
    };

    tryDistributionChart?.destroy();
    tryDistributionChart = new Chart(findElement('#try-distribution-chart'), {
        type: 'bar',
        data: {
            labels: bucketRunCounts.map((_, bucketIndex) => createBucketLabel(bucketIndex)),
            datasets: [
                {
                    data: bucketRunCounts.map((runCount) => (runCount / SIMULATION_RUNS) * 100),
                    backgroundColor: bucketRunCounts.map((_, bucketIndex) => (isAverageBucket(bucketIndex) ? '#f2c14e' : 'rgba(25,230,140,.7)')),
                    borderRadius: 3,
                },
            ],
        },
        options: {
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (tooltipItem) => `${tooltipItem.parsed.y.toFixed(1)}%`,
                        title: (tooltipItems) => `${tooltipItems[0].label}회`,
                    },
                },
            },
            scales: {
                y: { ticks: { callback: (tickValue) => tickValue + '%' } },
                x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 8 } },
            },
        },
    });
}

renderRateTable();
renderSimulator();
