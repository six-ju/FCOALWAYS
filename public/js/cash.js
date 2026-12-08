import {
    renderLayout,
    findElement,
    findElements,
    requestApi,
    escapeHtml,
    formatBP,
    formatNumber,
    localStore,
    showToast,
    openPlayerPicker,
    createPlayerImageTag,
    GRADE_LIST,
    createGradeBadge,
} from './common.js';

await renderLayout();
const Chart = window.Chart;
if (Chart) {
    Chart.defaults.color = '#8d9bab';
    Chart.defaults.borderColor = '#1f2a36';
}

const SIMULATION_RUNS = 10000;
const MAX_OPEN_LOG = 60;
const MAX_ITEMS = 300;
const WON_PER_THOUSAND = 1000;
const DRAFT_STORAGE_KEY = 'cashDraft';
const PRODUCT_STORAGE_KEY = 'cashProducts';

// ---------- 상태 ----------
// 구성품: { label, value(BP), weight(확률 %), spid?, grade? }
const packState = localStore.get(DRAFT_STORAGE_KEY, null) || { name: '', price: 0, items: [] };
const openingState = { openedCount: 0, totalValue: 0, bestItem: null, logEntries: [] };
let monteChart = null;

const packNameInput = findElement('#pack-name');
const packPriceInput = findElement('#pack-price');
const itemBody = findElement('#item-body');

const parseNumberInput = (text) => Number(String(text).replace(/[^\d.]/g, '')) || 0;
const formatInputNumber = (inputElement) => {
    const digits = inputElement.value.replace(/[^\d]/g, '');
    inputElement.value = digits ? Number(digits).toLocaleString('ko-KR') : '';
};
const saveDraft = () => localStore.set(DRAFT_STORAGE_KEY, packState);

// ---------- 확률 계산 ----------
const getTotalWeight = () => packState.items.reduce((sum, item) => sum + Math.max(0, item.weight), 0);

function calculatePackStatistics() {
    const totalWeight = getTotalWeight();
    if (!packState.items.length || totalWeight <= 0) return null;
    const expectedValue = packState.items.reduce((sum, item) => sum + item.value * (Math.max(0, item.weight) / totalWeight), 0);
    const sortedValues = packState.items.filter((item) => item.weight > 0).map((item) => item.value);
    const efficiencyPerThousand = packState.price > 0 ? (expectedValue / packState.price) * WON_PER_THOUSAND : 0;
    // 기댓값 이상이 나올 확률 — 대부분 팩은 소수 대박이 기댓값을 끌어올려서 이 확률이 낮다
    const aboveExpectedChance = packState.items.filter((item) => item.value >= expectedValue).reduce((sum, item) => sum + Math.max(0, item.weight), 0) / totalWeight;
    const sortedByValue = [...packState.items].filter((item) => item.weight > 0).sort((firstItem, secondItem) => firstItem.value - secondItem.value);
    let cumulativeWeight = 0;
    const medianItem = sortedByValue.find((item) => (cumulativeWeight += item.weight) >= totalWeight / 2);
    return {
        totalWeight,
        expectedValue,
        minValue: Math.min(...sortedValues),
        maxValue: Math.max(...sortedValues),
        medianValue: medianItem?.value || 0,
        efficiencyPerThousand,
        aboveExpectedChance,
    };
}

/** 누적 확률표로 1개 뽑기 */
function createItemDrawer() {
    const drawableItems = packState.items.filter((item) => item.weight > 0);
    const cumulativeWeights = [];
    let runningWeight = 0;
    for (const item of drawableItems) cumulativeWeights.push((runningWeight += item.weight));
    return () => {
        const randomPoint = Math.random() * runningWeight;
        let lowIndex = 0;
        let highIndex = cumulativeWeights.length - 1;
        while (lowIndex < highIndex) {
            const middleIndex = (lowIndex + highIndex) >> 1;
            if (cumulativeWeights[middleIndex] < randomPoint) lowIndex = middleIndex + 1;
            else highIndex = middleIndex;
        }
        return drawableItems[lowIndex];
    };
}

