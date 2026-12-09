require('dotenv').config();
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const nexon = require('./lib/nexon');
const datacenter = require('./lib/datacenter');
const packs = require('./lib/packs');
const teamColor = require('./lib/teamcolor');
const community = require('./lib/community');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;

app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
// 확률표 가져오기 요청만 큰 본문을 허용하고, 나머지는 32kb 로 제한
const defaultJsonParser = express.json({ limit: '32kb' });
app.use((req, res, next) => (req.path === '/api/cash/evaluate' ? next() : defaultJsonParser(req, res, next)));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

// 비동기 API 핸들러를 감싸 JSON 응답과 에러 처리를 공통화
const handleApi = (getResponseData) => async (req, res) => {
    try {
        res.json(await getResponseData(req, res));
    } catch (error) {
        const status = error.status || 500;
        if (status >= 500) console.error('[api]', req.originalUrl, error.message);
        let errorMessage = error.message || '서버 오류가 발생했어요.';
        if (!error.isUserMessage) {
            if (status === 400 || status === 404) errorMessage = '해당 닉네임의 구단주를 찾을 수 없어요.';
            if (status === 429) errorMessage = '요청이 많아요. 잠시 후 다시 시도해 주세요.';
        }
        res.status(status).json({ error: errorMessage });
    }
};

const parseIntegerInRange = (rawValue, defaultValue, minValue, maxValue) => {
    const parsedNumber = Number.parseInt(rawValue, 10);
    if (Number.isNaN(parsedNumber)) return defaultValue;
    return Math.max(minValue, Math.min(maxValue, parsedNumber));
};

// ---------- API ----------
app.get('/api/status', (req, res) => res.json({ demo: nexon.isDemoMode(), online: onlineUserCount }));

app.get('/api/meta/seasons', handleApi(() => nexon.meta.seasons()));
app.get('/api/meta/divisions', handleApi(() => nexon.meta.divisions()));
app.get('/api/meta/matchtypes', handleApi(() => nexon.meta.matchTypes()));
app.get('/api/meta/positions', handleApi(() => nexon.meta.positions()));

app.get(
    '/api/players',
    handleApi((req) =>
        nexon.searchPlayers({
            query: String(req.query.q || '').slice(0, 40),
            season: req.query.season,
            limit: parseIntegerInRange(req.query.limit, 60, 1, 200),
        }),
    ),
);

app.get(
    '/api/players/by-spid',
    handleApi((req) => {
        const spidList = String(req.query.ids || '')
            .split(',')
            .map(Number)
            .filter((spid) => Number.isFinite(spid) && spid > 0)
            .slice(0, 100);
        return nexon.findPlayersBySpid(spidList);
    }),
);

// 홈 "오늘의 선수" (기존 랜덤 선수 액션 이미지 기능)
app.get(
    '/api/players/random',
    handleApi(async () => {
        const playerList = await nexon.getAllPlayers();
        const recentPlayers = playerList.filter((player) => player.seasonId >= 800 || player.seasonId === 100);
        const candidatePlayers = recentPlayers.length ? recentPlayers : playerList;
        const { searchKey, ...randomPlayer } = candidatePlayers[Math.floor(Math.random() * candidatePlayers.length)];
        return randomPlayer;
    }),
);

app.get(
    '/api/user',
    handleApi((req) => {
        const nickname = String(req.query.nickname || '').replace(/\s/g, '').slice(0, 20);
        if (!nickname) throw Object.assign(new Error('닉네임을 입력해 주세요.'), { status: 422 });
        return nexon.getUser(nickname);
    }),
);

app.get(
    '/api/user/:ouid/matches',
    handleApi((req) =>
        nexon.getMatches(req.params.ouid, {
            type: parseIntegerInRange(req.query.type, 50, 1, 999),
            offset: parseIntegerInRange(req.query.offset, 0, 0, 100),
            limit: parseIntegerInRange(req.query.limit, 10, 1, 20),
        }),
    ),
);

app.get(
    '/api/user/:ouid/trades',
    handleApi((req) =>
        nexon.getTrades(req.params.ouid, {
            type: req.query.type === 'sell' ? 'sell' : 'buy',
            offset: parseIntegerInRange(req.query.offset, 0, 0, 100),
            limit: parseIntegerInRange(req.query.limit, 20, 1, 100),
        }),
    ),
);

