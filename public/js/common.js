// 공통 레이아웃 · 유틸 · 저장소 · 실시간 소켓
const NEXON_ASSET_URL = 'https://fco.dn.nexoncdn.co.kr/live/externalAssets/common';
export const DEFAULT_PLAYER_IMAGE = '/img/player_default.webp';

export const findElement = (selector, parentElement = document) => parentElement.querySelector(selector);
export const findElements = (selector, parentElement = document) => [...parentElement.querySelectorAll(selector)];

const HTML_ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (character) => HTML_ESCAPE_MAP[character]);

// ---------- API ----------
export async function requestApi(path, { method = 'GET', body } = {}) {
    const requestOptions = { method };
    if (body !== undefined) {
        requestOptions.headers = { 'content-type': 'application/json' };
        requestOptions.body = JSON.stringify(body);
    }
    const response = await fetch(path, requestOptions);
    let responseBody = null;
    try {
        responseBody = await response.json();
    } catch {}
    if (!response.ok) throw new Error(responseBody?.error || `요청 실패 (${response.status})`);
    return responseBody;
}

// ---------- 이미지 ----------
export const getPlayerFaceUrl = (pid) => `${NEXON_ASSET_URL}/players/p${pid}.png`;
export const getPlayerActionUrl = (spid) => `${NEXON_ASSET_URL}/playersAction/p${spid}.png`;

/** 액션 이미지 → 얼굴 이미지 → 기본 이미지 순서로 대체되는 <img> 태그 */
export function createPlayerImageTag({ spid, pid }, { className = 'pl-img', useActionImage = false, altText = '' } = {}) {
    const playerPid = pid ?? spid % 1000000;
    const firstImageUrl = useActionImage ? getPlayerActionUrl(spid) : getPlayerFaceUrl(playerPid);
    const fallbackImageUrl = useActionImage ? getPlayerFaceUrl(playerPid) : DEFAULT_PLAYER_IMAGE;
    return `<img class="${className}" src="${firstImageUrl}" data-fallback="${fallbackImageUrl}" alt="${escapeHtml(altText)}" loading="lazy" referrerpolicy="no-referrer">`;
}

// 이미지 로딩 실패 시 대체 이미지로 교체 (캡처 단계에서 전역 처리)
document.addEventListener(
    'error',
    (event) => {
        const imageElement = event.target;
        if (!(imageElement instanceof HTMLImageElement)) return;
        if (imageElement.classList.contains('pl-season')) {
            imageElement.style.visibility = 'hidden';
            return;
        }
        const fallbackImageUrl = imageElement.dataset.fallback;
        if (fallbackImageUrl) {
            imageElement.dataset.fallback = fallbackImageUrl === DEFAULT_PLAYER_IMAGE ? '' : DEFAULT_PLAYER_IMAGE;
            imageElement.src = fallbackImageUrl;
        } else if (!imageElement.src.endsWith(DEFAULT_PLAYER_IMAGE)) {
            imageElement.src = DEFAULT_PLAYER_IMAGE;
        }
    },
    true,
);

// ---------- 메타 ----------
let seasonsRequest = null;
export function loadSeasons() {
    if (!seasonsRequest) {
        seasonsRequest = requestApi('/api/meta/seasons').then((seasonList) => {
            const seasonById = new Map();
            for (const season of seasonList) {
                // "ICON TM (ICON The Moment)" → shortName: ICON TM, longName: ICON The Moment
                const nameParts = /^(.*?)\s*\((.*)\)\s*$/.exec(season.className);
                seasonById.set(season.seasonId, {
                    ...season,
                    shortName: (nameParts ? nameParts[1] : season.className).trim(),
                    longName: (nameParts ? nameParts[2] : season.className).trim(),
                });
            }
            return { seasonList: [...seasonById.values()], seasonById };
        });
    }
    return seasonsRequest;
}

export function createSeasonIconTag(seasonById, seasonId) {
    const season = seasonById.get(seasonId);
    if (!season) return '';
    return `<img class="pl-season" src="${season.seasonImg}" alt="${escapeHtml(season.shortName)}" title="${escapeHtml(season.longName)}" loading="lazy">`;
}

export const POSITION_NAMES = ['GK', 'SW', 'RWB', 'RB', 'RCB', 'CB', 'LCB', 'LB', 'LWB', 'RDM', 'CDM', 'LDM', 'RM', 'RCM', 'CM', 'LCM', 'LM', 'RAM', 'CAM', 'LAM', 'RF', 'CF', 'LF', 'RW', 'RS', 'ST', 'LS', 'LW', 'SUB'];
export const SUBSTITUTE_POSITION = 28;

