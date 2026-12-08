import {
    renderLayout,
    findElement,
    findElements,
    requestApi,
    escapeHtml,
    createPlayerImageTag,
    loadSeasons,
    createSeasonIconTag,
    POSITION_NAMES,
    SUBSTITUTE_POSITION,
    MATCH_TYPES,
    toPercent,
    formatBP,
    formatTimeAgo,
    getResultClassName,
    getRatingClassName,
    localStore,
    addRecentSearch,
    toggleFavoriteUser,
    showToast,
    openModal,
    renderQuickSearchChips,
    goToUserPage,
} from './common.js';
import { analyzeMatches, countByTimeBucket, TIME_BUCKET_LABELS, getTopPlayers, createInsights, createShotMapHtml } from './analysis.js';

await renderLayout();
const Chart = window.Chart;
Chart.defaults.color = '#8d9bab';
Chart.defaults.borderColor = '#1f2a36';
Chart.defaults.font.family = "'Pretendard Variable', Pretendard, sans-serif";

const MAX_MATCH_COUNT = 60;
const MATCHES_PER_PAGE = 20;

const resultContainer = findElement('#result');
const searchForm = findElement('#user-search');
const quickChipContainer = findElement('#quick');
const pageState = {
    user: null,
    matchType: 50,
    matches: [],
    nextOffset: 0,
    isLastPage: false,
    charts: [],
    tradeType: 'buy',
    activeSection: 'matches',
};
let seasonById = new Map();
const playerInfoBySpid = new Map();

renderQuickSearchChips(quickChipContainer);
searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const nickname = searchForm.nickname.value.trim();
    if (nickname) goToUserPage(nickname);
});

const nicknameFromUrl = (new URLSearchParams(location.search).get('n') || '').trim();
if (nicknameFromUrl) {
    searchForm.nickname.value = nicknameFromUrl;
    loadUser(nicknameFromUrl);
} else {
    resultContainer.innerHTML = `<div class="card empty"><div class="big">🔎</div><p>구단주 닉네임을 검색해 보세요.</p><p class="dim" style="font-size:13px">즐겨찾기(★)한 닉네임은 홈과 이 페이지 상단에 고정돼요.</p></div>`;
}

// 경기에 나온 선수들의 이름/시즌 정보를 한 번에 불러와 캐시
async function loadPlayerInfo(spidList) {
    const unknownSpids = [...new Set(spidList)].filter((spid) => !playerInfoBySpid.has(spid));
    for (let startIndex = 0; startIndex < unknownSpids.length; startIndex += 100) {
        const spidChunk = unknownSpids.slice(startIndex, startIndex + 100);
        const playerInfoList = await requestApi(`/api/players/by-spid?ids=${spidChunk.join(',')}`);
        playerInfoList.forEach((playerInfo) => playerInfoBySpid.set(playerInfo.spid, playerInfo));
    }
}

const getPlayerInfo = (spid) => playerInfoBySpid.get(spid) || { spid, name: '알 수 없음', seasonId: Math.floor(spid / 1000000) };

async function loadUser(nickname) {
    resultContainer.innerHTML = `<div class="skeleton" style="height:140px;margin-bottom:16px"></div><div class="skeleton" style="height:260px"></div>`;
    try {
        const [user, seasonData] = await Promise.all([requestApi(`/api/user?nickname=${encodeURIComponent(nickname)}`), loadSeasons()]);
        seasonById = seasonData.seasonById;
        pageState.user = user;
        addRecentSearch(user.nickname);
        renderQuickSearchChips(quickChipContainer);
        document.title = `${user.nickname} 전적 — FCOALWAYS`;
        renderProfileAndTabs();
        await switchMatchType(50);
    } catch (error) {
        resultContainer.innerHTML = `<div class="card empty"><div class="big">😢</div><p>${escapeHtml(error.message)}</p><button class="btn" onclick="location.reload()">다시 시도</button></div>`;
    }
}

