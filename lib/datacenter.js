// FC온라인 공식 데이터센터(fconline.nexon.com/datacenter)에서 선수 스탯·BP 시세를 가져오는 모듈
// 공식 Open API 에는 선수 능력치/시세가 없어서, 데이터센터가 화면에 쓰는 HTML 응답을 파싱한다.
const { getOrFetch } = require('./cache');

const DATACENTER_BASE_URL = 'https://fconline.nexon.com/datacenter';
const MAX_GRADE = 13;
const LIST_CACHE_TTL = 10 * 60 * 1000;
const DETAIL_CACHE_TTL = 30 * 60 * 1000;
const OPTION_CACHE_TTL = 12 * 60 * 60 * 1000;

// 데이터센터 검색 폼의 기본값 (값이 빠지면 서버가 빈 결과를 돌려준다)
const DEFAULT_LIST_FORM = {
    n8PlayerGrade1Min: '0',
    n8PlayerGrade1Max: '999900000',
    n1Confederation: '0',
    n4LeagueId: '0',
    strSeason: '',
    strPosition: '',
    strPhysical: '',
    preferredfoot: '0',
    n1FootAblity: '0',
    n1SkillMove: '0',
    n1InterationalRep: '0',
    n4BirthMonth: '0',
    n4BirthDay: '0',
    n4TeamId: '0',
    n4NationId: '0',
    strAbility1: '',
    strAbility2: '',
    strAbility3: '',
    strTrait1: '',
    strTrait2: '',
    strTrait3: '',
    strTraitNon1: '',
    strTraitNon2: '',
    strTraitNon3: '',
    n1Strong: '1',
    n1Grow: '0',
    n1TeamColor: '0',
    strSkill1: 'sprintspeed',
    strSkill2: 'acceleration',
    strSkill3: 'strength',
    strSkill4: 'stamina',
    strSearchStatus: 'off',
    strOrderby: '',
    teamcolorid: '0',
    strTeamColorCategory: '',
    n1History: '0',
    n4PlayYear: '0',
    IsSummaryPlayer: '0',
    strPlayerName: '',
    strTeamName: '',
    strNationName: '',
    strTeamColorName: '',
    n4OvrMin: '0',
    n4OvrMax: '200',
    n4SalaryMin: '4',
    n4SalaryMax: '99',
    n1Ability1Min: '40',
    n1Ability1Max: '200',
    n1Ability2Min: '40',
    n1Ability2Max: '200',
    n1Ability3Min: '40',
    n1Ability3Max: '200',
    n4BirthYearMin: '1900',
    n4BirthYearMax: '2010',
    n4HeightMin: '140',
    n4HeightMax: '250',
    n4WeightMin: '40',
    n4WeightMax: '200',
    n4AvgPointMin: '0',
    n4AvgPointMax: '10',
    n4PageNo: '1',
};

// 정렬 키 → 데이터센터 strOrderby 값
const SORT_ORDER_BY_KEY = {
    ovr: ' overallrating descending',
    price: ' n8playergrade1 descending',
    priceAsc: ' n8playergrade1',
    salary: ' salary descending',
    salaryAsc: ' salary',
    rating: ' n4AvgAssessmentPoint descending',
};

