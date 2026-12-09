/**
 * 현질 효율 — 넥슨 공식 확률표 × 데이터센터 실시간 시세
 *  - 판매 상품 효율 순위 (서버 계산)
 *  - 상품 상세: 구성품 기댓값, 팩별 칸 확률, 개봉 시뮬레이션, 1만 회 몬테카를로
 *  - 내 상품 계산 / 넥슨 확률표 붙여넣기 가져오기
 */
import { renderLayout, findElement, findElements, requestApi, escapeHtml, formatBP, formatNumber, localStore, showToast, createGradeBadge } from './common.js';

await renderLayout();
const Chart = window.Chart;
if (Chart) {
    Chart.defaults.color = '#8d9bab';
    Chart.defaults.borderColor = '#1f2a36';
}

const CASH_PER_FC = 10;
const HIGH_GRADE_THRESHOLD = 11;
const MONTE_CARLO_RUNS = 10000;
const MAX_OPEN_LOG = 80;
const BREAKDOWN_PREVIEW_COUNT = 15;
const MAX_PACK_DEPTH = 8;
const IMPORTED_PACKS_KEY = 'importedPacks';
const CUSTOM_PRODUCT_KEY = 'customProduct';
const JACKPOT_MULTIPLIER = 3;

let productRanking = null;
let selectedProductId = new URLSearchParams(location.search).get('product') || '';

// ---------- 공통 포맷 ----------
const formatPercent = (chance, digits = 2) => {
    const percentValue = chance * 100;
    if (percentValue > 0 && percentValue < 0.01) return '<0.01%';
    return percentValue.toFixed(digits).replace(/\.?0+$/, '') + '%';
};
const formatPrice = (product) =>
    product.currency === '캐시'
        ? `${formatNumber(product.price)}캐시 <small class="dim">(${formatNumber(product.priceInFc)} FC)</small>`
        : `${formatNumber(product.price)} FC <small class="dim">(${formatNumber(product.priceInWon)}원)</small>`;

// ---------- 탭 ----------
findElement('#cash-tabs').addEventListener('click', (event) => {
    const tabButton = event.target.closest('[data-cash-tab]');
    if (!tabButton) return;
    findElements('#cash-tabs button').forEach((button) => button.classList.toggle('on', button === tabButton));
    findElements('.cash-view').forEach((view) => view.classList.toggle('hide', view.dataset.cashView !== tabButton.dataset.cashTab));
});

// =========================================================
// 시뮬레이터 (팩 트리에서 무작위로 뽑기)
// =========================================================
function createPackSampler(packTree) {
    const cumulativeByPack = new Map();
    const getCumulative = (pack) => {
        if (!cumulativeByPack.has(pack.name)) {
            let runningPercent = 0;
            cumulativeByPack.set(
                pack.name,
                Float64Array.from(pack.entries, (entry) => (runningPercent += entry.percent)),
            );
        }
        return cumulativeByPack.get(pack.name);
    };
    const findEntryIndex = (cumulativeList, targetPercent) => {
        let lowIndex = 0;
        let highIndex = cumulativeList.length - 1;
        if (highIndex < 0 || targetPercent >= cumulativeList[highIndex]) return -1;
        while (lowIndex < highIndex) {
            const middleIndex = (lowIndex + highIndex) >> 1;
            if (cumulativeList[middleIndex] > targetPercent) highIndex = middleIndex;
            else lowIndex = middleIndex + 1;
        }
        return lowIndex;
    };

    /** outcome = { value, highGradeCount, pulls? } 에 결과를 더한다 */
    function applyEntry(entry, outcome, depth) {
        for (let repeatIndex = 0; repeatIndex < entry.amount; repeatIndex++) {
            if (entry.kind === 'pack') {
                openPack(entry.label, outcome, depth + 1);
                continue;
            }
            outcome.value += entry.value;
            if (entry.kind === 'player' && entry.grade >= HIGH_GRADE_THRESHOLD) outcome.highGradeCount += 1;
            outcome.pulls?.push(entry);
        }
    }

    function openPack(packName, outcome, depth = 0) {
        const pack = packTree[packName];
        if (!pack || depth > MAX_PACK_DEPTH) return outcome;
        if (pack.mode === 'bundle') {
            for (const entry of pack.entries) if (Math.random() * 100 < entry.percent) applyEntry(entry, outcome, depth);
        } else {
            const cumulativeList = getCumulative(pack);
            const entryIndex = findEntryIndex(cumulativeList, Math.random() * 100);
            if (entryIndex >= 0) applyEntry(pack.entries[entryIndex], outcome, depth);
        }
        return outcome;
    }

    /** 상품 1개 개봉 (구성품 전체) */
    function openProduct(productContents, collectPulls = false) {
        const outcome = { value: 0, highGradeCount: 0, pulls: collectPulls ? [] : null };
        for (const content of productContents) for (let countIndex = 0; countIndex < content.count; countIndex++) openPack(content.name, outcome);
        return outcome;
    }
    return { openProduct, openPack };
}

