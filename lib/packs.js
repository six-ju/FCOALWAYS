/**
 * 현질 효율 계산 엔진
 *
 * 넥슨이 공개한 확률표(iteminfo.nexon.com/probability/fco)를 그대로 쓰고,
 * 각 칸의 가치는 데이터센터 실시간 시세로 매긴다.
 *
 *  - "개봉일 기준가 TOP k" 칸 : 확률표의 시즌 목록 + 팩 이름의 강화 범위 / OVR 하한으로 후보를 모아
 *                               시세 내림차순 k번째 선수의 가격
 *  - 숫자 칸 ("300000000")    : BP 카드
 *  - 다른 팩 이름              : 그 팩의 기댓값 (재귀)
 *  - 그 외 (박씨, 코인 등)      : 가치 0 으로 두고 "미반영" 표시
 *
 * 확률 합이 100% 를 넘으면 "모두 지급" 묶음, 아니면 "하나 뽑기" 상자로 본다.
 */
const seedData = require('./seed/fco-packs.json');
const datacenter = require('./datacenter');

const POOL_CACHE_TTL = 30 * 60 * 1000;
const RESULT_CACHE_TTL = 10 * 60 * 1000;
const DATACENTER_ROW_LIMIT = 200;
const FETCH_CONCURRENCY = 4;
// 1 FC = 넥슨캐시 10 (= 10원). 캐시로 파는 상품은 FC 로 바꿔서 효율을 비교한다
const CASH_PER_FC = 10;
// "대박" 기준 강화 단계
const HIGH_GRADE_THRESHOLD = 11;
// 1강 대비 강화 단계별 OVR 보너스 (넥슨 공지 5106)
const OVR_BONUS_BY_GRADE = [0, 1, 2, 4, 6, 8, 11, 15, 17, 19, 21, 24, 27];
// 확률표 시즌 표기 → 데이터센터 시즌 코드
const SEASON_CODE_ALIASES = { '26heroes': '26hr', '25heroes': '25hr', '24heroes': '24hr', '23heroes': '23hr', '22heroes': '22hr', tki: 'k' };
// 200명 제한을 넘는 시즌은 포지션 묶음으로 나눠서 가져온다
const POSITION_SPLITS = [
    [24, 25, 26, 20, 21, 22, 27, 23],
    [17, 18, 19, 13, 14, 15, 16, 12],
    [9, 10, 11],
    [1, 4, 5, 6, 3, 7, 2, 8],
    [0],
];

const cacheStore = new Map();
/**
 * 캐시 조회. keepStale 이면 만료된 값을 먼저 돌려주고 뒤에서 새로 계산한다
 * (상품 효율은 처음 계산에 수십 초가 걸려서 방문자가 기다리지 않게)
 */
async function getCached(cacheKey, ttl, loader, { keepStale = false } = {}) {
    const cached = cacheStore.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    if (cached && keepStale && cached.hasSettled) {
        if (!cached.isRefreshing) {
            cached.isRefreshing = true;
            loader()
                .then((freshValue) => cacheStore.set(cacheKey, { value: Promise.resolve(freshValue), expiresAt: Date.now() + ttl, hasSettled: true }))
                .catch((error) => {
                    cached.isRefreshing = false;
                    console.warn('[packs] 백그라운드 갱신 실패', cacheKey, error.message);
                });
        }
        return cached.value;
    }
    const pendingValue = loader();
    const cacheEntry = { value: pendingValue, expiresAt: Date.now() + ttl, hasSettled: false };
    cacheStore.set(cacheKey, cacheEntry);
    try {
        const settledValue = await pendingValue;
        cacheEntry.hasSettled = true;
        return settledValue;
    } catch (error) {
        cacheStore.delete(cacheKey);
        throw error;
    }
}

const normalizeSeasonCode = (seasonCode) => {
    const simpleCode = String(seasonCode).toLowerCase().replace(/[^a-z0-9]/g, '');
    return SEASON_CODE_ALIASES[simpleCode] || simpleCode;
};