const HTML_ENTITY_MAP = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
const decodeHtmlEntities = (text) => String(text).replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (entity) => HTML_ENTITY_MAP[entity]);
const stripHtmlTags = (html) => decodeHtmlEntities(String(html).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const parseNumberText = (text) => Number(String(text).replace(/[^0-9.-]/g, '')) || 0;

async function postDatacenterForm(endpointName, formFields) {
    const response = await fetch(`${DATACENTER_BASE_URL}/${endpointName}`, {
        method: 'POST',
        headers: {
            'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'x-requested-with': 'XMLHttpRequest',
            referer: `${DATACENTER_BASE_URL}/`,
            'user-agent': 'Mozilla/5.0 (FCOALWAYS player info)',
        },
        body: new URLSearchParams(formFields).toString(),
    });
    if (!response.ok) throw Object.assign(new Error('데이터센터 응답 오류'), { status: 502 });
    return response.text();
}

// HTML 을 플레이어 행 단위로 자른다
function splitPlayerRowHtml(listHtml) {
    const rowStartPattern = /<div id="area_playerunit_(\d+)">/g;
    const rowStarts = [...listHtml.matchAll(rowStartPattern)].map((match) => ({ spid: Number(match[1]), index: match.index }));
    return rowStarts.map((rowStart, rowIndex) => ({
        spid: rowStart.spid,
        html: listHtml.slice(rowStart.index, rowStarts[rowIndex + 1]?.index ?? listHtml.length),
    }));
}

function parsePlayerRow({ spid, html: rowHtml }) {
    const seasonImageUrl = rowHtml.match(/<div class="season"><img src="([^"]+)"/)?.[1] || '';
    const seasonCode = seasonImageUrl.match(/season\/([^./]+)\.png/)?.[1] || '';
    const playerName = decodeHtmlEntities(rowHtml.match(/<div class="name">([^<]*)<\/div>/)?.[1] || '').trim();
    const positionList = [...rowHtml.matchAll(/<span class="position (\w+)"><span class="txt">([^<]+)<\/span><span class="skillData_\d+">(\d+)<\/span>/g)].map(
        (match) => ({ group: match[1], name: match[2], ovr: Number(match[3]) }),
    );
    const footMatch = rowHtml.match(/<div class="foot">L(\d) - <strong>R(\d)<\/strong>|<div class="foot"><strong>L(\d)<\/strong> - R(\d)/);
    const leftFoot = Number(footMatch?.[1] ?? footMatch?.[3] ?? 0);
    const rightFoot = Number(footMatch?.[2] ?? footMatch?.[4] ?? 0);
    const salary = Number(rowHtml.match(/<span class="pay">(\d+)<\/span>/)?.[1] || 0);
    const summaryStats = {};
    for (const statMatch of rowHtml.matchAll(/data-type="(\w+)">\s*(\d+)/g)) summaryStats[statMatch[1]] = Number(statMatch[2]);
    const bpByGrade = Array.from({ length: MAX_GRADE }, () => 0);
    for (const bpMatch of rowHtml.matchAll(/class="span_bp(\d+)"[^>]*title="([\d,]+)"/g)) {
        const grade = Number(bpMatch[1]);
        if (grade >= 1 && grade <= MAX_GRADE) bpByGrade[grade - 1] = parseNumberText(bpMatch[2]);
    }
    const ratingMatch = rowHtml.match(/td_ar_score"><span>([\d.]+)\s*<em>\((\d+)\)<\/em>/);
    return {
        spid,
        pid: spid % 1000000,
        seasonId: Math.floor(spid / 1000000),
        name: playerName,
        seasonCode,
        seasonImageUrl,
        positions: positionList,
        ovr: positionList[0]?.ovr || 0,
        leftFoot,
        rightFoot,
        mainFoot: rightFoot >= leftFoot ? 'R' : 'L',
        salary,
        summaryStats,
        bpByGrade,
        userRating: ratingMatch ? Number(ratingMatch[1]) : null,
        userRatingCount: ratingMatch ? Number(ratingMatch[2]) : 0,
    };
}

const toCommaWrappedList = (valueList) => (valueList.length ? `,${valueList.join(',')},` : '');
const clampNumber = (rawValue, fallbackValue, minValue, maxValue) => {
    const parsedValue = Number(rawValue);
    if (!Number.isFinite(parsedValue)) return fallbackValue;
    return Math.max(minValue, Math.min(maxValue, Math.round(parsedValue)));
};

/**
 * 데이터센터 선수 검색 (최대 200건)
 * @param {object} searchFilters 클라이언트에서 받은 필터
 */
function searchDatacenterPlayers(searchFilters = {}) {
    const formFields = { ...DEFAULT_LIST_FORM };
    const numberListOf = (rawValue) =>
        String(rawValue || '')
            .split(',')
            .map(Number)
            .filter((value) => Number.isInteger(value) && value > 0);

    formFields.strPlayerName = String(searchFilters.name || '').trim().slice(0, 30);
    formFields.strSeason = toCommaWrappedList(numberListOf(searchFilters.seasons));
    // 포지션은 GK(0)도 포함해야 해서 0 이상 정수를 허용
    const positionIdList = String(searchFilters.positions || '')
        .split(',')
        .filter((rawValue) => rawValue.trim() !== '')
        .map(Number)
        .filter((positionId) => Number.isInteger(positionId) && positionId >= 0 && positionId <= 28);
    formFields.strPosition = toCommaWrappedList(positionIdList);
    formFields.n4LeagueId = String(clampNumber(searchFilters.league, 0, 0, 999999));
    formFields.n4TeamId = String(clampNumber(searchFilters.team, 0, 0, 9999999));
    formFields.n4NationId = String(clampNumber(searchFilters.nation, 0, 0, 9999));
    formFields.n1Confederation = String(clampNumber(searchFilters.confederation, 0, 0, 9));
    formFields.n1History = searchFilters.clubHistory === '1' ? '1' : '0';
    formFields.n1Strong = String(clampNumber(searchFilters.grade, 1, 1, MAX_GRADE));
    formFields.n1TeamColor = String(clampNumber(searchFilters.teamColorLevel, 0, 0, 10));
    // 팀컬러 (소속/특성). 데이터센터 폼 이름 그대로 teamcolorid / strTeamColorCategory 사용
    formFields.teamcolorid = String(clampNumber(searchFilters.teamColor, 0, 0, 9999999));
    formFields.strTeamColorCategory = ['affiliation', 'feature'].includes(searchFilters.teamColorCategory) ? searchFilters.teamColorCategory : '';
    formFields.n4OvrMin = String(clampNumber(searchFilters.ovrMin, 0, 0, 200));
    formFields.n4OvrMax = String(clampNumber(searchFilters.ovrMax, 200, 0, 200));
    formFields.n4SalaryMin = String(clampNumber(searchFilters.salaryMin, 4, 4, 99));
    formFields.n4SalaryMax = String(clampNumber(searchFilters.salaryMax, 99, 4, 99));
    formFields.n1SkillMove = String(clampNumber(searchFilters.skillMove, 0, 0, 6));
    formFields.n1InterationalRep = String(clampNumber(searchFilters.reputation, 0, 0, 5));
    formFields.preferredfoot = String(clampNumber(searchFilters.foot, 0, 0, 2));
    formFields.n1FootAblity = String(clampNumber(searchFilters.weakFoot, 0, 0, 5));
    // 시세 필터는 1강 BP 를 "만" 단위로 받는다 (데이터센터 값은 1,000 BP 단위라서 x10)
    const BP_FORM_UNIT_PER_TEN_THOUSAND = 10;
    if (searchFilters.priceMin || searchFilters.priceMax) {
        formFields.n8PlayerGrade1Min = String(clampNumber(Number(searchFilters.priceMin || 0) * BP_FORM_UNIT_PER_TEN_THOUSAND, 0, 0, 999900000));
        formFields.n8PlayerGrade1Max = String(clampNumber(Number(searchFilters.priceMax || 99990000) * BP_FORM_UNIT_PER_TEN_THOUSAND, 999900000, 0, 999900000));
    }
    formFields.strOrderby = SORT_ORDER_BY_KEY[searchFilters.sort] || '';
    const isFilterUsed = Object.entries(formFields).some(([fieldName, fieldValue]) => DEFAULT_LIST_FORM[fieldName] !== fieldValue && fieldName !== 'strPlayerName');
    formFields.strSearchStatus = isFilterUsed ? 'on' : 'off';

    const cacheKey = 'dc:list:' + new URLSearchParams(formFields).toString();
    return getOrFetch(cacheKey, LIST_CACHE_TTL, async () => {
        const listHtml = await postDatacenterForm('PlayerList', formFields);
        const playerList = splitPlayerRowHtml(listHtml).map(parsePlayerRow);
        // 총 능력치(요약 4종 합) 필터는 서버 측에서 처리
        const totalStatMin = Number(searchFilters.totalStatMin) || 0;
        const totalStatMax = Number(searchFilters.totalStatMax) || Infinity;
        return playerList.filter((player) => {
            const totalStat = Object.values(player.summaryStats).reduce((sum, value) => sum + value, 0);
            return totalStat >= totalStatMin && totalStat <= totalStatMax;
        });
    });
}

/** 선수 1명의 전체 스탯 / 특성 / 클럽 경력 */
function getDatacenterPlayerDetail(spid, grade = 1) {
    const safeGrade = clampNumber(grade, 1, 1, MAX_GRADE);
    return getOrFetch(`dc:detail:${spid}:${safeGrade}`, DETAIL_CACHE_TTL, async () => {
        const detailHtml = await postDatacenterForm('PlayerPreView', { spid, n1strong: safeGrade, n1Grow: 0, n1TeamColor: 0 });
        if (!detailHtml.includes('content_middle')) throw Object.assign(new Error('선수 정보를 찾을 수 없어요.'), { status: 404 });
        const pickText = (pattern) => stripHtmlTags(detailHtml.match(pattern)?.[1] || '');
        const sectionHtml = (startMarker, endMarker) => {
            const startIndex = detailHtml.indexOf(startMarker);
            if (startIndex < 0) return '';
            const endIndex = endMarker ? detailHtml.indexOf(endMarker, startIndex) : -1;
            return detailHtml.slice(startIndex, endIndex > 0 ? endIndex : undefined);
        };
        const parseStatItems = (html) =>
            [...html.matchAll(/<div class="txt">([^<]+)<\/div>\s*<div class="value[^"]*">\s*(\d+)/g)].map((match) => ({
                label: match[1].trim(),
                value: Number(match[2]),
            }));

        const skillMoveText = pickText(/<span class="etc skill">([\s\S]*?)<\/span>\s*<\/span>|<span class="etc skill">([\s\S]*?)<\/span>/);
        const footHtml = detailHtml.match(/<span class="etc foot">([\s\S]*?)<\/span>/)?.[1] || '';
        const footNumbers = stripHtmlTags(footHtml).match(/L(\d)\s*[–-]\s*R(\d)/);
        const traitList = [...sectionHtml('skill_wrap', 'pay_side').matchAll(/<img src="([^"]+)" alt="([^"]+)"/g)].map((match) => ({
            name: decodeHtmlEntities(match[2]),
            iconUrl: match[1],
        }));
        const clubHistory = [...sectionHtml('class="td year"').matchAll(/<div class="td year">([^<]*)<\/div>\s*<div class="td club">([^<]*)<\/div>\s*<div class="td rent">([^<]*)<\/div>/g)].map(
            (match) => ({ years: match[1].trim(), club: decodeHtmlEntities(match[2].trim()), isLoan: Boolean(match[3].trim()) }),
        );
        const positionList = [...detailHtml.matchAll(/<span class="position (\w+)"><span class="txt">([^<]+)<\/span><span class="skillData_\d+ value">(\d+)<\/span>/g)].map(
            (match) => ({ group: match[1], name: match[2], ovr: Number(match[3]) }),
        );

        return {
            spid: Number(spid),
            grade: safeGrade,
            name: pickText(/<div class="info_line info_name">[\s\S]*?<div class="name">([^<]*)<\/div>/),
            seasonImageUrl: detailHtml.match(/<div class="season">\s*<img src="([^"]+)"/)?.[1] || '',
            ovr: Number(pickText(/<div class="ovr value">(\d+)<\/div>/)) || positionList[0]?.ovr || 0,
            mainPosition: pickText(/<div class="position">([^<]+)<\/div>/),
            positions: positionList,
            salary: Number(pickText(/<div class="pay_side">(\d+)<\/div>/)) || 0,
            birthDate: pickText(/<span class="etc birth">([^<]*)<\/span>/),
            height: pickText(/<span class="etc height">([^<]*)<\/span>/),
            weight: pickText(/<span class="etc weight">([^<]*)<\/span>/),
            bodyType: pickText(/<span class="etc physical">([^<]*)<\/span>/),
            skillMoves: (detailHtml.match(/<span class="etc skill">\s*<span>(★*)<\/span>/)?.[1] || '').length || (skillMoveText.match(/★/g) || []).length,
            leftFoot: Number(footNumbers?.[1] || 0),
            rightFoot: Number(footNumbers?.[2] || 0),
            reputation: pickText(/<span class="etc season">([^<]*)<\/span>/),
            nation: pickText(/<div class="etc nation">[\s\S]*?<span class="txt">([^<]*)<\/span>/),
            nationFlagUrl: detailHtml.match(/<div class="nation">\s*<img src="([^"]+)"/)?.[1] || '',
            teamCrestUrl: detailHtml.match(/<div class="team">\s*<img src="([^"]+)"/)?.[1] || '',
            traits: traitList,
            summaryStats: parseStatItems(sectionHtml('content_middle', 'content_bottom')),
            detailStats: parseStatItems(sectionHtml('content_bottom', 'class="td year"')),
            clubHistory,
        };
    });
}