// =========================================================
// 상품 상세 화면 (판매 상품 / 내 상품 공용)
// =========================================================
function renderProductDetail(container, detail) {
    const { product, packTree } = detail;
    const packSampler = createPackSampler(packTree);
    const contributionTotal = product.expectedValue || 1;
    let openedProductCount = 0;
    let openedTotalValue = 0;
    let openedHighGradeCount = 0;
    let bestPull = null;
    let openLogItems = [];
    let monteChart = null;

    container.innerHTML = `
        <div class="card cash-detail-head">
            <div class="row" style="gap:10px;align-items:flex-start">
                <div style="flex:1;min-width:0">
                    <h2 class="cash-product-name">${escapeHtml(product.name)}</h2>
                    <div class="dim tiny">${formatPrice(product)}${product.period ? ' · 판매 ' + escapeHtml(product.period) : ''}${product.extras ? ' · 추가 지급: ' + escapeHtml(product.extras) + ' (가치 미반영)' : ''}</div>
                </div>
                <button class="btn sm ghost" data-share-product title="링크 복사" aria-label="링크 복사">🔗</button>
            </div>
            <div class="eff-hero" style="margin-top:12px">
                <div><small>1 FC당 BP</small><b class="num">${formatNumber(Math.round(product.bpPerFc))}</b></div>
                <div><small>상품 1개 기댓값</small><b class="num">${formatBP(product.expectedValue)}</b></div>
            </div>
            <div class="grid g-3 cash-tiles">
                <div class="tile"><div class="k">${HIGH_GRADE_THRESHOLD}강+ 1장 이상</div><div class="v num">${formatPercent(product.highGradeChance)}</div></div>
                <div class="tile"><div class="k">1억 BP당 비용</div><div class="v num">${formatNumber(Math.round(product.wonPerHundredMillionBp))}<small>원</small></div></div>
                <div class="tile"><div class="k">구성품</div><div class="v num">${product.contents.reduce((sum, content) => sum + content.count, 0)}<small>개</small></div></div>
            </div>
            ${
                product.unknownItemNames.length
                    ? `<div class="notice warn">⚠️ 가치를 매길 수 없는 칸이 있어 0 BP로 계산했어요: ${product.unknownItemNames.map(escapeHtml).join(', ')}</div>`
                    : ''
            }
        </div>

        <div class="card">
            <div class="card-title">구성품별 기댓값 <small>눌러서 칸별 확률 보기</small></div>
            <div class="content-list">
                ${product.contents
                    .map(
                        (content) => `<button type="button" class="content-row" data-open-pack="${escapeHtml(content.name)}">
                            <span class="content-name">${escapeHtml(content.name)}${content.count > 1 ? ` <b class="dim">×${content.count}</b>` : ''}${content.found ? '' : ' <span class="chip warn">확률표 없음</span>'}</span>
                            <span class="num">${formatBP(content.expectedValue * content.count)}</span>
                            <span class="share-bar"><i style="width:${((content.expectedValue * content.count) / contributionTotal) * 100}%"></i></span>
                            <small class="dim num">${formatPercent((content.expectedValue * content.count) / contributionTotal, 1)}</small>
                        </button>`,
                    )
                    .join('')}
            </div>
            <div class="pack-breakdown" data-breakdown></div>
        </div>

        <div class="card">
            <div class="card-title">직접 까보기</div>
            <div class="row wrapable" style="gap:8px">
                <button class="btn gold" data-open-count="1" style="flex:1">1개 개봉</button>
                <button class="btn" data-open-count="10" style="flex:1">10개</button>
                <button class="btn" data-open-count="100" style="flex:1">100개</button>
                <button class="btn ghost" data-reset-opening>초기화</button>
            </div>
            <div data-open-stats></div>
            <div class="open-log" data-open-log></div>
        </div>

        <div class="card">
            <div class="card-title">1만 회 시뮬레이션 <small>이 상품을 N개 샀을 때</small></div>
            <div class="row wrapable" style="gap:8px;align-items:flex-end">
                <label class="field" style="flex:1">구매 개수
                    <select class="select" data-monte-count>
                        <option value="1">1개</option><option value="5">5개</option><option value="10" selected>10개</option><option value="30">30개</option>
                    </select></label>
                <button class="btn primary" data-run-monte>10,000회 돌리기</button>
            </div>
            <div data-monte-result></div>
        </div>`;

    // ---------- 팩 칸별 확률 ----------
    const breakdownElement = findElement('[data-breakdown]', container);
    const breadcrumbStack = [];
    function renderPackBreakdown(packName, { isNested = false, showAll = false } = {}) {
        const pack = packTree[packName];
        if (!pack) {
            breakdownElement.innerHTML = `<div class="empty dim">이 팩의 확률표가 없어요.</div>`;
            return;
        }
        if (!isNested) breadcrumbStack.length = 0;
        if (breadcrumbStack.at(-1) !== packName) breadcrumbStack.push(packName);
        const entryContributions = pack.entries
            .map((entry) => ({ entry, contribution: (entry.percent / 100) * entry.amount * entry.value }))
            .sort((first, second) => second.contribution - first.contribution);
        const visibleEntries = showAll ? entryContributions : entryContributions.slice(0, BREAKDOWN_PREVIEW_COUNT);
        const packExpected = pack.expectedValue || 1;
        const describeRule = (rule) =>
            rule ? `${rule.minGrade}${rule.maxGrade !== rule.minGrade ? '~' + rule.maxGrade : ''}강${rule.minOvr ? `, OVR ${rule.minOvr}+` : ''}` : '조건 없음';
        const ladderText = pack.rankLadders
            .map(
                (ladder) =>
                    `<div class="ladder-note">🏷️ 시즌 <b>${escapeHtml(ladder.seasons)}</b> · ${describeRule(ladder.rule)} · 시세 순위 ${formatNumber(ladder.coveredCount)}/${formatNumber(ladder.slotCount)}칸 확인${
                        ladder.missingSeasons.length ? ` · <span class="lose">찾지 못한 시즌: ${escapeHtml(ladder.missingSeasons.join(', '))}</span>` : ''
                    }</div>`,
            )
            .join('');

        breakdownElement.innerHTML = `
            <div class="breakdown-head">
                <div class="crumbs">${breadcrumbStack
                    .map((crumbName, crumbIndex) => `<button type="button" class="link-btn" data-crumb="${crumbIndex}">${escapeHtml(crumbName.length > 28 ? crumbName.slice(0, 27) + '…' : crumbName)}</button>`)
                    .join('<span class="dim">›</span>')}</div>
                <span class="chip ${pack.mode === 'bundle' ? 'on' : ''}">${pack.mode === 'bundle' ? '모두 지급' : '하나 뽑기'}</span>
            </div>
            <div class="dim tiny">기댓값 <b class="num" style="color:var(--gold)">${formatBP(pack.expectedValue)}</b> · ${formatNumber(pack.entries.length)}칸 · ${HIGH_GRADE_THRESHOLD}강+ 확률 ${formatPercent(1 - pack.noHighGradeChance)}${pack.period ? ' · ' + escapeHtml(pack.period) : ''}${
                pack.sn ? ` · <a href="https://iteminfo.nexon.com/probability/fco?sn=${pack.sn}" target="_blank" rel="noopener">넥슨 확률표 ↗</a>` : ''
            }</div>
            ${ladderText}
            <div class="table-wrap"><table class="table entry-table">
                <thead><tr><th>칸</th><th class="r">확률</th><th class="r">가치</th><th class="r">비중</th></tr></thead>
                <tbody>${visibleEntries
                    .map(({ entry, contribution }) => {
                        let labelHtml = escapeHtml(entry.label);
                        if (entry.kind === 'player')
                            labelHtml = `<a class="entry-player" href="/player?spid=${entry.spid}&grade=${entry.grade}">${entry.seasonImageUrl ? `<img src="${entry.seasonImageUrl}" alt="">` : ''}${createGradeBadge(entry.grade)} ${escapeHtml(entry.label.replace(/ \d+강$/, ''))}</a><small class="dim"> TOP ${entry.rank} · OVR ${entry.ovr}</small>`;
                        if (entry.kind === 'pack') labelHtml = `<button type="button" class="link-btn" data-nested-pack="${escapeHtml(entry.label)}">📦 ${escapeHtml(entry.label)}</button>`;
                        if (entry.kind === 'bp') labelHtml = `💰 ${escapeHtml(entry.label)}`;
                        if (entry.kind === 'unknown') labelHtml = `❔ ${escapeHtml(entry.label)} <small class="dim">(가치 미반영)</small>`;
                        return `<tr>
                            <td>${labelHtml}${entry.amount > 1 && entry.kind !== 'bp' ? ` <b class="dim">×${entry.amount}</b>` : ''}</td>
                            <td class="r num">${formatPercent(entry.percent / 100, 4)}</td>
                            <td class="r num">${formatBP(entry.value * entry.amount)}</td>
                            <td class="r nowrap"><span class="share-bar sm"><i style="width:${Math.min(100, (contribution / packExpected) * 100)}%"></i></span> <small class="num">${formatPercent(contribution / packExpected, 1)}</small></td>
                        </tr>`;
                    })
                    .join('')}</tbody>
            </table></div>
            ${
                entryContributions.length > BREAKDOWN_PREVIEW_COUNT && !showAll
                    ? `<button class="btn sm ghost" data-show-all-entries style="width:100%;margin-top:8px">기댓값 비중 순 전체 ${formatNumber(entryContributions.length)}칸 보기</button>`
                    : ''
            }`;
        breakdownElement.dataset.packName = packName;
    }

    container.addEventListener('click', (event) => {
        const packButton = event.target.closest('[data-open-pack]');
        if (packButton) {
            findElements('.content-row', container).forEach((row) => row.classList.toggle('on', row === packButton));
            renderPackBreakdown(packButton.dataset.openPack);
            return;
        }
        const nestedButton = event.target.closest('[data-nested-pack]');
        if (nestedButton) {
            renderPackBreakdown(nestedButton.dataset.nestedPack, { isNested: true });
            return;
        }
        const crumbButton = event.target.closest('[data-crumb]');
        if (crumbButton) {
            const crumbIndex = Number(crumbButton.dataset.crumb);
            const crumbPackName = breadcrumbStack[crumbIndex];
            breadcrumbStack.length = crumbIndex;
            renderPackBreakdown(crumbPackName, { isNested: true });
            return;
        }
        if (event.target.closest('[data-show-all-entries]')) {
            renderPackBreakdown(breakdownElement.dataset.packName, { isNested: true, showAll: true });
            return;
        }
        const openButton = event.target.closest('[data-open-count]');
        if (openButton) {
            openProducts(Number(openButton.dataset.openCount));
            return;
        }
        if (event.target.closest('[data-reset-opening]')) {
            openedProductCount = 0;
            openedTotalValue = 0;
            openedHighGradeCount = 0;
            bestPull = null;
            openLogItems = [];
            renderOpeningStats();
            return;
        }
        if (event.target.closest('[data-run-monte]')) {
            runMonteCarlo();
            return;
        }
        if (event.target.closest('[data-share-product]')) {
            navigator.clipboard?.writeText(location.href).then(() => showToast('링크를 복사했어요.'));
        }
    });

    // ---------- 직접 까보기 ----------
    const describePull = (pull) => {
        if (pull.kind === 'player') return `${createGradeBadge(pull.grade)}<span class="pull-name">${escapeHtml(pull.label.replace(/ \d+강$/, ''))}</span>`;
        if (pull.kind === 'bp') return `<span class="pull-name">💰 BP</span>`;
        return `<span class="pull-name">${escapeHtml(pull.label)}</span>`;
    };
    function openProducts(openCount) {
        const newLogItems = [];
        for (let openIndex = 0; openIndex < openCount; openIndex++) {
            const outcome = packSampler.openProduct(product.contents, true);
            openedProductCount += 1;
            openedTotalValue += outcome.value;
            openedHighGradeCount += outcome.highGradeCount;
            for (const pull of outcome.pulls) {
                if (!bestPull || pull.value > bestPull.value) bestPull = pull;
                // 로그에는 선수와 큰 BP 만 (자잘한 BP 카드는 생략)
                if (pull.kind === 'player' || pull.value >= product.expectedValue * 0.5) {
                    const isJackpot = pull.value >= product.expectedValue * JACKPOT_MULTIPLIER;
                    newLogItems.push(`<span class="pull ${isJackpot ? 'jackpot' : ''}">${describePull(pull)}<span class="num">${formatBP(pull.value)}</span></span>`);
                }
            }
        }
        openLogItems = [...newLogItems.reverse(), ...openLogItems].slice(0, MAX_OPEN_LOG);
        renderOpeningStats();
    }
    function renderOpeningStats() {
        const statsElement = findElement('[data-open-stats]', container);
        findElement('[data-open-log]', container).innerHTML = openLogItems.join('');
        if (!openedProductCount) {
            statsElement.innerHTML = '';
            return;
        }
        const spentFc = openedProductCount * product.priceInFc;
        const actualEfficiency = spentFc ? openedTotalValue / spentFc : 0;
        const efficiencyRatio = product.bpPerFc ? actualEfficiency / product.bpPerFc : 0;
        statsElement.innerHTML = `
            <div class="grid g-4 open-stat-grid">
                <div class="tile"><div class="k">개봉</div><div class="v num">${formatNumber(openedProductCount)}<small>개</small></div></div>
                <div class="tile"><div class="k">쓴 돈</div><div class="v num" style="font-size:18px">${formatNumber(spentFc * CASH_PER_FC)}<small>원</small></div></div>
                <div class="tile"><div class="k">얻은 BP</div><div class="v num" style="font-size:18px">${formatBP(openedTotalValue)}</div></div>
                <div class="tile"><div class="k">기댓값 대비</div><div class="v num ${efficiencyRatio >= 1 ? 'win' : 'lose'}">${Math.round(efficiencyRatio * 100)}<small>%</small></div></div>
            </div>
            <div class="best-pull">🏆 최고 결과 ${bestPull ? describePull(bestPull) + ` <span class="num">${formatBP(bestPull.value)}</span>` : '-'} · ${HIGH_GRADE_THRESHOLD}강+ ${openedHighGradeCount}장</div>`;
    }

    // ---------- 몬테카를로 ----------
    async function runMonteCarlo() {
        const purchaseCount = Number(findElement('[data-monte-count]', container).value) || 1;
        const resultElement = findElement('[data-monte-result]', container);
        resultElement.innerHTML = '<div class="skeleton" style="height:180px;margin-top:12px"></div>';
        await new Promise((resolve) => setTimeout(resolve, 20));

        const totalValueList = new Float64Array(MONTE_CARLO_RUNS);
        let runsWithHighGrade = 0;
        for (let runIndex = 0; runIndex < MONTE_CARLO_RUNS; runIndex++) {
            let runValue = 0;
            let runHighGradeCount = 0;
            for (let purchaseIndex = 0; purchaseIndex < purchaseCount; purchaseIndex++) {
                const outcome = packSampler.openProduct(product.contents);
                runValue += outcome.value;
                runHighGradeCount += outcome.highGradeCount;
            }
            totalValueList[runIndex] = runValue;
            if (runHighGradeCount > 0) runsWithHighGrade += 1;
            // 오래 걸리면 화면이 멈추지 않게 잠깐 양보
            if (runIndex % 2000 === 1999) await new Promise((resolve) => setTimeout(resolve, 0));
        }
        const sortedValues = [...totalValueList].sort((first, second) => first - second);
        const pickPercentile = (percentile) => sortedValues[Math.min(sortedValues.length - 1, Math.floor(sortedValues.length * percentile))];
        const expectedTotal = product.expectedValue * purchaseCount;
        const sumOfAll = sortedValues.reduce((sum, value) => sum + value, 0);
        const topOnePercentSum = sortedValues.slice(Math.floor(sortedValues.length * 0.99)).reduce((sum, value) => sum + value, 0);
        const belowExpectedChance = sortedValues.filter((value) => value < expectedTotal).length / sortedValues.length;
        const topShare = sumOfAll ? topOnePercentSum / sumOfAll : 0;

        resultElement.innerHTML = `
            <div class="grid g-3 cash-tiles">
                <div class="tile"><div class="k">하위 10%</div><div class="v num" style="font-size:18px">${formatBP(pickPercentile(0.1))}</div></div>
                <div class="tile"><div class="k">중간값 (보통 이 정도)</div><div class="v num" style="font-size:18px;color:var(--primary)">${formatBP(pickPercentile(0.5))}</div></div>
                <div class="tile"><div class="k">상위 10%</div><div class="v num" style="font-size:18px">${formatBP(pickPercentile(0.9))}</div></div>
            </div>
            <ul class="insight-list">
                <li>${formatNumber(product.priceInWon * purchaseCount)}원을 쓰면 <b>기댓값(${formatBP(expectedTotal)})보다 적게 받을 확률이 ${formatPercent(belowExpectedChance, 1)}</b>예요.</li>
                <li>${HIGH_GRADE_THRESHOLD}강 이상을 한 장이라도 볼 확률은 <b>${formatPercent(runsWithHighGrade / MONTE_CARLO_RUNS, 1)}</b>.</li>
                <li>전체 결과 BP의 <b>${formatPercent(topShare, 1)}</b>가 운 좋은 상위 1% 결과에서 나와요. ${
                    topShare > 0.2 ? '대박 몇 번이 기댓값을 끌어올린 상품이라, 보통은 기댓값보다 덜 받아요.' : '결과가 비교적 고르게 나오는 상품이에요.'
                }</li>
            </ul>
            <div class="chart-box" style="height:200px"><canvas data-monte-chart></canvas></div>
            <div class="dim tiny">빨강: 기댓값보다 적음 · 노랑: 기댓값 구간 · 초록: 기댓값보다 많음 (가로축은 로그 구간)</div>`;
        renderHistogram(findElement('[data-monte-chart]', resultElement), sortedValues, expectedTotal);
    }

    function renderHistogram(canvasElement, sortedValues, expectedTotal) {
        if (!Chart) return;
        const positiveValues = sortedValues.filter((value) => value > 0);
        if (!positiveValues.length) return;
        // 결과 폭이 넓어서 로그 구간으로 나눈다
        const BIN_COUNT = 24;
        const minimumLog = Math.log10(positiveValues[0]);
        const maximumLog = Math.log10(positiveValues.at(-1)) + 1e-9;
        const binWidth = (maximumLog - minimumLog) / BIN_COUNT || 1;
        const binCounts = new Array(BIN_COUNT).fill(0);
        for (const value of positiveValues) binCounts[Math.min(BIN_COUNT - 1, Math.floor((Math.log10(value) - minimumLog) / binWidth))] += 1;
        const binStartValues = binCounts.map((_, binIndex) => Math.pow(10, minimumLog + binIndex * binWidth));
        const expectedBinIndex = Math.floor((Math.log10(expectedTotal) - minimumLog) / binWidth);
        monteChart?.destroy();
        monteChart = new Chart(canvasElement, {
            type: 'bar',
            data: {
                labels: binStartValues.map((value) => formatBP(value)),
                datasets: [
                    {
                        data: binCounts,
                        backgroundColor: binCounts.map((_, binIndex) => (binIndex === expectedBinIndex ? '#f2c14e' : binIndex < expectedBinIndex ? 'rgba(255,90,110,.55)' : 'rgba(25,230,140,.6)')),
                        borderRadius: 3,
                    },
                ],
            },
            options: {
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: { callbacks: { title: (items) => `${items[0].label} ~`, label: (item) => `${formatNumber(item.raw)}회 (${((item.raw / MONTE_CARLO_RUNS) * 100).toFixed(1)}%)` } },
                },
                scales: { x: { ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 } }, y: { ticks: { precision: 0 } } },
            },
        });
    }
}

