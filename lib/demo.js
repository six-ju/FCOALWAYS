// NEXON_API_KEY 가 없을 때 사용되는 데모 데이터.
// 실제 선수 메타(spid)를 사용하고, 닉네임을 시드로 항상 같은 결과를 만든다.

function createSeedFromText(text) {
    let hash = 2166136261;
    for (const character of String(text)) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
    return hash >>> 0;
}

// 시드 기반 난수 생성기 (mulberry32)
function createRandomGenerator(seed) {
    let state = seed || 1;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

const pickRandomItem = (random, itemList) => itemList[Math.floor(random() * itemList.length)];
const createDemoOuid = (nickname) =>
    'demo' + createSeedFromText(nickname).toString(16).padStart(8, '0') + '-' + encodeURIComponent(nickname);
const getNicknameFromDemoOuid = (ouid) => decodeURIComponent(String(ouid).split('-').slice(1).join('-')) || '데모유저';

const DEMO_FORMATION_POSITIONS = [0, 3, 4, 6, 7, 9, 11, 17, 18, 19, 25]; // 4-2-3-1
const DEMO_DIVISIONS = [
    [800, '슈퍼 챔피언스'],
    [900, '챔피언스'],
    [1000, '슈퍼 챌린지'],
    [1100, '챌린저1'],
    [1200, '챌린저2'],
    [1300, '챌린저3'],
    [2000, '월드클래스1'],
    [2100, '월드클래스2'],
    [2200, '월드클래스3'],
];
const DEMO_OPPONENT_NAMES = ['메시는내꺼', '감아차기장인', '침투패스', '역습의신', '수비는공격', 'ZD킥러버', '박스투박스', '헤더머신', '중거리포', '대각전환', '탈압박', '라인브레이커'];

// 최신 시즌 위주의 선수 풀
function getRecentSeasonPlayers(playerList) {
    const recentSeasonIds = new Set(
        [...new Set(playerList.map((player) => player.seasonId))]
            .sort((firstSeasonId, secondSeasonId) => secondSeasonId - firstSeasonId)
            .slice(0, 25),
    );
    return playerList.filter((player) => recentSeasonIds.has(player.seasonId));
}

function createSquad(nickname, playerList) {
    const random = createRandomGenerator(createSeedFromText('squad' + nickname));
    const recentPlayers = getRecentSeasonPlayers(playerList);
    return DEMO_FORMATION_POSITIONS.map((position) => ({
        spid: pickRandomItem(random, recentPlayers).spid,
        position,
        grade: 1 + Math.floor(random() * 8),
    }));
}

function createUser(nickname) {
    const random = createRandomGenerator(createSeedFromText(nickname));
    const officialDivision = DEMO_DIVISIONS[Math.floor(random() * DEMO_DIVISIONS.length)];
    const managerDivision = DEMO_DIVISIONS[Math.min(DEMO_DIVISIONS.length - 1, Math.floor(random() * DEMO_DIVISIONS.length) + 1)];
    return {
        ouid: createDemoOuid(nickname),
        nickname,
        level: 100 + Math.floor(random() * 1900),
        maxDivision: [
            {
                matchType: 50,
                matchTypeDesc: '공식경기',
                division: officialDivision[0],
                divisionName: officialDivision[1],
                achievementDate: `2026-11-0${1 + Math.floor(random() * 9)}T21:14:00`,
            },
            {
                matchType: 52,
                matchTypeDesc: '감독모드',
                division: managerDivision[0],
                divisionName: managerDivision[1],
                achievementDate: `2026-10-1${Math.floor(random() * 9)}T19:02:00`,
            },
        ],
        demo: true,
    };
}

function createTeamSummary(random, nickname, squad, goals, possession, result) {
    const shotCount = goals + 3 + Math.floor(random() * 9);
    const shotsOnTarget = Math.min(shotCount, goals + Math.floor(random() * 5));
    const passTry = 60 + Math.floor(random() * 120);

    const shotDetails = [];
    for (let shotIndex = 0; shotIndex < shotCount; shotIndex++) {
        const shotResult = shotIndex < goals ? 3 : shotIndex < shotsOnTarget ? 1 : 2;
        const halfIndex = random() < 0.5 ? 0 : 1;
        shotDetails.push({
            minute: halfIndex * 45 + 1 + Math.floor(random() * 45),
            x: shotResult === 3 ? 0.82 + random() * 0.16 : 0.66 + random() * 0.32,
            y: 0.2 + random() * 0.6,
            type: 1 + Math.floor(random() * 4),
            result: shotResult,
            spid: squad[6 + Math.floor(random() * 5)].spid,
        });
    }

    const goalShots = shotDetails.filter((shot) => shot.result === 3);
    const players = squad.map((squadPlayer) => {
        const playerGoals = goalShots.filter((shot) => shot.spid === squadPlayer.spid).length;
        return {
            ...squadPlayer,
            goal: playerGoals,
            assist: random() < 0.12 ? 1 : 0,
            rating: +(5.5 + random() * 3 + playerGoals * 0.6).toFixed(1),
        };
    });
    const ratingSum = players.reduce((sum, player) => sum + player.rating, 0);

    return {
        ouid: createDemoOuid(nickname),
        nickname,
        result,
        score: goals,
        possession,
        shots: shotCount,
        shotsOnTarget,
        passTry,
        passSuccess: Math.floor(passTry * (0.72 + random() * 0.2)),
        tackleTry: 5 + Math.floor(random() * 15),
        tackleSuccess: 2 + Math.floor(random() * 6),
        fouls: Math.floor(random() * 4),
        yellow: random() < 0.3 ? 1 : 0,
        red: random() < 0.04 ? 1 : 0,
        corners: Math.floor(random() * 7),
        offsides: Math.floor(random() * 4),
        rating: +(ratingSum / players.length).toFixed(2),
        controller: random() < 0.7 ? 'keyboard' : 'gamepad',
        endType: 0,
        players,
        shotDetails,
    };
}

function createMatches(ouid, { type = 50, offset = 0, limit = 10 }, playerList) {
    const nickname = getNicknameFromDemoOuid(ouid);
    const mySquad = createSquad(nickname, playerList);
    const totalDemoMatches = 60;
    const baseTime = Date.UTC(2026, 11, 9, 12);
    const matches = [];

    for (let matchIndex = Number(offset); matchIndex < Math.min(totalDemoMatches, Number(offset) + Number(limit)); matchIndex++) {
        const random = createRandomGenerator(createSeedFromText(`${nickname}|${type}|${matchIndex}`));
        const opponentNickname = pickRandomItem(random, DEMO_OPPONENT_NAMES) + Math.floor(random() * 99);
        const opponentSquad = createSquad(opponentNickname, playerList);
        const myGoals = Math.floor(random() * random() * 6);
        const opponentGoals = Math.floor(random() * random() * 5);
        const myPossession = 35 + Math.floor(random() * 31);
        const [myResult, opponentResult] =
            myGoals > opponentGoals ? ['승', '패'] : myGoals < opponentGoals ? ['패', '승'] : ['무', '무'];
        const matchTime = baseTime - matchIndex * 3.7 * 3600000 - random() * 3600000;

        matches.push({
            matchId: `demo-${type}-${matchIndex}`,
            date: new Date(matchTime).toISOString().slice(0, 19),
            type: Number(type),
            me: createTeamSummary(random, nickname, mySquad, myGoals, myPossession, myResult),
            opponent: createTeamSummary(random, opponentNickname, opponentSquad, opponentGoals, 100 - myPossession, opponentResult),
        });
    }
    return matches;
}

function createTrades(ouid, { type = 'buy', offset = 0, limit = 20 }, playerList) {
    const nickname = getNicknameFromDemoOuid(ouid);
    const recentPlayers = getRecentSeasonPlayers(playerList);
    const totalDemoTrades = 30;
    const trades = [];

    for (let tradeIndex = Number(offset); tradeIndex < Math.min(totalDemoTrades, Number(offset) + Number(limit)); tradeIndex++) {
        const random = createRandomGenerator(createSeedFromText(`${nickname}|trade|${type}|${tradeIndex}`));
        const { searchKey, ...tradedPlayer } = pickRandomItem(random, recentPlayers);
        trades.push({
            tradeDate: new Date(Date.UTC(2026, 11, 9) - tradeIndex * 9 * 3600000).toISOString().slice(0, 19),
            saleSn: `demo-${type}-${tradeIndex}`,
            spid: tradedPlayer.spid,
            grade: 1 + Math.floor(random() * 7),
            value: Math.round(10 ** (8 + random() * 4.5) / 1000000) * 1000000,
            player: tradedPlayer,
        });
    }
    return trades;
}

module.exports = { createUser, createMatches, createTrades };
