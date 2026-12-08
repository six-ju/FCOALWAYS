import {
    renderLayout,
    findElement,
    requestApi,
    escapeHtml,
    createPlayerImageTag,
    loadSeasons,
    goToUserPage,
    onRealtimeEvent,
    emitRealtimeEvent,
    formatNumber,
    renderQuickSearchChips,
} from './common.js';

await renderLayout();

findElement('#hero-search').addEventListener('submit', (event) => {
    event.preventDefault();
    const nickname = event.target.nickname.value.trim();
    if (nickname) goToUserPage(nickname);
});

renderQuickSearchChips(findElement('#quick'));

// 오늘의 선수 (기존 랜덤 선수 액션 이미지 기능)
async function renderPlayerOfTheDay() {
    const playerOfTheDayContainer = findElement('#potd');
    try {
        const [randomPlayer, { seasonById }] = await Promise.all([requestApi('/api/players/random'), loadSeasons()]);
        const season = seasonById.get(randomPlayer.seasonId);
        playerOfTheDayContainer.innerHTML = `
            <div class="potd-img">${createPlayerImageTag(randomPlayer, { className: '', useActionImage: true, altText: randomPlayer.name })}</div>
            <div>
                <div class="row" style="gap:8px">${season ? `<img src="${season.seasonImg}" alt="" style="height:20px">` : ''}<span class="muted" style="font-size:13px">${escapeHtml(season?.longName || '')}</span></div>
                <h3>${escapeHtml(randomPlayer.name)}</h3>
                <p class="muted" style="margin:0 0 14px;font-size:13px">오늘 이 선수로 강화 운을 시험해 볼까요?</p>
                <div class="row wrapable">
                    <a class="btn sm gold" href="/upgrade?spid=${randomPlayer.spid}">⭐ 강화해 보기</a>
                    <a class="btn sm" href="/players?q=${encodeURIComponent(randomPlayer.name)}">다른 시즌 보기</a>
                </div>
            </div>`;
    } catch {
        playerOfTheDayContainer.innerHTML = '<div class="empty" style="grid-column:1/-1">선수 정보를 불러오지 못했어요.</div>';
    }
}
renderPlayerOfTheDay();
findElement('#potd-next').onclick = renderPlayerOfTheDay;

// 실시간 응원 카운터 (기존 socket 카운터 계승)
const cheerCountElement = findElement('#cheer');
onRealtimeEvent('cheer', (cheerCount) => {
    cheerCountElement.textContent = formatNumber(cheerCount);
    cheerCountElement.classList.remove('cheer-pop');
    void cheerCountElement.offsetWidth; // 애니메이션 재시작
    cheerCountElement.classList.add('cheer-pop');
});
onRealtimeEvent('online', (onlineCount) => {
    findElement('#online2').textContent = formatNumber(onlineCount);
});
findElement('#cheer-up').onclick = () => emitRealtimeEvent('cheer:up');
findElement('#cheer-down').onclick = () => emitRealtimeEvent('cheer:down');