/** 동시에 너무 많이 요청하지 않도록 작업을 나눠 실행 */
async function runWithConcurrency(taskList, concurrency) {
    const results = new Array(taskList.length);
    let nextIndex = 0;
    const worker = async () => {
        while (nextIndex < taskList.length) {
            const taskIndex = nextIndex++;
            results[taskIndex] = await taskList[taskIndex]();
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, taskList.length) }, worker));
    return results;
}

/** 시즌 하나의 전체 선수 (1~13강 시세 포함) */
function getSeasonPlayers(seasonId) {
    return getCached(`pool:${seasonId}`, POOL_CACHE_TTL, async () => {
        const firstPage = await datacenter.searchDatacenterPlayers({ seasons: String(seasonId), grade: 1 });
        if (firstPage.length < DATACENTER_ROW_LIMIT) return firstPage;
        // 200명이 꽉 찼으면 포지션별로 다시 받아 합친다
        const playersBySpid = new Map();
        for (const positionIdList of POSITION_SPLITS) {
            let splitPlayers = await datacenter.searchDatacenterPlayers({ seasons: String(seasonId), grade: 1, positions: positionIdList.join(',') });
            if (splitPlayers.length >= DATACENTER_ROW_LIMIT) {
                const perPositionResults = await runWithConcurrency(
                    positionIdList.map((positionId) => () => datacenter.searchDatacenterPlayers({ seasons: String(seasonId), grade: 1, positions: String(positionId) })),
                    2,
                );
                splitPlayers = perPositionResults.flat();
            }
            for (const player of splitPlayers) playersBySpid.set(player.spid, player);
        }
        return [...playersBySpid.values()];
    });
}

/** "26UP 포함 Top Price 540 (8~9강, 109+)" → { minGrade: 8, maxGrade: 9, minOvr: 109 } */
function parseRankPackRule(packName) {
    const ruleMatch = String(packName).match(/\((\d+)(?:~(\d+))?강(?:,\s*(\d+)\+)?\)/);
    if (!ruleMatch) return null;
    const minGrade = Number(ruleMatch[1]);
    return { minGrade, maxGrade: Number(ruleMatch[2] || minGrade), minOvr: Number(ruleMatch[3] || 0) };
}

const expandRuns = (runList) => runList.flatMap(([percent, repeatCount]) => Array.from({ length: repeatCount }, () => percent));

/** 기준가 TOP 칸들의 실제 선수 목록 (시세 내림차순) */
async function buildRankLadder(rankGroup, packName) {
    const rule = parseRankPackRule(packName);
    if (!rule) return { entries: [], missingSeasons: [], rule: null };
    const filterOptions = await datacenter.getDatacenterFilterOptions();
    const seasonByCode = new Map(filterOptions.seasons.map((season) => [normalizeSeasonCode(season.code), season]));
    const seasonCodeList = rankGroup.seasons.split(',').map((code) => code.trim()).filter(Boolean);
    const matchedSeasons = seasonCodeList.map((code) => seasonByCode.get(normalizeSeasonCode(code))).filter(Boolean);
    const missingSeasons = seasonCodeList.filter((code) => !seasonByCode.has(normalizeSeasonCode(code)));

    const seasonPlayerLists = await runWithConcurrency(
        matchedSeasons.map((season) => () => getSeasonPlayers(season.id).then((players) => players.map((player) => ({ ...player, seasonCodeUpper: season.code.toUpperCase() })))),
        FETCH_CONCURRENCY,
    );
    const ladderEntries = [];
    for (const player of seasonPlayerLists.flat()) {
        for (let grade = rule.minGrade; grade <= rule.maxGrade; grade++) {
            const price = player.bpByGrade[grade - 1] || 0;
            const ovrAtGrade = player.ovr + OVR_BONUS_BY_GRADE[grade - 1];
            if (price <= 0 || ovrAtGrade < rule.minOvr) continue;
            ladderEntries.push({ spid: player.spid, name: player.name, season: player.seasonCodeUpper, seasonImageUrl: player.seasonImageUrl, grade, ovr: ovrAtGrade, price });
        }
    }
    ladderEntries.sort((first, second) => second.price - first.price);
    return { entries: ladderEntries, missingSeasons, rule };
}