// =========================================================
// 판매 상품 효율 순위
// =========================================================
async function loadProductRanking() {
    try {
        productRanking = await requestApi('/api/cash/products');
    } catch (error) {
        findElement('#product-ranking').innerHTML = `<div class="empty dim">${escapeHtml(error.message)}</div>`;
        return;
    }
    const updatedAt = new Date(productRanking.updatedAt);
    findElement('#cash-meta').innerHTML = `
        <span class="chip">확률: <a href="https://iteminfo.nexon.com/probability/fco" target="_blank" rel="noopener">넥슨 확률형 아이템 공개 ↗</a></span>
        <span class="chip">시세: 데이터센터 · ${updatedAt.getHours()}:${String(updatedAt.getMinutes()).padStart(2, '0')} 계산</span>
        <span class="chip">1 FC = ${productRanking.cashPerFc}캐시(원)</span>`;
    renderProductRanking();
    const initialProduct = productRanking.products.find((product) => product.id === selectedProductId);
    if (initialProduct) openProductDetail(initialProduct.id, { scroll: false });
}

function renderProductRanking() {
    const sortKey = findElement('#rank-sort').value;
    const sortedProducts = [...productRanking.products].sort((first, second) =>
        sortKey === 'priceInFc' ? first.priceInFc - second.priceInFc : second[sortKey] - first[sortKey],
    );
    const bestEfficiency = Math.max(...productRanking.products.map((product) => product.bpPerFc), 1);
    const averageEfficiency = productRanking.products.reduce((sum, product) => sum + product.bpPerFc, 0) / productRanking.products.length;
    findElement('#product-ranking').innerHTML =
        `<div class="dim tiny" style="margin-bottom:8px">판매 중 ${productRanking.products.length}개 · 평균 ${formatNumber(Math.round(averageEfficiency))} BP/FC</div>` +
        sortedProducts
            .map(
                (product, rankIndex) => `<button type="button" class="rank-row ${product.id === selectedProductId ? 'on' : ''}" data-product-id="${escapeHtml(product.id)}">
                    <span class="rank-no num ${rankIndex < 3 ? 'top' : ''}">${rankIndex + 1}</span>
                    <span class="rank-main">
                        <b class="rank-name">${escapeHtml(product.name)}</b>
                        <span class="rank-sub">${formatPrice(product)} · 기댓값 ${formatBP(product.expectedValue)}</span>
                        <span class="eff-bar"><i style="width:${(product.bpPerFc / bestEfficiency) * 100}%"></i></span>
                        <span class="rank-chips">
                            <span class="chip ${product.highGradeChance >= 0.2 ? 'on' : ''}">${HIGH_GRADE_THRESHOLD}강+ ${formatPercent(product.highGradeChance, 1)}</span>
                            <span class="chip">1억 BP당 ${formatNumber(Math.round(product.wonPerHundredMillionBp))}원</span>
                            ${product.unknownItemNames.length ? '<span class="chip warn">이벤트 아이템 미반영</span>' : ''}
                        </span>
                    </span>
                    <span class="rank-eff"><b class="num">${formatNumber(Math.round(product.bpPerFc))}</b><small>BP / 1FC</small></span>
                </button>`,
            )
            .join('');
}