// ---------- 렌더링 ----------
function renderItemTable() {
    const totalWeight = getTotalWeight();
    findElement('#item-summary').textContent = `${packState.items.length}개 · 확률 합 ${+totalWeight.toFixed(3)}%`;
    if (!packState.items.length) {
        itemBody.innerHTML = '<tr><td colspan="4" class="dim" style="text-align:center;padding:24px">구성품을 추가해 주세요</td></tr>';
        return;
    }
    itemBody.innerHTML = packState.items
        .map(
            (item, itemIndex) => `<tr>
                <td><div class="pl">${item.spid ? createPlayerImageTag({ spid: item.spid }, { className: 'pl-img sm' }) : '<span class="item-icon">💰</span>'}
                    <span class="pl-name">${item.grade ? createGradeBadge(item.grade) + ' ' : ''}${escapeHtml(item.label)}</span></div></td>
                <td class="r"><input class="cell-input" data-item-index="${itemIndex}" data-field="value" inputmode="numeric" value="${item.value.toLocaleString('ko-KR')}"></td>
                <td class="r"><input class="cell-input sm" data-item-index="${itemIndex}" data-field="weight" type="number" step="0.001" min="0" value="${+item.weight.toFixed(4)}"></td>
                <td class="r"><button class="link-btn dim" data-remove-item="${itemIndex}" aria-label="삭제">✕</button></td>
            </tr>`,
        )
        .join('');
}

function renderAnalysis() {
    const resultElement = findElement('#cash-result');
    const packStatistics = calculatePackStatistics();
    if (!packStatistics) {
        resultElement.innerHTML = '<div class="card-title">③ 효율 분석</div><div class="empty dim" style="padding:30px">가격과 구성품을 넣으면 바로 계산돼요.</div>';
        return;
    }
    const bestSavedProduct = getSavedProducts()[0];
    const comparedToBest = bestSavedProduct && packStatistics.efficiencyPerThousand ? (packStatistics.efficiencyPerThousand / bestSavedProduct.efficiencyPerThousand) * 100 : 0;
    resultElement.innerHTML = `
        <div class="card-title">③ 효율 분석 ${Math.abs(packStatistics.totalWeight - 100) > 0.01 ? '<small class="lose">확률 합이 100%가 아니에요 (비율로 계산)</small>' : ''}</div>
        <div class="eff-hero">
            <div><small>1,000원당 BP</small><b class="num">${packState.price ? formatBP(packStatistics.efficiencyPerThousand) : '가격 입력'}</b></div>
            <div><small>1개 기댓값</small><b class="num">${formatBP(packStatistics.expectedValue)}</b></div>
        </div>
        <div class="grid g-2" style="gap:8px;margin-top:10px">
            <div class="tile"><div class="k">최저 / 최고</div><div class="v num" style="font-size:19px">${formatBP(packStatistics.minValue)} ~ ${formatBP(packStatistics.maxValue)}</div></div>
            <div class="tile"><div class="k">중앙값 (반은 이것보다 적게 나옴)</div><div class="v num" style="font-size:19px">${formatBP(packStatistics.medianValue)}</div></div>
            <div class="tile"><div class="k">기댓값 이상 나올 확률</div><div class="v num" style="font-size:19px">${(packStatistics.aboveExpectedChance * 100).toFixed(1)}<small>%</small></div></div>
            <div class="tile"><div class="k">저장한 1위 상품 대비</div><div class="v num" style="font-size:19px">${comparedToBest ? comparedToBest.toFixed(0) + '<small>%</small>' : '-'}</div></div>
        </div>
        <p class="dim tiny" style="margin:10px 0 0">${
            packStatistics.aboveExpectedChance < 0.3
                ? '⚠️ 기댓값은 소수의 대박이 끌어올린 값이에요. 대부분은 <b>중앙값</b> 근처가 나온다고 보는 게 현실적이에요.'
                : '기댓값과 중앙값 차이가 크지 않은 비교적 안정적인 상품이에요.'
        }</p>`;
}

function renderAll() {
    renderItemTable();
    renderAnalysis();
    saveDraft();
}

// ---------- 입력 이벤트 ----------
packNameInput.value = packState.name;
packPriceInput.value = packState.price ? packState.price.toLocaleString('ko-KR') : '';
packNameInput.addEventListener('input', () => {
    packState.name = packNameInput.value;
    saveDraft();
});
packPriceInput.addEventListener('input', () => {
    formatInputNumber(packPriceInput);
    packState.price = parseNumberInput(packPriceInput.value);
    renderAnalysis();
    saveDraft();
});