function renderProfileAndTabs() {
    const user = pageState.user;
    const isFavorite = localStore.get('favs', []).includes(user.nickname);
    const maxDivisionHtml = user.maxDivision.length
        ? user.maxDivision
              .map(
                  (maxDivision) =>
                      `<div class="div-card"><span class="muted">${escapeHtml(maxDivision.matchTypeDesc)} 최고</span><b>${escapeHtml(maxDivision.divisionName)}</b><span class="dim">${escapeHtml(maxDivision.achievementDate.slice(0, 10))}</span></div>`,
              )
              .join('')
        : '<span class="dim" style="font-size:13px">등급 기록 없음</span>';

    resultContainer.innerHTML = `
        <section class="profile">
            <div class="avatar">${escapeHtml(user.nickname.slice(0, 1))}</div>
            <div class="profile-main">
                <h2>${escapeHtml(user.nickname)} <button class="star-btn ${isFavorite ? 'on' : ''}" id="favorite-button" title="즐겨찾기">★</button></h2>
                <div class="profile-level"><span class="num">Lv.${user.level}</span><span class="dim">구단주 레벨</span></div>
            </div>
            <div class="profile-actions">
                <a class="btn sm" href="/compare?a=${encodeURIComponent(user.nickname)}">⚔️ 비교</a>
                <button class="btn sm ghost" id="share-user">🔗 공유</button>
            </div>
            <div class="divs">${maxDivisionHtml}</div>
        </section>
        <div class="tabs type-tabs" id="type-tabs">
            ${MATCH_TYPES.map((matchType) => `<button data-type="${matchType.id}">${matchType.name}</button>`).join('')}
            <button data-type="trade">💰 거래</button>
        </div>
        <div id="panel"></div>`;

    findElement('#favorite-button').onclick = (event) => {
        const isAdded = toggleFavoriteUser(user.nickname);
        event.currentTarget.classList.toggle('on', isAdded);
        renderQuickSearchChips(quickChipContainer);
        showToast(isAdded ? '즐겨찾기에 추가했어요' : '즐겨찾기에서 제거했어요');
    };
    findElement('#share-user').onclick = async () => {
        try {
            await navigator.clipboard.writeText(location.href);
            showToast('전적 링크를 복사했어요');
        } catch {
            showToast(location.href);
        }
    };
    findElement('#type-tabs').onclick = (event) => {
        const tabButton = event.target.closest('button');
        if (!tabButton) return;
        if (tabButton.dataset.type === 'trade') showTradeHistory();
        else switchMatchType(Number(tabButton.dataset.type));
    };
}

function highlightTab(tabKey) {
    findElements('#type-tabs button').forEach((tabButton) => tabButton.classList.toggle('on', tabButton.dataset.type === String(tabKey)));
}

async function switchMatchType(matchType) {
    Object.assign(pageState, { matchType, matches: [], nextOffset: 0, isLastPage: false });
    highlightTab(matchType);
    findElement('#panel').innerHTML = `<div class="skeleton" style="height:260px"></div>`;
    await loadMoreMatches();
}

async function loadMoreMatches() {
    const moreButton = findElement('#more');
    if (moreButton) {
        moreButton.disabled = true;
        moreButton.innerHTML = '<span class="spinner" style="width:16px;height:16px;border-width:2px"></span> 불러오는 중';
    }
    try {
        const ouid = encodeURIComponent(pageState.user.ouid);
        const newMatches = await requestApi(`/api/user/${ouid}/matches?type=${pageState.matchType}&offset=${pageState.nextOffset}&limit=${MATCHES_PER_PAGE}`);
        pageState.matches.push(...newMatches);
        pageState.nextOffset += MATCHES_PER_PAGE;
        if (newMatches.length < MATCHES_PER_PAGE || pageState.nextOffset >= MAX_MATCH_COUNT) pageState.isLastPage = true;

        const allSpids = pageState.matches.flatMap((match) =>
            [...(match.me?.players || []), ...(match.opponent?.players || [])].map((matchPlayer) => matchPlayer.spid),
        );
        await loadPlayerInfo(allSpids);
        renderMatchAnalysis();
    } catch (error) {
        findElement('#panel').innerHTML = `<div class="card empty"><p>${escapeHtml(error.message)}</p></div>`;
    }
}

function destroyCharts() {
    pageState.charts.forEach((chart) => chart.destroy());
    pageState.charts = [];
}

// 분석 화면 안의 하위 탭: 경기 기록 / 핵심 선수 / 플레이 분석
const ANALYSIS_SECTIONS = [
    ['matches', '경기 기록'],
    ['players', '핵심 선수'],
    ['style', '플레이 분석'],
];