async function openProductDetail(productId, { scroll = true } = {}) {
    selectedProductId = productId;
    findElements('.rank-row').forEach((row) => row.classList.toggle('on', row.dataset.productId === productId));
    history.replaceState(null, '', `/cash?product=${encodeURIComponent(productId)}`);
    const detailContainer = findElement('#product-detail');
    detailContainer.innerHTML = '<div class="card"><div class="skeleton" style="height:320px"></div></div>';
    if (scroll && window.matchMedia('(max-width: 900px)').matches) detailContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
        const productDetail = await requestApi(`/api/cash/products/${encodeURIComponent(productId)}`);
        if (selectedProductId === productId) renderProductDetail(detailContainer, productDetail);
    } catch (error) {
        detailContainer.innerHTML = `<div class="card empty dim">${escapeHtml(error.message)}</div>`;
    }
}

findElement('#product-ranking').addEventListener('click', (event) => {
    const productRow = event.target.closest('[data-product-id]');
    if (productRow) openProductDetail(productRow.dataset.productId);
});
findElement('#rank-sort').addEventListener('change', () => productRanking && renderProductRanking());

// =========================================================
// 확률표 가져오기 (넥슨 페이지에서 복사한 표 붙여넣기)
// =========================================================
const RANK_ROW_PATTERN = /(개봉일.*?기준가\s*TOP\s*(\d+))/;
const getImportedPacks = () => localStore.get(IMPORTED_PACKS_KEY, []);

