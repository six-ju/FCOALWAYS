// 경기 요약 배열 → 분석 지표 (전적 검색 / 유저 비교 공용)
import { SUBSTITUTE_POSITION } from './common.js';

const SHOT_RESULT = { ON_TARGET: 1, OFF_TARGET: 2, GOAL: 3 };

export function analyzeMatches(matchList) {
    const validMatches = matchList.filter((match) => match.me && match.opponent);
    const matchCount = validMatches.length;
    const totals = {
        win: 0,
        draw: 0,
        lose: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        possession: 0,
        shots: 0,
        shotsOnTarget: 0,
        passTry: 0,
        passSuccess: 0,
        rating: 0,
    };
    const goalMinutesFor = [];
    const goalMinutesAgainst = [];
    const allShots = [];

    for (const match of validMatches) {
        const { me: myTeam, opponent: opponentTeam } = match;
        if (myTeam.result === '승') totals.win++;
        else if (myTeam.result === '패') totals.lose++;
        else totals.draw++;
        totals.goalsFor += myTeam.score;
        totals.goalsAgainst += opponentTeam.score;
        totals.possession += myTeam.possession;
        totals.shots += myTeam.shots;
        totals.shotsOnTarget += myTeam.shotsOnTarget;
        totals.passTry += myTeam.passTry;
        totals.passSuccess += myTeam.passSuccess;
        totals.rating += myTeam.rating;
        for (const shot of myTeam.shotDetails) {
            allShots.push(shot);
            if (shot.result === SHOT_RESULT.GOAL) goalMinutesFor.push(shot.minute);
        }
        for (const shot of opponentTeam.shotDetails) {
            if (shot.result === SHOT_RESULT.GOAL) goalMinutesAgainst.push(shot.minute);
        }
    }

    const averagePerMatch = (total) => (matchCount ? total / matchCount : 0);
    const percentOf = (part, total) => (total ? (part / total) * 100 : 0);

    return {
        ...totals,
        matchCount,
        goalMinutesFor,
        goalMinutesAgainst,
        allShots,
        winRate: percentOf(totals.win, matchCount),
        averageGoalsFor: averagePerMatch(totals.goalsFor),
        averageGoalsAgainst: averagePerMatch(totals.goalsAgainst),
        averagePossession: averagePerMatch(totals.possession),
        averageRating: averagePerMatch(totals.rating),
        shotAccuracy: percentOf(totals.shotsOnTarget, totals.shots),
        goalConversion: percentOf(goalMinutesFor.length, totals.shots),
        passAccuracy: percentOf(totals.passSuccess, totals.passTry),
        recentForm: validMatches.slice(0, 10).map((match) => match.me.result),
    };
}

export const TIME_BUCKET_LABELS = ['1-15', '16-30', '31-45', '46-60', '61-75', '76-90', '90+'];

/** 득점 분(minute) 목록 → 15분 단위 구간별 개수 */
export function countByTimeBucket(goalMinutes) {
    const bucketCounts = new Array(TIME_BUCKET_LABELS.length).fill(0);
    for (const minute of goalMinutes) {
        const bucketIndex = minute > 90 ? 6 : Math.min(5, Math.floor((minute - 1) / 15));
        bucketCounts[bucketIndex]++;
    }
    return bucketCounts;
}

/** 내 팀 선수별 출전·골·도움·평균 평점 집계 (교체 명단 제외) */
export function getTopPlayers(matchList, limit = 8) {
    const statsBySpid = new Map();
    for (const match of matchList) {
        for (const matchPlayer of match.me?.players || []) {
            if (matchPlayer.position === SUBSTITUTE_POSITION) continue;
            const playerStats = statsBySpid.get(matchPlayer.spid) || {
                spid: matchPlayer.spid,
                appearances: 0,
                goals: 0,
                assists: 0,
                ratingSum: 0,
                grade: matchPlayer.grade,
                positionCounts: {},
            };
            playerStats.appearances++;
            playerStats.goals += matchPlayer.goal;
            playerStats.assists += matchPlayer.assist;
            playerStats.ratingSum += matchPlayer.rating;
            playerStats.grade = Math.max(playerStats.grade, matchPlayer.grade);
            playerStats.positionCounts[matchPlayer.position] = (playerStats.positionCounts[matchPlayer.position] || 0) + 1;
            statsBySpid.set(matchPlayer.spid, playerStats);
        }
    }

    const getMainPosition = (positionCounts) =>
        Number(Object.entries(positionCounts).sort((firstEntry, secondEntry) => secondEntry[1] - firstEntry[1])[0][0]);

    return [...statsBySpid.values()]
        .map((playerStats) => ({
            ...playerStats,
            averageRating: playerStats.ratingSum / playerStats.appearances,
            mainPosition: getMainPosition(playerStats.positionCounts),
        }))
        .sort(
            (firstPlayer, secondPlayer) =>
                secondPlayer.goals + secondPlayer.assists - (firstPlayer.goals + firstPlayer.assists) ||
                secondPlayer.appearances - firstPlayer.appearances ||
                secondPlayer.averageRating - firstPlayer.averageRating,
        )
        .slice(0, limit);
}