// ---------- 팩 사전 ----------
const seedPackByName = new Map(seedData.packs.map((pack) => [pack.name, pack]));
const parseBpAmount = (rowName) => (/^\d+$/.test(rowName) ? Number(rowName) : 0);

/**
 * 팩 하나를 평가해 기댓값과 시뮬레이션용 구조를 만든다
 * @param {string} packName
 * @param {Map} packByName 사용할 팩 사전 (시드 + 사용자 가져오기)
 * @param {Map} evaluationMemo 같은 요청 안의 중복 계산 방지
 */
async function evaluatePack(packName, packByName, evaluationMemo, depth = 0) {
    if (evaluationMemo.has(packName)) return evaluationMemo.get(packName);
    const pack = packByName.get(packName);
    if (!pack || depth > 8) return null;
    const pendingEvaluation = (async () => {
        const entryList = [];
        const unknownItems = [];
        for (const [rowName, amount, percent] of pack.rows) {
            const bpAmount = parseBpAmount(rowName);
            if (bpAmount) {
                entryList.push({ kind: 'bp', label: `${(bpAmount * amount).toLocaleString('ko-KR')} BP`, percent, amount, value: bpAmount });
                continue;
            }
            const childEvaluation = await evaluatePack(rowName, packByName, evaluationMemo, depth + 1);
            if (childEvaluation) {
                entryList.push({ kind: 'pack', label: rowName, percent, amount, value: childEvaluation.expectedValue });
                continue;
            }
            unknownItems.push(rowName);
            entryList.push({ kind: 'unknown', label: rowName, percent, amount, value: 0 });
        }

        const rankLadders = [];
        for (const rankGroup of pack.rankGroups || []) {
            const percentList = expandRuns(rankGroup.runs);
            const ladder = await buildRankLadder(rankGroup, pack.name);
            const coveredCount = Math.min(percentList.length, ladder.entries.length);
            const coveredPercent = percentList.slice(0, coveredCount).reduce((sum, percent) => sum + percent, 0);
            const groupPercent = percentList.reduce((sum, percent) => sum + percent, 0);
            // 시세가 없는 순위가 있으면 확인된 순위끼리 확률을 다시 나눈다
            const percentScale = coveredPercent > 0 ? groupPercent / coveredPercent : 0;
            const rankEntries = ladder.entries.slice(0, coveredCount).map((ladderEntry, rankIndex) => ({
                kind: 'player',
                rank: rankIndex + 1,
                label: `${ladderEntry.name} ${ladderEntry.season} ${ladderEntry.grade}강`,
                spid: ladderEntry.spid,
                grade: ladderEntry.grade,
                ovr: ladderEntry.ovr,
                seasonImageUrl: ladderEntry.seasonImageUrl,
                percent: percentList[rankIndex] * percentScale,
                amount: 1,
                value: ladderEntry.price,
            }));
            entryList.push(...rankEntries);
            rankLadders.push({
                seasons: rankGroup.seasons,
                rule: ladder.rule,
                slotCount: percentList.length,
                coveredCount,
                missingSeasons: ladder.missingSeasons,
            });
        }

        const totalPercent = entryList.reduce((sum, entry) => sum + entry.percent, 0);
        const isBundle = totalPercent > 100.5;
        const expectedValue = entryList.reduce((sum, entry) => sum + (entry.percent / 100) * entry.amount * entry.value, 0);

        // 11강 이상 선수가 한 장도 안 나올 확률 (하위 팩까지 정확히 계산)
        const noHighGradeChanceList = [];
        for (const entry of entryList) {
            let entryNoHighChance = 1;
            if (entry.kind === 'player') entryNoHighChance = entry.grade >= HIGH_GRADE_THRESHOLD ? 0 : 1;
            if (entry.kind === 'pack') entryNoHighChance = Math.pow((await evaluationMemo.get(entry.label)).noHighGradeChance, entry.amount);
            noHighGradeChanceList.push([entry.percent / 100, entryNoHighChance]);
        }
        const noHighGradeChance = isBundle
            ? noHighGradeChanceList.reduce((product, [chance, entryNoHighChance]) => product * (1 - chance * (1 - entryNoHighChance)), 1)
            : noHighGradeChanceList.reduce((sum, [chance, entryNoHighChance]) => sum + chance * entryNoHighChance, 0) + Math.max(0, 1 - totalPercent / 100);
        return {
            name: pack.name,
            sn: pack.sn || null,
            period: pack.period || '',
            mode: isBundle ? 'bundle' : 'draw',
            expectedValue,
            noHighGradeChance,
            entries: entryList,
            rankLadders,
            unknownItems,
        };
    })();
    evaluationMemo.set(packName, pendingEvaluation);
    return pendingEvaluation;
}