itemBody.addEventListener('change', (event) => {
    const cellInput = event.target.closest('[data-item-index]');
    if (!cellInput) return;
    const item = packState.items[Number(cellInput.dataset.itemIndex)];
    item[cellInput.dataset.field] = Math.max(0, parseNumberInput(cellInput.value));
    renderAll();
});
itemBody.addEventListener('click', (event) => {
    const removeButton = event.target.closest('[data-remove-item]');
    if (!removeButton) return;
    packState.items.splice(Number(removeButton.dataset.removeItem), 1);
    renderAll();
});

findElement('#add-mode-tabs').addEventListener('click', (event) => {
    const modeButton = event.target.closest('[data-add-mode]');
    if (!modeButton) return;
    findElements('#add-mode-tabs button').forEach((button) => button.classList.toggle('on', button === modeButton));
    findElements('[data-add-panel]').forEach((panel) => panel.classList.toggle('hide', panel.dataset.addPanel !== modeButton.dataset.addMode));
});

function addItems(newItems) {
    const availableSlots = MAX_ITEMS - packState.items.length;
    if (availableSlots <= 0) return showToast(`구성품은 최대 ${MAX_ITEMS}개까지예요`);
    packState.items.push(...newItems.slice(0, availableSlots));
    renderAll();
}

// 시즌 전체 불러오기
const loadGradeSelect = findElement('#load-grade');
loadGradeSelect.innerHTML = GRADE_LIST.map((grade) => `<option value="${grade}" ${grade === 5 ? 'selected' : ''}>${grade}강</option>`).join('');
requestApi('/api/datacenter/options')
    .then(({ seasons }) => {
        findElement('#load-season').innerHTML = seasons.map((season) => `<option value="${season.id}">${escapeHtml(season.code.toUpperCase())} · ${escapeHtml(season.name)}</option>`).join('');
    })
    .catch(() => {
        findElement('#load-season').innerHTML = '<option value="">시즌 목록 로딩 실패</option>';
    });

findElement('#load-players').onclick = async (event) => {
    const loadButton = event.currentTarget;
    const seasonId = findElement('#load-season').value;
    const grade = Number(loadGradeSelect.value);
    if (!seasonId) return;
    loadButton.disabled = true;
    loadButton.textContent = '불러오는 중…';
    try {
        const queryParams = new URLSearchParams({ seasons: seasonId, grade, ovrMin: findElement('#load-ovr').value || '' });
        const playerList = await requestApi(`/api/datacenter/players?${queryParams}`);
        const pricedPlayers = playerList.filter((player) => player.bpByGrade[grade - 1] > 0);
        if (!pricedPlayers.length) {
            showToast('시세가 있는 선수가 없어요');
            return;
        }
        const equalWeight = 100 / pricedPlayers.length;
        addItems(pricedPlayers.map((player) => ({ label: player.name, value: player.bpByGrade[grade - 1], weight: equalWeight, spid: player.spid, grade })));
        showToast(`${pricedPlayers.length}명 추가했어요${playerList.length > pricedPlayers.length ? ` (시세 없는 ${playerList.length - pricedPlayers.length}명 제외)` : ''}`);
    } catch (error) {
        showToast(error.message);
    } finally {
        loadButton.disabled = false;
        loadButton.textContent = '이 시즌 선수 전부 추가 (확률 균등)';
    }
};

findElement('#add-player').onclick = async () => {
    const pickedPlayer = await openPlayerPicker({ title: '구성품 선수 추가', withGrade: true, grade: 5 });
    if (!pickedPlayer) return;
    try {
        const playerList = await requestApi(`/api/datacenter/players?name=${encodeURIComponent(pickedPlayer.name)}`);
        const gradePrice = playerList.find((player) => player.spid === pickedPlayer.spid)?.bpByGrade[pickedPlayer.grade - 1] || 0;
        if (!gradePrice) showToast('시세를 찾지 못했어요. BP 가치를 직접 입력해 주세요.');
        addItems([{ label: pickedPlayer.name, value: gradePrice, weight: 1, spid: pickedPlayer.spid, grade: pickedPlayer.grade }]);
    } catch (error) {
        showToast(error.message);
    }
};

