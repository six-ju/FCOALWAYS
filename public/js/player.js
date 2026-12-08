import {
    renderLayout,
    findElement,
    findElements,
    requestApi,
    escapeHtml,
    createPlayerImageTag,
    formatBP,
    formatNumber,
    localStore,
    showToast,
    GRADE_LIST,
    OVR_BONUS_BY_GRADE,
    createGradeBadge,
} from './common.js';

await renderLayout();
const Chart = window.Chart;
if (Chart) {
    Chart.defaults.color = '#8d9bab';
    Chart.defaults.borderColor = '#1f2a36';
}

// 세부 능력치 34종을 게임 화면처럼 묶어서 보여준다
const STAT_GROUPS = [
    ['속도', ['속력', '가속력']],
    ['슈팅', ['골 결정력', '슛 파워', '중거리 슛', '위치 선정', '발리슛', '페널티 킥']],
    ['패스', ['짧은 패스', '시야', '크로스', '긴 패스', '프리킥', '커브']],
    ['드리블', ['드리블', '볼 컨트롤', '민첩성', '밸런스', '반응 속도']],
    ['수비', ['대인 수비', '태클', '가로채기', '헤더', '슬라이딩 태클']],
    ['피지컬', ['몸싸움', '스태미너', '적극성', '점프', '침착성']],
    ['골키퍼', ['GK 다이빙', 'GK 핸들링', 'GK 킥', 'GK 반응속도', 'GK 위치 선정']],
];
const PRICE_PERIODS = [
    ['7일', 7],
    ['30일', 30],
    ['90일', 90],
    ['전체', Infinity],
];

const playerRoot = findElement('#player-root');
const urlParams = new URLSearchParams(location.search);
const spid = Number(urlParams.get('spid'));
let selectedGrade = Math.min(13, Math.max(1, Number(urlParams.get('grade')) || 1));
let selectedPeriodDays = 30;
let priceChart = null;
let radarChart = null;
let gradePriceList = [];

const getStatColorClass = (statValue) =>
    statValue >= 130 ? 's130' : statValue >= 120 ? 's120' : statValue >= 110 ? 's110' : statValue >= 100 ? 's100' : statValue >= 80 ? 's80' : 's0';

function groupDetailStats(detailStats) {
    const statByLabel = new Map(detailStats.map((stat) => [stat.label.replace(/\s/g, ''), stat]));
    const usedLabels = new Set();
    const statGroups = STAT_GROUPS.map(([groupName, labelList]) => {
        const groupStats = labelList.map((label) => statByLabel.get(label.replace(/\s/g, ''))).filter(Boolean);
        groupStats.forEach((stat) => usedLabels.add(stat.label));
        return [groupName, groupStats];
    });
    const otherStats = detailStats.filter((stat) => !usedLabels.has(stat.label));
    if (otherStats.length) statGroups.push(['기타', otherStats]);
    return statGroups.filter(([, groupStats]) => groupStats.length);
}

const isFavoritePlayer = () => localStore.get('pfavs', []).some((favoritePlayer) => favoritePlayer.spid === spid);

async function loadGradePrices(playerName) {
    // 강화 단계별 BP 는 목록 API 에만 있어서 이름으로 검색 후 spid 로 찾는다
    try {
        const playerList = await requestApi(`/api/datacenter/players?name=${encodeURIComponent(playerName)}`);
        return playerList.find((player) => player.spid === spid)?.bpByGrade || [];
    } catch {
        return [];
    }
}