function createTopPlayerCardHtml(playerStats) {
    const playerInfo = getPlayerInfo(playerStats.spid);
    return `<a class="tp-card" href="/player?spid=${playerStats.spid}&grade=${playerStats.grade}">
        ${createPlayerImageTag(playerInfo)}
        <div class="tp-main">
            <div class="tp-name">${createSeasonIconTag(seasonById, playerInfo.seasonId)}<span class="pl-name">${escapeHtml(playerInfo.name)}</span><span class="grade grade-${playerStats.grade}">${playerStats.grade}</span></div>
            <div class="tp-sub"><span class="pos-tag">${POSITION_NAMES[playerStats.mainPosition]}</span><span>${playerStats.appearances}경기</span><span>⚽ ${playerStats.goals}</span><span>🅰 ${playerStats.assists}</span></div>
        </div>
        <span class="rating ${getRatingClassName(playerStats.averageRating)}">${playerStats.averageRating.toFixed(1)}</span>
    </a>`;
}

function renderMatchAnalysis() {
    destroyCharts();
    const matchList = pageState.matches;
    const panelElement = findElement('#panel');
    if (!matchList.length) {
        panelElement.innerHTML = `<div class="card empty"><div class="big">🏟️</div><p>이 모드의 최근 경기 기록이 없어요.</p></div>`;
        return;
    }
    const analysis = analyzeMatches(matchList);
    const topPlayers = getTopPlayers(matchList);
    const insightsHtml = createInsights(analysis)
        .map(([icon, message]) => `<div class="insight"><span class="insight-icon">${icon}</span><span>${message}</span></div>`)
        .join('');
    const loadMoreHtml = pageState.isLastPage
        ? `<span class="dim" style="font-size:13px">최대 ${matchList.length}경기까지 조회했어요</span>`
        : `<button class="btn" id="more" style="width:100%;max-width:320px">더 보기 (+${MATCHES_PER_PAGE})</button>`;

    panelElement.innerHTML = `
        <section class="summary-board card">
            <div class="sb-donut">
                <div class="donut-wrap"><canvas id="win-rate-chart"></canvas><div class="donut-center"><div><div class="num">${analysis.winRate.toFixed(0)}%</div><div class="muted" style="font-size:11px">승률</div></div></div></div>
            </div>
            <div class="sb-main">
                <div class="sb-record"><span class="win"><b class="num">${analysis.win}</b>승</span><span class="draw"><b class="num">${analysis.draw}</b>무</span><span class="lose"><b class="num">${analysis.lose}</b>패</span><span class="dim">최근 ${analysis.matchCount}경기</span></div>
                <div class="form-strip">${analysis.recentForm.map((matchResult) => `<span class="badge ${getResultClassName(matchResult)}">${matchResult}</span>`).join('')}</div>
                <div class="sb-stats">
                    <span><small>득점</small><b class="num">${analysis.averageGoalsFor.toFixed(2)}</b></span>
                    <span><small>실점</small><b class="num">${analysis.averageGoalsAgainst.toFixed(2)}</b></span>
                    <span><small>점유율</small><b class="num">${analysis.averagePossession.toFixed(0)}%</b></span>
                    <span><small>유효슈팅</small><b class="num">${analysis.shotAccuracy.toFixed(0)}%</b></span>
                    <span><small>골 전환</small><b class="num">${analysis.goalConversion.toFixed(0)}%</b></span>
                    <span><small>패스</small><b class="num">${analysis.passAccuracy.toFixed(0)}%</b></span>
                </div>
            </div>
        </section>

        <div class="section-tabs" id="section-tabs">${ANALYSIS_SECTIONS.map(
            ([sectionKey, sectionLabel]) => `<button data-section="${sectionKey}" class="${sectionKey === pageState.activeSection ? 'on' : ''}">${sectionLabel}</button>`,
        ).join('')}</div>

        <section data-section-panel="matches" class="${pageState.activeSection === 'matches' ? '' : 'hide'}">
            <div id="match-list">${matchList.map(createMatchRowHtml).join('')}</div>
            <div style="text-align:center;margin-top:16px">${loadMoreHtml}</div>
        </section>

        <section data-section-panel="players" class="${pageState.activeSection === 'players' ? '' : 'hide'}">
            <div class="card">
                <div class="card-title">핵심 선수 <small>공격포인트 · 출전 순 · 누르면 선수 정보</small></div>
                <div class="tp-list">${topPlayers.map(createTopPlayerCardHtml).join('')}</div>
            </div>
        </section>

        <section data-section-panel="style" class="${pageState.activeSection === 'style' ? '' : 'hide'}">
            <div class="card">
                <div class="card-title">FCOALWAYS 인사이트 <small>숫자로 본 내 플레이 스타일</small></div>
                <div class="insight-list">${insightsHtml}</div>
            </div>
            <div class="grid g-2" style="margin-top:16px">
                <div class="card"><div class="card-title">득점 · 실점 시간대 <small>분</small></div><div style="height:230px"><canvas id="goal-time-chart"></canvas></div></div>
                <div class="card"><div class="card-title">슈팅맵 <small>${analysis.allShots.length}개 슈팅</small></div>${createShotMapHtml(analysis.allShots)}</div>
            </div>
        </section>`;

    pageState.charts.push(
        new Chart(findElement('#win-rate-chart'), {
            type: 'doughnut',
            data: {
                labels: ['승', '무', '패'],
                datasets: [{ data: [analysis.win, analysis.draw, analysis.lose], backgroundColor: ['#19e68c', '#8a96a8', '#ff5468'], borderWidth: 0 }],
            },
            options: { cutout: '74%', plugins: { legend: { display: false } }, maintainAspectRatio: false },
        }),
        new Chart(findElement('#goal-time-chart'), {
            type: 'bar',
            data: {
                labels: TIME_BUCKET_LABELS,
                datasets: [
                    { label: '득점', data: countByTimeBucket(analysis.goalMinutesFor), backgroundColor: '#19e68c', borderRadius: 5 },
                    { label: '실점', data: countByTimeBucket(analysis.goalMinutesAgainst), backgroundColor: '#ff5468', borderRadius: 5 },
                ],
            },
            options: {
                maintainAspectRatio: false,
                scales: { y: { beginAtZero: true, ticks: { precision: 0 } }, x: { grid: { display: false } } },
                plugins: { legend: { position: 'bottom' } },
            },
        }),
    );

    findElement('#section-tabs').onclick = (event) => {
        const sectionButton = event.target.closest('[data-section]');
        if (!sectionButton) return;
        pageState.activeSection = sectionButton.dataset.section;
        findElements('#section-tabs button').forEach((button) => button.classList.toggle('on', button === sectionButton));
        findElements('[data-section-panel]').forEach((sectionPanel) => sectionPanel.classList.toggle('hide', sectionPanel.dataset.sectionPanel !== pageState.activeSection));
        // 숨겨진 상태에서 그려진 차트는 크기가 0이라 다시 맞춘다
        pageState.charts.forEach((chart) => chart.resize());
    };
    findElement('#match-list').onclick = (event) => {
        const matchRow = event.target.closest('.match');
        if (matchRow) openMatchDetail(pageState.matches.find((match) => match.matchId === matchRow.dataset.id));
    };
    findElement('#more')?.addEventListener('click', loadMoreMatches);
}