/** 넥슨 확률표 텍스트 → { rows, rankGroups, titleGuess } */
function parseProbabilityText(rawText) {
    const parsedRows = [];
    const rankRowsByGroup = new Map();
    let currentGroup = '';
    let titleGuess = '';
    for (const rawLine of rawText.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        if (!/%\s*$/.test(line)) {
            // 표가 아닌 줄: 첫 줄을 제목 후보로 (안내문 / 머리글 제외)
            if (!titleGuess && !line.startsWith('*') && !/^(아이템|등급)/.test(line)) titleGuess = line;
            continue;
        }
        const tabCells = line.split('\t').map((cell) => cell.trim()).filter(Boolean);
        let groupText = '';
        let itemName = '';
        let amountText = '1';
        let percentText = '';
        if (tabCells.length >= 3) {
            percentText = tabCells.at(-1);
            amountText = tabCells.at(-2);
            itemName = tabCells.at(-3);
            if (tabCells.length >= 4) groupText = tabCells.slice(0, -3).join(' ');
        } else {
            // 탭 없이 복사된 경우: "이름 개수 확률%"
            const spacedMatch = line.match(/^(.*?)\s+(\d[\d,]*)\s+([\d.]+)\s*%$/);
            if (!spacedMatch) continue;
            [, itemName, amountText, percentText] = spacedMatch;
            const rankInNameMatch = itemName.match(RANK_ROW_PATTERN);
            if (rankInNameMatch && rankInNameMatch.index > 0) {
                groupText = itemName.slice(0, rankInNameMatch.index).trim();
                itemName = rankInNameMatch[1];
            }
        }
        if (groupText) currentGroup = groupText;
        const percentValue = Number(String(percentText).replace(/[^\d.]/g, ''));
        const amountValue = Number(String(amountText).replace(/[^\d]/g, '')) || 1;
        const rankMatch = itemName.match(RANK_ROW_PATTERN);
        if (rankMatch) {
            if (!rankRowsByGroup.has(currentGroup)) rankRowsByGroup.set(currentGroup, []);
            rankRowsByGroup.get(currentGroup).push([Number(rankMatch[2]), percentValue]);
        } else {
            // BP 칸 "300,000,000" 은 숫자만 남긴다
            const normalizedName = /^[\d,]+$/.test(itemName) ? itemName.replace(/,/g, '') : itemName;
            parsedRows.push([normalizedName, amountValue, percentValue]);
        }
    }
    const rankGroups = [...rankRowsByGroup.entries()].map(([seasonText, rankRows]) => {
        const runList = [];
        for (const [, percentValue] of rankRows.sort((first, second) => first[0] - second[0])) {
            const lastRun = runList.at(-1);
            if (lastRun && lastRun[0] === percentValue) lastRun[1] += 1;
            else runList.push([percentValue, 1]);
        }
        return { seasons: seasonText, runs: runList, slotCount: rankRows.length };
    });
    return { rows: parsedRows, rankGroups, titleGuess };
}