function renderGradePriceTable(baseOvr) {
    if (!gradePriceList.some(Boolean)) return '<div class="empty dim">시세 정보가 없는 선수예요 (거래 불가 / 신규 카드).</div>';
    const firstGradePrice = gradePriceList[0] || 0;
    return `<div class="table-scroll"><table class="table grade-table">
        <thead><tr><th>강화</th><th class="r">OVR</th><th class="r">시세</th><th class="r">직전 대비</th><th class="r">OVR +1당 비용</th><th class="r">1강 환산</th></tr></thead>
        <tbody>${GRADE_LIST.map((grade) => {
            const gradePrice = gradePriceList[grade - 1] || 0;
            const previousPrice = gradePriceList[grade - 2] || 0;
            const ovrGain = grade > 1 ? OVR_BONUS_BY_GRADE[grade - 1] - OVR_BONUS_BY_GRADE[grade - 2] : 0;
            const costPerOvr = grade > 1 && gradePrice && previousPrice ? (gradePrice - previousPrice) / ovrGain : 0;
            return `<tr class="${grade === selectedGrade ? 'cur' : ''}" data-grade-row="${grade}">
                <td>${createGradeBadge(grade)}</td>
                <td class="r num">${baseOvr + OVR_BONUS_BY_GRADE[grade - 1]}</td>
                <td class="r num"><b>${gradePrice ? formatBP(gradePrice) : '-'}</b></td>
                <td class="r num dim">${grade > 1 && gradePrice && previousPrice ? '×' + (gradePrice / previousPrice).toFixed(1) : '-'}</td>
                <td class="r num">${costPerOvr > 0 ? formatBP(costPerOvr) : '-'}</td>
                <td class="r num dim">${gradePrice && firstGradePrice ? formatNumber(Math.round(gradePrice / firstGradePrice)) + '장' : '-'}</td>
            </tr>`;
        }).join('')}</tbody>
    </table></div>
    <p class="dim tiny">· <b>OVR +1당 비용</b>: 직전 단계에서 이 단계로 올릴 때 늘어난 시세 ÷ 오른 OVR. 낮을수록 그 단계까지 사는 게 가성비가 좋아요.<br>· <b>1강 환산</b>: 이 카드 한 장이 1강 카드 몇 장 가격인지.</p>`;
}

