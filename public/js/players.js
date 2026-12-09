import {
    renderLayout,
    findElement,
    requestApi,
    escapeHtml,
    createPlayerImageTag,
    formatBP,
    formatNumber,
    localStore,
    openModal,
    showToast,
    GRADE_LIST,
    createGradeBadge,
} from './common.js';
import { createPlayerFilter, createEmptyFilters, loadFilterOptions } from './player-filter.js';

await renderLayout();

// ---------- 상수 ----------
const MAX_COMPARE_PLAYERS = 3;
const SUMMARY_STAT_LABELS = { sprintspeed: '속력', acceleration: '가속', strength: '몸싸움', stamina: '체력' };

// ---------- 상태 ----------
let playerFilter = null; // 상세 필터 컨트롤러 (필터 목록을 받은 뒤 생성)
let filtersFromUrl = createEmptyFilters();
let searchedPlayers = [];
let latestSearchId = 0;
const comparePlayers = new Map(); // spid → 선수 요약

const searchForm = findElement('#ps-form');
const resultContainer = findElement('#ps-results');
const filterPanel = findElement('#filter-panel');
const filterBody = findElement('#filter-body');

searchForm.grade.innerHTML = GRADE_LIST.map((grade) => `<option value="${grade}">${grade}강</option>`).join('');

const getActiveFilters = () => (playerFilter ? playerFilter.getFilters() : filtersFromUrl);
const countActiveFilters = () => (playerFilter ? playerFilter.countActiveFilters() : 0);

// ---------- URL ↔ 상태 ----------
function readStateFromUrl() {
    const urlParams = new URLSearchParams(location.search);
    searchForm.query.value = urlParams.get('q') || '';
    searchForm.grade.value = urlParams.get('grade') || '1';
    searchForm.sort.value = urlParams.get('sort') || '';
    filtersFromUrl = createEmptyFilters();
    for (const [filterKey, defaultValue] of Object.entries(filtersFromUrl)) {
        const rawValue = urlParams.get(filterKey);
        if (rawValue === null) continue;
        if (defaultValue instanceof Set) filtersFromUrl[filterKey] = new Set(rawValue.split(',').filter(Boolean));
        else if (typeof defaultValue === 'boolean') filtersFromUrl[filterKey] = rawValue === '1';
        else filtersFromUrl[filterKey] = rawValue;
    }
}

function writeStateToUrl() {
    const urlParams = new URLSearchParams();
    if (searchForm.query.value.trim()) urlParams.set('q', searchForm.query.value.trim());
    if (searchForm.grade.value !== '1') urlParams.set('grade', searchForm.grade.value);
    if (searchForm.sort.value) urlParams.set('sort', searchForm.sort.value);
    const defaultFilters = createEmptyFilters();
    for (const [filterKey, filterValue] of Object.entries(getActiveFilters())) {
        if (filterValue instanceof Set) {
            if (filterValue.size) urlParams.set(filterKey, [...filterValue].join(','));
        } else if (typeof filterValue === 'boolean') {
            if (filterValue) urlParams.set(filterKey, '1');
        } else if (filterValue !== defaultFilters[filterKey] && filterValue !== '') {
            urlParams.set(filterKey, filterValue);
        }
    }
    const queryText = urlParams.toString();
    history.replaceState(null, '', '/players' + (queryText ? '?' + queryText : ''));
}

// ---------- 필터 패널 (player-filter.js) ----------
function updateFilterCount() {
    const activeFilterCount = countActiveFilters();
    const filterCountElement = findElement('#filter-count');
    filterCountElement.textContent = activeFilterCount;
    filterCountElement.classList.toggle('hide', !activeFilterCount);
    renderActiveFilterChips();
}

function renderActiveFilterChips() {
    if (!playerFilter) return;
    findElement('#active-filters').innerHTML = playerFilter
        .describeActiveFilters()
        .map(([filterKey, label]) => `<span class="chip on">${escapeHtml(label)}<span class="x" data-remove-filter="${filterKey}" title="필터 해제">✕</span></span>`)
        .join('');
}

