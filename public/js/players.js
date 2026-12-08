import {
    renderLayout,
    findElement,
    findElements,
    requestApi,
    escapeHtml,
    loadSeasons,
    createSeasonIconTag,
    createPlayerImageTag,
    localStore,
    showToast,
    openModal,
    formatBP,
} from './common.js';

await renderLayout();
const Chart = window.Chart;
Chart.defaults.color = '#8d9bab';
Chart.defaults.borderColor = '#1f2a36';
const { seasonList, seasonById } = await loadSeasons();

const PAGE_SIZE = 60;
const MAX_RESULT_COUNT = 200;
const PRICE_LINE_COLORS = ['#19e68c', '#f2c14e', '#4da3ff', '#ff5468', '#c98a56', '#c9d3de', '#b98cff', '#5ff3b5', '#ff9f43', '#8a96a8'];

const searchForm = findElement('#p-form');
const playerGrid = findElement('#p-grid');
const searchState = { query: '', seasonId: '', limit: PAGE_SIZE, players: [], totalCount: 0, isFavoriteMode: false };
let latestSearchId = 0; // 늦게 도착한 이전 검색 결과가 화면을 덮어쓰지 않도록

// ---------- 시즌 필터 ----------
findElement('#season-strip').innerHTML =
    `<button data-season-id="" class="on">전체</button>` +
    seasonList
        .map((season) => `<button data-season-id="${season.seasonId}" title="${escapeHtml(season.longName)}"><img src="${season.seasonImg}" alt="" loading="lazy">${escapeHtml(season.shortName)}</button>`)
        .join('');
findElement('#season-strip').onclick = (event) => {
    const seasonButton = event.target.closest('button');
    if (!seasonButton) return;
    findElements('#season-strip button').forEach((button) => button.classList.toggle('on', button === seasonButton));
    Object.assign(searchState, { seasonId: seasonButton.dataset.seasonId, isFavoriteMode: false, limit: PAGE_SIZE });
    searchPlayers();
};

// ---------- 관심 선수 ----------
const getFavoritePlayers = () => localStore.get('pfavs', []);
const isFavoritePlayer = (spid) => getFavoritePlayers().some((favoritePlayer) => favoritePlayer.spid === spid);

function createPlayerCardHtml(player) {
    return `<div class="p-card" data-spid="${player.spid}">
        ${isFavoritePlayer(player.spid) ? '<span class="fav">★</span>' : ''}
        <div class="ph">${createPlayerImageTag(player, { className: '', useActionImage: true, altText: player.name })}</div>
        <div class="bt">${createSeasonIconTag(seasonById, player.seasonId)}<span class="pl-name">${escapeHtml(player.name)}</span></div>
    </div>`;
}

// ---------- 검색 ----------
async function searchPlayers() {
    const resultCountElement = findElement('#p-count');
    const moreButton = findElement('#p-more');
    const searchId = ++latestSearchId;

    if (searchState.isFavoriteMode) {
        searchState.players = getFavoritePlayers();
        searchState.totalCount = searchState.players.length;
    } else {
        if (!searchState.query && !searchState.seasonId) {
            playerGrid.innerHTML = '';
            resultCountElement.innerHTML = '선수 이름을 검색하거나 시즌을 선택하세요.';
            moreButton.classList.add('hide');
            return;
        }
        playerGrid.innerHTML = Array(12).fill('<div class="skeleton" style="height:196px"></div>').join('');
        try {
            const searchResult = await requestApi(
                `/api/players?q=${encodeURIComponent(searchState.query)}&season=${searchState.seasonId}&limit=${searchState.limit}`,
            );
            if (searchId !== latestSearchId) return;
            searchState.players = searchResult.items;
            searchState.totalCount = searchResult.total;
        } catch (error) {
            if (searchId !== latestSearchId) return;
            playerGrid.innerHTML = `<div class="empty" style="grid-column:1/-1">${escapeHtml(error.message)}</div>`;
            return;
        }
    }

    resultCountElement.innerHTML = searchState.isFavoriteMode
        ? `★ 관심 선수 <b>${searchState.totalCount}</b>명`
        : `검색 결과 <b>${searchState.totalCount.toLocaleString()}</b>건`;

    const emptyMessage = searchState.isFavoriteMode ? '아직 관심 선수가 없어요. 선수를 눌러 ☆를 눌러보세요.' : '검색 결과가 없어요.';
    playerGrid.innerHTML = searchState.players.length
        ? searchState.players.map(createPlayerCardHtml).join('')
        : `<div class="empty" style="grid-column:1/-1"><div class="big">🔍</div>${emptyMessage}</div>`;

    const hasMoreResults = !searchState.isFavoriteMode && searchState.players.length < searchState.totalCount && searchState.limit < MAX_RESULT_COUNT;
    moreButton.classList.toggle('hide', !hasMoreResults);
}

searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    Object.assign(searchState, { query: searchForm.query.value.trim(), isFavoriteMode: false, limit: PAGE_SIZE });
    searchPlayers();
});
findElement('#p-more').onclick = () => {
    searchState.limit = Math.min(MAX_RESULT_COUNT, searchState.limit + PAGE_SIZE);
    searchPlayers();
};
findElement('#p-favs').onclick = () => {
    searchState.isFavoriteMode = !searchState.isFavoriteMode;
    findElement('#p-favs').classList.toggle('primary', searchState.isFavoriteMode);
    searchPlayers();
};

playerGrid.addEventListener('click', (event) => {
    const playerCard = event.target.closest('.p-card');
    if (!playerCard) return;
    const clickedPlayer = searchState.players.find((player) => player.spid === Number(playerCard.dataset.spid));
    if (clickedPlayer) openPlayerDetail(clickedPlayer);
});

// ---------- 선수 상세 + 시세 메모 ----------
let priceChart = null;
const getTodayText = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const sortByDate = (priceRecords) => priceRecords.sort((firstRecord, secondRecord) => firstRecord.date.localeCompare(secondRecord.date));

function openPlayerDetail(player) {
    const season = seasonById.get(player.seasonId);
    const priceStorageKey = `price:${player.spid}`;
    const getPriceRecords = () => sortByDate(localStore.get(priceStorageKey, []));
    const isFavorite = isFavoritePlayer(player.spid);
    const gradeOptionsHtml = Array.from({ length: 10 }, (_, gradeIndex) => `<option value="${gradeIndex + 1}">${gradeIndex + 1}카</option>`).join('');

    const { modalElement } = openModal(
        escapeHtml(player.name),
        `<div class="potd" style="grid-template-columns:200px 1fr">
            <div class="potd-img" style="height:220px">${createPlayerImageTag(player, { className: '', useActionImage: true, altText: player.name })}</div>
            <div>
                <div class="row" style="gap:8px">${season ? `<img src="${season.seasonImg}" style="height:20px" alt="">` : ''}<span class="muted">${escapeHtml(season?.longName || '')}</span></div>
                <h3 style="margin:6px 0 2px;font-size:26px">${escapeHtml(player.name)}</h3>
                <div class="dim" style="font-size:12px;margin-bottom:14px">spid ${player.spid}</div>
                <div class="row wrapable">
                    <button class="btn sm ${isFavorite ? 'gold' : ''}" id="favorite-player-button">${isFavorite ? '★ 관심 선수' : '☆ 관심 선수 추가'}</button>
                    <a class="btn sm" href="/upgrade?spid=${player.spid}">⭐ 강화 시뮬</a>
                    <a class="btn sm ghost" href="https://fconline.nexon.com/DataCenter/PlayerInfo?spid=${player.spid}" target="_blank" rel="noopener">공식 데이터센터 ↗</a>
                </div>
            </div>
        </div>
        <div class="card" style="margin-top:16px;background:var(--bg-2)">
            <div class="card-title">내 시세 메모 <small>이 브라우저에만 저장돼요</small></div>
            <form class="row wrapable" id="price-form">
                <input class="input" type="date" name="date" value="${getTodayText()}" required>
                <select class="select" name="grade">${gradeOptionsHtml}</select>
                <input class="input" name="price" placeholder="가격 (BP)" inputmode="numeric" required style="flex:1;min-width:140px">
                <button class="btn primary">기록</button>
            </form>
            <div style="height:200px;margin-top:14px"><canvas id="price-chart"></canvas></div>
            <div id="price-list" style="margin-top:10px"></div>
        </div>`,
        {
            onClose: () => {
                priceChart?.destroy();
                priceChart = null;
            },
        },
    );

    findElement('#favorite-player-button', modalElement).onclick = (event) => {
        const favoritePlayers = getFavoritePlayers();
        const existingIndex = favoritePlayers.findIndex((favoritePlayer) => favoritePlayer.spid === player.spid);
        if (existingIndex >= 0) favoritePlayers.splice(existingIndex, 1);
        else favoritePlayers.unshift({ spid: player.spid, name: player.name, seasonId: player.seasonId, pid: player.pid });
        localStore.set('pfavs', favoritePlayers);
        const isAdded = existingIndex < 0;
        event.currentTarget.className = `btn sm ${isAdded ? 'gold' : ''}`;
        event.currentTarget.textContent = isAdded ? '★ 관심 선수' : '☆ 관심 선수 추가';
        showToast(isAdded ? '관심 선수에 추가했어요' : '관심 선수에서 제거했어요');
        searchPlayers();
    };

    const priceForm = findElement('#price-form', modalElement);
    priceForm.price.addEventListener('input', () => {
        const digits = priceForm.price.value.replace(/[^\d]/g, '');
        priceForm.price.value = digits ? Number(digits).toLocaleString('ko-KR') : '';
    });

    const renderPriceHistory = () => {
        const priceRecords = getPriceRecords();
        const recordedDates = [...new Set(priceRecords.map((priceRecord) => priceRecord.date))];
        const recordedGrades = [...new Set(priceRecords.map((priceRecord) => priceRecord.grade))].sort((firstGrade, secondGrade) => firstGrade - secondGrade);

        priceChart?.destroy();
        priceChart = new Chart(findElement('#price-chart', modalElement), {
            type: 'line',
            data: {
                labels: recordedDates,
                datasets: recordedGrades.map((grade, gradeIndex) => ({
                    label: `${grade}카`,
                    data: recordedDates.map((date) => priceRecords.find((priceRecord) => priceRecord.date === date && priceRecord.grade === grade)?.price ?? null),
                    borderColor: PRICE_LINE_COLORS[gradeIndex % PRICE_LINE_COLORS.length],
                    backgroundColor: PRICE_LINE_COLORS[gradeIndex % PRICE_LINE_COLORS.length],
                    tension: 0.3,
                    spanGaps: true,
                })),
            },
            options: {
                maintainAspectRatio: false,
                scales: { y: { ticks: { callback: (tickValue) => formatBP(tickValue) } } },
                plugins: { tooltip: { callbacks: { label: (tooltipItem) => `${tooltipItem.dataset.label}: ${formatBP(tooltipItem.parsed.y)} BP` } } },
            },
        });

        findElement('#price-list', modalElement).innerHTML = priceRecords.length
            ? `<table class="table"><tbody>${priceRecords
                  .map(
                      (priceRecord, recordIndex) => `<tr>
                        <td class="muted">${priceRecord.date}</td>
                        <td><span class="grade grade-${priceRecord.grade}">${priceRecord.grade}</span></td>
                        <td class="r num" style="font-size:16px">${formatBP(priceRecord.price)}</td>
                        <td class="r"><button class="btn sm ghost" data-remove-index="${recordIndex}">✕</button></td>
                    </tr>`,
                  )
                  .reverse()
                  .join('')}</tbody></table>`
            : '<div class="dim" style="text-align:center;font-size:13px">거래소에서 본 가격을 기록해 두면 추이를 그래프로 볼 수 있어요.</div>';
    };

    priceForm.addEventListener('submit', (event) => {
        event.preventDefault();
        const price = Number(priceForm.price.value.replace(/[^\d]/g, ''));
        if (!price) return;
        const date = priceForm.date.value;
        const grade = Number(priceForm.grade.value);
        // 같은 날짜·같은 강화 단계는 덮어쓰기
        const priceRecords = getPriceRecords().filter((priceRecord) => !(priceRecord.date === date && priceRecord.grade === grade));
        priceRecords.push({ date, grade, price });
        localStore.set(priceStorageKey, priceRecords);
        priceForm.price.value = '';
        renderPriceHistory();
    });

    findElement('#price-list', modalElement).addEventListener('click', (event) => {
        const removeButton = event.target.closest('[data-remove-index]');
        if (!removeButton) return;
        const priceRecords = getPriceRecords();
        priceRecords.splice(Number(removeButton.dataset.removeIndex), 1);
        localStore.set(priceStorageKey, priceRecords);
        renderPriceHistory();
    });

    renderPriceHistory();
}

const queryFromUrl = new URLSearchParams(location.search).get('q');
if (queryFromUrl) {
    searchForm.query.value = queryFromUrl;
    searchState.query = queryFromUrl;
}
searchPlayers();