// ---------- 강화 (2024.12 업데이트로 13강까지 확장) ----------
export const MAX_GRADE = 13;
// 1강 대비 누적 OVR 상승치 (넥슨 공지 기준) — 인덱스 = 강화 단계 - 1
export const OVR_BONUS_BY_GRADE = [0, 1, 2, 4, 6, 8, 11, 15, 17, 19, 21, 24, 27];
// 강화 부스트 100% 기준 성공 확률 — 인덱스 0 = 1강→2강
export const OFFICIAL_SUCCESS_RATES = [100, 81, 64, 50, 26, 15, 7, 5, 4, 3, 2, 1];
export const GRADE_LIST = Array.from({ length: MAX_GRADE }, (_, gradeIndex) => gradeIndex + 1);
export const createGradeBadge = (grade) => `<span class="grade grade-${grade}">${grade}</span>`;

export const MATCH_TYPES = [
    { id: 50, name: '공식경기' },
    { id: 52, name: '감독모드' },
    { id: 40, name: '친선경기' },
    { id: 60, name: '공식 친선' },
];

// ---------- 포맷 ----------
export const toPercent = (part, total) => (total ? Math.round((part / total) * 100) : 0);
export const formatNumber = (number) => Number(number || 0).toLocaleString('ko-KR');

/** BP 금액을 조/억/만 단위로 축약 */
export function formatBP(amount) {
    const value = Number(amount || 0);
    const absoluteValue = Math.abs(value);
    const sign = value < 0 ? '-' : '';
    const trimZeros = (text) => text.replace(/\.?0+$/, '');
    if (absoluteValue >= 1e12) return sign + trimZeros((absoluteValue / 1e12).toFixed(absoluteValue >= 1e13 ? 1 : 2)) + '조';
    if (absoluteValue >= 1e8) return sign + (absoluteValue / 1e8).toFixed(absoluteValue >= 1e10 ? 0 : 1).replace(/\.0$/, '') + '억';
    if (absoluteValue >= 1e4) return sign + Math.round(absoluteValue / 1e4).toLocaleString() + '만';
    return sign + absoluteValue.toLocaleString();
}

/** 넥슨 API 시간(KST, 타임존 없음)을 "n분 전" 형식으로 */
export function formatTimeAgo(isoDateText) {
    const hasTimezone = isoDateText.endsWith('Z') || isoDateText.includes('+');
    const timestamp = new Date(hasTimezone ? isoDateText : isoDateText + '+09:00').getTime();
    const elapsedSeconds = (Date.now() - timestamp) / 1000;
    if (elapsedSeconds < 60) return '방금 전';
    if (elapsedSeconds < 3600) return `${Math.floor(elapsedSeconds / 60)}분 전`;
    if (elapsedSeconds < 86400) return `${Math.floor(elapsedSeconds / 3600)}시간 전`;
    if (elapsedSeconds < 86400 * 30) return `${Math.floor(elapsedSeconds / 86400)}일 전`;
    return isoDateText.slice(0, 10);
}

export const getResultClassName = (matchResult) => (matchResult === '승' ? 'win' : matchResult === '패' ? 'lose' : 'draw');
export const getRatingClassName = (rating) => (rating >= 7.5 ? 'hi' : rating >= 6.5 ? 'mid' : 'lo');

// ---------- 로컬 저장소 ----------
export const localStore = {
    get(storageKey, defaultValue) {
        try {
            return JSON.parse(localStorage.getItem('fco:' + storageKey)) ?? defaultValue;
        } catch {
            return defaultValue;
        }
    },
    set(storageKey, value) {
        localStorage.setItem('fco:' + storageKey, JSON.stringify(value));
    },
};

export function addRecentSearch(nickname) {
    const recentNicknames = localStore.get('recent', []).filter((savedNickname) => savedNickname !== nickname);
    recentNicknames.unshift(nickname);
    localStore.set('recent', recentNicknames.slice(0, 8));
}

/** 즐겨찾기 토글 — 추가되면 true */
export function toggleFavoriteUser(nickname) {
    const favoriteNicknames = localStore.get('favs', []);
    const existingIndex = favoriteNicknames.indexOf(nickname);
    if (existingIndex >= 0) favoriteNicknames.splice(existingIndex, 1);
    else favoriteNicknames.unshift(nickname);
    localStore.set('favs', favoriteNicknames.slice(0, 20));
    return existingIndex < 0;
}