let pendingImport = null;
function updateImportPreview() {
    const rawText = findElement('#import-text').value;
    const nameInput = findElement('#import-name');
    const previewElement = findElement('#import-preview');
    const saveButton = findElement('#import-save');
    if (!rawText.trim()) {
        previewElement.innerHTML = '';
        saveButton.disabled = true;
        pendingImport = null;
        return;
    }
    const parsedTable = parseProbabilityText(rawText);
    if (!nameInput.value.trim() && parsedTable.titleGuess) nameInput.value = parsedTable.titleGuess.slice(0, 120);
    const packName = nameInput.value.trim();
    const rankSlotCount = parsedTable.rankGroups.reduce((sum, group) => sum + group.slotCount, 0);
    const totalPercent =
        parsedTable.rows.reduce((sum, row) => sum + row[2], 0) +
        parsedTable.rankGroups.reduce((sum, group) => sum + group.runs.reduce((groupSum, [percentValue, repeatCount]) => groupSum + percentValue * repeatCount, 0), 0);
    const hasRankRule = /\(\d+(?:~\d+)?강/.test(packName);
    const warningList = [];
    if (!parsedTable.rows.length && !rankSlotCount) warningList.push('확률(%)로 끝나는 줄을 찾지 못했어요.');
    if (rankSlotCount && !hasRankRule) warningList.push('"기준가 TOP" 팩은 이름에 (8~9강, 115+) 같은 조건이 있어야 해요.');
    if (rankSlotCount && parsedTable.rankGroups.some((group) => !group.seasons)) warningList.push('시즌(등급 열)을 찾지 못했어요. 표의 첫 줄까지 함께 복사해 주세요.');
    if (!packName) warningList.push('팩 이름을 넣어 주세요.');
    previewElement.innerHTML = `
        <div class="tile" style="margin-top:10px">
            <div class="k">읽은 내용</div>
            <div class="tiny">일반 칸 ${parsedTable.rows.length}개 · 선수 순위 칸 ${formatNumber(rankSlotCount)}개 · 확률 합 ${totalPercent.toFixed(2)}% (${totalPercent > 100.5 ? '모두 지급' : '하나 뽑기'})</div>
            ${parsedTable.rankGroups.map((group) => `<div class="tiny dim">시즌: ${escapeHtml(group.seasons || '알 수 없음')}</div>`).join('')}
            ${parsedTable.rows
                .slice(0, 6)
                .map((row) => `<div class="tiny">· ${escapeHtml(row[0])} ×${row[1]} — ${row[2]}%</div>`)
                .join('')}
            ${warningList.map((warning) => `<div class="tiny lose">⚠️ ${escapeHtml(warning)}</div>`).join('')}
        </div>`;
    const canSave = Boolean(packName) && (parsedTable.rows.length > 0 || rankSlotCount > 0) && !(rankSlotCount && (!hasRankRule || parsedTable.rankGroups.some((group) => !group.seasons)));
    saveButton.disabled = !canSave;
    pendingImport = canSave ? { name: packName, rows: parsedTable.rows, rankGroups: parsedTable.rankGroups.map(({ seasons, runs }) => ({ seasons, runs })) } : null;
}

findElement('#import-text').addEventListener('input', updateImportPreview);
findElement('#import-name').addEventListener('input', updateImportPreview);
findElement('#import-save').addEventListener('click', () => {
    if (!pendingImport) return;
    const importedPacks = getImportedPacks().filter((pack) => pack.name !== pendingImport.name);
    importedPacks.unshift({ ...pendingImport, savedAt: Date.now() });
    localStore.set(IMPORTED_PACKS_KEY, importedPacks.slice(0, 30));
    findElement('#import-text').value = '';
    findElement('#import-name').value = '';
    updateImportPreview();
    renderImportedPacks();
    refreshPackNameOptions();
    showToast('팩을 저장했어요. 내 상품 계산에서 쓸 수 있어요.');
});

function renderImportedPacks() {
    const importedPacks = getImportedPacks();
    findElement('#imported-count').textContent = importedPacks.length ? `${importedPacks.length}개` : '';
    findElement('#imported-list').innerHTML = importedPacks.length
        ? importedPacks
              .map(
                  (pack, packIndex) => `<div class="imported-row">
                    <div style="flex:1;min-width:0"><b>${escapeHtml(pack.name)}</b>
                        <div class="dim tiny">일반 ${pack.rows.length}칸 · 선수 순위 ${formatNumber(pack.rankGroups.reduce((sum, group) => sum + group.runs.reduce((groupSum, run) => groupSum + run[1], 0), 0))}칸</div></div>
                    <button class="btn sm ghost" data-use-imported="${packIndex}">구성에 추가</button>
                    <button class="btn sm ghost" data-delete-imported="${packIndex}" aria-label="삭제">✕</button>
                </div>`,
              )
              .join('')
        : '<div class="empty dim">아직 가져온 팩이 없어요.</div>';
}

findElement('#imported-list').addEventListener('click', (event) => {
    const importedPacks = getImportedPacks();
    const deleteButton = event.target.closest('[data-delete-imported]');
    if (deleteButton) {
        importedPacks.splice(Number(deleteButton.dataset.deleteImported), 1);
        localStore.set(IMPORTED_PACKS_KEY, importedPacks);
        renderImportedPacks();
        refreshPackNameOptions();
        return;
    }
    const useButton = event.target.closest('[data-use-imported]');
    if (useButton) {
        addCustomContent(importedPacks[Number(useButton.dataset.useImported)].name, 1);
        findElement('[data-cash-tab="custom"]').click();
    }
});

// =========================================================
// 내 상품 계산
// =========================================================
let seedPackNames = [];
const customDraft = localStore.get(CUSTOM_PRODUCT_KEY, {});
const customContents = Array.isArray(customDraft.contents) ? customDraft.contents : [];

async function refreshPackNameOptions() {
    if (!seedPackNames.length) {
        try {
            seedPackNames = (await requestApi('/api/cash/packs')).map((pack) => pack.name);
        } catch {
            seedPackNames = [];
        }
    }
    const allPackNames = [...getImportedPacks().map((pack) => pack.name), ...seedPackNames];
    findElement('#pack-name-list').innerHTML = [...new Set(allPackNames)].map((packName) => `<option value="${escapeHtml(packName)}">`).join('');
}

function saveCustomDraft() {
    localStore.set(CUSTOM_PRODUCT_KEY, { name: findElement('#custom-name').value, price: findElement('#custom-price').value, contents: customContents });
}

function addCustomContent(packName, count) {
    const trimmedName = String(packName || '').trim();
    if (!trimmedName) return;
    const existingContent = customContents.find((content) => content[0] === trimmedName);
    if (existingContent) existingContent[1] += count;
    else customContents.push([trimmedName, count]);
    renderCustomContents();
    saveCustomDraft();
}

function renderCustomContents() {
    findElement('#custom-contents').innerHTML = customContents.length
        ? customContents
              .map(
                  ([packName, count], contentIndex) => `<div class="imported-row">
                    <span class="ellipsis" style="flex:1;min-width:0">${escapeHtml(packName)}</span>
                    <input class="cell-input sm" type="number" min="1" max="999" value="${count}" data-content-count="${contentIndex}" aria-label="개수">
                    <button class="btn sm ghost" data-remove-content="${contentIndex}" aria-label="빼기">✕</button>
                </div>`,
              )
              .join('')
        : '<div class="empty dim" style="padding:16px">구성품을 추가해 주세요.</div>';
}

findElement('#custom-add').addEventListener('click', () => {
    addCustomContent(findElement('#custom-pack-name').value, Math.max(1, Number(findElement('#custom-pack-count').value) || 1));
    findElement('#custom-pack-name').value = '';
});
findElement('#custom-contents').addEventListener('click', (event) => {
    const removeButton = event.target.closest('[data-remove-content]');
    if (!removeButton) return;
    customContents.splice(Number(removeButton.dataset.removeContent), 1);
    renderCustomContents();
    saveCustomDraft();
});
findElement('#custom-contents').addEventListener('change', (event) => {
    const countInput = event.target.closest('[data-content-count]');
    if (!countInput) return;
    customContents[Number(countInput.dataset.contentCount)][1] = Math.max(1, Number(countInput.value) || 1);
    saveCustomDraft();
});
['#custom-name', '#custom-price'].forEach((selector) => findElement(selector).addEventListener('input', saveCustomDraft));

findElement('#custom-evaluate').addEventListener('click', async () => {
    const priceValue = Number(findElement('#custom-price').value.replace(/[^\d]/g, ''));
    if (!priceValue) return showToast('가격(FC)을 입력해 주세요.');
    if (!customContents.length) return showToast('구성품을 1개 이상 넣어 주세요.');
    const detailContainer = findElement('#custom-detail');
    detailContainer.innerHTML = '<div class="card"><div class="skeleton" style="height:320px"></div><p class="dim tiny" style="margin:8px 0 0">처음 보는 시즌이 있으면 시세를 모으느라 시간이 조금 걸려요.</p></div>';
    try {
        const evaluation = await requestApi('/api/cash/evaluate', {
            method: 'POST',
            body: { name: findElement('#custom-name').value || '내 상품', price: priceValue, contents: customContents, customPacks: getImportedPacks() },
        });
        renderProductDetail(detailContainer, evaluation);
    } catch (error) {
        detailContainer.innerHTML = `<div class="card empty dim">${escapeHtml(error.message)}</div>`;
    }
});

// ---------- 시작 ----------
findElement('#custom-name').value = customDraft.name || '';
findElement('#custom-price').value = customDraft.price || '';
renderCustomContents();
renderImportedPacks();
refreshPackNameOptions();
loadProductRanking();