function createMatchRowHtml(match) {
    const resultClassName = getResultClassName(match.me.result);
    const matchDate = new Date(match.date + (match.date.endsWith('Z') ? '' : '+09:00'));
    const dateText = matchDate.toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });
    const timeText = matchDate.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
    // 내 팀 최고 평점 선수 (MOM)
    const myStarters = match.me.players.filter((matchPlayer) => matchPlayer.position !== SUBSTITUTE_POSITION);
    const bestPlayer = myStarters.reduce((currentBest, matchPlayer) => (!currentBest || matchPlayer.rating > currentBest.rating ? matchPlayer : currentBest), null);
    const bestPlayerInfo = bestPlayer && getPlayerInfo(bestPlayer.spid);
    return `<div class="match r-${resultClassName}" data-id="${escapeHtml(match.matchId)}" role="button" tabindex="0">
        <span class="edge"></span>
        <div class="m-result"><b class="${resultClassName}">${match.me.result}</b><span>${formatTimeAgo(match.date)}</span></div>
        <div class="m-board">
            <span class="side">${escapeHtml(match.me.nickname)}</span>
            <span class="score"><b class="${resultClassName}">${match.me.score}</b><i>:</i>${match.opponent.score}</span>
            <span class="side opp">${escapeHtml(match.opponent.nickname)}</span>
        </div>
        <div class="m-meta">
            <span>점유 <b>${match.me.possession}%</b></span>
            <span>슈팅 <b>${match.me.shots}</b><small>(${match.me.shotsOnTarget})</small></span>
            <span>평점 <b>${Number(match.me.rating).toFixed(1)}</b></span>
            ${bestPlayerInfo ? `<span class="m-mom">MOM <b>${escapeHtml(bestPlayerInfo.name)}</b></span>` : ''}
            <span class="m-date dim">${dateText} ${timeText}</span>
        </div>
        <span class="m-arrow">›</span>
    </div>`;
}