// ---------- 데이터센터: 선수 스탯 · 강화 단계별 BP ----------
const parseSpid = (rawSpid) => parseIntegerInRange(rawSpid, 0, 1, 9999999999);
app.get('/api/datacenter/options', handleApi(() => datacenter.getDatacenterFilterOptions()));
app.get('/api/datacenter/players', handleApi((req) => datacenter.searchDatacenterPlayers(req.query)));
app.get('/api/datacenter/players/:spid', handleApi((req) => datacenter.getDatacenterPlayerDetail(parseSpid(req.params.spid), req.query.grade)));
app.get('/api/datacenter/players/:spid/price', handleApi((req) => datacenter.getDatacenterPriceHistory(parseSpid(req.params.spid), req.query.grade)));

// ---------- 스쿼드 팀컬러(케미) ----------
// players=spid:grade,spid:grade,... (빈 자리는 0) — 포메이션 슬롯 순서 그대로
app.get('/api/squad/chemistry', handleApi((req) => {
    const slotList = String(req.query.players || '')
        .split(',')
        .slice(0, 11)
        .map((slotText) => {
            const [spidText, gradeText] = slotText.split(':');
            const spid = Number(spidText);
            return Number.isInteger(spid) && spid > 0 && spid < 1e10 ? { spid, grade: Number(gradeText) || 1 } : null;
        });
    return teamColor.calculateSquadChemistry(slotList);
}));

// ---------- 현질 효율 (넥슨 확률 공개 + 데이터센터 시세) ----------
app.get('/api/cash/products', handleApi(() => packs.getProductRanking()));
app.get('/api/cash/products/:productId', handleApi((req) => packs.getProductDetail(String(req.params.productId).slice(0, 40))));
app.get('/api/cash/packs', handleApi(() => packs.listPackNames()));
app.post('/api/cash/evaluate', express.json({ limit: '256kb' }), handleApi((req) => packs.evaluateCustomProduct(req.body || {})));

// ---------- 커뮤니티 ----------
const getClientKey = (req) => req.ip || req.socket.remoteAddress || 'unknown';
app.get('/api/community/posts', handleApi((req) => community.listPosts(req.query)));
app.get('/api/community/latest', handleApi(() => community.getLatestPosts(6)));
app.get('/api/community/posts/:postId', handleApi((req) => community.getPost(req.params.postId, { countView: req.query.view !== '0' })));
app.post('/api/community/posts', handleApi((req) => community.createPost(req.body || {}, getClientKey(req))));
app.delete('/api/community/posts/:postId', handleApi((req) => community.deletePost(req.params.postId, req.body?.password)));
app.post('/api/community/posts/:postId/like', handleApi((req) => community.togglePostLike(req.params.postId, getClientKey(req))));
app.post('/api/community/posts/:postId/comments', handleApi((req) => community.addComment(req.params.postId, req.body || {}, getClientKey(req))));
app.delete(
    '/api/community/posts/:postId/comments/:commentId',
    handleApi((req) => community.deleteComment(req.params.postId, req.params.commentId, req.body?.password)),
);

app.use('/api', (req, res) => res.status(404).json({ error: '존재하지 않는 API입니다.' }));
app.use((req, res) => res.status(404).sendFile(path.join(__dirname, 'public', '404.html')));

// ---------- 실시간: 접속자 수 + 응원 카운터 (기존 FCOALWAYS 기능 계승) ----------
let onlineUserCount = 0;
let cheerCount = 0;

io.on('connection', (socket) => {
    onlineUserCount++;
    io.emit('online', onlineUserCount);
    socket.emit('cheer', cheerCount);

    let lastCheerTime = 0;
    const changeCheerCount = (amount) => {
        const now = Date.now();
        if (now - lastCheerTime < 150) return; // 연타 방지
        lastCheerTime = now;
        cheerCount = Math.max(0, cheerCount + amount);
        io.emit('cheer', cheerCount);
    };

    socket.on('cheer:up', () => changeCheerCount(1));
    socket.on('cheer:down', () => changeCheerCount(-1));
    socket.on('disconnect', () => {
        onlineUserCount = Math.max(0, onlineUserCount - 1);
        io.emit('online', onlineUserCount);
    });
});

server.listen(PORT, () => {
    // 현질 효율은 계산이 무거워서 서버가 뜨자마자 미리 돌려 둔다
    setTimeout(packs.warmUpProductRanking, 3000);
    const modeLabel = nexon.isDemoMode() ? '데모 모드: NEXON_API_KEY 미설정' : '실데이터 모드';
    console.log(`FCOALWAYS v2 → http://localhost:${PORT}  (${modeLabel})`);
    // 선수 메타 미리 로딩
    nexon
        .getAllPlayers()
        .then((playerList) => console.log(`선수 메타 ${playerList.length.toLocaleString()}건 로딩 완료`))
        .catch((error) => console.warn('선수 메타 로딩 실패:', error.message));
});
