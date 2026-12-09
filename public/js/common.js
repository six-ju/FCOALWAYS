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
export function openPlayerPicker({ title = '선수 검색', withGrade = false, grade = 1 } = {}) {
    return new Promise(async (resolve) => {
        const { seasonList, seasonById } = await loadSeasons();
        let selectedGrade = grade;
        const gradeButtonsHtml = withGrade
            ? `<div class="row wrapable" style="margin-top:12px;gap:6px"><span class="muted" style="font-size:13px;font-weight:600">강화</span>${Array.from(
                  { length: MAX_GRADE },
                  (_, gradeIndex) =>
                      `<button type="button" class="grade grade-${gradeIndex + 1}" data-grade="${gradeIndex + 1}" style="border:0;cursor:pointer;height:26px;min-width:30px;opacity:${gradeIndex + 1 === grade ? 1 : 0.35}">${gradeIndex + 1}</button>`,
              ).join('')}</div>`
            : '';
        const { modalElement, closeModal } = openModal(
            title,
            `<form class="row wrapable" id="picker-form">
                <input class="input" name="query" placeholder="선수 이름" style="flex:1;min-width:160px" autocomplete="off" autofocus>
            </form>
            <div class="picker-season">
                <div class="row" style="gap:8px">
                    <span class="muted" style="font-size:13px;font-weight:600;white-space:nowrap">시즌</span>
                    <span class="picker-season-current" id="picker-season-current">전체 시즌</span>
                    <input class="input sm" id="picker-season-search" placeholder="시즌 검색 (예: TOTY, ICON, 24)" autocomplete="off" style="flex:1;min-width:120px">
                </div>
                <div class="season-grid collapsed picker-season-grid" id="picker-season-grid">
                    ${seasonList
                        .map(
                            (season) => `<button type="button" class="season-pick" data-picker-season-id="${season.seasonId}" data-season-name="${escapeHtml(
                                `${season.shortName} ${season.longName}`.toLowerCase(),
                            )}" title="${escapeHtml(season.longName)}"><img src="${season.seasonImg}" alt="${escapeHtml(season.shortName)}" loading="lazy"></button>`,
                        )
                        .join('')}
                </div>
                <button type="button" class="season-toggle" id="picker-season-toggle">시즌 전체 보기 <small>(${seasonList.length}개)</small> ▾</button>
            </div>
            ${gradeButtonsHtml}
            <div class="search-results" id="picker-results"><div class="empty dim" style="padding:30px">이름을 입력하면 바로 검색돼요</div></div>`,
            { onClose: () => resolve(null) },
        );
        const searchForm = findElement('#picker-form', modalElement);
        const resultContainer = findElement('#picker-results', modalElement);
        let debounceTimer;
        let latestSearchId = 0;
        let searchedPlayers = [];
        let selectedSeasonId = '';
        const seasonGrid = findElement('#picker-season-grid', modalElement);
        const seasonToggle = findElement('#picker-season-toggle', modalElement);
        const seasonCurrentLabel = findElement('#picker-season-current', modalElement);
        const seasonSearchInput = findElement('#picker-season-search', modalElement);

        const renderSeasonToggle = () => {
            const isCollapsed = seasonGrid.classList.contains('collapsed');
            seasonToggle.innerHTML = isCollapsed ? `시즌 전체 보기 <small>(${seasonList.length}개)</small> ▾` : '접기 ▴';
        };

        // 시즌 검색: 이름/약칭에 키워드가 들어간 시즌만 남기고, 검색 중에는 그리드를 펼쳐 둔다
        seasonSearchInput.addEventListener('input', () => {
            const keyword = seasonSearchInput.value.trim().toLowerCase();
            seasonGrid.classList.toggle('collapsed', !keyword);
            seasonToggle.classList.toggle('hide', Boolean(keyword));
            findElements('[data-picker-season-id]', seasonGrid).forEach((seasonButton) =>
                seasonButton.classList.toggle('hide', Boolean(keyword) && !seasonButton.dataset.seasonName.includes(keyword)),
            );
            renderSeasonToggle();
        });
        seasonSearchInput.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            // 엔터: 검색 결과가 하나뿐이면 그 시즌을 바로 선택
            const visibleSeasonButtons = findElements('[data-picker-season-id]:not(.hide)', seasonGrid);
            if (visibleSeasonButtons.length === 1) selectSeason(visibleSeasonButtons[0].dataset.pickerSeasonId);
        });

        const selectSeason = (seasonId) => {
            selectedSeasonId = selectedSeasonId === seasonId ? '' : seasonId; // 같은 시즌을 다시 누르면 해제
            findElements('[data-picker-season-id]', seasonGrid).forEach((seasonButton) =>
                seasonButton.classList.toggle('on', seasonButton.dataset.pickerSeasonId === selectedSeasonId),
            );
            const selectedSeason = seasonById.get(Number(selectedSeasonId));
            seasonCurrentLabel.innerHTML = selectedSeason
                ? `<img src="${selectedSeason.seasonImg}" alt="">${escapeHtml(selectedSeason.longName)}<span class="x" data-picker-season-clear title="시즌 해제">✕</span>`
                : '전체 시즌';
            seasonCurrentLabel.classList.toggle('on', Boolean(selectedSeason));
            searchPlayers();
        };

        const searchPlayers = async () => {
            const query = searchForm.query.value.trim();
            const seasonId = selectedSeasonId;
            if (!query && !seasonId) {
                resultContainer.innerHTML = '<div class="empty dim" style="padding:30px">이름을 입력하면 바로 검색돼요</div>';
                return;
            }
            const searchId = ++latestSearchId;
            resultContainer.innerHTML = '<div class="empty"><div class="spinner" style="margin:auto"></div></div>';
            try {
                const searchResult = await requestApi(`/api/players?q=${encodeURIComponent(query)}&season=${seasonId}&limit=80`);
                if (searchId !== latestSearchId) return; // 더 최신 검색이 있으면 무시
                searchedPlayers = searchResult.items;
                if (!searchedPlayers.length) {
                    resultContainer.innerHTML = '<div class="empty">검색 결과가 없어요</div>';
                    return;
                }
                const playerItemsHtml = searchedPlayers
                    .map(
                        (player, playerIndex) =>
                            `<div class="sr-item" data-index="${playerIndex}">${createPlayerImageTag(player)}${createSeasonIconTag(seasonById, player.seasonId)}<div class="s-name"><b>${escapeHtml(player.name)}</b><small>${escapeHtml(seasonById.get(player.seasonId)?.longName || '')}</small></div></div>`,
                    )
                    .join('');
                const moreResultsHint =
                    searchResult.total > searchedPlayers.length
                        ? `<div class="dim" style="text-align:center;font-size:12px;padding:6px">${searchResult.total.toLocaleString()}건 중 ${searchedPlayers.length}건 표시 · 시즌을 선택해 좁혀보세요</div>`
                        : '';
                resultContainer.innerHTML = playerItemsHtml + moreResultsHint;
            } catch (error) {
                resultContainer.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
            }
        };

        searchForm.addEventListener('input', () => {
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(searchPlayers, 220);
        });
        searchForm.addEventListener('submit', (event) => {
            event.preventDefault();
            searchPlayers();
        });
        modalElement.addEventListener('click', (event) => {
            if (event.target.closest('[data-picker-season-clear]')) {
                selectSeason(selectedSeasonId);
                return;
            }
            const seasonButton = event.target.closest('[data-picker-season-id]');
            if (seasonButton) {
                selectSeason(seasonButton.dataset.pickerSeasonId);
                return;
            }
            if (event.target.closest('#picker-season-toggle')) {
                seasonGrid.classList.toggle('collapsed');
                renderSeasonToggle();
                return;
            }
            const gradeButton = event.target.closest('[data-grade]');
            if (gradeButton) {
                selectedGrade = Number(gradeButton.dataset.grade);
                findElements('[data-grade]', modalElement).forEach((button) => {
                    button.style.opacity = Number(button.dataset.grade) === selectedGrade ? 1 : 0.35;
                });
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