/** 상품 = 가격 + 구성품(팩 이름 × 개수) */
async function evaluateProduct(product, packByName, evaluationMemo = new Map()) {
    const contentResults = [];
    for (const [packName, count] of product.contents) {
        const packEvaluation = await evaluatePack(packName, packByName, evaluationMemo);
        contentResults.push({
            name: packName,
            count,
            expectedValue: packEvaluation ? packEvaluation.expectedValue : 0,
            noHighGradeChance: packEvaluation ? packEvaluation.noHighGradeChance : 1,
            found: Boolean(packEvaluation),
        });
    }
    const expectedValue = contentResults.reduce((sum, content) => sum + content.expectedValue * content.count, 0);
    const currency = product.currency || 'FC';
    const priceInFc = currency === '캐시' ? product.price / CASH_PER_FC : product.price;
    // 이 상품 구성 안에서만 가치를 못 매긴 아이템 (박씨, 코인 등)
    const productPackTree = await collectPackTree(product.contents.map(([packName]) => packName), evaluationMemo);
    const unknownItemNames = [...new Set(Object.values(productPackTree).flatMap((packEvaluation) => packEvaluation.unknownItems))];
    return {
        id: product.id,
        name: product.name,
        price: product.price,
        currency,
        priceInFc,
        priceInWon: priceInFc * CASH_PER_FC,
        period: product.period || '',
        extras: product.extras || '',
        contents: contentResults,
        expectedValue,
        // fc-info 와 같은 기준: 1 FC 당 BP 기댓값
        bpPerFc: priceInFc > 0 ? expectedValue / priceInFc : 0,
        // 원화 기준: 1억 BP 를 얻는 데 드는 돈
        wonPerHundredMillionBp: expectedValue > 0 ? (priceInFc * CASH_PER_FC) / (expectedValue / 1e8) : 0,
        highGradeChance: Math.max(0, 1 - contentResults.reduce((chanceProduct, content) => chanceProduct * Math.pow(content.noHighGradeChance, content.count), 1)),
        unknownItemNames,
    };
}

/** 평가 결과 트리에서 시뮬레이션에 필요한 팩만 모은다 */
async function collectPackTree(packNameList, evaluationMemo) {
    const packTree = {};
    const queue = [...packNameList];
    while (queue.length) {
        const packName = queue.shift();
        if (packTree[packName] || !evaluationMemo.has(packName)) continue;
        const packEvaluation = await evaluationMemo.get(packName);
        if (!packEvaluation) continue;
        packTree[packName] = packEvaluation;
        for (const entry of packEvaluation.entries) if (entry.kind === 'pack') queue.push(entry.label);
    }
    return packTree;
}