const manualForm = findElement('#manual-form');
manualForm.value.addEventListener('input', () => formatInputNumber(manualForm.value));
manualForm.addEventListener('submit', (event) => {
    event.preventDefault();
    addItems([{ label: manualForm.label.value.trim().slice(0, 40), value: parseNumberInput(manualForm.value.value), weight: Number(manualForm.weight.value) || 0 }]);
    manualForm.reset();
});

findElement('#normalize-weights').onclick = () => {
    const totalWeight = getTotalWeight();
    if (!totalWeight) return;
    packState.items.forEach((item) => (item.weight = (item.weight / totalWeight) * 100));
    renderAll();
};
findElement('#equalize-weights').onclick = () => {
    if (!packState.items.length) return;
    packState.items.forEach((item) => (item.weight = 100 / packState.items.length));
    renderAll();
};
findElement('#clear-items').onclick = () => {
    packState.items = [];
    renderAll();
};

// ---------- 직접 까보기 ----------
function renderOpening() {
    const { openedCount, totalValue, bestItem, logEntries } = openingState;
    const spentMoney = openedCount * packState.price;
    findElement('#open-stats').innerHTML = openedCount
        ? `<div class="grid g-4" style="gap:6px;margin-top:12px">
            <div class="tile"><div class="k">개봉</div><div class="v num">${formatNumber(openedCount)}</div></div>
            <div class="tile"><div class="k">쓴 돈</div><div class="v num" style="font-size:20px">${formatNumber(spentMoney)}<small>원</small></div></div>
            <div class="tile"><div class="k">얻은 BP</div><div class="v num" style="font-size:20px;color:var(--gold)">${formatBP(totalValue)}</div></div>
            <div class="tile"><div class="k">1,000원당</div><div class="v num" style="font-size:20px">${spentMoney ? formatBP((totalValue / spentMoney) * WON_PER_THOUSAND) : '-'}</div></div>
        </div>
        ${bestItem ? `<div class="best-pull">🏆 최고 획득: ${bestItem.grade ? createGradeBadge(bestItem.grade) : ''} <b>${escapeHtml(bestItem.label)}</b> <span class="num">${formatBP(bestItem.value)}</span></div>` : ''}`
        : '';
    findElement('#open-log').innerHTML = logEntries
        .map(
            (logEntry) => `<span class="pull ${logEntry.isJackpot ? 'jackpot' : ''}" title="${escapeHtml(logEntry.item.label)} ${formatBP(logEntry.item.value)}">
                ${logEntry.item.spid ? createPlayerImageTag({ spid: logEntry.item.spid }, { className: 'pl-img sm' }) : '<span class="item-icon">💰</span>'}
                <span class="pull-name">${escapeHtml(logEntry.item.label)}</span><span class="num">${formatBP(logEntry.item.value)}</span></span>`,
        )
        .join('');
}

findElements('[data-open-count]').forEach((openButton) =>
    openButton.addEventListener('click', () => {
        const packStatistics = calculatePackStatistics();
        if (!packStatistics) return showToast('구성품을 먼저 추가해 주세요');
        const drawItem = createItemDrawer();
        const openCount = Number(openButton.dataset.openCount);
        for (let openIndex = 0; openIndex < openCount; openIndex++) {
            const pulledItem = drawItem();
            openingState.openedCount++;
            openingState.totalValue += pulledItem.value;
            if (!openingState.bestItem || pulledItem.value > openingState.bestItem.value) openingState.bestItem = pulledItem;
            openingState.logEntries.unshift({ item: pulledItem, isJackpot: pulledItem.value >= packStatistics.expectedValue * 3 });
        }
        openingState.logEntries.length = Math.min(openingState.logEntries.length, MAX_OPEN_LOG);
        renderOpening();
    }),
);
findElement('#reset-opening').onclick = () => {
    Object.assign(openingState, { openedCount: 0, totalValue: 0, bestItem: null, logEntries: [] });
    renderOpening();
};