const openFilterSheet = () => {
    filterPanel.classList.add('open');
    document.body.classList.add('sheet-open');
};
const closeFilterSheet = () => {
    filterPanel.classList.remove('open');
    document.body.classList.remove('sheet-open');
};
findElement('#filter-open').onclick = openFilterSheet;
findElement('#filter-close').onclick = closeFilterSheet;
findElement('#filter-apply').onclick = () => {
    closeFilterSheet();
    searchPlayers();
};
findElement('#filter-reset').onclick = () => playerFilter?.resetFilters();
findElement('#active-filters').addEventListener('click', (event) => {
    const removeButton = event.target.closest('[data-remove-filter]');
    if (!removeButton || !playerFilter) return;
    playerFilter.removeFilter(removeButton.dataset.removeFilter);
    searchPlayers();
});

// ---------- 검색 ----------
function buildSearchQueryText() {
    const urlParams = new URLSearchParams();
    urlParams.set('name', searchForm.query.value.trim());
    urlParams.set('grade', searchForm.grade.value);
    if (searchForm.sort.value && searchForm.sort.value !== 'value') urlParams.set('sort', searchForm.sort.value);
    playerFilter?.appendSearchParams(urlParams);
    return urlParams.toString();
}

const getSelectedGrade = () => Number(searchForm.grade.value) || 1;
const getPlayerPriceAtGrade = (player) => player.bpByGrade[getSelectedGrade() - 1] || 0;

// BP 1억당 OVR — 같은 OVR 이면 싼 선수가 위로
const calculateValueScore = (player) => {
    const playerPrice = getPlayerPriceAtGrade(player);
    return playerPrice ? player.ovr / Math.log10(playerPrice) : 0;
};

async function searchPlayers() {
    writeStateToUrl();
    const hasQuery = searchForm.query.value.trim() || countActiveFilters() > 0 || searchForm.sort.value;
    if (!hasQuery) {
        resultContainer.innerHTML = '';
        findElement('#ps-count').textContent = '이름을 입력하거나 필터를 골라 검색하세요.';
        return;
    }
    const searchId = ++latestSearchId;
    resultContainer.innerHTML = Array.from({ length: 6 }, () => '<div class="skeleton" style="height:76px;margin-bottom:8px"></div>').join('');
    findElement('#ps-count').textContent = '검색 중…';
    try {
        const playerList = await requestApi('/api/datacenter/players?' + buildSearchQueryText());
        if (searchId !== latestSearchId) return;
        searchedPlayers = searchForm.sort.value === 'value' ? [...playerList].sort((firstPlayer, secondPlayer) => calculateValueScore(secondPlayer) - calculateValueScore(firstPlayer)) : playerList;
        renderSearchResults();
    } catch (error) {
        if (searchId !== latestSearchId) return;
        resultContainer.innerHTML = `<div class="card empty">${escapeHtml(error.message)}<br><small class="dim">데이터센터 응답이 늦을 수 있어요. 잠시 후 다시 시도해 주세요.</small></div>`;
        findElement('#ps-count').textContent = '';
    }
}

const getPositionGroupClass = (group) => ({ fw: 'pos-fw', mf: 'pos-mf', df: 'pos-df', gk: 'pos-gk' })[group] || '';

function createPlayerRowHtml(player) {
    const selectedGrade = getSelectedGrade();
    const playerPrice = getPlayerPriceAtGrade(player);
    const isCompared = comparePlayers.has(player.spid);
    const summaryStatHtml = Object.entries(SUMMARY_STAT_LABELS)
        .map(([statKey, statLabel]) => `<span class="ss"><small>${statLabel}</small><b class="num">${player.summaryStats[statKey] ?? '-'}</b></span>`)
        .join('');
    return `<div class="ps-row" data-spid="${player.spid}">
        <label class="cmp-check" title="스탯 비교에 추가"><input type="checkbox" data-compare="${player.spid}" ${isCompared ? 'checked' : ''}><span></span></label>
        <a class="ps-link" href="/player?spid=${player.spid}&grade=${selectedGrade}">
            <div class="ps-face">${createPlayerImageTag(player, { className: 'pl-img lg', useActionImage: true, altText: player.name })}</div>
            <div class="ps-info">
                <div class="ps-name"><img class="pl-season" src="${player.seasonImageUrl}" alt="${escapeHtml(player.seasonCode)}">${escapeHtml(player.name)}</div>
                <div class="ps-pos">${player.positions
                    .map((position) => `<span class="pos-chip ${getPositionGroupClass(position.group)}">${position.name}<b class="num">${position.ovr}</b></span>`)
                    .join('')}
                    <span class="dim ps-foot">L${player.leftFoot}·R${player.rightFoot}</span></div>
            </div>
            <div class="ps-stats">${summaryStatHtml}</div>
            <div class="ps-salary"><small>급여</small><b class="num">${player.salary}</b></div>
            <div class="ps-price"><small>${createGradeBadge(selectedGrade)} 시세</small><b class="num">${playerPrice ? formatBP(playerPrice) : '-'}</b></div>
            <div class="ps-rating"><small>평점</small><b class="num">${player.userRating ?? '-'}</b><small class="dim">(${formatNumber(player.userRatingCount)})</small></div>
        </a>
    </div>`;
}

