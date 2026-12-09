import {
    renderLayout,
    findElement,
    requestApi,
    escapeHtml,
    loadSeasons,
    localStore,
    showToast,
    openPlayerPicker,
    createPlayerImageTag,
    openModal,
    formatBP,
    MAX_GRADE,
} from './common.js';

await renderLayout();
const { seasonById } = await loadSeasons();

// 포메이션: [포지션명, x%, y%] — 위쪽이 공격 방향
const FORMATIONS = {
    '4-2-3-1': [['ST', 50, 12], ['LAM', 20, 30], ['CAM', 50, 32], ['RAM', 80, 30], ['LDM', 35, 52], ['RDM', 65, 52], ['LB', 12, 70], ['LCB', 37, 74], ['RCB', 63, 74], ['RB', 88, 70], ['GK', 50, 90]],
    '4-3-3': [['LW', 18, 16], ['ST', 50, 12], ['RW', 82, 16], ['LCM', 28, 40], ['CM', 50, 46], ['RCM', 72, 40], ['LB', 12, 68], ['LCB', 37, 74], ['RCB', 63, 74], ['RB', 88, 68], ['GK', 50, 90]],
    '4-4-2': [['LS', 36, 14], ['RS', 64, 14], ['LM', 12, 40], ['LCM', 37, 46], ['RCM', 63, 46], ['RM', 88, 40], ['LB', 12, 70], ['LCB', 37, 74], ['RCB', 63, 74], ['RB', 88, 70], ['GK', 50, 90]],
    '4-1-2-1-2': [['LS', 36, 12], ['RS', 64, 12], ['CAM', 50, 28], ['LCM', 26, 44], ['RCM', 74, 44], ['CDM', 50, 56], ['LB', 12, 70], ['LCB', 37, 75], ['RCB', 63, 75], ['RB', 88, 70], ['GK', 50, 90]],
    '4-2-2-2': [['LS', 36, 12], ['RS', 64, 12], ['LAM', 20, 32], ['RAM', 80, 32], ['LDM', 36, 52], ['RDM', 64, 52], ['LB', 12, 70], ['LCB', 37, 75], ['RCB', 63, 75], ['RB', 88, 70], ['GK', 50, 90]],
    '4-1-4-1': [['ST', 50, 12], ['LM', 12, 34], ['LCM', 37, 38], ['RCM', 63, 38], ['RM', 88, 34], ['CDM', 50, 55], ['LB', 12, 71], ['LCB', 37, 75], ['RCB', 63, 75], ['RB', 88, 71], ['GK', 50, 90]],
    '3-5-2': [['LS', 36, 12], ['RS', 64, 12], ['CAM', 50, 30], ['LM', 10, 40], ['LDM', 34, 50], ['RDM', 66, 50], ['RM', 90, 40], ['LCB', 26, 73], ['CB', 50, 76], ['RCB', 74, 73], ['GK', 50, 90]],
    '3-4-3': [['LW', 18, 16], ['ST', 50, 12], ['RW', 82, 16], ['LM', 12, 44], ['LCM', 37, 48], ['RCM', 63, 48], ['RM', 88, 44], ['LCB', 26, 73], ['CB', 50, 76], ['RCB', 74, 73], ['GK', 50, 90]],
    '5-3-2': [['LS', 36, 12], ['RS', 64, 12], ['LCM', 28, 38], ['CM', 50, 44], ['RCM', 72, 38], ['LWB', 8, 60], ['LCB', 30, 74], ['CB', 50, 77], ['RCB', 70, 74], ['RWB', 92, 60], ['GK', 50, 90]],
};
const SLOT_COUNT = 11;

// squad 구조: { formation, name, slots: [{ spid, grade } | null] }
const createEmptySquad = () => ({ formation: '4-2-3-1', name: '', slots: Array(SLOT_COUNT).fill(null) });
const copySlots = (slots) => slots.map((slot) => (slot ? { ...slot } : null));
let currentSquad = createEmptySquad();
const playerInfoBySpid = new Map();