function renderPage(playerDetail) {
    const baseOvr = playerDetail.ovr - OVR_BONUS_BY_GRADE[selectedGrade - 1];
    const isFavorite = isFavoritePlayer();
    document.title = `${playerDetail.name} (${selectedGrade}강) — FCOALWAYS`;
    playerRoot.innerHTML = `
        <section class="player-hero">
            <div class="ph-card">
                <div class="ph-img">${createPlayerImageTag({ spid }, { className: '', useActionImage: true, altText: playerDetail.name })}</div>
                <div class="ph-ovr"><span class="num">${playerDetail.ovr}</span><small>${escapeHtml(playerDetail.mainPosition)}</small></div>
                <div class="ph-grade">${createGradeBadge(selectedGrade)}</div>
            </div>
            <div class="ph-info">
                <div class="ph-name"><img class="ph-season" src="${playerDetail.seasonImageUrl}" alt="">${escapeHtml(playerDetail.name)}
                    <button class="star-btn ${isFavorite ? 'on' : ''}" id="favorite-toggle" title="관심 선수">${isFavorite ? '★' : '☆'}</button></div>
                <div class="ph-pos">${playerDetail.positions.map((position) => `<span class="pos-chip pos-${position.group}">${position.name}<b class="num">${position.ovr}</b></span>`).join('')}</div>
                <div class="ph-facts">
                    <span><small>급여</small><b class="num">${playerDetail.salary}</b></span>
                    <span><small>개인기</small><b class="star">${'★'.repeat(playerDetail.skillMoves)}</b></span>
                    <span><small>주발</small><b class="num">L${playerDetail.leftFoot} · R${playerDetail.rightFoot}</b></span>
                    <span><small>키/몸무게</small><b>${escapeHtml(playerDetail.height)} · ${escapeHtml(playerDetail.weight)}</b></span>
                    <span><small>체형</small><b>${escapeHtml(playerDetail.bodyType)}</b></span>
                    <span><small>생년월일</small><b>${escapeHtml(playerDetail.birthDate)}</b></span>
                    <span><small>명성</small><b>${escapeHtml(playerDetail.reputation)}</b></span>
                    <span><small>국적</small><b>${playerDetail.nationFlagUrl ? `<img class="flag" src="${playerDetail.nationFlagUrl}" alt="">` : ''}${escapeHtml(playerDetail.nation)}</b></span>
                </div>
                <div class="trait-list">${
                    playerDetail.traits.length
                        ? playerDetail.traits.map((trait) => `<span class="trait"><img src="${trait.iconUrl}" alt="" loading="lazy">${escapeHtml(trait.name)}</span>`).join('')
                        : '<span class="dim">특성 없음</span>'
                }</div>
                <div class="grade-switch" role="tablist" aria-label="강화 단계">${GRADE_LIST.map(
                    (grade) => `<button type="button" class="grade grade-${grade} ${grade === selectedGrade ? 'cur' : ''}" data-grade="${grade}">${grade}</button>`,
                ).join('')}</div>
                <div class="row wrapable" style="gap:8px;margin-top:12px">
                    <a class="btn sm" href="/upgrade?spid=${spid}&grade=${selectedGrade}">⚡ 이 선수 강화 시뮬</a>
                    <a class="btn sm" href="/players?q=${encodeURIComponent(playerDetail.name)}">다른 시즌 보기</a>
                    <button class="btn sm ghost" id="share-link">🔗 링크 복사</button>
                </div>
            </div>
        </section>

        <div class="grid player-grid">
            <div class="card">
                <div class="card-title">요약 능력치 <small>${selectedGrade}강 기준</small></div>
                <div class="radar-box"><canvas id="summary-radar"></canvas></div>
                <div class="summary-chips">${playerDetail.summaryStats
                    .map((stat) => `<div class="sum-chip"><small>${escapeHtml(stat.label)}</small><b class="num ${getStatColorClass(stat.value)}">${stat.value}</b></div>`)
                    .join('')}</div>
            </div>
            <div class="card">
                <div class="card-title">시세 추이 <small id="price-summary"></small></div>
                <div class="tabs sm" id="period-tabs">${PRICE_PERIODS.map(
                    ([label, days]) => `<button type="button" data-days="${days}" class="${days === selectedPeriodDays ? 'on' : ''}">${label}</button>`,
                ).join('')}</div>
                <div class="price-box"><canvas id="price-chart"></canvas></div>
                <div class="price-stats" id="price-stats"></div>
            </div>
        </div>

        <div class="card" style="margin-top:16px">
            <div class="card-title">전체 능력치 <small>${playerDetail.detailStats.length}종 · ${selectedGrade}강 기준</small></div>
            <div class="stat-groups">${groupDetailStats(playerDetail.detailStats)
                .map(
                    ([groupName, groupStats]) => `<div class="stat-group">
                        <div class="sg-title">${groupName}<span class="num">${Math.round(groupStats.reduce((sum, stat) => sum + stat.value, 0) / groupStats.length)}</span></div>
                        ${groupStats
                            .map(
                                (stat) => `<div class="stat-line"><span>${escapeHtml(stat.label)}</span>
                                    <i class="stat-bar"><i class="${getStatColorClass(stat.value)}" style="width:${Math.min(100, (stat.value / 160) * 100)}%"></i></i>
                                    <b class="num ${getStatColorClass(stat.value)}">${stat.value}</b></div>`,
                            )
                            .join('')}
                    </div>`,
                )
                .join('')}</div>
        </div>

        <div class="grid player-grid rev" style="margin-top:16px">
            <div class="card">
                <div class="card-title">강화 단계별 시세 <small>클릭하면 그 단계로 전환</small></div>
                <div id="grade-price-table">${gradePriceList.length ? renderGradePriceTable(baseOvr) : '<div class="skeleton" style="height:280px"></div>'}</div>
            </div>
            <div class="card">
                <div class="card-title">클럽 경력</div>
                ${
                    playerDetail.clubHistory.length
                        ? `<div class="club-list">${playerDetail.clubHistory
                              .map((club) => `<div class="club-item"><span class="num dim">${escapeHtml(club.years)}</span><b>${escapeHtml(club.club)}</b>${club.isLoan ? '<span class="chip">임대</span>' : ''}</div>`)
                              .join('')}</div>`
                        : '<div class="empty dim">클럽 경력 정보가 없어요.</div>'
                }
            </div>
        </div>
        <p class="dim tiny" style="margin-top:14px">능력치·시세 출처: FC온라인 공식 데이터센터. 팀컬러·훈련코치 효과는 포함되지 않은 기본 수치입니다.</p>`;

    renderSummaryRadar(playerDetail);
    bindPageEvents(playerDetail, baseOvr);
}

