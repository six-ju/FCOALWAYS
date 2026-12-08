import { renderLayout, findElement, requestApi, escapeHtml, MATCH_TYPES, localStore } from './common.js';
import { analyzeMatches } from './analysis.js';

await renderLayout();
const Chart = window.Chart;
Chart.defaults.color = '#8d9bab';
Chart.defaults.borderColor = '#1f2a36';

const MAX_GOALS_SCALE = 4; // 득점/실점 지표를 0~100으로 환산할 때의 최대치
const compareForm = findElement('#vs-form');
const compareResultContainer = findElement('#vs-result');
let radarChart = null;

compareForm.type.innerHTML = MATCH_TYPES.map((matchType) => `<option value="${matchType.id}">${matchType.name}</option>`).join('');
const urlParams = new URLSearchParams(location.search);
compareForm.firstNickname.value = urlParams.get('a') || localStore.get('recent', [])[0] || '';
compareForm.secondNickname.value = urlParams.get('b') || '';

// [라벨, 값 계산, 표시 형식, 레이더 최대치]
const COMPARE_METRICS = [
    ['승률', (analysis) => analysis.winRate, (value) => value.toFixed(0) + '%', 100],
    ['점유율', (analysis) => analysis.averagePossession, (value) => value.toFixed(0) + '%', 100],
    ['유효슈팅 비율', (analysis) => analysis.shotAccuracy, (value) => value.toFixed(0) + '%', 100],
    ['패스 성공률', (analysis) => analysis.passAccuracy, (value) => value.toFixed(0) + '%', 100],
    ['경기당 득점', (analysis) => analysis.averageGoalsFor, (value) => value.toFixed(2), MAX_GOALS_SCALE],
    [
        '실점 억제',
        (analysis) => Math.max(0, MAX_GOALS_SCALE - analysis.averageGoalsAgainst),
        (value) => (MAX_GOALS_SCALE - value).toFixed(2) + ' 실점',
        MAX_GOALS_SCALE,
    ],
];

async function loadUserAnalysis(nickname, matchType) {
    const user = await requestApi(`/api/user?nickname=${encodeURIComponent(nickname)}`);
    const matchList = await requestApi(`/api/user/${encodeURIComponent(user.ouid)}/matches?type=${matchType}&limit=20`);
    return { user, analysis: analyzeMatches(matchList) };
}

compareForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const firstNickname = compareForm.firstNickname.value.trim();
    const secondNickname = compareForm.secondNickname.value.trim();
    const matchType = compareForm.type.value;
    if (!firstNickname || !secondNickname) return;
    history.replaceState(null, '', `/compare?a=${encodeURIComponent(firstNickname)}&b=${encodeURIComponent(secondNickname)}`);
    compareResultContainer.innerHTML = '<div class="skeleton" style="height:420px"></div>';

    let firstUserResult;
    let secondUserResult;
    try {
        [firstUserResult, secondUserResult] = await Promise.all([loadUserAnalysis(firstNickname, matchType), loadUserAnalysis(secondNickname, matchType)]);
    } catch (error) {
        compareResultContainer.innerHTML = `<div class="card empty">${escapeHtml(error.message)}</div>`;
        return;
    }

    const { user: firstUser, analysis: firstAnalysis } = firstUserResult;
    const { user: secondUser, analysis: secondAnalysis } = secondUserResult;
    if (!firstAnalysis.matchCount || !secondAnalysis.matchCount) {
        const nicknameWithoutMatches = !firstAnalysis.matchCount ? firstUser.nickname : secondUser.nickname;
        compareResultContainer.innerHTML = `<div class="card empty">${escapeHtml(nicknameWithoutMatches)}님의 이 모드 경기 기록이 없어요.</div>`;
        return;
    }

    let firstUserWins = 0;
    let secondUserWins = 0;
    const metricRowsHtml = COMPARE_METRICS.map(([label, getMetricValue, formatMetricValue]) => {
        const firstValue = getMetricValue(firstAnalysis);
        const secondValue = getMetricValue(secondAnalysis);
        if (firstValue > secondValue) firstUserWins++;
        else if (secondValue > firstValue) secondUserWins++;
        return `<tr>
            <td class="r num" style="font-size:18px;${firstValue > secondValue ? 'color:var(--primary)' : ''}">${formatMetricValue(firstValue)}</td>
            <td style="text-align:center" class="muted">${label}</td>
            <td class="num" style="font-size:18px;${secondValue > firstValue ? 'color:var(--blue)' : ''}">${formatMetricValue(secondValue)}</td>
        </tr>`;
    }).join('');

    const verdictText =
        firstUserWins === secondUserWins
            ? '막상막하! 실력이 비슷해요'
            : `${escapeHtml(firstUserWins > secondUserWins ? firstUser.nickname : secondUser.nickname)} 우세 (${Math.max(firstUserWins, secondUserWins)} : ${Math.min(firstUserWins, secondUserWins)})`;
    const recordText = (analysis) => `${analysis.win}승 ${analysis.draw}무 ${analysis.lose}패`;

    compareResultContainer.innerHTML = `
        <div class="card" style="text-align:center;margin-bottom:16px">
            <div class="vs-head" style="align-items:center">
                <div class="vs-name a">${escapeHtml(firstUser.nickname)} <span class="dim num" style="font-size:16px">Lv.${firstUser.level}</span></div>
                <div class="vs-name b">${escapeHtml(secondUser.nickname)} <span class="dim num" style="font-size:16px">Lv.${secondUser.level}</span></div>
            </div>
            <div style="font-size:20px;font-weight:800;margin-top:10px">🏆 ${verdictText}</div>
            <div class="dim" style="font-size:12px;margin-top:4px">각자 최근 ${firstAnalysis.matchCount} / ${secondAnalysis.matchCount}경기 기준</div>
        </div>
        <div class="grid g-2">
            <div class="card"><div class="card-title">능력 레이더</div><div style="height:340px"><canvas id="radar-chart"></canvas></div></div>
            <div class="card">
                <div class="card-title">지표 대결</div>
                <table class="table">
                    <thead><tr><th class="r" style="color:var(--primary)">${escapeHtml(firstUser.nickname)}</th><th></th><th style="color:var(--blue)">${escapeHtml(secondUser.nickname)}</th></tr></thead>
                    <tbody>${metricRowsHtml}
                        <tr><td class="r num">${recordText(firstAnalysis)}</td><td style="text-align:center" class="muted">전적</td><td class="num">${recordText(secondAnalysis)}</td></tr>
                    </tbody>
                </table>
                <div class="row" style="margin-top:14px;justify-content:center;gap:8px">
                    <a class="btn sm" href="/user?n=${encodeURIComponent(firstUser.nickname)}">${escapeHtml(firstUser.nickname)} 전적</a>
                    <a class="btn sm" href="/user?n=${encodeURIComponent(secondUser.nickname)}">${escapeHtml(secondUser.nickname)} 전적</a>
                </div>
            </div>
        </div>`;

    const toRadarValues = (analysis) =>
        COMPARE_METRICS.map(([, getMetricValue, , maxValue]) => Math.min(100, (getMetricValue(analysis) / maxValue) * 100));

    radarChart?.destroy();
    radarChart = new Chart(findElement('#radar-chart'), {
        type: 'radar',
        data: {
            labels: COMPARE_METRICS.map(([label]) => label),
            datasets: [
                { label: firstUser.nickname, data: toRadarValues(firstAnalysis), borderColor: '#19e68c', backgroundColor: 'rgba(25,230,140,.18)', pointBackgroundColor: '#19e68c' },
                { label: secondUser.nickname, data: toRadarValues(secondAnalysis), borderColor: '#4da3ff', backgroundColor: 'rgba(77,163,255,.18)', pointBackgroundColor: '#4da3ff' },
            ],
        },
        options: {
            maintainAspectRatio: false,
            scales: {
                r: {
                    min: 0,
                    max: 100,
                    ticks: { display: false },
                    grid: { color: '#1f2a36' },
                    angleLines: { color: '#1f2a36' },
                    pointLabels: { font: { size: 13, weight: '600' }, color: '#c7d1dc' },
                },
            },
            plugins: { legend: { position: 'bottom' } },
        },
    });
});

if (compareForm.firstNickname.value && compareForm.secondNickname.value) compareForm.requestSubmit();
