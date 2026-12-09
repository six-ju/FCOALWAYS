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
    openModal,
    showToast,
    GRADE_LIST,
    createGradeBadge,
} from './common.js';

await renderLayout();

// ---------- 상수 ----------
const MAX_COMPARE_PLAYERS = 3;
const SUMMARY_STAT_LABELS = { sprintspeed: '속력', acceleration: '가속', strength: '몸싸움', stamina: '체력' };
// 데이터센터 포지션 체크박스와 같은 구성 (data-no 값)
const POSITION_GROUPS = [
    { code: 'fw', name: '공격수', positions: [['st', 'ST', [24, 25, 26]], ['cf', 'CF', [20, 21, 22]], ['lw', 'LW', [27]], ['rw', 'RW', [23]]] },
    { code: 'mf', name: '미드필더', positions: [['cam', 'CAM', [17, 18, 19]], ['cm', 'CM', [13, 14, 15]], ['cdm', 'CDM', [9, 10, 11]], ['lm', 'LM', [16]], ['rm', 'RM', [12]]] },
    { code: 'df', name: '수비수', positions: [['cb', 'CB', [1, 4, 5, 6]], ['lb', 'LB', [7]], ['rb', 'RB', [3]], ['lwb', 'LWB', [8]], ['rwb', 'RWB', [2]]] },
    { code: 'gk', name: '골키퍼', positions: [['gk', 'GK', [0]]] },
];
const POSITION_IDS_BY_CODE = Object.fromEntries(POSITION_GROUPS.flatMap((group) => group.positions.map(([code, , positionIds]) => [code, positionIds])));
const POSITION_LABEL_BY_CODE = Object.fromEntries(POSITION_GROUPS.flatMap((group) => group.positions.map(([code, label]) => [code, label])));
const SKILL_MOVE_OPTIONS = [[0, '전체'], ...[1, 2, 3, 4, 5, 6].map((starCount) => [starCount, '★'.repeat(starCount)])];
const REPUTATION_OPTIONS = [[0, '전체'], [1, '일반선수'], [2, '유명선수'], [3, '탑클래스'], [4, '월드클래스'], [5, '레전더리']];
const FOOT_OPTIONS = [[0, '전체'], [1, '오른발'], [2, '왼발']];
const WEAK_FOOT_OPTIONS = [[0, '전체'], [1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']];
// [필터 키, 라벨, 최소, 최대, 단위]
const RANGE_FILTERS = [
    ['ovr', '오버롤', 40, 160, ''],
    ['salary', '급여', 4, 99, ''],
    ['totalStat', '주요 능력치 합 (속력·가속·몸싸움·체력)', 160, 600, ''],
    ['price', '시세 (1강, 만 BP)', 0, 99990000, '만'],
];

// ---------- 상태 ----------
const createEmptyFilters = () => ({
    seasons: new Set(),
    positions: new Set(),
    league: '',
    team: '',
    confederation: '',
    nation: '',
    clubHistory: false,
    teamColorCategory: '',
    teamColor: '',
    skillMove: '0',
    reputation: '0',
    foot: '0',
    weakFoot: '0',
    ovrMin: '',
    ovrMax: '',
    salaryMin: '',
    salaryMax: '',
    totalStatMin: '',
    totalStatMax: '',
    priceMin: '',
    priceMax: '',
});
let activeFilters = createEmptyFilters();
let filterOptions = null;
let searchedPlayers = [];
let latestSearchId = 0;
const comparePlayers = new Map(); // spid → 선수 요약

const searchForm = findElement('#ps-form');
const resultContainer = findElement('#ps-results');
const filterPanel = findElement('#filter-panel');
const filterBody = findElement('#filter-body');

searchForm.grade.innerHTML = GRADE_LIST.map((grade) => `<option value="${grade}">${grade}강</option>`).join('');

// ---------- URL ↔ 상태 ----------
function readStateFromUrl() {
    const urlParams = new URLSearchParams(location.search);
    searchForm.query.value = urlParams.get('q') || '';
    searchForm.grade.value = urlParams.get('grade') || '1';
    searchForm.sort.value = urlParams.get('sort') || '';
    activeFilters = createEmptyFilters();
    for (const [filterKey, defaultValue] of Object.entries(activeFilters)) {
        const rawValue = urlParams.get(filterKey);
        if (rawValue === null) continue;
        if (defaultValue instanceof Set) activeFilters[filterKey] = new Set(rawValue.split(',').filter(Boolean));
        else if (typeof defaultValue === 'boolean') activeFilters[filterKey] = rawValue === '1';
        else activeFilters[filterKey] = rawValue;
    }
}

function writeStateToUrl() {
    const urlParams = new URLSearchParams();
    if (searchForm.query.value.trim()) urlParams.set('q', searchForm.query.value.trim());
    if (searchForm.grade.value !== '1') urlParams.set('grade', searchForm.grade.value);
    if (searchForm.sort.value) urlParams.set('sort', searchForm.sort.value);
    const defaultFilters = createEmptyFilters();
    for (const [filterKey, filterValue] of Object.entries(activeFilters)) {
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

const countActiveFilters = () => {
    const defaultFilters = createEmptyFilters();
    return Object.entries(activeFilters).filter(([filterKey, filterValue]) =>
        filterValue instanceof Set ? filterValue.size > 0 : filterValue !== defaultFilters[filterKey] && filterValue !== '',
    ).length;
};

// ---------- 필터 패널 ----------
const createSelectOptionsHtml = (optionList, selectedValue) =>
    optionList.map(([optionValue, optionLabel]) => `<option value="${optionValue}" ${String(optionValue) === String(selectedValue) ? 'selected' : ''}>${escapeHtml(optionLabel)}</option>`).join('');

function renderFilterPanel() {
    const { seasons, leagues, teams, confederations, nations, teamColors = [] } = filterOptions;
    const teamColorOptions = teamColors
        .filter((teamColor) => !activeFilters.teamColorCategory || teamColor.category === activeFilters.teamColorCategory)
        .sort((first, second) => first.name.localeCompare(second.name, 'ko'));
    const teamOptions = teams.filter((team) => !activeFilters.league || String(team.leagueId) === String(activeFilters.league));
    const nationOptions = nations.filter((nation) => !activeFilters.confederation || String(nation.confederationId) === String(activeFilters.confederation));

    filterBody.innerHTML = `
        <section class="f-sec">
            <div class="f-title">시즌 <span class="dim" id="season-selected-count">${activeFilters.seasons.size ? activeFilters.seasons.size + '개 선택' : '전체'}</span>
                <span class="spacer"></span>
                <button type="button" class="link-btn" data-season-all="on">전체 선택</button>
                <button type="button" class="link-btn" data-season-all="off">해제</button>
            </div>
            <input class="input sm" id="season-search" placeholder="시즌 이름 검색 (예: TOTY, ICON)">
            <div class="season-grid collapsed" id="season-grid">
                ${seasons
                    .map(
                        (season) => `<button type="button" class="season-pick ${activeFilters.seasons.has(String(season.id)) ? 'on' : ''}" data-season-id="${season.id}" data-season-name="${escapeHtml((season.code + ' ' + season.name).toLowerCase())}" title="${escapeHtml(season.name)}">
                            <img src="${season.imageUrl}" alt="${escapeHtml(season.name)}" loading="lazy"></button>`,
                    )
                    .join('')}
            </div>
            <button type="button" class="season-toggle" id="season-toggle">시즌 전체 보기 <small>(${seasons.length}개)</small> ▾</button>
        </section>
        <section class="f-sec">
            <div class="f-title">포지션</div>
            ${POSITION_GROUPS.map(
                (group) => `<div class="pos-group">
                    <div class="pos-group-head"><b>${group.code.toUpperCase()}</b><span class="dim">${group.name}</span><span class="spacer"></span>
                        <button type="button" class="link-btn" data-position-group="${group.code}" data-toggle="on">선택</button>
                        <button type="button" class="link-btn" data-position-group="${group.code}" data-toggle="off">해제</button></div>
                    <div class="pos-buttons">${group.positions
                        .map(([code, label]) => `<button type="button" class="pos-btn pos-${group.code} ${activeFilters.positions.has(code) ? 'on' : ''}" data-position="${code}">${label}</button>`)
                        .join('')}</div>
                </div>`,
            ).join('')}
        </section>
        <section class="f-sec f-grid-2">
            <label class="field">리그<select class="select" data-filter="league"><option value="">전체 리그</option>${createSelectOptionsHtml(
                leagues.map((league) => [league.id, league.name]),
                activeFilters.league,
            )}</select></label>
            <label class="field">팀<select class="select" data-filter="team"><option value="">전체 팀</option>${createSelectOptionsHtml(
                teamOptions.map((team) => [team.id, team.name]),
                activeFilters.team,
            )}</select></label>
            <label class="field">대륙<select class="select" data-filter="confederation"><option value="">전체 대륙</option>${createSelectOptionsHtml(
                confederations.map((confederation) => [confederation.id, confederation.name]),
                activeFilters.confederation,
            )}</select></label>
            <label class="field">국가<select class="select" data-filter="nation"><option value="">전체 국가</option>${createSelectOptionsHtml(
                nationOptions.map((nation) => [nation.id, nation.name]),
                activeFilters.nation,
            )}</select></label>
        </section>
        <section class="f-sec">
            <div class="f-title">팀컬러 <span class="dim">${teamColorOptions.length}개</span></div>
            <div class="f-grid-2">
                <label class="field">종류<select class="select" data-filter="teamColorCategory">${createSelectOptionsHtml(
                    [['', '전체 종류'], ['affiliation', '소속 팀컬러'], ['feature', '특성 팀컬러']],
                    activeFilters.teamColorCategory,
                )}</select></label>
                <label class="field">팀컬러<select class="select" data-filter="teamColor" id="team-color-select"><option value="">팀컬러 전체</option>${createSelectOptionsHtml(
                    teamColorOptions.map((teamColor) => [teamColor.id, teamColor.name]),
                    activeFilters.teamColor,
                )}</select></label>
            </div>
            <input class="input sm" id="team-color-search" placeholder="팀컬러 이름 검색 (예: 리버풀, 2002, KOREAN)" style="margin-top:8px">
        </section>
        <section class="f-sec">
            <label class="toggle-row"><span>클럽 경력 포함<small class="dim">팀 필터에 과거 소속 클럽도 포함</small></span>
                <input type="checkbox" class="switch" data-filter="clubHistory" ${activeFilters.clubHistory ? 'checked' : ''}></label>
        </section>
        <section class="f-sec">
            ${RANGE_FILTERS.map(
                ([filterKey, label, minValue, maxValue]) => `<div class="range-row">
                    <div class="f-title sm">${label}</div>
                    <div class="range-inputs">
                        <input class="input sm" type="number" inputmode="numeric" data-filter="${filterKey}Min" placeholder="${minValue}" value="${escapeHtml(activeFilters[filterKey + 'Min'])}">
                        <span class="dim">~</span>
                        <input class="input sm" type="number" inputmode="numeric" data-filter="${filterKey}Max" placeholder="${maxValue}" value="${escapeHtml(activeFilters[filterKey + 'Max'])}">
                    </div>
                </div>`,
            ).join('')}
        </section>
        <section class="f-sec f-grid-2">
            <label class="field">개인기<select class="select" data-filter="skillMove">${createSelectOptionsHtml(SKILL_MOVE_OPTIONS, activeFilters.skillMove)}</select></label>
            <label class="field">명성<select class="select" data-filter="reputation">${createSelectOptionsHtml(REPUTATION_OPTIONS, activeFilters.reputation)}</select></label>
            <label class="field">주발<select class="select" data-filter="foot">${createSelectOptionsHtml(FOOT_OPTIONS, activeFilters.foot)}</select></label>
            <label class="field">약발<select class="select" data-filter="weakFoot">${createSelectOptionsHtml(WEAK_FOOT_OPTIONS, activeFilters.weakFoot)}</select></label>
        </section>`;
    updateFilterCount();
}

function updateFilterCount() {
    const activeFilterCount = countActiveFilters();
    const filterCountElement = findElement('#filter-count');
    filterCountElement.textContent = activeFilterCount;
    filterCountElement.classList.toggle('hide', !activeFilterCount);
    const seasonCountElement = findElement('#season-selected-count');
    if (seasonCountElement) seasonCountElement.textContent = activeFilters.seasons.size ? `${activeFilters.seasons.size}개 선택` : '전체';
    renderActiveFilterChips();
}

function renderActiveFilterChips() {
    if (!filterOptions) return;
    const chipList = [];
    const findName = (list, id) => list.find((item) => String(item.id) === String(id))?.name || id;
    if (activeFilters.seasons.size) {
        const seasonNames = [...activeFilters.seasons].map((seasonId) => filterOptions.seasons.find((season) => String(season.id) === seasonId)?.code?.toUpperCase() || seasonId);
        chipList.push(['seasons', `시즌 ${seasonNames.slice(0, 3).join(', ')}${seasonNames.length > 3 ? ` 외 ${seasonNames.length - 3}` : ''}`]);
    }
    if (activeFilters.positions.size) chipList.push(['positions', [...activeFilters.positions].map((code) => POSITION_LABEL_BY_CODE[code]).join(', ')]);
    if (activeFilters.league) chipList.push(['league', findName(filterOptions.leagues, activeFilters.league)]);
    if (activeFilters.team) chipList.push(['team', findName(filterOptions.teams, activeFilters.team)]);
    if (activeFilters.confederation) chipList.push(['confederation', findName(filterOptions.confederations, activeFilters.confederation)]);
    if (activeFilters.nation) chipList.push(['nation', findName(filterOptions.nations, activeFilters.nation)]);
    if (activeFilters.teamColorCategory) chipList.push(['teamColorCategory', activeFilters.teamColorCategory === 'feature' ? '특성 팀컬러' : '소속 팀컬러']);
    if (activeFilters.teamColor) chipList.push(['teamColor', '팀컬러 ' + findName(filterOptions.teamColors || [], activeFilters.teamColor)]);
    if (activeFilters.clubHistory) chipList.push(['clubHistory', '클럽 경력 포함']);
    for (const [filterKey, label, , , unitText] of RANGE_FILTERS) {
        const minValue = activeFilters[filterKey + 'Min'];
        const maxValue = activeFilters[filterKey + 'Max'];
        if (minValue || maxValue) chipList.push([filterKey, `${label.split(' (')[0]} ${minValue || '0'}~${maxValue || '∞'}${unitText}`]);
    }
    if (activeFilters.skillMove !== '0') chipList.push(['skillMove', '개인기 ' + '★'.repeat(Number(activeFilters.skillMove))]);
    if (activeFilters.reputation !== '0') chipList.push(['reputation', REPUTATION_OPTIONS[Number(activeFilters.reputation)][1]]);
    if (activeFilters.foot !== '0') chipList.push(['foot', FOOT_OPTIONS[Number(activeFilters.foot)][1]]);
    if (activeFilters.weakFoot !== '0') chipList.push(['weakFoot', '약발 ' + activeFilters.weakFoot]);
    findElement('#active-filters').innerHTML = chipList
        .map(([filterKey, label]) => `<span class="chip on">${escapeHtml(label)}<span class="x" data-remove-filter="${filterKey}" title="필터 해제">✕</span></span>`)
        .join('');
}

function removeFilter(filterKey) {
    const defaultFilters = createEmptyFilters();
    if (RANGE_FILTERS.some(([rangeKey]) => rangeKey === filterKey)) {
        activeFilters[filterKey + 'Min'] = '';
        activeFilters[filterKey + 'Max'] = '';
    } else {
        activeFilters[filterKey] = defaultFilters[filterKey];
    }
    if (filterKey === 'league') activeFilters.team = '';
    if (filterKey === 'confederation') activeFilters.nation = '';
    if (filterKey === 'teamColorCategory') activeFilters.teamColor = '';
    renderFilterPanel();
    searchPlayers();
}

filterBody.addEventListener('click', (event) => {
    const seasonToggle = event.target.closest('#season-toggle');
    if (seasonToggle) {
        const seasonGrid = findElement('#season-grid', filterBody);
        const isCollapsed = seasonGrid.classList.toggle('collapsed');
        seasonToggle.innerHTML = isCollapsed ? `시즌 전체 보기 <small>(${seasonGrid.children.length}개)</small> ▾` : '접기 ▴';
        return;
    }
    const seasonButton = event.target.closest('[data-season-id]');
    if (seasonButton) {
        const seasonId = seasonButton.dataset.seasonId;
        if (activeFilters.seasons.has(seasonId)) activeFilters.seasons.delete(seasonId);
        else activeFilters.seasons.add(seasonId);
        seasonButton.classList.toggle('on', activeFilters.seasons.has(seasonId));
        updateFilterCount();
        return;
    }
    const seasonAllButton = event.target.closest('[data-season-all]');
    if (seasonAllButton) {
        const isSelecting = seasonAllButton.dataset.seasonAll === 'on';
        // 검색어로 좁혀진 시즌만 선택/해제
        findElements('.season-pick', filterBody)
            .filter((button) => !button.classList.contains('hide'))
            .forEach((button) => {
                if (isSelecting) activeFilters.seasons.add(button.dataset.seasonId);
                else activeFilters.seasons.delete(button.dataset.seasonId);
                button.classList.toggle('on', isSelecting);
            });
        updateFilterCount();
        return;
    }
    const positionButton = event.target.closest('[data-position]');
    if (positionButton) {
        const positionCode = positionButton.dataset.position;
        if (activeFilters.positions.has(positionCode)) activeFilters.positions.delete(positionCode);
        else activeFilters.positions.add(positionCode);
        positionButton.classList.toggle('on', activeFilters.positions.has(positionCode));
        updateFilterCount();
        return;
    }
    const positionGroupButton = event.target.closest('[data-position-group]');
    if (positionGroupButton) {
        const positionGroup = POSITION_GROUPS.find((group) => group.code === positionGroupButton.dataset.positionGroup);
        const isSelecting = positionGroupButton.dataset.toggle === 'on';
        for (const [code] of positionGroup.positions) {
            if (isSelecting) activeFilters.positions.add(code);
            else activeFilters.positions.delete(code);
        }
        findElements('[data-position]', filterBody).forEach((button) => button.classList.toggle('on', activeFilters.positions.has(button.dataset.position)));
        updateFilterCount();
    }
});

filterBody.addEventListener('input', (event) => {
    if (event.target.id === 'season-search') {
        const keyword = event.target.value.trim().toLowerCase();
        // 검색 중에는 접힌 상태를 풀어서 결과가 잘리지 않게
        findElement('#season-grid', filterBody).classList.toggle('collapsed', !keyword);
        findElement('#season-toggle', filterBody).classList.toggle('hide', Boolean(keyword));
        findElements('.season-pick', filterBody).forEach((button) => button.classList.toggle('hide', Boolean(keyword) && !button.dataset.seasonName.includes(keyword)));
        return;
    }
    if (event.target.id === 'team-color-search') {
        // 팀컬러는 800개가 넘어서 이름으로 좁힌 뒤 고르게 한다
        const keyword = event.target.value.trim().toLowerCase();
        const teamColorSelect = findElement('#team-color-select', filterBody);
        const matchedOptions = [...teamColorSelect.options].filter((option, optionIndex) => {
            const isMatched = optionIndex === 0 || !keyword || option.textContent.toLowerCase().includes(keyword);
            option.hidden = !isMatched;
            return isMatched && optionIndex > 0;
        });
        if (keyword && matchedOptions.length === 1) {
            teamColorSelect.value = matchedOptions[0].value;
            activeFilters.teamColor = matchedOptions[0].value;
            updateFilterCount();
        }
        return;
    }
    const filterKey = event.target.dataset.filter;
    if (!filterKey || event.target.tagName === 'SELECT') return;
    activeFilters[filterKey] = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    updateFilterCount();
});

filterBody.addEventListener('change', (event) => {
    const filterKey = event.target.dataset.filter;
    if (!filterKey) return;
    activeFilters[filterKey] = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    // 상위 선택이 바뀌면 하위 목록을 다시 그린다
    if (filterKey === 'league') {
        activeFilters.team = '';
        renderFilterPanel();
    } else if (filterKey === 'confederation') {
        activeFilters.nation = '';
        renderFilterPanel();
    } else if (filterKey === 'teamColorCategory') {
        activeFilters.teamColor = '';
        renderFilterPanel();
    } else {
        updateFilterCount();
    }
});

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
findElement('#filter-reset').onclick = () => {
    activeFilters = createEmptyFilters();
    renderFilterPanel();
};
findElement('#active-filters').addEventListener('click', (event) => {
    const removeButton = event.target.closest('[data-remove-filter]');
    if (removeButton) removeFilter(removeButton.dataset.removeFilter);
});

// ---------- 검색 ----------
function buildSearchQueryText() {
    const urlParams = new URLSearchParams();
    urlParams.set('name', searchForm.query.value.trim());
    urlParams.set('grade', searchForm.grade.value);
    if (searchForm.sort.value && searchForm.sort.value !== 'value') urlParams.set('sort', searchForm.sort.value);
    if (activeFilters.seasons.size) urlParams.set('seasons', [...activeFilters.seasons].join(','));
    if (activeFilters.positions.size) urlParams.set('positions', [...activeFilters.positions].flatMap((code) => POSITION_IDS_BY_CODE[code] || []).join(','));
    for (const filterKey of ['league', 'team', 'confederation', 'nation', 'teamColorCategory', 'teamColor', 'skillMove', 'reputation', 'foot', 'weakFoot']) {
        if (activeFilters[filterKey] && activeFilters[filterKey] !== '0') urlParams.set(filterKey, activeFilters[filterKey]);
    }
    if (activeFilters.clubHistory) urlParams.set('clubHistory', '1');
    for (const [filterKey] of RANGE_FILTERS) {
        if (activeFilters[filterKey + 'Min']) urlParams.set(filterKey + 'Min', activeFilters[filterKey + 'Min']);
        if (activeFilters[filterKey + 'Max']) urlParams.set(filterKey + 'Max', activeFilters[filterKey + 'Max']);
    }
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
    filterOptions = await requestApi('/api/datacenter/options');
    renderFilterPanel();
} catch (error) {
    filterBody.innerHTML = `<div class="empty dim">필터 목록을 불러오지 못했어요.<br>${escapeHtml(error.message)}</div>`;
}
if (location.search) searchPlayers();
else {
    // 첫 방문: 최신 고OVR 선수 추천
    searchForm.sort.value = 'ovr';
    searchPlayers();
}
