// 선수 상세 필터 (선수 검색 페이지 / 선수 검색 모달 공용)
// 시즌 · 포지션 · 리그 · 팀 · 대륙 · 국가 · 팀컬러 · 오버롤 · 급여 · 능력치 · 시세 · 개인기 · 명성 · 주발 · 약발
import { findElement, findElements, requestApi, escapeHtml } from './common.js';

// ---------- 상수 ----------
// 데이터센터 포지션 체크박스와 같은 구성 (data-no 값)
export const POSITION_GROUPS = [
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
export const RANGE_FILTERS = [
    ['ovr', '오버롤', 40, 160, ''],
    ['salary', '급여', 4, 99, ''],
    ['totalStat', '주요 능력치 합 (속력·가속·몸싸움·체력)', 160, 600, ''],
    ['price', '시세 (1강, 만 BP)', 0, 99990000, '만'],
];
const SINGLE_VALUE_FILTER_KEYS = ['league', 'team', 'confederation', 'nation', 'teamColorCategory', 'teamColor', 'skillMove', 'reputation', 'foot', 'weakFoot'];

export const createEmptyFilters = () => ({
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

let filterOptionsRequest = null;
/** 데이터센터 필터 목록(시즌·리그·팀·국가·팀컬러)은 한 번만 받아서 재사용 */
export function loadFilterOptions() {
    if (!filterOptionsRequest) {
        filterOptionsRequest = requestApi('/api/datacenter/options').catch((error) => {
            filterOptionsRequest = null;
            throw error;
        });
    }
    return filterOptionsRequest;
}

const createSelectOptionsHtml = (optionList, selectedValue) =>
    optionList.map(([optionValue, optionLabel]) => `<option value="${optionValue}" ${String(optionValue) === String(selectedValue) ? 'selected' : ''}>${escapeHtml(optionLabel)}</option>`).join('');

/**
 * filterBody 안에 상세 필터를 그리고 상태를 관리한다.
 * onFilterChange: 필터 값이 바뀔 때마다 호출 (선택 개수 표시 등)
 */
export function createPlayerFilter({ filterBody, filterOptions, initialFilters = createEmptyFilters(), onFilterChange = () => {} }) {
    let activeFilters = initialFilters;

    const countActiveFilters = () => {
        const defaultFilters = createEmptyFilters();
        return Object.entries(activeFilters).filter(([filterKey, filterValue]) =>
            filterValue instanceof Set ? filterValue.size > 0 : filterValue !== defaultFilters[filterKey] && filterValue !== '',
        ).length;
    };

    const notifyChange = () => {
        const seasonCountElement = findElement('[data-season-selected-count]', filterBody);
        if (seasonCountElement) seasonCountElement.textContent = activeFilters.seasons.size ? `${activeFilters.seasons.size}개 선택` : '전체';
        onFilterChange();
    };

    function renderFilterPanel() {
        const { seasons, leagues, teams, confederations, nations, teamColors = [] } = filterOptions;
        const teamColorOptions = teamColors
            .filter((teamColor) => !activeFilters.teamColorCategory || teamColor.category === activeFilters.teamColorCategory)
            .sort((first, second) => first.name.localeCompare(second.name, 'ko'));
        const teamOptions = teams.filter((team) => !activeFilters.league || String(team.leagueId) === String(activeFilters.league));
        const nationOptions = nations.filter((nation) => !activeFilters.confederation || String(nation.confederationId) === String(activeFilters.confederation));

        filterBody.innerHTML = `
            <section class="f-sec">
                <div class="f-title">시즌 <span class="dim" data-season-selected-count>${activeFilters.seasons.size ? activeFilters.seasons.size + '개 선택' : '전체'}</span>
                    <span class="spacer"></span>
                    <button type="button" class="link-btn" data-season-all="on">전체 선택</button>
                    <button type="button" class="link-btn" data-season-all="off">해제</button>
                </div>
                <input class="input sm" data-season-search placeholder="시즌 이름 검색 (예: TOTY, ICON, 24)">
                <div class="season-grid collapsed" data-season-grid>
                    ${seasons
                        .map(
                            (season) => `<button type="button" class="season-pick ${activeFilters.seasons.has(String(season.id)) ? 'on' : ''}" data-season-id="${season.id}" data-season-name="${escapeHtml(
                                (season.code + ' ' + season.name).toLowerCase(),
                            )}" title="${escapeHtml(season.name)}">
                                <img src="${season.imageUrl}" alt="${escapeHtml(season.name)}" loading="lazy"><small>${escapeHtml(season.code.toUpperCase().replace(/_/g, ' '))}</small></button>`,
                        )
                        .join('')}
                </div>
                <button type="button" class="season-toggle" data-season-toggle>시즌 전체 보기 <small>(${seasons.length}개)</small> ▾</button>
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
                    <label class="field">팀컬러<select class="select" data-filter="teamColor" data-team-color-select><option value="">팀컬러 전체</option>${createSelectOptionsHtml(
                        teamColorOptions.map((teamColor) => [teamColor.id, teamColor.name]),
                        activeFilters.teamColor,
                    )}</select></label>
                </div>
                <input class="input sm" data-team-color-search placeholder="팀컬러 이름 검색 (예: 리버풀, 2002, KOREAN)" style="margin-top:8px">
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
        notifyChange();
    }

    filterBody.addEventListener('click', (event) => {
        const seasonToggle = event.target.closest('[data-season-toggle]');
        if (seasonToggle) {
            const seasonGrid = findElement('[data-season-grid]', filterBody);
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
            notifyChange();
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
            notifyChange();
            return;
        }
        const positionButton = event.target.closest('[data-position]');
        if (positionButton) {
            const positionCode = positionButton.dataset.position;
            if (activeFilters.positions.has(positionCode)) activeFilters.positions.delete(positionCode);
            else activeFilters.positions.add(positionCode);
            positionButton.classList.toggle('on', activeFilters.positions.has(positionCode));
            notifyChange();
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
            notifyChange();
        }
    });

    filterBody.addEventListener('input', (event) => {
        if (event.target.matches('[data-season-search]')) {
            const keyword = event.target.value.trim().toLowerCase();
            // 검색 중에는 접힌 상태를 풀어서 결과가 잘리지 않게
            findElement('[data-season-grid]', filterBody).classList.toggle('collapsed', !keyword);
            findElement('[data-season-toggle]', filterBody).classList.toggle('hide', Boolean(keyword));
            findElements('.season-pick', filterBody).forEach((button) => button.classList.toggle('hide', Boolean(keyword) && !button.dataset.seasonName.includes(keyword)));
            return;
        }
        if (event.target.matches('[data-team-color-search]')) {
            // 팀컬러는 800개가 넘어서 이름으로 좁힌 뒤 고르게 한다
            const keyword = event.target.value.trim().toLowerCase();
            const teamColorSelect = findElement('[data-team-color-select]', filterBody);
            const matchedOptions = [...teamColorSelect.options].filter((option, optionIndex) => {
                const isMatched = optionIndex === 0 || !keyword || option.textContent.toLowerCase().includes(keyword);
                option.hidden = !isMatched;
                return isMatched && optionIndex > 0;
            });
            if (keyword && matchedOptions.length === 1) {
                teamColorSelect.value = matchedOptions[0].value;
                activeFilters.teamColor = matchedOptions[0].value;
                notifyChange();
            }
            return;
        }
        const filterKey = event.target.dataset.filter;
        if (!filterKey || event.target.tagName === 'SELECT') return;
        activeFilters[filterKey] = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
        notifyChange();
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
            notifyChange();
        }
    });

    /** 현재 필터를 /api/datacenter/players 쿼리 파라미터로 붙인다 */
    function appendSearchParams(urlParams) {
        if (activeFilters.seasons.size) urlParams.set('seasons', [...activeFilters.seasons].join(','));
        if (activeFilters.positions.size) urlParams.set('positions', [...activeFilters.positions].flatMap((code) => POSITION_IDS_BY_CODE[code] || []).join(','));
        for (const filterKey of SINGLE_VALUE_FILTER_KEYS) {
            if (activeFilters[filterKey] && activeFilters[filterKey] !== '0') urlParams.set(filterKey, activeFilters[filterKey]);
        }
        if (activeFilters.clubHistory) urlParams.set('clubHistory', '1');
        for (const [filterKey] of RANGE_FILTERS) {
            if (activeFilters[filterKey + 'Min']) urlParams.set(filterKey + 'Min', activeFilters[filterKey + 'Min']);
            if (activeFilters[filterKey + 'Max']) urlParams.set(filterKey + 'Max', activeFilters[filterKey + 'Max']);
        }
        return urlParams;
    }

    /** 선택된 필터를 [필터 키, 표시 문구] 목록으로 (칩 표시용) */
    function describeActiveFilters() {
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
        return chipList;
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
    }

    function resetFilters() {
        activeFilters = createEmptyFilters();
        renderFilterPanel();
    }

    function replaceFilters(nextFilters) {
        activeFilters = nextFilters;
        renderFilterPanel();
    }

    renderFilterPanel();
    return {
        getFilters: () => activeFilters,
        countActiveFilters,
        appendSearchParams,
        describeActiveFilters,
        removeFilter,
        resetFilters,
        replaceFilters,
    };
}