function renderSearchResults() {
    findElement('#ps-count').innerHTML = searchedPlayers.length
        ? `<b>${searchedPlayers.length}</b>명 ${searchedPlayers.length >= 200 ? '<span class="dim">(최대 200명까지 표시 · 필터로 좁혀보세요)</span>' : ''}`
        : '검색 결과가 없어요';
    resultContainer.innerHTML = searchedPlayers.length
        ? searchedPlayers.map(createPlayerRowHtml).join('')
        : '<div class="card empty"><div class="big">🔍</div>조건에 맞는 선수가 없어요. 필터를 조금 넓혀보세요.</div>';
}

searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    searchPlayers();
});
searchForm.grade.addEventListener('change', () => (searchedPlayers.length ? searchPlayers() : writeStateToUrl()));
searchForm.sort.addEventListener('change', searchPlayers);

// ---------- 관심 선수 ----------
const getFavoritePlayers = () => localStore.get('pfavs', []);
findElement('#ps-favorites').onclick = () => {
    const favoritePlayers = getFavoritePlayers();
    if (!favoritePlayers.length) {
        showToast('선수 상세 페이지에서 ☆ 버튼으로 관심 선수를 추가할 수 있어요');
        return;
    }
    openModal(
        '★ 관심 선수',
        `<div class="search-results" style="max-height:60vh">${favoritePlayers
            .map(
                (favoritePlayer) => `<a class="sr-item" href="/player?spid=${favoritePlayer.spid}">${createPlayerImageTag(favoritePlayer)}
                    ${favoritePlayer.seasonImageUrl ? `<img class="pl-season" src="${favoritePlayer.seasonImageUrl}" alt="">` : ''}
                    <div class="s-name"><b>${escapeHtml(favoritePlayer.name)}</b><small>${favoritePlayer.spid}</small></div><span class="dim">›</span></a>`,
            )
            .join('')}</div>`,
    );
};

// ---------- 스탯 비교 (최대 3명) ----------
function renderCompareDock() {
    const compareDock = findElement('#compare-dock');
    compareDock.classList.toggle('hide', comparePlayers.size === 0);
    compareDock.innerHTML = `
        <div class="dock-players">${[...comparePlayers.values()]
            .map(
                (player) => `<span class="dock-player">${createPlayerImageTag(player)}<span>${escapeHtml(player.name)}</span>
                    <button type="button" class="x" data-remove-compare="${player.spid}" aria-label="비교에서 제거">✕</button></span>`,
            )
            .join('')}</div>
        <button type="button" class="btn primary sm" id="open-compare" ${comparePlayers.size < 2 ? 'disabled' : ''}>스탯 비교 (${comparePlayers.size}/${MAX_COMPARE_PLAYERS})</button>`;
}

resultContainer.addEventListener('change', (event) => {
    const compareCheckbox = event.target.closest('[data-compare]');
    if (!compareCheckbox) return;
    const spid = Number(compareCheckbox.dataset.compare);
    if (compareCheckbox.checked) {
        if (comparePlayers.size >= MAX_COMPARE_PLAYERS) {
            compareCheckbox.checked = false;
            showToast(`비교는 최대 ${MAX_COMPARE_PLAYERS}명까지 가능해요`);
            return;
        }
        comparePlayers.set(spid, searchedPlayers.find((player) => player.spid === spid));
    } else {
        comparePlayers.delete(spid);
    }
    renderCompareDock();
});