// ---------- 공유 링크 인코딩 ----------
function encodeSquadForUrl(squad) {
    const compactSquad = {
        f: squad.formation,
        n: squad.name,
        s: squad.slots.map((slot) => (slot ? [slot.spid, slot.grade] : 0)),
    };
    const base64Text = btoa(unescape(encodeURIComponent(JSON.stringify(compactSquad))));
    return base64Text.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeSquadFromUrl(encodedText) {
    const jsonText = decodeURIComponent(escape(atob(encodedText.replace(/-/g, '+').replace(/_/g, '/'))));
    const compactSquad = JSON.parse(jsonText);
    if (!FORMATIONS[compactSquad.f]) throw new Error('알 수 없는 포메이션');
    return {
        formation: compactSquad.f,
        name: String(compactSquad.n || '').slice(0, 30),
        slots: Array.from({ length: SLOT_COUNT }, (_, slotIndex) => {
            const compactSlot = compactSquad.s?.[slotIndex];
            if (!compactSlot) return null;
            return { spid: Number(compactSlot[0]), grade: Math.max(1, Math.min(MAX_GRADE, Number(compactSlot[1]) || 1)) };
        }),
    };
}

async function loadSquadPlayerInfo() {
    const unknownSpids = currentSquad.slots
        .filter(Boolean)
        .map((slot) => slot.spid)
        .filter((spid) => !playerInfoBySpid.has(spid));
    if (!unknownSpids.length) return;
    const playerInfoList = await requestApi(`/api/players/by-spid?ids=${unknownSpids.join(',')}`);
    playerInfoList.forEach((playerInfo) => playerInfoBySpid.set(playerInfo.spid, playerInfo));
}

// ---------- 렌더링 ----------
const formationSelect = findElement('#sq-form');
const squadNameInput = findElement('#sq-name');
formationSelect.innerHTML = Object.keys(FORMATIONS).map((formationName) => `<option>${formationName}</option>`).join('');
formationSelect.onchange = (event) => {
    currentSquad.formation = event.target.value;
    renderPitch();
};
squadNameInput.oninput = (event) => {
    currentSquad.name = event.target.value;
};

function renderPitch() {
    formationSelect.value = currentSquad.formation;
    squadNameInput.value = currentSquad.name;
    const pitchElement = findElement('#pitch');
    pitchElement.querySelectorAll('.slot').forEach((slotElement) => slotElement.remove());

    FORMATIONS[currentSquad.formation].forEach(([positionName, positionX, positionY], slotIndex) => {
        const slot = currentSquad.slots[slotIndex];
        const playerInfo = slot && playerInfoBySpid.get(slot.spid);
        const slotElement = document.createElement('div');
        slotElement.className = 'slot' + (playerInfo ? ' filled' : '');
        slotElement.style.left = positionX + '%';
        slotElement.style.top = positionY + '%';
        slotElement.dataset.slotIndex = slotIndex;

        if (playerInfo) {
            const season = seasonById.get(playerInfo.seasonId);
            slotElement.innerHTML = `
                <div class="face">${createPlayerImageTag(playerInfo, { className: '' })}</div>
                <span class="grade grade-${slot.grade}">${slot.grade}</span>
                <span class="chem-badge" data-chem-badge hidden></span>
                <div class="lbl">${season ? `<img src="${season.seasonImg}" alt="">` : ''}${escapeHtml(playerInfo.name)}</div>
                <span class="pos">${positionName}</span>`;
        } else {
            slotElement.innerHTML = `<div class="face"><span class="plus">＋</span></div><span class="pos">${positionName}</span>`;
        }
        pitchElement.append(slotElement);
    });
    if (latestChemistry) renderChemistry(latestChemistry);
    renderSquadSummary();
}

// ---------- 스쿼드 가치 (데이터센터 강화 단계별 시세 합) ----------
const gradePricesBySpid = new Map();
let latestValueRequestId = 0;

async function loadGradePrices(spid) {
    if (gradePricesBySpid.has(spid)) return gradePricesBySpid.get(spid);
    const playerInfo = playerInfoBySpid.get(spid);
    if (!playerInfo) return [];
    try {
        const playerList = await requestApi(`/api/datacenter/players?name=${encodeURIComponent(playerInfo.name)}`);
        const gradePrices = playerList.find((player) => player.spid === spid)?.bpByGrade || [];
        gradePricesBySpid.set(spid, gradePrices);
        return gradePrices;
    } catch {
        return [];
    }
}

async function renderSquadValue() {
    const valueElement = findElement('#sum-value');
    const filledSlots = currentSquad.slots.filter(Boolean);
    if (!filledSlots.length) {
        valueElement.textContent = '0';
        return;
    }
    const valueRequestId = ++latestValueRequestId;
    valueElement.innerHTML = '<span class="dim" style="font-size:14px">계산 중…</span>';
    const slotPrices = await Promise.all(filledSlots.map(async (slot) => (await loadGradePrices(slot.spid))[slot.grade - 1] || 0));
    if (valueRequestId !== latestValueRequestId) return;
    const totalValue = slotPrices.reduce((sum, slotPrice) => sum + slotPrice, 0);
    const pricedSlotCount = slotPrices.filter(Boolean).length;
    valueElement.innerHTML = `${formatBP(totalValue)}${pricedSlotCount < filledSlots.length ? `<small>${filledSlots.length - pricedSlotCount}명 시세 없음</small>` : ''}`;
}

function renderSquadSummary() {
    const filledSlots = currentSquad.slots.filter(Boolean);
    renderSquadValue();
    scheduleChemistryUpdate();
    findElement('#sum-count').innerHTML = `${filledSlots.length}<small>/${SLOT_COUNT}</small>`;
    findElement('#sum-grade').textContent = filledSlots.reduce((gradeSum, slot) => gradeSum + slot.grade, 0);

    const playerCountBySeason = new Map();
    filledSlots.forEach((slot) => {
        const seasonId = Math.floor(slot.spid / 1000000);
        playerCountBySeason.set(seasonId, (playerCountBySeason.get(seasonId) || 0) + 1);
    });
    const topSeasons = [...playerCountBySeason.entries()]
        .sort((firstEntry, secondEntry) => secondEntry[1] - firstEntry[1])
        .slice(0, 3);

    findElement('#sum-seasons').innerHTML = topSeasons.length
        ? topSeasons
              .map(([seasonId, playerCount]) => {
                  const season = seasonById.get(seasonId);
                  return `<div class="row" style="font-size:13px">${season ? `<img src="${season.seasonImg}" style="height:16px" alt="">` : ''}<span style="flex:1">${escapeHtml(season?.longName || seasonId)}</span><b class="num" style="font-size:16px">${playerCount}명</b></div>`;
              })
              .join('')
        : '<span class="dim" style="font-size:13px">선수를 배치해 보세요</span>';
}

// ---------- 팀컬러 케미 (공식 데이터센터 팀컬러 자동 인식) ----------
const CHEMISTRY_DEBOUNCE_MS = 250;
const CATEGORY_LABEL = { enhance: '강화', affiliation: '소속', relation: '관계' };
let chemistryTimer = 0;
let latestChemistryRequestId = 0;
let latestChemistry = null;

function scheduleChemistryUpdate() {
    clearTimeout(chemistryTimer);
    chemistryTimer = setTimeout(updateChemistry, CHEMISTRY_DEBOUNCE_MS);
}

const describeEffects = (effects) => effects.map((effect) => `${escapeHtml(effect.stat)} +${effect.value}`).join(' · ');

async function updateChemistry() {
    const statusElement = findElement('#chem-status');
    const filledCount = currentSquad.slots.filter(Boolean).length;
    if (!filledCount) {
        latestChemistry = null;
        statusElement.textContent = '선수를 넣으면 자동으로 계산해요';
        findElement('#chem-total').innerHTML = '';
        findElement('#chem-active').innerHTML = '';
        findElement('#chem-near').innerHTML = '';
        return;
    }
    const chemistryRequestId = ++latestChemistryRequestId;
    statusElement.textContent = '팀컬러 확인 중…';
    const playersParam = currentSquad.slots.map((slot) => (slot ? `${slot.spid}:${slot.grade}` : '0')).join(',');
    try {
        const chemistry = await requestApi(`/api/squad/chemistry?players=${playersParam}`);
        if (chemistryRequestId !== latestChemistryRequestId) return;
        latestChemistry = chemistry;
        renderChemistry(chemistry);
    } catch (error) {
        if (chemistryRequestId === latestChemistryRequestId) statusElement.textContent = error.message;
    }
}

function renderChemistry(chemistry) {
    const formationPositions = FORMATIONS[currentSquad.formation];
    const bonusBySlot = new Map(chemistry.playerBonuses.map((bonus) => [bonus.slotIndex, bonus]));
    // 피치 위 선수별 +N 배지
    document.querySelectorAll('#pitch .slot').forEach((slotElement) => {
        const badgeElement = slotElement.querySelector('[data-chem-badge]');
        if (!badgeElement) return;
        const playerBonus = bonusBySlot.get(Number(slotElement.dataset.slotIndex));
        const statBonusText = playerBonus?.statBonuses.map((bonus) => `${bonus.stat} +${bonus.value}`).join(', ') || '';
        badgeElement.hidden = !playerBonus || !playerBonus.statBonuses.length;
        badgeElement.textContent = playerBonus?.overallBonus ? `+${playerBonus.overallBonus}` : '+α';
        badgeElement.title = statBonusText ? `팀컬러: ${statBonusText}` : '';
    });

    const bonusList = chemistry.playerBonuses;
    const averageOverall = bonusList.length ? bonusList.reduce((sum, bonus) => sum + bonus.overallBonus, 0) / bonusList.length : 0;
    findElement('#chem-status').textContent = `발동 ${chemistry.teamColors.length}개`;
    findElement('#chem-total').innerHTML = `
        <div class="tile"><div class="k">선수 평균 전체 능력치</div><div class="v num" style="color:var(--primary)">+${averageOverall.toFixed(1).replace(/\.0$/, '')}</div></div>
        <div class="tile"><div class="k">케미 받는 선수</div><div class="v num">${bonusList.filter((bonus) => bonus.statBonuses.length).length}<small>/${bonusList.length}</small></div></div>`;

    const memberNames = (teamColor) =>
        teamColor.memberSlotIndexes
            .map((slotIndex) => {
                const slot = currentSquad.slots[slotIndex];
                return escapeHtml(playerInfoBySpid.get(slot?.spid)?.name || formationPositions[slotIndex]?.[0] || '');
            })
            .join(', ');
    const renderTeamColorRow = (teamColor, isNear) => {
        const isApplied = bonusList.some((bonus) => bonus.appliedTeamColorIds.includes(teamColor.id));
        const levelText = isNear ? `${teamColor.nextLevel.missing}명 더 넣으면 ${teamColor.nextLevel.level}단계` : `${teamColor.level}/${teamColor.maxLevel}단계`;
        const nextText =
            !isNear && teamColor.nextLevel ? `<div class="chem-next">+${teamColor.nextLevel.missing}명 → ${teamColor.nextLevel.level}단계: ${describeEffects(teamColor.nextLevel.effects)}</div>` : '';
        return `<div class="chem-row ${isNear ? 'near' : ''} ${isApplied || isNear ? '' : 'overlap'}" data-chem-members="${teamColor.memberSlotIndexes.join(',')}">
            ${teamColor.iconUrl ? `<img class="chem-icon" src="${escapeHtml(teamColor.iconUrl)}" alt="" loading="lazy">` : '<span class="chem-icon"></span>'}
            <div class="chem-main">
                <div class="chem-name"><span class="chip sm">${CATEGORY_LABEL[teamColor.category] || ''}</span> <b>${escapeHtml(teamColor.name)}</b> <span class="chem-level">${levelText}</span></div>
                <div class="chem-effects">${describeEffects(isNear ? teamColor.nextLevel.effects : teamColor.effects)}</div>
                <div class="chem-members dim">${teamColor.memberCount}명: ${memberNames(teamColor)}</div>
                ${nextText}
                ${!isNear && !isApplied ? '<div class="chem-members dim">같은 종류의 더 큰 팀컬러가 있어 실제 적용은 안 돼요</div>' : ''}
            </div>
        </div>`;
    };
    findElement('#chem-active').innerHTML = chemistry.teamColors.length
        ? chemistry.teamColors.map((teamColor) => renderTeamColorRow(teamColor, false)).join('')
        : '<div class="dim" style="font-size:13px">아직 발동한 팀컬러가 없어요. 같은 클럽·국가·시즌 선수를 3명 이상 모아 보세요.</div>';
    findElement('#chem-near').innerHTML = chemistry.nearTeamColors.length
        ? `<div class="chem-sub">조금만 더 모으면</div><div class="chem-list">${chemistry.nearTeamColors
              .slice(0, 6)
              .map((teamColor) => renderTeamColorRow(teamColor, true))
              .join('')}</div>`
        : '';
    if (chemistry.failedSpids.length) findElement('#chem-status').textContent += ` · ${chemistry.failedSpids.length}명 정보 없음`;
}

// 팀컬러 행에 마우스를 올리면 해당 선수들을 피치에서 강조
const chemistryCard = findElement('.chem-card');
const highlightMembers = (rowElement) => {
    const memberIndexes = new Set((rowElement?.dataset.chemMembers || '').split(',').filter(Boolean).map(Number));
    document.querySelectorAll('#pitch .slot').forEach((slotElement) => {
        slotElement.classList.toggle('chem-hit', memberIndexes.has(Number(slotElement.dataset.slotIndex)));
        slotElement.classList.toggle('chem-dim', memberIndexes.size > 0 && !memberIndexes.has(Number(slotElement.dataset.slotIndex)));
    });
};
chemistryCard.addEventListener('mouseover', (event) => highlightMembers(event.target.closest('[data-chem-members]')));
chemistryCard.addEventListener('mouseleave', () => highlightMembers(null));
chemistryCard.addEventListener('click', (event) => highlightMembers(event.target.closest('[data-chem-members]')));

// ---------- 슬롯 클릭: 빈 슬롯은 선수 선택, 채워진 슬롯은 편집 ----------
findElement('#pitch').addEventListener('click', (event) => {
    const slotElement = event.target.closest('.slot');
    if (!slotElement) return;
    const slotIndex = Number(slotElement.dataset.slotIndex);
    const slot = currentSquad.slots[slotIndex];
    const positionName = FORMATIONS[currentSquad.formation][slotIndex][0];
    if (slot) openSlotEditor(slotIndex, slot, positionName);
    else choosePlayerForSlot(slotIndex, positionName, 1);
});

function openSlotEditor(slotIndex, slot, positionName) {
    const playerInfo = playerInfoBySpid.get(slot.spid);
    const gradeButtonsHtml = Array.from(
        { length: MAX_GRADE },
        (_, gradeIndex) =>
            `<button class="grade grade-${gradeIndex + 1}" data-grade="${gradeIndex + 1}" style="border:0;cursor:pointer;height:28px;min-width:32px;opacity:${gradeIndex + 1 === slot.grade ? 1 : 0.35}">${gradeIndex + 1}</button>`,
    ).join('');
    const { modalElement, closeModal } = openModal(
        `${positionName} · ${escapeHtml(playerInfo?.name || '')}`,
        `<div class="row wrapable" style="gap:6px;margin-bottom:16px"><span class="muted" style="font-size:13px;font-weight:600;margin-right:4px">강화 단계</span>${gradeButtonsHtml}</div>
        <div class="row wrapable">
            <button class="btn" data-action="swap">다른 선수로 교체</button>
            <button class="btn ghost" data-action="remove" style="color:var(--lose)">빼기</button>
            <span class="spacer"></span>
            <a class="btn ghost" href="/upgrade?spid=${slot.spid}">⭐ 강화 시뮬</a>
        </div>`,
    );
    modalElement.addEventListener('click', (event) => {
        const gradeButton = event.target.closest('[data-grade]');
        if (gradeButton) {
            slot.grade = Number(gradeButton.dataset.grade);
            renderPitch();
            closeModal();
            return;
        }
        const action = event.target.closest('[data-action]')?.dataset.action;
        if (action === 'remove') {
            currentSquad.slots[slotIndex] = null;
            renderPitch();
            closeModal();
        }
        if (action === 'swap') {
            closeModal();
            choosePlayerForSlot(slotIndex, positionName, slot.grade);
        }
    });
}

async function choosePlayerForSlot(slotIndex, positionName, grade) {
    const pickedPlayer = await openPlayerPicker({ title: `${positionName} 선수 선택`, withGrade: true, grade });
    if (!pickedPlayer) return;
    playerInfoBySpid.set(pickedPlayer.spid, pickedPlayer);
    currentSquad.slots[slotIndex] = { spid: pickedPlayer.spid, grade: pickedPlayer.grade };
    renderPitch();
}

// ---------- 저장 / 불러오기 / 공유 ----------
const getSavedSquads = () => localStore.get('squads', []);

function renderSavedSquads() {
    const savedSquads = getSavedSquads();
    findElement('#saved-count').textContent = savedSquads.length ? `${savedSquads.length}개` : '';
    findElement('#saved').innerHTML = savedSquads.length
        ? savedSquads
              .map(
                  (savedSquad, squadIndex) => `<div class="sr-item" data-squad-index="${squadIndex}">
                    <div class="s-name"><b>${escapeHtml(savedSquad.name || '이름 없는 스쿼드')}</b><small>${savedSquad.formation} · ${savedSquad.slots.filter(Boolean).length}명 · ${new Date(savedSquad.savedAt).toLocaleDateString('ko-KR')}</small></div>
                    <button class="btn sm ghost" data-delete-index="${squadIndex}" aria-label="삭제">✕</button>
                </div>`,
              )
              .join('')
        : '<span class="dim" style="font-size:13px">저장된 스쿼드가 없어요</span>';
}

findElement('#saved').onclick = async (event) => {
    const deleteButton = event.target.closest('[data-delete-index]');
    if (deleteButton) {
        event.stopPropagation();
        const savedSquads = getSavedSquads();
        savedSquads.splice(Number(deleteButton.dataset.deleteIndex), 1);
        localStore.set('squads', savedSquads);
        renderSavedSquads();
        return;
    }
    const savedSquadItem = event.target.closest('[data-squad-index]');
    if (!savedSquadItem) return;
    const savedSquad = getSavedSquads()[Number(savedSquadItem.dataset.squadIndex)];
    currentSquad = { formation: savedSquad.formation, name: savedSquad.name, slots: copySlots(savedSquad.slots) };
    await loadSquadPlayerInfo();
    renderPitch();
    showToast(`'${savedSquad.name || '스쿼드'}'를 불러왔어요`);
};

findElement('#sq-save').onclick = () => {
    if (!currentSquad.slots.some(Boolean)) return showToast('선수를 한 명 이상 배치해 주세요.');
    const savedSquads = getSavedSquads();
    const squadName = currentSquad.name.trim() || `내 스쿼드 ${savedSquads.length + 1}`;
    currentSquad.name = squadName;
    const existingIndex = savedSquads.findIndex((savedSquad) => savedSquad.name === squadName);
    const squadToSave = { ...currentSquad, slots: copySlots(currentSquad.slots), savedAt: Date.now() };
    if (existingIndex >= 0) savedSquads[existingIndex] = squadToSave;
    else savedSquads.unshift(squadToSave);
    localStore.set('squads', savedSquads.slice(0, 30));
    renderPitch();
    renderSavedSquads();
    showToast(existingIndex >= 0 ? '덮어써서 저장했어요' : '저장했어요');
};

findElement('#sq-share').onclick = async () => {
    const shareUrl = `${location.origin}/squad#${encodeSquadForUrl(currentSquad)}`;
    history.replaceState(null, '', shareUrl);
    try {
        await navigator.clipboard.writeText(shareUrl);
        showToast('공유 링크를 복사했어요!');
    } catch {
        openModal(
            '공유 링크',
            `<p class="muted" style="margin-top:0">아래 링크를 복사해 공유하세요.</p><input class="input" style="width:100%" readonly value="${escapeHtml(shareUrl)}" onclick="this.select()">`,
        );
    }
};

findElement('#sq-clear').onclick = () => {
    currentSquad = createEmptySquad();
    history.replaceState(null, '', '/squad');
    renderPitch();
};

if (location.hash.length > 1) {
    try {
        currentSquad = decodeSquadFromUrl(location.hash.slice(1));
        await loadSquadPlayerInfo();
        showToast('공유된 스쿼드를 불러왔어요');
    } catch {
        showToast('공유 링크가 올바르지 않아요');
    }
}
renderPitch();
renderSavedSquads();