// ---------- 1만 회 몬테카를로 ----------
findElement('#run-monte').onclick = () => {
    const packStatistics = calculatePackStatistics();
    if (!packStatistics) return showToast('구성품을 먼저 추가해 주세요');
    const purchaseCount = Math.max(1, Math.min(1000, Number(findElement('#monte-count').value) || 1));
    const drawItem = createItemDrawer();
    const totalValues = new Float64Array(SIMULATION_RUNS);
    for (let runIndex = 0; runIndex < SIMULATION_RUNS; runIndex++) {
        let runTotalValue = 0;
        for (let purchaseIndex = 0; purchaseIndex < purchaseCount; purchaseIndex++) runTotalValue += drawItem().value;
        totalValues[runIndex] = runTotalValue;
    }
    totalValues.sort();
    const getValueAtPercentile = (percentile) => totalValues[Math.min(SIMULATION_RUNS - 1, Math.floor(percentile * SIMULATION_RUNS))];
    const expectedTotalValue = packStatistics.expectedValue * purchaseCount;
    const belowExpectedRuns = totalValues.filter((totalValue) => totalValue < expectedTotalValue).length;
    const spentMoney = purchaseCount * packState.price;
    const toEfficiencyText = (totalValue) => (spentMoney ? ` <small class="dim">(1,000원당 ${formatBP((totalValue / spentMoney) * WON_PER_THOUSAND)})</small>` : '');

    findElement('#monte-result').innerHTML = `
        <div class="grid g-2" style="gap:8px;margin-top:12px">
            <div class="tile"><div class="k">운 나쁘면 (하위 10%)</div><div class="v num lose" style="font-size:20px">${formatBP(getValueAtPercentile(0.1))}${toEfficiencyText(getValueAtPercentile(0.1))}</div></div>
            <div class="tile"><div class="k">보통 (중앙값)</div><div class="v num" style="font-size:20px">${formatBP(getValueAtPercentile(0.5))}${toEfficiencyText(getValueAtPercentile(0.5))}</div></div>
            <div class="tile"><div class="k">운 좋으면 (상위 10%)</div><div class="v num win" style="font-size:20px">${formatBP(getValueAtPercentile(0.9))}${toEfficiencyText(getValueAtPercentile(0.9))}</div></div>
            <div class="tile"><div class="k">기댓값보다 적게 받을 확률</div><div class="v num" style="font-size:20px">${((belowExpectedRuns / SIMULATION_RUNS) * 100).toFixed(1)}<small>%</small></div></div>
        </div>
        <div style="height:190px;margin-top:12px"><canvas id="monte-chart"></canvas></div>
        <p class="dim tiny" style="margin:8px 0 0">${purchaseCount}개 구매 × ${SIMULATION_RUNS.toLocaleString()}회 · 총 ${formatNumber(spentMoney)}원 기준 · 기댓값 ${formatBP(expectedTotalValue)}</p>`;
    renderMonteChart(totalValues, expectedTotalValue);
};

function renderMonteChart(sortedTotalValues, expectedTotalValue) {
    if (!Chart) return;
    const bucketCount = 20;
    const lowestValue = sortedTotalValues[0];
    const displayHighestValue = sortedTotalValues[Math.floor(SIMULATION_RUNS * 0.98)] || sortedTotalValues.at(-1);
    const bucketWidth = Math.max(1, (displayHighestValue - lowestValue) / bucketCount);
    const bucketRunCounts = new Array(bucketCount).fill(0);
    for (const totalValue of sortedTotalValues) bucketRunCounts[Math.min(bucketCount - 1, Math.floor((totalValue - lowestValue) / bucketWidth))]++;
    const expectedBucketIndex = Math.min(bucketCount - 1, Math.floor((expectedTotalValue - lowestValue) / bucketWidth));
    monteChart?.destroy();
    monteChart = new Chart(findElement('#monte-chart'), {
        type: 'bar',
        data: {
            labels: bucketRunCounts.map((_, bucketIndex) => formatBP(lowestValue + bucketIndex * bucketWidth) + (bucketIndex === bucketCount - 1 ? '+' : '')),
            datasets: [
                {
                    data: bucketRunCounts.map((runCount) => (runCount / SIMULATION_RUNS) * 100),
                    backgroundColor: bucketRunCounts.map((_, bucketIndex) => (bucketIndex === expectedBucketIndex ? '#f2c14e' : 'rgba(25,230,140,.7)')),
                    borderRadius: 3,
                },
            ],
        },
        options: {
            maintainAspectRatio: false,
            plugins: { legend: { display: false }, tooltip: { callbacks: { label: (tooltipItem) => `${tooltipItem.parsed.y.toFixed(1)}%` } } },
            scales: { y: { ticks: { callback: (tickValue) => tickValue + '%' } }, x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 } } },
        },
    });
}