// ---------- UI ----------
export function showToast(message) {
    let toastContainer = findElement('.toast-wrap');
    if (!toastContainer) {
        toastContainer = document.createElement('div');
        toastContainer.className = 'toast-wrap';
        document.body.append(toastContainer);
    }
    const toastElement = document.createElement('div');
    toastElement.className = 'toast';
    toastElement.textContent = message;
    toastContainer.append(toastElement);
    setTimeout(() => toastElement.remove(), 2600);
}

export function openModal(titleHtml, bodyHtml, { onClose } = {}) {
    const backdropElement = document.createElement('div');
    backdropElement.className = 'modal-back';
    backdropElement.innerHTML = `
        <div class="modal" role="dialog" aria-modal="true">
            <div class="modal-head"><h3>${titleHtml}</h3><button class="btn icon sm ghost" data-close aria-label="닫기">✕</button></div>
            <div class="modal-body">${bodyHtml}</div>
        </div>`;
    const closeModal = () => {
        backdropElement.remove();
        document.removeEventListener('keydown', handleEscapeKey);
        onClose?.();
    };
    const handleEscapeKey = (event) => event.key === 'Escape' && closeModal();
    backdropElement.addEventListener('click', (event) => {
        if (event.target === backdropElement || event.target.closest('[data-close]')) closeModal();
    });
    document.addEventListener('keydown', handleEscapeKey);
    document.body.append(backdropElement);
    return { modalElement: backdropElement, bodyElement: findElement('.modal-body', backdropElement), closeModal };
}

export const goToUserPage = (nickname) => {
    location.href = `/user?n=${encodeURIComponent(nickname.replace(/\s/g, ''))}`;
};

const NAVIGATION_ITEMS = [
    ['/', '홈'],
    ['/user', '전적 검색'],
    ['/players', '선수 검색'],
    ['/upgrade', '강화 시뮬'],
    ['/cash', '현질 효율'],
    ['/squad', '스쿼드'],
    ['/compare', '유저 비교'],
    ['/community', '커뮤니티'],
    ['/about', '소개'],
];
// 모바일 하단 탭바 (자주 쓰는 5개)
const MOBILE_TAB_ITEMS = [
    ['/user', '전적', '📊'],
    ['/players', '선수', '🔎'],
    ['/upgrade', '강화', '⚡'],
    ['/cash', '현질', '💎'],
    ['/community', '커뮤니티', '💬'],
];
// 상세 페이지는 상위 메뉴를 활성 표시
const PARENT_PATH_BY_PATH = { '/player': '/players' };
export const SEARCH_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';

// ---------- 실시간 소켓 ----------
export let realtimeSocket = null;
const realtimeListeners = { online: [], cheer: [] };
export const onRealtimeEvent = (eventName, listener) => realtimeListeners[eventName]?.push(listener);
export const emitRealtimeEvent = (eventName) => realtimeSocket?.emit(eventName);