function renderSummaryRadar(playerDetail) {
    if (!Chart) return;
    radarChart?.destroy();
    radarChart = new Chart(findElement('#summary-radar'), {
        type: 'radar',
        data: {
            labels: playerDetail.summaryStats.map((stat) => stat.label),
            datasets: [
                {
                    data: playerDetail.summaryStats.map((stat) => stat.value),
                    borderColor: '#19e68c',
                    backgroundColor: 'rgba(25,230,140,.18)',
                    pointBackgroundColor: '#19e68c',
                },
            ],
        },
        options: {
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                r: {
                    min: 40,
                    max: 160,
                    ticks: { display: false, stepSize: 30 },
                    grid: { color: '#1f2a36' },
                    angleLines: { color: '#1f2a36' },
                    pointLabels: { font: { size: 13, weight: '700' }, color: '#c7d1dc' },
                },
            },
        },
    });
}

async function renderPriceChart() {
    const priceStatsElement = findElement('#price-stats');
    let priceHistory;
    try {
        priceHistory = await requestApi(`/api/datacenter/players/${spid}/price?grade=${selectedGrade}`);
    } catch {
        priceStatsElement.innerHTML = '<div class="dim">시세 정보를 불러오지 못했어요.</div>';
        return;
    }
    if (!priceHistory.prices.length) {
        priceStatsElement.innerHTML = '<div class="dim">거래 기록이 없어요.</div>';
        return;
    }
    const visibleCount = Number.isFinite(selectedPeriodDays) ? selectedPeriodDays : priceHistory.prices.length;
    const visibleDates = priceHistory.dates.slice(-visibleCount);
    const visiblePrices = priceHistory.prices.slice(-visibleCount);
    const firstPrice = visiblePrices[0];
    const currentPrice = visiblePrices.at(-1);
    const changePercent = firstPrice ? ((currentPrice - firstPrice) / firstPrice) * 100 : 0;
    const highestPrice = Math.max(...visiblePrices);
    const lowestPrice = Math.min(...visiblePrices);
    const isRising = changePercent >= 0;

    findElement('#price-summary').innerHTML = `${createGradeBadge(selectedGrade)} 현재가 <b class="num">${formatBP(currentPrice)}</b>`;
    priceStatsElement.innerHTML = `
        <span><small>변동</small><b class="num ${isRising ? 'win' : 'lose'}">${isRising ? '▲' : '▼'} ${Math.abs(changePercent).toFixed(1)}%</b></span>
        <span><small>최고</small><b class="num">${formatBP(highestPrice)}</b></span>
        <span><small>최저</small><b class="num">${formatBP(lowestPrice)}</b></span>
        <span><small>현재가 위치</small><b class="num">${highestPrice === lowestPrice ? '-' : Math.round(((currentPrice - lowestPrice) / (highestPrice - lowestPrice)) * 100) + '%'}</b></span>`;

    if (!Chart) return;
    priceChart?.destroy();
    const lineColor = isRising ? '#19e68c' : '#ff5468';
    priceChart = new Chart(findElement('#price-chart'), {
        type: 'line',
        data: {
            labels: visibleDates,
            datasets: [{ data: visiblePrices, borderColor: lineColor, backgroundColor: lineColor + '22', fill: true, tension: 0.25, pointRadius: 0, borderWidth: 2 }],
        },
        options: {
            maintainAspectRatio: false,
            interaction: { intersect: false, mode: 'index' },
            plugins: { legend: { display: false }, tooltip: { callbacks: { label: (context) => ' ' + formatBP(context.parsed.y) + ' BP' } } },
            scales: {
                x: { grid: { display: false }, ticks: { maxTicksLimit: 6 } },
                y: { ticks: { callback: (tickValue) => formatBP(tickValue), maxTicksLimit: 5 } },
            },
        },
    });
}

