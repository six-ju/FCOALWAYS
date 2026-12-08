// 넥슨 Open API 래퍼 — API 키는 서버에서만 사용하고 브라우저로 내려보내지 않는다.
const cache = require('./cache');
const demoData = require('./demo');

const API_BASE_URL = 'https://open.api.nexon.com';
const META_BASE_URL = `${API_BASE_URL}/static/fconline/meta`;
const META_TTL = 12 * 60 * 60 * 1000;
const ONE_MINUTE = 60 * 1000;
const ONE_DAY = 24 * 60 * ONE_MINUTE;

const getApiKey = () => (process.env.NEXON_API_KEY || '').trim();
const isDemoMode = () => !getApiKey();

class ApiError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

async function requestNexon(pathOrUrl, { ttl = ONE_MINUTE, needsApiKey = true } = {}) {
    const requestUrl = pathOrUrl.startsWith('http') ? pathOrUrl : `${API_BASE_URL}${pathOrUrl}`;
    return cache.getOrFetch(requestUrl, ttl, async () => {
        const response = await fetch(requestUrl, {
            headers: needsApiKey ? { 'x-nxopen-api-key': getApiKey() } : {},
            signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) {
            let errorMessage = `넥슨 API 오류 (${response.status})`;
            try {
                const errorBody = await response.json();
                if (errorBody?.error?.message) errorMessage = errorBody.error.message;
            } catch {}
            throw new ApiError(response.status, errorMessage);
        }
        return response.json();
    });
}

// ---------- 메타 데이터 (키 불필요) ----------
const requestMeta = (fileName) => requestNexon(`${META_BASE_URL}/${fileName}`, { ttl: META_TTL, needsApiKey: false });
const meta = {
    seasons: () => requestMeta('seasonid.json'),
    divisions: () => requestMeta('division.json'),
    matchTypes: () => requestMeta('matchtype.json'),
    positions: () => requestMeta('spposition.json'),
    spids: () => requestMeta('spid.json'),
};

const normalizeName = (name) => (name || '').toLowerCase().replace(/[\s.\-·]/g, '');
let playerIndex = null; // { playerList, sourceData }

async function getAllPlayers() {
    const rawSpidList = await meta.spids();
    if (playerIndex && playerIndex.sourceData === rawSpidList) return playerIndex.playerList;
    const playerList = rawSpidList.map((rawPlayer) => ({
        spid: rawPlayer.id,
        name: rawPlayer.name,
        seasonId: Math.floor(rawPlayer.id / 1000000),
        pid: rawPlayer.id % 1000000,
        searchKey: normalizeName(rawPlayer.name),
    }));
    playerIndex = { playerList, sourceData: rawSpidList };
    return playerList;
}

const withoutSearchKey = ({ searchKey, ...player }) => player;

async function searchPlayers({ query = '', season, limit = 60 }) {
    const playerList = await getAllPlayers();
    const normalizedQuery = normalizeName(query);
    const seasonId = season ? Number(season) : null;
    const matchedPlayers = playerList.filter((player) => {
        if (seasonId && player.seasonId !== seasonId) return false;
        if (normalizedQuery && !player.searchKey.includes(normalizedQuery)) return false;
        return true;
    });

    // 정확히 일치 → 앞부분 일치 → 시즌 ID 큰 순(최신 시즌) 우선
    const matchRank = (player) => {
        if (player.searchKey === normalizedQuery) return 0;
        if (player.searchKey.startsWith(normalizedQuery)) return 1;
        return 2;
    };
    matchedPlayers.sort(
        (firstPlayer, secondPlayer) =>
            matchRank(firstPlayer) - matchRank(secondPlayer) ||
            secondPlayer.seasonId - firstPlayer.seasonId ||
            firstPlayer.name.localeCompare(secondPlayer.name),
    );

    return {
        total: matchedPlayers.length,
        items: matchedPlayers.slice(0, Math.min(limit, 200)).map(withoutSearchKey),
    };
}

async function findPlayersBySpid(spidList) {
    const playerList = await getAllPlayers();
    const playerBySpid = new Map(playerList.map((player) => [player.spid, player]));
    return spidList.map((spid) => {
        const player = playerBySpid.get(Number(spid));
        if (!player) {
            return { spid: Number(spid), name: '알 수 없음', seasonId: Math.floor(spid / 1000000), pid: spid % 1000000 };
        }
        return withoutSearchKey(player);
    });
}

// ---------- 유저 ----------
async function getUser(nickname) {
    if (isDemoMode()) return demoData.createUser(nickname);

    const { ouid } = await requestNexon(`/fconline/v1/id?nickname=${encodeURIComponent(nickname)}`, { ttl: 10 * ONE_MINUTE });
    const [basicInfo, maxDivisionList, divisionList, matchTypeList] = await Promise.all([
        requestNexon(`/fconline/v1/user/basic?ouid=${ouid}`),
        requestNexon(`/fconline/v1/user/maxdivision?ouid=${ouid}`).catch(() => []),
        meta.divisions(),
        meta.matchTypes(),
    ]);
    const divisionNameById = new Map(divisionList.map((division) => [division.divisionId, division.divisionName]));
    const matchTypeNameById = new Map(matchTypeList.map((matchType) => [matchType.matchtype, matchType.desc]));

    return {
        ouid,
        nickname: basicInfo.nickname,
        level: basicInfo.level,
        maxDivision: (maxDivisionList || []).map((maxDivision) => ({
            matchType: maxDivision.matchType,
            matchTypeDesc: matchTypeNameById.get(maxDivision.matchType) || `${maxDivision.matchType}`,
            division: maxDivision.division,
            divisionName: divisionNameById.get(maxDivision.division) || `${maxDivision.division}`,
            achievementDate: maxDivision.achievementDate,
        })),
        demo: false,
    };
}

// goalTime: 상위 8bit = 하프(0 전반, 1 후반, 2 연장 전반, 3 연장 후반), 하위 24bit = 해당 하프 경과 초
function convertGoalTimeToMinute(goalTime) {
    const halfIndex = goalTime >>> 24;
    const elapsedSeconds = goalTime & 0xffffff;
    const halfStartMinute = [0, 45, 90, 105][halfIndex] ?? 0;
    return Math.min(halfStartMinute + Math.floor(elapsedSeconds / 60) + 1, 120);
}

function summarizeTeam(teamInfo) {
    const matchDetail = teamInfo.matchDetail || {};
    const shoot = teamInfo.shoot || {};
    const pass = teamInfo.pass || {};
    const defence = teamInfo.defence || {};
    return {
        ouid: teamInfo.ouid,
        nickname: teamInfo.nickname,
        result: matchDetail.matchResult || '-',
        score: shoot.goalTotalDisplay ?? shoot.goalTotal ?? 0,
        possession: matchDetail.possession ?? 0,
        shots: shoot.shootTotal ?? 0,
        shotsOnTarget: shoot.effectiveShootTotal ?? 0,
        passTry: pass.passTry ?? 0,
        passSuccess: pass.passSuccess ?? 0,
        tackleTry: defence.tackleTry ?? 0,
        tackleSuccess: defence.tackleSuccess ?? 0,
        fouls: matchDetail.foul ?? 0,
        yellow: matchDetail.yellowCards ?? 0,
        red: matchDetail.redCards ?? 0,
        corners: matchDetail.cornerKick ?? 0,
        offsides: matchDetail.offsideCount ?? 0,
        rating: matchDetail.averageRating ?? 0,
        controller: matchDetail.controller || '',
        endType: matchDetail.matchEndType ?? 0,
        players: (teamInfo.player || []).map((matchPlayer) => ({
            spid: matchPlayer.spId,
            position: matchPlayer.spPosition,
            grade: matchPlayer.spGrade,
            goal: matchPlayer.status?.goal ?? 0,
            assist: matchPlayer.status?.assist ?? 0,
            rating: matchPlayer.status?.spRating ?? 0,
        })),
        shotDetails: (teamInfo.shootDetail || []).map((shotDetail) => ({
            minute: convertGoalTimeToMinute(shotDetail.goalTime || 0),
            x: shotDetail.x,
            y: shotDetail.y,
            type: shotDetail.type,
            result: shotDetail.result, // 1 유효슛(막힘), 2 빗나감, 3 골
            spid: shotDetail.spId,
        })),
    };
}

function summarizeMatch(matchDetail, ouid) {
    const teamInfoList = matchDetail.matchInfo || [];
    const myTeamInfo = teamInfoList.find((teamInfo) => teamInfo.ouid === ouid) || teamInfoList[0];
    const opponentTeamInfo = teamInfoList.find((teamInfo) => teamInfo !== myTeamInfo);
    return {
        matchId: matchDetail.matchId,
        date: matchDetail.matchDate,
        type: matchDetail.matchType,
        me: myTeamInfo ? summarizeTeam(myTeamInfo) : null,
        opponent: opponentTeamInfo ? summarizeTeam(opponentTeamInfo) : null,
    };
}

async function getMatches(ouid, { type = 50, offset = 0, limit = 10 }) {
    if (isDemoMode()) return demoData.createMatches(ouid, { type, offset, limit }, await getAllPlayers());

    const matchIdList = await requestNexon(
        `/fconline/v1/user/match?ouid=${ouid}&matchtype=${type}&offset=${offset}&limit=${limit}`,
    );
    const matchSummaries = await Promise.all(
        matchIdList.map((matchId) =>
            requestNexon(`/fconline/v1/match-detail?matchid=${matchId}`, { ttl: ONE_DAY })
                .then((matchDetail) => summarizeMatch(matchDetail, ouid))
                .catch(() => null),
        ),
    );
    return matchSummaries.filter(Boolean);
}

async function getTrades(ouid, { type = 'buy', offset = 0, limit = 20 }) {
    if (isDemoMode()) return demoData.createTrades(ouid, { type, offset, limit }, await getAllPlayers());

    const tradeList = await requestNexon(
        `/fconline/v1/user/trade?ouid=${ouid}&tradetype=${type}&offset=${offset}&limit=${limit}`,
    );
    const tradedPlayers = await findPlayersBySpid(tradeList.map((trade) => trade.spid));
    return tradeList.map((trade, tradeIndex) => ({ ...trade, player: tradedPlayers[tradeIndex] }));
}

module.exports = {
    meta,
    searchPlayers,
    findPlayersBySpid,
    getAllPlayers,
    getUser,
    getMatches,
    getTrades,
    isDemoMode,
    ApiError,
};