/** 모든 페이지 공통: 헤더 · 푸터 · 데모 배너 · 실시간 접속자 */
export async function renderLayout() {
    const normalizedPath = location.pathname.replace(/\.html$/, '').replace(/\/index$/, '/') || '/';
    const currentPath = PARENT_PATH_BY_PATH[normalizedPath] || normalizedPath;

    const headerElement = document.createElement('header');
    headerElement.className = 'site-header';
    headerElement.innerHTML = `
        <div class="wrap">
            <a class="brand" href="/"><span class="brand-mark">⚽</span><span class="full">FCO<b>ALWAYS</b></span></a>
            <nav class="nav">${NAVIGATION_ITEMS.map(([href, label]) => `<a href="${href}" class="${currentPath === href ? 'active' : ''}">${label}</a>`).join('')}</nav>
            <form class="header-search" role="search">${SEARCH_ICON_SVG}<input name="nickname" placeholder="구단주 닉네임 검색" autocomplete="off" aria-label="구단주 닉네임 검색"></form>
            <div class="live-pill" title="실시간 접속자"><i class="live-dot"></i><span class="num" id="online-count">-</span><span class="txt">명 접속 중</span></div>
        </div>`;
    document.body.prepend(headerElement);
    findElement('.header-search', headerElement).addEventListener('submit', (event) => {
        event.preventDefault();
        const nickname = event.target.nickname.value.trim();
        if (nickname) goToUserPage(nickname);
    });

    const footerElement = document.createElement('footer');
    footerElement.className = 'site-footer';
    footerElement.innerHTML = `
        <div class="wrap">
            <div>© ${new Date().getFullYear()} FCOALWAYS · Data based on <a href="https://openapi.nexon.com" target="_blank" rel="noopener">NEXON Open API</a> · 선수 스탯/시세: <a href="https://fconline.nexon.com/datacenter" target="_blank" rel="noopener">FC온라인 데이터센터</a></div>
            <div>FCOALWAYS는 NEXON · EA SPORTS와 관련 없는 팬 사이트입니다. 게임 이미지 저작권은 각 권리자에게 있습니다.</div>
        </div>`;
    document.body.append(footerElement);

    const mobileTabBarElement = document.createElement('nav');
    mobileTabBarElement.className = 'mobile-tabbar';
    mobileTabBarElement.innerHTML = MOBILE_TAB_ITEMS.map(
        ([href, label, iconText]) => `<a href="${href}" class="${currentPath === href ? 'active' : ''}"><span class="ti">${iconText}</span><span>${label}</span></a>`,
    ).join('');
    document.body.append(mobileTabBarElement);

    // 데모 모드 배너
    requestApi('/api/status')
        .then((serverStatus) => {
            if (!serverStatus.demo) return;
            const bannerElement = document.createElement('div');
            bannerElement.className = 'demo-banner';
            bannerElement.innerHTML =
                '데모 모드 — 전적·거래 기록은 샘플 데이터예요.<span class="demo-extra"> 실데이터는 <code>.env</code>에 <code>NEXON_API_KEY</code>를 설정하세요.</span> (선수 스탯·시세는 실제 데이터)';
            headerElement.after(bannerElement);
        })
        .catch(() => {});

    // 실시간 접속자 & 응원 (socket.io)
    if (window.io) {
        realtimeSocket = window.io();
        realtimeSocket.on('online', (onlineCount) => {
            findElement('#online-count').textContent = formatNumber(onlineCount);
            realtimeListeners.online.forEach((listener) => listener(onlineCount));
        });
        realtimeSocket.on('cheer', (cheerCount) => realtimeListeners.cheer.forEach((listener) => listener(cheerCount)));
    }
}

// ---------- 최근 검색 / 즐겨찾기 칩 ----------
export function renderQuickSearchChips(chipContainer) {
    const favoriteNicknames = localStore.get('favs', []);
    const recentNicknames = localStore.get('recent', []).filter((nickname) => !favoriteNicknames.includes(nickname));
    chipContainer.innerHTML =
        favoriteNicknames.map((nickname) => `<span class="chip on" data-nickname="${escapeHtml(nickname)}">★ ${escapeHtml(nickname)}</span>`).join('') +
        recentNicknames
            .map((nickname) => `<span class="chip" data-nickname="${escapeHtml(nickname)}">${escapeHtml(nickname)}<span class="x" data-delete="${escapeHtml(nickname)}" title="삭제">✕</span></span>`)
            .join('');
    chipContainer.onclick = (event) => {
        const deleteButton = event.target.closest('[data-delete]');
        if (deleteButton) {
            const remainingNicknames = localStore.get('recent', []).filter((nickname) => nickname !== deleteButton.dataset.delete);
            localStore.set('recent', remainingNicknames);
            renderQuickSearchChips(chipContainer);
            return;
        }
        const chip = event.target.closest('[data-nickname]');
        if (chip) goToUserPage(chip.dataset.nickname);
    };
}

// ---------- 선수 검색 모달 (강화 / 스쿼드 공용) ----------
// 선수 검색 페이지와 같은 상세 필터(시즌·포지션·리그·팀·국가·팀컬러·오버롤·급여·시세…)를 "조회 조건" 탭에 넣고,
// 결과는 "조회 결과" 탭에 보여 준다.
const PICKER_SORT_OPTIONS = [
    ['', '기본 정렬'],
    ['ovr', '오버롤 높은 순'],
    ['price', '시세 높은 순'],
    ['priceAsc', '시세 낮은 순'],
    ['salary', '급여 높은 순'],
    ['salaryAsc', '급여 낮은 순'],
];
const PICKER_RESULT_LIMIT = 120;