findElement('#compare-dock').addEventListener('click', (event) => {
    const removeButton = event.target.closest('[data-remove-compare]');
    if (removeButton) {
        comparePlayers.delete(Number(removeButton.dataset.removeCompare));
        const compareCheckbox = findElement(`[data-compare="${removeButton.dataset.removeCompare}"]`);
        if (compareCheckbox) compareCheckbox.checked = false;
        renderCompareDock();
        return;
    }
    if (event.target.closest('#open-compare')) openStatCompare();
});

async function openStatCompare() {
    const selectedGrade = getSelectedGrade();
    const { bodyElement } = openModal(`선수 스탯 비교 · ${selectedGrade}강 기준`, '<div class="empty"><div class="spinner" style="margin:auto"></div></div>');
    let playerDetails;
    try {
        playerDetails = await Promise.all([...comparePlayers.keys()].map((spid) => requestApi(`/api/datacenter/players/${spid}?grade=${selectedGrade}`)));
    } catch (error) {
        bodyElement.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
        return;
    }
    const compareColors = ['var(--primary)', 'var(--blue)', 'var(--gold)'];
    const statRowsHtml = (statListSelector) =>
        statListSelector(playerDetails[0])
            .map((stat, statIndex) => {
                const statValues = playerDetails.map((playerDetail) => statListSelector(playerDetail)[statIndex]?.value ?? 0);
                const bestValue = Math.max(...statValues);
                return `<tr><td class="muted">${escapeHtml(stat.label)}</td>${statValues
                    .map(
                        (statValue, playerIndex) =>
                            `<td><div class="cmp-cell ${statValue === bestValue && statValues.filter((value) => value === bestValue).length < statValues.length ? 'best' : ''}">
                                <b class="num">${statValue}</b><i style="width:${Math.min(100, (statValue / 160) * 100)}%;background:${compareColors[playerIndex]}"></i></div></td>`,
                    )
                    .join('')}</tr>`;
            })
            .join('');
    bodyElement.innerHTML = `
        <div class="table-scroll"><table class="table cmp-table">
            <thead><tr><th></th>${playerDetails
                .map(
                    (playerDetail, playerIndex) => `<th><a href="/player?spid=${playerDetail.spid}&grade=${selectedGrade}" class="cmp-head" style="--accent:${compareColors[playerIndex]}">
                        ${createPlayerImageTag({ spid: playerDetail.spid }, { useActionImage: true })}
                        <span><img class="pl-season" src="${playerDetail.seasonImageUrl}" alt=""> ${escapeHtml(playerDetail.name)}</span>
                        <small class="num">OVR ${playerDetail.ovr} · ${escapeHtml(playerDetail.mainPosition)} · 급여 ${playerDetail.salary}</small></a></th>`,
                )
                .join('')}</tr></thead>
            <tbody>
                <tr class="grp"><td colspan="${playerDetails.length + 1}">요약 능력치</td></tr>
                ${statRowsHtml((playerDetail) => playerDetail.summaryStats)}
                <tr class="grp"><td colspan="${playerDetails.length + 1}">세부 능력치 (34종)</td></tr>
                ${statRowsHtml((playerDetail) => playerDetail.detailStats)}
                <tr class="grp"><td colspan="${playerDetails.length + 1}">특성</td></tr>
                <tr><td></td>${playerDetails.map((playerDetail) => `<td class="dim" style="font-size:12px">${playerDetail.traits.map((trait) => escapeHtml(trait.name)).join('<br>') || '-'}</td>`).join('')}</tr>
            </tbody>
        </table></div>`;
}

// ---------- 시작 ----------
readStateFromUrl();
try {
    const filterOptions = await loadFilterOptions();
    playerFilter = createPlayerFilter({ filterBody, filterOptions, initialFilters: filtersFromUrl, onFilterChange: updateFilterCount });
    updateFilterCount(); // 생성 중 첫 렌더 때는 playerFilter 가 아직 없어서 한 번 더 갱신
} catch (error) {
    filterBody.innerHTML = `<div class="empty dim">필터 목록을 불러오지 못했어요.<br>${escapeHtml(error.message)}</div>`;
}
if (location.search) searchPlayers();
else {
    // 첫 방문: 최신 고OVR 선수 추천
    searchForm.sort.value = 'ovr';
    searchPlayers();
}
