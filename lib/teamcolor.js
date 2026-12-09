// 스쿼드 팀컬러(케미) 계산 — FC온라인 공식 데이터센터 기준
//  - 선수별 팀컬러 목록: /datacenter/PlayerAbility (소속 · 관계 팀컬러 선택 목록)
//  - 팀컬러 발동 조건/효과: /datacenter/TeamColorDetail (단계별 필요 인원 · 능력치)
//  - 강화 팀컬러(동/은/금/백금빛 물결): 설명의 "N강 이상" + 단계별 필요 인원
const { getOrFetch } = require('./cache');

const DATACENTER_BASE_URL = 'https://fconline.nexon.com/datacenter';
const TEAM_COLOR_CACHE_TTL = 12 * 60 * 60 * 1000;
const SLOT_COUNT = 11;
const MAX_GRADE = 13;
const FETCH_CONCURRENCY = 4;
// 데이터센터가 강화 팀컬러로 내려주는 id (초심자 가호 10005 는 Live 클래스 0강 전용이라 제외)
const ENHANCE_TEAM_COLOR_IDS = [10004, 10001, 10002, 10003];
// 모든 선수 목록에 들어 있어 인원만으로는 판정할 수 없는 팀컬러
const UNJUDGEABLE_TEAM_COLOR_IDS = new Set([90000000]);
// "1~2명만 더 넣으면" 힌트를 줄 최대 부족 인원
const NEAR_MISS_LIMIT = 2;
// 효과 비교 시 "전체 능력치 +1" 을 개별 능력치 몇 개 분량으로 볼지
const OVERALL_STAT_WEIGHT = 100;

const HTML_ENTITY_MAP = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
const decodeHtmlEntities = (text) => String(text).replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (entity) => HTML_ENTITY_MAP[entity]);
const stripHtmlTags = (html) => decodeHtmlEntities(String(html).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

async function requestDatacenter(path, formFields) {
    const response = await fetch(`${DATACENTER_BASE_URL}/${path}`, {
        method: formFields ? 'POST' : 'GET',
        headers: {
            'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'x-requested-with': 'XMLHttpRequest',
            referer: `${DATACENTER_BASE_URL}/teamcolor`,
            'user-agent': 'Mozilla/5.0 (FCOALWAYS squad chemistry)',
        },
        body: formFields ? new URLSearchParams(formFields).toString() : undefined,
        redirect: 'manual',
    });
    if (!response.ok) throw Object.assign(new Error('데이터센터 응답 오류'), { status: 502 });
    return response.text();
}

async function runWithConcurrency(itemList, concurrencyLimit, worker) {
    const resultList = new Array(itemList.length);
    let nextIndex = 0;
    const runNext = async () => {
        while (nextIndex < itemList.length) {
            const currentIndex = nextIndex++;
            resultList[currentIndex] = await worker(itemList[currentIndex]);
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrencyLimit, itemList.length) }, runNext));
    return resultList;
}

/** 선수 한 명이 속한 팀컬러 id 목록 { affiliation:[{id,name}], relation:[{id,name}] } */
function getPlayerTeamColors(spid) {
    return getOrFetch(`tc:player:${spid}`, TEAM_COLOR_CACHE_TTL, async () => {
        const abilityHtml = await requestDatacenter('PlayerAbility', {
            spid,
            n1Strong: 1,
            n1Grow: 0,
            n4TeamColorId: 0,
            n4TeamColorLv: 0,
            n4TeamColorId_Enhance: 0,
            n4TeamColorLv_Enhance: 0,
            n4TeamColorId_Feature: 0,
            n1Change: 0,
            strPlayerImg: '',
        });
        const pickSection = (startMarker, endMarker) => {
            const startIndex = abilityHtml.indexOf(startMarker);
            if (startIndex < 0) return '';
            const endIndex = endMarker ? abilityHtml.indexOf(endMarker, startIndex) : -1;
            return abilityHtml.slice(startIndex, endIndex > 0 ? endIndex : startIndex + 20000);
        };
        const parseItems = (sectionHtml, classPrefix) => {
            const itemById = new Map();
            const itemPattern = new RegExp(`class="selector_item ${classPrefix}(\\d+)" data-no="(\\d+)"[^>]*>([^<]*)<`, 'g');
            for (const itemMatch of sectionHtml.matchAll(itemPattern)) {
                const teamColorId = Number(itemMatch[2]);
                if (!teamColorId || UNJUDGEABLE_TEAM_COLOR_IDS.has(teamColorId)) continue;
                itemById.set(teamColorId, { id: teamColorId, name: decodeHtmlEntities(itemMatch[3].trim()) });
            }
            return [...itemById.values()];
        };
        if (!abilityHtml.includes('teamcolor_selector_wrap')) throw Object.assign(new Error('선수 팀컬러 정보를 찾을 수 없어요.'), { status: 404 });
        return {
            affiliation: parseItems(pickSection('tdefault_wrap', 'tspecial_wrap'), 'tdefault'),
            relation: parseItems(pickSection('tspecial_wrap', 'ovr_set'), 'tspecial'),
        };
    });
}