// ---------- 저장 상품 랭킹 ----------
const getSavedProducts = () =>
    localStore.get(PRODUCT_STORAGE_KEY, []).sort((firstProduct, secondProduct) => secondProduct.efficiencyPerThousand - firstProduct.efficiencyPerThousand);

function renderProductRanking() {
    const savedProducts = getSavedProducts();
    const rankingElement = findElement('#product-ranking');
    if (!savedProducts.length) {
        rankingElement.innerHTML = '<div class="empty dim" style="padding:24px">상품을 계산한 뒤 "현재 상품 저장"을 누르면 효율 순위로 정렬돼요.</div>';
        return;
    }
    const bestEfficiency = savedProducts[0].efficiencyPerThousand;
    rankingElement.innerHTML = `<div class="table-scroll"><table class="table">
        <thead><tr><th>#</th><th>상품</th><th class="r">가격</th><th class="r">기댓값</th><th class="r">1,000원당 BP</th><th class="r">1위 대비</th><th></th></tr></thead>
        <tbody>${savedProducts
            .map(
                (product, productIndex) => `<tr>
                    <td class="num">${productIndex === 0 ? '👑' : productIndex + 1}</td>
                    <td><b>${escapeHtml(product.name)}</b><br><small class="dim">${product.itemCount}개 구성 · ${new Date(product.savedAt).toLocaleDateString('ko-KR')}</small></td>
                    <td class="r num">${formatNumber(product.price)}원</td>
                    <td class="r num">${formatBP(product.expectedValue)}</td>
                    <td class="r num" style="color:var(--gold);font-size:17px">${formatBP(product.efficiencyPerThousand)}</td>
                    <td class="r num">${((product.efficiencyPerThousand / bestEfficiency) * 100).toFixed(0)}%</td>
                    <td class="r"><button class="link-btn" data-load-product="${product.savedAt}">불러오기</button> <button class="link-btn dim" data-delete-product="${product.savedAt}">삭제</button></td>
                </tr>`,
            )
            .join('')}</tbody></table></div>`;
}

findElement('#save-product').onclick = () => {
    const packStatistics = calculatePackStatistics();
    if (!packStatistics || !packState.price) return showToast('가격과 구성품을 먼저 입력해 주세요');
    const savedProducts = localStore.get(PRODUCT_STORAGE_KEY, []);
    savedProducts.push({
        name: packState.name.trim() || `상품 ${savedProducts.length + 1}`,
        price: packState.price,
        expectedValue: packStatistics.expectedValue,
        efficiencyPerThousand: packStatistics.efficiencyPerThousand,
        itemCount: packState.items.length,
        items: packState.items,
        savedAt: Date.now(),
    });
    localStore.set(PRODUCT_STORAGE_KEY, savedProducts.slice(-30));
    renderProductRanking();
    renderAnalysis();
    showToast('효율 순위에 저장했어요');
};

findElement('#product-ranking').addEventListener('click', (event) => {
    const loadButton = event.target.closest('[data-load-product]');
    const deleteButton = event.target.closest('[data-delete-product]');
    const savedProducts = localStore.get(PRODUCT_STORAGE_KEY, []);
    if (loadButton) {
        const savedProduct = savedProducts.find((product) => String(product.savedAt) === loadButton.dataset.loadProduct);
        if (!savedProduct) return;
        Object.assign(packState, { name: savedProduct.name, price: savedProduct.price, items: savedProduct.items || [] });
        packNameInput.value = packState.name;
        packPriceInput.value = packState.price.toLocaleString('ko-KR');
        renderAll();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    if (deleteButton) {
        localStore.set(
            PRODUCT_STORAGE_KEY,
            savedProducts.filter((product) => String(product.savedAt) !== deleteButton.dataset.deleteProduct),
        );
        renderProductRanking();
        renderAnalysis();
    }
});

renderAll();
renderOpening();
renderProductRanking();