/** 강화 단계별 시세 히스토리 */
function getDatacenterPriceHistory(spid, grade = 1) {
    const safeGrade = clampNumber(grade, 1, 1, MAX_GRADE);
    return getOrFetch(`dc:price:${spid}:${safeGrade}`, LIST_CACHE_TTL, async () => {
        const graphHtml = await postDatacenterForm('PlayerPriceGraph', { spid, n1strong: safeGrade });
        const graphScript = graphHtml.slice(graphHtml.indexOf('json1'));
        const readArray = (keyName) => {
            const arrayText = graphScript.match(new RegExp(`"${keyName}"\\s*:\\s*\\[([^\\]]*)\\]`))?.[1] || '';
            return arrayText
                .split(',')
                .map((item) => item.trim().replace(/"/g, ''))
                .filter(Boolean);
        };
        const dateLabels = readArray('time');
        const priceValues = readArray('value').map(Number);
        return {
            spid: Number(spid),
            grade: safeGrade,
            dates: dateLabels,
            prices: priceValues,
            currentPrice: priceValues.at(-1) || 0,
        };
    });
}

/** 검색 화면에 쓰는 시즌 / 리그 / 클럽 / 국적 / 대륙 목록 */
function getDatacenterFilterOptions() {
    return getOrFetch('dc:options', OPTION_CACHE_TTL, async () => {
        const response = await fetch(`${DATACENTER_BASE_URL}/`, { headers: { 'user-agent': 'Mozilla/5.0 (FCOALWAYS player info)' } });
        const pageHtml = await response.text();

        const seasons = [
            ...pageHtml.matchAll(/class="season_check season_(\w+)" data-no="(\d+)"[^>]*>\s*<label[^>]*title="([^"]*)"[^>]*>\s*<img src="([^"]+)"/g),
        ].map((match) => ({ code: match[1], id: Number(match[2]), name: decodeHtmlEntities(match[3]), imageUrl: match[4] }));

        const leagues = [...pageHtml.matchAll(/class="league_item selector_item[^"]*" data-no="(\d+)"><span>([^<]+)<\/span>/g)]
            .map((match) => ({ id: Number(match[1]), name: decodeHtmlEntities(match[2]) }))
            .filter((league) => league.id > 0);

        const teams = [...pageHtml.matchAll(/class="club_item selector_item[^"]*" data-no="(\d+)" onclick="DataCenter\.SetAbilitySearch\('(\d+)', 'n4TeamId'\)[^"]*"><span>([^<]+)<\/span>/g)].map(
            (match) => ({ leagueId: Number(match[1]), id: Number(match[2]), name: decodeHtmlEntities(match[3]) }),
        );

        const nations = [
            ...pageHtml.matchAll(/class="nationality_item selector_item[^"]*" data-no="(\d+)" onclick="DataCenter\.SetAbilitySearch\('(\d+)', 'n4NationId'\);"><span>([^<]+)<\/span>/g),
        ].map((match) => ({ confederationId: Number(match[1]), id: Number(match[2]), name: decodeHtmlEntities(match[3]) }));

        const confederations = [...pageHtml.matchAll(/DataCenter\.SetNationOption\((\d+)\);?"[^>]*>\s*<span>([^<]+)<\/span>/g)]
            .map((match) => ({ id: Number(match[1]), name: decodeHtmlEntities(match[2]) }))
            .filter((confederation) => confederation.id > 0);

        const positionGroups = [...pageHtml.matchAll(/id="position_(\w+)" type="checkbox" class="position_check[^"]*" data-no="([\d,]+)"/g)].map((match) => ({
            code: match[1],
            ids: match[2].split(',').map(Number),
        }));

        // 팀컬러: 소속(affiliation) / 특성(feature) 두 종류
        const teamColors = [
            ...pageHtml.matchAll(/class="ability_item selector_item tcboosts_(affiliation|feature) _\d+" data-no="(\d+)" onclick="DataCenter\.SetTeamColorId\('\d+','teamcolorid'\);"><span>([^<]+)<\/span>/g),
        ].map((match) => ({ category: match[1], id: Number(match[2]), name: decodeHtmlEntities(match[3]) }));

        return { seasons, leagues, teams, nations, confederations, teamColors, positionGroups, maxGrade: MAX_GRADE };
    });
}

module.exports = {
    MAX_GRADE,
    searchDatacenterPlayers,
    getDatacenterPlayerDetail,
    getDatacenterPriceHistory,
    getDatacenterFilterOptions,
};