/** 팀컬러 발동 조건 { id, name, description, iconUrl, minGrade?, levels:[{level, required, effects:[{stat, value}]}] } */
function getTeamColorDetail(teamColorId) {
    return getOrFetch(`tc:detail:${teamColorId}`, TEAM_COLOR_CACHE_TTL, async () => {
        const detailHtml = await requestDatacenter(`TeamColorDetail?teamcolorid=${teamColorId}`);
        if (!detailHtml.includes('적용조건')) throw Object.assign(new Error('팀컬러 정보를 찾을 수 없어요.'), { status: 404 });
        const headerHtml = detailHtml.match(/<div class="tit"><strong>([\s\S]*?)<\/strong><span>([\s\S]*?)<\/span>/);
        const conditionHtml = detailHtml.slice(0, detailHtml.indexOf('content_bottom') > 0 ? detailHtml.indexOf('content_bottom') : undefined);
        const levelBlocks = conditionHtml.split(/<div class="level lv[a-z]*\d+">/).slice(1);
        const levels = levelBlocks
            .map((levelHtml) => {
                const levelNumber = Number(levelHtml.match(/<div class="tit">\s*(\d+)\s*단계/)?.[1] || 0);
                const requiredCount = Number(levelHtml.match(/<div class="desc">\s*(\d+)\s*명/)?.[1] || 0);
                const effects = [...levelHtml.matchAll(/<li>([^<]*?)\s*\+(\d+)\s*<\/li>/g)].map((effectMatch) => ({
                    stat: decodeHtmlEntities(effectMatch[1].trim()),
                    value: Number(effectMatch[2]),
                }));
                return { level: levelNumber, required: requiredCount, effects };
            })
            .filter((level) => level.level && level.required)
            .sort((first, second) => first.required - second.required);
        const description = stripHtmlTags(headerHtml?.[2] || '');
        return {
            id: Number(teamColorId),
            name: stripHtmlTags(headerHtml?.[1] || '').replace(/\s*:\s*$/, ''),
            description,
            iconUrl: conditionHtml.match(/<div class="thumb">\s*<img src="([^"]+)"/)?.[1] || '',
            minGrade: Number(description.match(/(\d+)강 이상/)?.[1] || 0),
            levels,
        };
    });
}

/** 효과 크기 비교용 점수 (전체 능력치 우선) */
const scoreEffects = (effects) =>
    effects.reduce((score, effect) => score + (effect.stat === '전체 능력치' ? effect.value * OVERALL_STAT_WEIGHT : effect.value), 0);
const getOverallBonus = (effects) => effects.find((effect) => effect.stat === '전체 능력치')?.value || 0;

/**
 * 스쿼드 케미 계산
 * @param slotList [{ spid, grade } | null] × 11 (선발 11명 기준)
 */