export function openPlayerPicker({ title = '선수 검색', withGrade = false, grade = 1 } = {}) {
    return new Promise((resolve) => {
        let selectedGrade = grade;
        const gradeButtonsHtml = withGrade
            ? `<div class="row wrapable picker-grades"><span class="muted" style="font-size:13px;font-weight:600">강화</span>${GRADE_LIST.map(
                  (gradeValue) =>
                      `<button type="button" class="grade grade-${gradeValue}" data-grade="${gradeValue}" style="border:0;cursor:pointer;height:26px;min-width:30px;opacity:${gradeValue === grade ? 1 : 0.35}">${gradeValue}</button>`,
              ).join('')}</div>`
            : '';
        const { modalElement, closeModal } = openModal(
            title,
            `<form class="picker-bar" id="picker-form" autocomplete="off">
                <input class="input" name="query" placeholder="선수 이름 (예: 손흥민)" aria-label="선수 이름">
                <select class="select" name="sort" aria-label="정렬">${PICKER_SORT_OPTIONS.map(([sortValue, sortLabel]) => `<option value="${sortValue}">${sortLabel}</option>`).join('')}</select>
                <button class="btn primary">검색</button>
            </form>
            ${gradeButtonsHtml}
            <div class="tabs picker-tabs">
                <button type="button" data-picker-tab="filter">조회 조건 <span class="count-dot hide" id="picker-filter-count"></span></button>
                <button type="button" class="on" data-picker-tab="result">조회 결과 <small class="dim" id="picker-result-count"></small></button>
            </div>
            <div class="picker-pane" data-picker-pane="filter" hidden>
                <div class="filter-body picker-filter-body" id="picker-filter-body"><div class="filter-loading"><div class="spinner"></div></div></div>
                <div class="picker-filter-foot">
                    <button type="button" class="btn ghost" id="picker-filter-reset">초기화</button>
                    <button type="button" class="btn primary" id="picker-filter-apply">이 조건으로 검색</button>
                </div>
            </div>
            <div class="picker-pane" data-picker-pane="result">
                <div class="active-filters" id="picker-active-filters"></div>
                <div class="search-results picker-results" id="picker-results"><div class="empty dim" style="padding:30px">이름을 입력하거나 조회 조건을 골라 검색하세요</div></div>
            </div>`,
            { onClose: () => resolve(null) },
        );
        findElement('.modal', modalElement).classList.add('picker-modal');
        const searchForm = findElement('#picker-form', modalElement);
        const resultContainer = findElement('#picker-results', modalElement);
        const filterBody = findElement('#picker-filter-body', modalElement);
        let playerFilter = null;
        let debounceTimer;
        let latestSearchId = 0;
        let searchedPlayers = [];

        const showPickerTab = (tabName) => {
            findElements('[data-picker-tab]', modalElement).forEach((tabButton) => tabButton.classList.toggle('on', tabButton.dataset.pickerTab === tabName));
            findElements('[data-picker-pane]', modalElement).forEach((pane) => (pane.hidden = pane.dataset.pickerPane !== tabName));
        };

        const renderFilterSummary = () => {
            const activeFilterCount = playerFilter ? playerFilter.countActiveFilters() : 0;
            const filterCountElement = findElement('#picker-filter-count', modalElement);
            filterCountElement.textContent = activeFilterCount;
            filterCountElement.classList.toggle('hide', !activeFilterCount);
            findElement('#picker-active-filters', modalElement).innerHTML = playerFilter
                ? playerFilter
                      .describeActiveFilters()
                      .map(([filterKey, label]) => `<span class="chip on">${escapeHtml(label)}<span class="x" data-picker-remove-filter="${filterKey}" title="필터 해제">✕</span></span>`)
                      .join('')
                : '';
        };

        const searchPlayers = async () => {
            const query = searchForm.query.value.trim();
            const hasCondition = query || (playerFilter && playerFilter.countActiveFilters() > 0) || searchForm.sort.value;
            renderFilterSummary();
            if (!hasCondition) {
                resultContainer.innerHTML = '<div class="empty dim" style="padding:30px">이름을 입력하거나 조회 조건을 골라 검색하세요</div>';
                findElement('#picker-result-count', modalElement).textContent = '';
                return;
            }
            const searchId = ++latestSearchId;
            resultContainer.innerHTML = '<div class="empty"><div class="spinner" style="margin:auto"></div></div>';
            const urlParams = new URLSearchParams({ name: query, grade: String(selectedGrade) });
            if (searchForm.sort.value) urlParams.set('sort', searchForm.sort.value);
            playerFilter?.appendSearchParams(urlParams);
            try {
                const playerList = await requestApi('/api/datacenter/players?' + urlParams.toString());
                if (searchId !== latestSearchId) return; // 더 최신 검색이 있으면 무시
                searchedPlayers = playerList.slice(0, PICKER_RESULT_LIMIT);
                findElement('#picker-result-count', modalElement).textContent = `${playerList.length}명`;
                if (!searchedPlayers.length) {
                    resultContainer.innerHTML = '<div class="empty">검색 결과가 없어요</div>';
                    return;
                }
                resultContainer.innerHTML = searchedPlayers
                    .map((player, playerIndex) => {
                        const mainPosition = player.positions?.[0];
                        const playerPrice = player.bpByGrade?.[selectedGrade - 1] || 0;
                        return `<div class="sr-item" data-index="${playerIndex}">
                            ${createPlayerImageTag(player)}
                            ${player.seasonImageUrl ? `<img class="pl-season" src="${player.seasonImageUrl}" alt="${escapeHtml(player.seasonCode || '')}">` : ''}
                            <div class="s-name"><b>${escapeHtml(player.name)}</b><small>${mainPosition ? `${escapeHtml(mainPosition.name)} ${mainPosition.ovr}` : ''}${player.salary ? ` · 급여 ${player.salary}` : ''}</small></div>
                            <div class="sr-price"><small>${createGradeBadge(selectedGrade)}</small><b class="num">${playerPrice ? formatBP(playerPrice) : '-'}</b></div>
                        </div>`;
                    })
                    .join('');
                if (playerList.length > searchedPlayers.length) {
                    resultContainer.insertAdjacentHTML(
                        'beforeend',
                        `<div class="dim" style="text-align:center;font-size:12px;padding:6px">${playerList.length}명 중 ${searchedPlayers.length}명 표시 · 조회 조건으로 좁혀 보세요</div>`,
                    );
                }
            } catch (error) {
                if (searchId !== latestSearchId) return;
                resultContainer.innerHTML = `<div class="empty">${escapeHtml(error.message)}<br><small class="dim">데이터센터 응답이 늦을 수 있어요. 잠시 후 다시 시도해 주세요.</small></div>`;
            }
        };

        // 상세 필터는 처음 열 때 한 번만 목록을 받아 온다 (player-filter.js 는 이 모달에서만 필요해서 지연 로딩)
        import('./player-filter.js')
            .then(async ({ createPlayerFilter, loadFilterOptions }) => {
                const filterOptions = await loadFilterOptions();
                playerFilter = createPlayerFilter({ filterBody, filterOptions, onFilterChange: renderFilterSummary });
                renderFilterSummary();
            })
            .catch((error) => {
                filterBody.innerHTML = `<div class="empty dim">필터 목록을 불러오지 못했어요.<br>${escapeHtml(error.message)}</div>`;
            });

        searchForm.addEventListener('input', (event) => {
            if (event.target.name !== 'query') return;
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(searchPlayers, 350);
        });
        searchForm.sort.addEventListener('change', searchPlayers);
        searchForm.addEventListener('submit', (event) => {
            event.preventDefault();
            showPickerTab('result');
            searchPlayers();
        });
        modalElement.addEventListener('click', (event) => {
            const tabButton = event.target.closest('[data-picker-tab]');
            if (tabButton) {
                showPickerTab(tabButton.dataset.pickerTab);
                return;
            }
            if (event.target.closest('#picker-filter-apply')) {
                showPickerTab('result');
                searchPlayers();
                return;
            }
            if (event.target.closest('#picker-filter-reset')) {
                playerFilter?.resetFilters();
                return;
            }
            const removeFilterButton = event.target.closest('[data-picker-remove-filter]');
            if (removeFilterButton) {
                playerFilter?.removeFilter(removeFilterButton.dataset.pickerRemoveFilter);
                searchPlayers();
                return;
            }
            const gradeButton = event.target.closest('[data-grade]');
            if (gradeButton) {
                selectedGrade = Number(gradeButton.dataset.grade);
                findElements('[data-grade]', modalElement).forEach((button) => {
                    button.style.opacity = Number(button.dataset.grade) === selectedGrade ? 1 : 0.35;
                });
                if (searchedPlayers.length) searchPlayers(); // 강화 단계별 시세를 다시 받아 온다
                return;
            }
            const playerItem = event.target.closest('.sr-item');
            if (playerItem) {
                const selectedPlayer = searchedPlayers[Number(playerItem.dataset.index)];
                resolve({ ...selectedPlayer, grade: selectedGrade });
                closeModal();
            }
        });
        setTimeout(() => searchForm.query.focus(), 30);
    });
}