/** 사용자가 가져온 팩을 시드 사전 위에 덮어쓴 사전 */
function buildPackDictionary(customPackList = []) {
    const packByName = new Map(seedPackByName);
    for (const customPack of customPackList.slice(0, 60)) {
        if (!customPack || typeof customPack.name !== 'string' || !Array.isArray(customPack.rows)) continue;
        const safeRows = customPack.rows
            .slice(0, 400)
            .filter((row) => Array.isArray(row) && typeof row[0] === 'string')
            .map(([rowName, amount, percent]) => [rowName.slice(0, 120), Math.max(1, Math.min(9999, Number(amount) || 1)), Math.max(0, Math.min(100, Number(percent) || 0))]);
        const safeRankGroups = (Array.isArray(customPack.rankGroups) ? customPack.rankGroups : []).slice(0, 4).map((rankGroup) => ({
            seasons: String(rankGroup.seasons || '').slice(0, 600),
            runs: (Array.isArray(rankGroup.runs) ? rankGroup.runs : [])
                .slice(0, 2000)
                .map(([percent, repeatCount]) => [Math.max(0, Math.min(100, Number(percent) || 0)), Math.max(1, Math.min(10000, Number(repeatCount) || 1))]),
        }));
        packByName.set(customPack.name.slice(0, 120), { name: customPack.name.slice(0, 120), period: '직접 가져온 확률표', rows: safeRows, rankGroups: safeRankGroups, isCustom: true });
    }
    return packByName;
}

/** 현재 판매 상품 효율 순위 */
function getProductRanking() {
    return getCached('products:ranking', RESULT_CACHE_TTL, async () => {
        const packByName = buildPackDictionary();
        const evaluationMemo = new Map();
        const productResults = [];
        for (const product of seedData.products) productResults.push(await evaluateProduct(product, packByName, evaluationMemo));
        productResults.sort((first, second) => second.bpPerFc - first.bpPerFc);
        return { products: productResults, source: seedData.source, cashPerFc: CASH_PER_FC, highGradeThreshold: HIGH_GRADE_THRESHOLD, updatedAt: new Date().toISOString() };
    }, { keepStale: true });
}

/** 상품 1개 상세 + 시뮬레이션 트리 */
async function getProductDetail(productId) {
    const product = seedData.products.find((candidate) => candidate.id === productId);
    if (!product) throw Object.assign(new Error('상품을 찾을 수 없어요.'), { status: 404, isUserMessage: true });
    return getCached(`products:detail:${productId}`, RESULT_CACHE_TTL, async () => {
        const evaluationMemo = new Map();
        const productResult = await evaluateProduct(product, buildPackDictionary(), evaluationMemo);
        const packTree = await collectPackTree(product.contents.map(([packName]) => packName), evaluationMemo);
        return { product: productResult, packTree };
    }, { keepStale: true });
}

/** 직접 만든 상품 (가격 + 팩 구성, 가져온 확률표 포함) 평가 */
async function evaluateCustomProduct({ name, price, contents, customPacks }) {
    const safeContents = (Array.isArray(contents) ? contents : [])
        .slice(0, 20)
        .filter((content) => Array.isArray(content) && typeof content[0] === 'string')
        .map(([packName, count]) => [packName.slice(0, 120), Math.max(1, Math.min(999, Number(count) || 1))]);
    if (!safeContents.length) throw Object.assign(new Error('구성품을 1개 이상 넣어 주세요.'), { status: 400, isUserMessage: true });
    const evaluationMemo = new Map();
    const productResult = await evaluateProduct(
        { id: 'custom', name: String(name || '직접 만든 상품').slice(0, 60), price: Math.max(0, Number(price) || 0), currency: 'FC', contents: safeContents },
        buildPackDictionary(customPacks),
        evaluationMemo,
    );
    const packTree = await collectPackTree(safeContents.map(([packName]) => packName), evaluationMemo);
    return { product: productResult, packTree };
}

/** 구성품으로 고를 수 있는 팩 목록 */
function listPackNames() {
    return seedData.packs.map((pack) => ({ name: pack.name, sn: pack.sn, period: pack.period, isRankPack: Boolean(pack.rankGroups.length) }));
}

/** 서버 시작 후 미리 계산해 두기 (첫 방문자가 기다리지 않도록) */
function warmUpProductRanking() {
    getProductRanking()
        .then((ranking) => console.log(`[packs] 현질 효율 ${ranking.products.length}개 상품 계산 완료`))
        .catch((error) => console.warn('[packs] 현질 효율 사전 계산 실패:', error.message));
}

module.exports = { warmUpProductRanking, CASH_PER_FC, getProductRanking, getProductDetail, evaluateCustomProduct, listPackNames, parseRankPackRule };