function createCompareRowHtml(label, myValue, opponentValue, formatValue = (value) => value) {
    const valueSum = myValue + opponentValue || 1;
    return `<div class="cmp-row">
        <span class="a num">${formatValue(myValue)}</span>
        <div class="cmp-bar left"><i style="width:${(myValue / valueSum) * 100}%"></i></div>
        <span class="lbl">${label}</span>
        <div class="cmp-bar right"><i style="width:${(opponentValue / valueSum) * 100}%"></i></div>
        <span class="b num">${formatValue(opponentValue)}</span>
    </div>`;
}

function createLineupHtml(team) {
    const starters = team.players
        .filter((matchPlayer) => matchPlayer.position !== SUBSTITUTE_POSITION)
        .sort((firstPlayer, secondPlayer) => firstPlayer.position - secondPlayer.position);
    const bestRating = Math.max(...starters.map((matchPlayer) => matchPlayer.rating));
    return starters
        .map((matchPlayer) => {
            const playerInfo = getPlayerInfo(matchPlayer.spid);
            const goalBadge = matchPlayer.goal ? ` <span title="골">⚽${matchPlayer.goal > 1 ? '×' + matchPlayer.goal : ''}</span>` : '';
            const assistBadge = matchPlayer.assist ? ` <span title="도움" class="muted">🅰${matchPlayer.assist > 1 ? '×' + matchPlayer.assist : ''}</span>` : '';
            const bestPlayerBadge = matchPlayer.rating === bestRating ? ' <span title="팀 내 최고 평점" style="color:var(--gold)">★</span>' : '';
            return `<div class="lineup-item">
                <span class="pos-tag">${POSITION_NAMES[matchPlayer.position]}</span>
                <div class="pl">${createSeasonIconTag(seasonById, playerInfo.seasonId)}<span class="pl-name">${escapeHtml(playerInfo.name)}</span><span class="grade grade-${matchPlayer.grade}">${matchPlayer.grade}</span>${goalBadge}${assistBadge}${bestPlayerBadge}</div>
                <span></span>
                <span class="rating ${getRatingClassName(matchPlayer.rating)}">${matchPlayer.rating.toFixed(1)}</span>
            </div>`;
        })
        .join('');
}

function openMatchDetail(match) {
    if (!match) return;
    const { me: myTeam, opponent: opponentTeam } = match;
    const createGoalMinutesText = (team) =>
        team.shotDetails
            .filter((shot) => shot.result === 3)
            .sort((firstShot, secondShot) => firstShot.minute - secondShot.minute)
            .map((shot) => `${shot.minute}′`)
            .join(' · ') || '-';
    const formatPercent = (value) => value + '%';

    openModal(
        `${escapeHtml(myTeam.nickname)} vs ${escapeHtml(opponentTeam.nickname)}`,
        `<div style="text-align:center;margin-bottom:18px">
            <div class="muted" style="font-size:13px">${escapeHtml(match.date.replace('T', ' ').slice(0, 16))}</div>
            <div class="num" style="font-size:54px;line-height:1.1"><span class="${getResultClassName(myTeam.result)}">${myTeam.score}</span> <span class="dim">:</span> ${opponentTeam.score}</div>
            <div class="vs-head keep" style="font-size:13px"><div class="muted" style="text-align:right">⚽ ${createGoalMinutesText(myTeam)}</div><div class="muted" style="text-align:left">⚽ ${createGoalMinutesText(opponentTeam)}</div></div>
        </div>
        <div class="card" style="background:var(--bg-2)">
            <div class="vs-head keep" style="margin-bottom:6px"><div class="vs-name a" style="font-size:15px">${escapeHtml(myTeam.nickname)}</div><div class="vs-name b" style="font-size:15px;text-align:right">${escapeHtml(opponentTeam.nickname)}</div></div>
            ${createCompareRowHtml('점유율', myTeam.possession, opponentTeam.possession, formatPercent)}
            ${createCompareRowHtml('슈팅', myTeam.shots, opponentTeam.shots)}
            ${createCompareRowHtml('유효슈팅', myTeam.shotsOnTarget, opponentTeam.shotsOnTarget)}
            ${createCompareRowHtml('패스 성공률', toPercent(myTeam.passSuccess, myTeam.passTry), toPercent(opponentTeam.passSuccess, opponentTeam.passTry), formatPercent)}
            ${createCompareRowHtml('태클 성공', myTeam.tackleSuccess, opponentTeam.tackleSuccess)}
            ${createCompareRowHtml('코너킥', myTeam.corners, opponentTeam.corners)}
            ${createCompareRowHtml('파울', myTeam.fouls, opponentTeam.fouls)}
            ${createCompareRowHtml('경고/퇴장', myTeam.yellow + myTeam.red, opponentTeam.yellow + opponentTeam.red)}
            ${createCompareRowHtml('평균 평점', myTeam.rating, opponentTeam.rating, (value) => Number(value).toFixed(1))}
        </div>
        <div class="lineups" style="margin-top:16px">
            <div><div class="card-title">${escapeHtml(myTeam.nickname)} 라인업</div>${createLineupHtml(myTeam)}</div>
            <div><div class="card-title">${escapeHtml(opponentTeam.nickname)} 라인업</div>${createLineupHtml(opponentTeam)}</div>
        </div>
        <div class="grid g-2" style="margin-top:16px">
            <div><div class="card-title">${escapeHtml(myTeam.nickname)} 슈팅맵</div>${createShotMapHtml(myTeam.shotDetails)}</div>
            <div><div class="card-title">${escapeHtml(opponentTeam.nickname)} 슈팅맵</div>${createShotMapHtml(opponentTeam.shotDetails)}</div>
        </div>`,
    );
}