/** 분석 지표 → 사람이 읽을 수 있는 조언 목록 [아이콘, 문장] */
export function createInsights(analysis) {
    const insightList = [];
    if (!analysis.matchCount) return insightList;

    const concededBuckets = countByTimeBucket(analysis.goalMinutesAgainst);
    const lateConcededGoals = concededBuckets[5] + concededBuckets[6];
    const concededTotal = analysis.goalMinutesAgainst.length;
    if (concededTotal >= 4 && lateConcededGoals / concededTotal >= 0.3) {
        const latePercent = Math.round((lateConcededGoals / concededTotal) * 100);
        insightList.push(['⚠️', `실점의 ${latePercent}%가 76분 이후에 나왔어요. 막판 집중력·체력 관리(교체 타이밍)를 점검해 보세요.`]);
    }

    const scoredBuckets = countByTimeBucket(analysis.goalMinutesFor);
    const earlyScoredGoals = scoredBuckets[0] + scoredBuckets[1];
    const scoredTotal = analysis.goalMinutesFor.length;
    if (scoredTotal >= 4 && earlyScoredGoals / scoredTotal >= 0.35) {
        const earlyPercent = Math.round((earlyScoredGoals / scoredTotal) * 100);
        insightList.push(['🔥', `득점의 ${earlyPercent}%가 전반 30분 안에 터져요. 초반 압박형 스타일이 잘 맞아요.`]);
    }

    if (analysis.shots >= 20 && analysis.shotAccuracy < 45) {
        insightList.push(['🎯', `유효슈팅 비율이 ${analysis.shotAccuracy.toFixed(0)}%로 낮아요. 박스 밖 무리한 슈팅을 줄이고 찬스를 만들어 보세요.`]);
    }
    if (analysis.averagePossession >= 55 && analysis.winRate < 50) {
        insightList.push(['🔁', `점유율은 ${analysis.averagePossession.toFixed(0)}%로 높지만 승률은 ${analysis.winRate.toFixed(0)}%예요. 점유를 슈팅으로 바꾸는 마무리 패턴이 필요해요.`]);
    }
    if (analysis.averagePossession < 45 && analysis.winRate >= 55) {
        insightList.push(['⚡', `점유율 ${analysis.averagePossession.toFixed(0)}%로도 승률 ${analysis.winRate.toFixed(0)}%! 효율적인 역습형 플레이가 강점이에요.`]);
    }
    if (analysis.passAccuracy >= 85) {
        insightList.push(['🧠', `패스 성공률 ${analysis.passAccuracy.toFixed(0)}% — 빌드업이 안정적이에요.`]);
    }
    if (analysis.averageGoalsAgainst >= 2) {
        insightList.push(['🧱', `경기당 ${analysis.averageGoalsAgainst.toFixed(1)}실점. 수비 라인·전술(수비 폭/깊이) 조정을 고려해 보세요.`]);
    }
    if (!insightList.length) insightList.push(['✅', '특별한 약점이 보이지 않아요. 지금 스타일을 유지하세요!']);
    return insightList.slice(0, 4);
}

/** 슈팅맵 SVG (공격 방향: 오른쪽 골대) */
export function createShotMapHtml(shotList) {
    const mapWidth = 145;
    const mapHeight = 100;
    const shotColors = { [SHOT_RESULT.GOAL]: '#19e68c', [SHOT_RESULT.ON_TARGET]: '#f2c14e', [SHOT_RESULT.OFF_TARGET]: 'rgba(255,255,255,.35)' };
    const shotLabels = { [SHOT_RESULT.GOAL]: '골', [SHOT_RESULT.ON_TARGET]: '유효슈팅', [SHOT_RESULT.OFF_TARGET]: '빗나감' };
    const clampToUnit = (value) => Math.max(0, Math.min(1, value));

    const shotDotsSvg = shotList
        .map((shot) => {
            const pointX = clampToUnit((shot.x - 0.5) * 2) * (mapWidth - 4) + 2; // 하프 피치만 표시
            const pointY = clampToUnit(shot.y) * (mapHeight - 4) + 2;
            const dotRadius = shot.result === SHOT_RESULT.GOAL ? 2.4 : 1.7;
            const dotColor = shotColors[shot.result] || shotColors[SHOT_RESULT.OFF_TARGET];
            return `<circle cx="${pointX.toFixed(1)}" cy="${pointY.toFixed(1)}" r="${dotRadius}" fill="${dotColor}" stroke="rgba(0,0,0,.5)" stroke-width=".3"><title>${shot.minute}′ ${shotLabels[shot.result] || ''}</title></circle>`;
        })
        .join('');

    return `<div class="pitch-half"><svg viewBox="0 0 ${mapWidth} ${mapHeight}" preserveAspectRatio="none">
        <g fill="none" stroke="rgba(255,255,255,.3)" stroke-width=".5">
            <rect x="1" y="1" width="${mapWidth - 2}" height="${mapHeight - 2}"/>
            <path d="M1 30 A 20 20 0 0 1 1 70"/>
            <rect x="${mapWidth - 24}" y="20" width="23" height="60"/>
            <rect x="${mapWidth - 9}" y="36" width="8" height="28"/>
            <circle cx="${mapWidth - 16}" cy="50" r=".9" fill="rgba(255,255,255,.4)"/>
        </g>${shotDotsSvg}</svg></div>
        <div class="legend"><span><i style="background:#19e68c"></i>골</span><span><i style="background:#f2c14e"></i>유효슈팅</span><span><i style="background:rgba(255,255,255,.35)"></i>빗나감</span><span class="dim">→ 공격 방향</span></div>`;
}