function bindPageEvents(playerDetail, baseOvr) {
    findElement('.grade-switch').addEventListener('click', (event) => {
        const gradeButton = event.target.closest('[data-grade]');
        if (gradeButton) changeGrade(Number(gradeButton.dataset.grade));
    });
    findElement('#grade-price-table').addEventListener('click', (event) => {
        const gradeRow = event.target.closest('[data-grade-row]');
        if (gradeRow) changeGrade(Number(gradeRow.dataset.gradeRow));
    });
    findElement('#period-tabs').addEventListener('click', (event) => {
        const periodButton = event.target.closest('[data-days]');
        if (!periodButton) return;
        selectedPeriodDays = Number(periodButton.dataset.days);
        findElements('#period-tabs button').forEach((button) => button.classList.toggle('on', button === periodButton));
        renderPriceChart();
    });
    findElement('#favorite-toggle').onclick = (event) => {
        const favoritePlayers = localStore.get('pfavs', []);
        const existingIndex = favoritePlayers.findIndex((favoritePlayer) => favoritePlayer.spid === spid);
        if (existingIndex >= 0) favoritePlayers.splice(existingIndex, 1);
        else favoritePlayers.unshift({ spid, pid: spid % 1000000, name: playerDetail.name, seasonImageUrl: playerDetail.seasonImageUrl });
        localStore.set('pfavs', favoritePlayers.slice(0, 50));
        const isAdded = existingIndex < 0;
        event.currentTarget.classList.toggle('on', isAdded);
        event.currentTarget.textContent = isAdded ? '★' : '☆';
        showToast(isAdded ? '관심 선수에 추가했어요' : '관심 선수에서 제거했어요');
    };
    findElement('#share-link').onclick = async () => {
        try {
            await navigator.clipboard.writeText(location.href);
            showToast('링크를 복사했어요');
        } catch {
            showToast(location.href);
        }
    };
    renderPriceChart();
    if (!gradePriceList.length) {
        loadGradePrices(playerDetail.name).then((loadedPrices) => {
            gradePriceList = loadedPrices;
            const gradeTableElement = findElement('#grade-price-table');
            if (gradeTableElement) gradeTableElement.innerHTML = renderGradePriceTable(baseOvr);
        });
    }
}

async function changeGrade(nextGrade) {
    if (nextGrade === selectedGrade) return;
    selectedGrade = nextGrade;
    history.replaceState(null, '', `/player?spid=${spid}&grade=${selectedGrade}`);
    await loadPlayer();
}

async function loadPlayer() {
    if (!spid) {
        playerRoot.innerHTML = '<div class="card empty">선수 정보가 없어요. <a class="btn sm" href="/players">선수 검색으로</a></div>';
        return;
    }
    try {
        const playerDetail = await requestApi(`/api/datacenter/players/${spid}?grade=${selectedGrade}`);
        renderPage(playerDetail);
    } catch (error) {
        playerRoot.innerHTML = `<div class="card empty">${escapeHtml(error.message)}<br><a class="btn sm" style="margin-top:12px" href="/players">선수 검색으로</a></div>`;
    }
}

loadPlayer();