async function calculateSquadChemistry(slotList) {
    const filledSlots = (Array.isArray(slotList) ? slotList : [])
        .slice(0, SLOT_COUNT)
        .map((slot, slotIndex) => (slot && Number(slot.spid) ? { slotIndex, spid: Number(slot.spid), grade: Math.min(MAX_GRADE, Math.max(1, Number(slot.grade) || 1)) } : null))
        .filter(Boolean);
    if (!filledSlots.length) return { teamColors: [], nearTeamColors: [], playerBonuses: [], failedSpids: [] };

    // 1) 선수별 팀컬러 목록
    const failedSpids = [];
    const teamColorsBySlot = await runWithConcurrency(filledSlots, FETCH_CONCURRENCY, async (slot) => {
        try {
            return await getPlayerTeamColors(slot.spid);
        } catch {
            failedSpids.push(slot.spid);
            return { affiliation: [], relation: [] };
        }
    });

    // 2) 팀컬러별 해당 선수 모으기 (같은 선수를 두 번 넣어도 1명으로 — 게임에서도 같은 선수는 중복 배치 불가)
    const candidateById = new Map();
    const addMember = (teamColor, category, slot) => {
        if (!candidateById.has(teamColor.id)) candidateById.set(teamColor.id, { id: teamColor.id, name: teamColor.name, category, memberSlotIndexes: [], memberPlayerIds: new Set() });
        const candidate = candidateById.get(teamColor.id);
        const playerId = slot.spid % 1000000;
        if (candidate.memberPlayerIds.has(playerId)) return;
        candidate.memberPlayerIds.add(playerId);
        candidate.memberSlotIndexes.push(slot.slotIndex);
    };
    filledSlots.forEach((slot, filledIndex) => {
        teamColorsBySlot[filledIndex].affiliation.forEach((teamColor) => addMember(teamColor, 'affiliation', slot));
        teamColorsBySlot[filledIndex].relation.forEach((teamColor) => addMember(teamColor, 'relation', slot));
    });

    // 강화 팀컬러: N강 이상 선수 수
    const enhanceDetails = await Promise.all(ENHANCE_TEAM_COLOR_IDS.map((teamColorId) => getTeamColorDetail(teamColorId).catch(() => null)));
    enhanceDetails.filter(Boolean).forEach((enhanceDetail) => {
        filledSlots
            .filter((slot) => enhanceDetail.minGrade && slot.grade >= enhanceDetail.minGrade)
            .forEach((slot) => addMember({ id: enhanceDetail.id, name: enhanceDetail.name }, 'enhance', slot));
    });

    // 3) 발동 가능성이 있는 팀컬러만 상세 조회 (2명 이상)
    const promisingCandidates = [...candidateById.values()].filter((candidate) => candidate.memberSlotIndexes.length >= 2);
    const detailList = await runWithConcurrency(promisingCandidates, FETCH_CONCURRENCY, (candidate) => getTeamColorDetail(candidate.id).catch(() => null));

    const teamColors = [];
    const nearTeamColors = [];
    promisingCandidates.forEach((candidate, candidateIndex) => {
        const teamColorDetail = detailList[candidateIndex];
        if (!teamColorDetail?.levels.length) return;
        const memberCount = candidate.memberSlotIndexes.length;
        const reachedLevel = [...teamColorDetail.levels].reverse().find((level) => memberCount >= level.required) || null;
        const nextLevel = teamColorDetail.levels.find((level) => memberCount < level.required) || null;
        const summary = {
            id: candidate.id,
            name: teamColorDetail.name || candidate.name,
            category: candidate.category,
            description: teamColorDetail.description,
            iconUrl: teamColorDetail.iconUrl,
            minGrade: teamColorDetail.minGrade || 0,
            memberCount,
            memberSlotIndexes: candidate.memberSlotIndexes.sort((first, second) => first - second),
            level: reachedLevel?.level || 0,
            maxLevel: teamColorDetail.levels.at(-1).level,
            effects: reachedLevel?.effects || [],
            nextLevel: nextLevel ? { level: nextLevel.level, required: nextLevel.required, missing: nextLevel.required - memberCount, effects: nextLevel.effects } : null,
        };
        if (reachedLevel) teamColors.push(summary);
        else if (nextLevel && nextLevel.required - memberCount <= NEAR_MISS_LIMIT) nearTeamColors.push(summary);
    });
    const sortByStrength = (first, second) => scoreEffects(second.effects) - scoreEffects(first.effects) || second.memberCount - first.memberCount;
    teamColors.sort(sortByStrength);
    nearTeamColors.sort((first, second) => first.nextLevel.missing - second.nextLevel.missing || scoreEffects(second.nextLevel.effects) - scoreEffects(first.nextLevel.effects));

    // 4) 선수별 적용 팀컬러: 종류(강화·소속·관계)마다 가장 효과가 큰 1개 — 데이터센터 능력치 화면과 같은 방식
    const playerBonuses = filledSlots.map((slot) => {
        const appliedByCategory = {};
        for (const teamColor of teamColors) {
            if (!teamColor.memberSlotIndexes.includes(slot.slotIndex)) continue;
            const currentBest = appliedByCategory[teamColor.category];
            if (!currentBest || scoreEffects(teamColor.effects) > scoreEffects(currentBest.effects)) appliedByCategory[teamColor.category] = teamColor;
        }
        const appliedTeamColors = Object.values(appliedByCategory);
        const statBonusMap = new Map();
        appliedTeamColors.forEach((teamColor) => teamColor.effects.forEach((effect) => statBonusMap.set(effect.stat, (statBonusMap.get(effect.stat) || 0) + effect.value)));
        return {
            slotIndex: slot.slotIndex,
            spid: slot.spid,
            overallBonus: appliedTeamColors.reduce((sum, teamColor) => sum + getOverallBonus(teamColor.effects), 0),
            appliedTeamColorIds: appliedTeamColors.map((teamColor) => teamColor.id),
            statBonuses: [...statBonusMap.entries()].map(([stat, value]) => ({ stat, value })),
        };
    });

    return { teamColors, nearTeamColors, playerBonuses, failedSpids };
}

module.exports = { calculateSquadChemistry, getPlayerTeamColors, getTeamColorDetail };