// ---------- 거래 기록 (기존 이적시장 stub 완성) ----------
async function showTradeHistory() {
    destroyCharts();
    highlightTab('trade');
    findElement('#panel').innerHTML = `
        <div class="card">
            <div class="row" style="margin-bottom:12px">
                <div class="tabs" id="trade-tabs"><button data-trade-type="buy">구매</button><button data-trade-type="sell">판매</button></div>
                <span class="spacer"></span><span class="muted" id="trade-summary" style="font-size:13px"></span>
            </div>
            <div id="trade-body"><div class="skeleton" style="height:200px"></div></div>
        </div>`;

    const loadTrades = async (tradeType) => {
        pageState.tradeType = tradeType;
        findElements('#trade-tabs button').forEach((tabButton) => tabButton.classList.toggle('on', tabButton.dataset.tradeType === tradeType));
        const tradeBody = findElement('#trade-body');
        const tradeSummary = findElement('#trade-summary');
        tradeBody.innerHTML = `<div class="skeleton" style="height:200px"></div>`;
        try {
            const tradeList = await requestApi(`/api/user/${encodeURIComponent(pageState.user.ouid)}/trades?type=${tradeType}&limit=50`);
            if (!tradeList.length) {
                tradeBody.innerHTML = `<div class="empty">최근 ${tradeType === 'buy' ? '구매' : '판매'} 기록이 없어요.</div>`;
                tradeSummary.textContent = '';
                return;
            }
            const totalValue = tradeList.reduce((sum, trade) => sum + trade.value, 0);
            tradeSummary.innerHTML = `${tradeList.length}건 · 합계 <b class="num" style="color:var(--gold);font-size:16px">${formatBP(totalValue)}</b> BP`;
            const tradeRowsHtml = tradeList
                .map(
                    (trade) => `<tr>
                        <td class="muted" style="white-space:nowrap">${escapeHtml(trade.tradeDate.replace('T', ' ').slice(0, 16))}</td>
                        <td><div class="pl">${createPlayerImageTag(trade.player)}${createSeasonIconTag(seasonById, trade.player.seasonId)}<span class="pl-name">${escapeHtml(trade.player.name)}</span><span class="grade grade-${trade.grade}">${trade.grade}</span></div></td>
                        <td class="r num" style="font-size:17px">${formatBP(trade.value)}</td>
                    </tr>`,
                )
                .join('');
            tradeBody.innerHTML = `<div class="table-scroll"><table class="table"><thead><tr><th>일시</th><th>선수</th><th class="r">가격 (BP)</th></tr></thead><tbody>${tradeRowsHtml}</tbody></table></div>`;
        } catch (error) {
            tradeBody.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
        }
    };

    findElement('#trade-tabs').onclick = (event) => {
        const tabButton = event.target.closest('button');
        if (tabButton) loadTrades(tabButton.dataset.tradeType);
    };
    loadTrades(pageState.tradeType);
}
