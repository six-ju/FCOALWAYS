// 커뮤니티 게시판 저장소: 별도 DB 없이 JSON 파일에 저장 (작은 규모 운영 기준)
// 로그인 없이 닉네임 + 비밀번호(해시 저장)로 글/댓글을 쓰고 지우는 방식
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIRECTORY = path.join(__dirname, '..', 'data');
const DATA_FILE_PATH = path.join(DATA_DIRECTORY, 'community.json');
const SAVE_DELAY_MILLISECONDS = 400;
const POSTS_PER_PAGE = 20;
const POST_COOLDOWN_MILLISECONDS = 15 * 1000;
const COMMENT_COOLDOWN_MILLISECONDS = 5 * 1000;
const POPULAR_LIKE_THRESHOLD = 5;

const BOARDS = [
    { id: 'free', name: '자유', description: '아무 이야기나 편하게' },
    { id: 'tip', name: '팁·공략', description: '전술, 조작, 강화 노하우' },
    { id: 'squad', name: '스쿼드 평가', description: '내 스쿼드 평가 받기' },
    { id: 'proof', name: '강화·뽑기 인증', description: '대박 / 쪽박 인증' },
    { id: 'market', name: '시세·이적', description: '시세 동향과 매물 정보' },
    { id: 'question', name: '질문', description: '모르는 건 물어보세요' },
];
const BOARD_ID_SET = new Set(BOARDS.map((board) => board.id));

let communityStore = { lastPostId: 0, lastCommentId: 0, posts: [] };
let pendingSaveTimer = null;
const lastWriteTimeByClient = new Map();

function loadCommunityStore() {
    try {
        if (fs.existsSync(DATA_FILE_PATH)) communityStore = JSON.parse(fs.readFileSync(DATA_FILE_PATH, 'utf8'));
    } catch (error) {
        console.warn('커뮤니티 데이터 로딩 실패, 새로 시작합니다:', error.message);
    }
    if (!communityStore.posts.length) seedWelcomePost();
}

function scheduleSave() {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = setTimeout(() => {
        fs.mkdirSync(DATA_DIRECTORY, { recursive: true });
        const temporaryFilePath = DATA_FILE_PATH + '.tmp';
        fs.writeFileSync(temporaryFilePath, JSON.stringify(communityStore));
        fs.renameSync(temporaryFilePath, DATA_FILE_PATH);
    }, SAVE_DELAY_MILLISECONDS);
}

function hashPassword(plainPassword) {
    const salt = crypto.randomBytes(12).toString('hex');
    const derivedKey = crypto.scryptSync(String(plainPassword), salt, 32).toString('hex');
    return `${salt}:${derivedKey}`;
}

function isPasswordCorrect(plainPassword, storedHash) {
    const [salt, savedKey] = String(storedHash).split(':');
    if (!salt || !savedKey) return false;
    const derivedKey = crypto.scryptSync(String(plainPassword), salt, 32);
    return crypto.timingSafeEqual(derivedKey, Buffer.from(savedKey, 'hex'));
}

const hashClientKey = (clientKey) => crypto.createHash('sha256').update('fcoalways:' + clientKey).digest('hex').slice(0, 16);

function createValidationError(message, status = 422) {
    return Object.assign(new Error(message), { status, isUserMessage: true });
}

function assertCooldown(clientKey, actionName, cooldownMilliseconds) {
    const cooldownKey = `${actionName}:${hashClientKey(clientKey)}`;
    const lastWriteTime = lastWriteTimeByClient.get(cooldownKey) || 0;
    const remainingMilliseconds = cooldownMilliseconds - (Date.now() - lastWriteTime);
    if (remainingMilliseconds > 0) throw createValidationError(`${Math.ceil(remainingMilliseconds / 1000)}초 후에 다시 작성할 수 있어요.`, 429);
    lastWriteTimeByClient.set(cooldownKey, Date.now());
}

function readAuthorFields({ nickname, password }) {
    const trimmedNickname = String(nickname || '').trim().slice(0, 12);
    const passwordText = String(password || '');
    if (trimmedNickname.length < 2) throw createValidationError('닉네임은 2자 이상 입력해 주세요.');
    if (passwordText.length < 4) throw createValidationError('비밀번호는 4자 이상 입력해 주세요.');
    return { nickname: trimmedNickname, passwordHash: hashPassword(passwordText.slice(0, 64)) };
}

// 응답용으로 비밀번호 해시 / 좋아요 누른 사람 목록을 숨긴다
function toPublicComment({ passwordHash, ...publicComment }) {
    return publicComment;
}
function toPublicPost(post, { includeContent = false } = {}) {
    const { passwordHash, likedClientKeys, comments, content, ...publicPost } = post;
    return {
        ...publicPost,
        likeCount: likedClientKeys.length,
        commentCount: comments.length,
        preview: content.slice(0, 80),
        ...(includeContent ? { content, comments: comments.map(toPublicComment) } : {}),
    };
}

function findPostOrThrow(postId) {
    const post = communityStore.posts.find((candidatePost) => candidatePost.id === Number(postId));
    if (!post) throw createValidationError('게시글을 찾을 수 없어요.', 404);
    return post;
}

function listPosts({ board, query, sort, page }) {
    const searchText = String(query || '').trim().toLowerCase();
    let filteredPosts = communityStore.posts;
    if (board === 'popular') filteredPosts = filteredPosts.filter((post) => post.likedClientKeys.length >= POPULAR_LIKE_THRESHOLD);
    else if (BOARD_ID_SET.has(board)) filteredPosts = filteredPosts.filter((post) => post.board === board);
    if (searchText) filteredPosts = filteredPosts.filter((post) => (post.title + ' ' + post.content + ' ' + post.nickname).toLowerCase().includes(searchText));

    const sortedPosts = [...filteredPosts].sort((firstPost, secondPost) => {
        if (sort === 'likes') return secondPost.likedClientKeys.length - firstPost.likedClientKeys.length || secondPost.id - firstPost.id;
        if (sort === 'views') return secondPost.views - firstPost.views || secondPost.id - firstPost.id;
        if (sort === 'comments') return secondPost.comments.length - firstPost.comments.length || secondPost.id - firstPost.id;
        return secondPost.id - firstPost.id;
    });
    const pageNumber = Math.max(1, Number(page) || 1);
    const totalPages = Math.max(1, Math.ceil(sortedPosts.length / POSTS_PER_PAGE));
    return {
        boards: BOARDS,
        page: pageNumber,
        totalPages,
        totalCount: sortedPosts.length,
        posts: sortedPosts.slice((pageNumber - 1) * POSTS_PER_PAGE, pageNumber * POSTS_PER_PAGE).map((post) => toPublicPost(post)),
    };
}

function getPost(postId, { countView = true } = {}) {
    const post = findPostOrThrow(postId);
    if (countView) {
        post.views++;
        scheduleSave();
    }
    return toPublicPost(post, { includeContent: true });
}

function createPost(requestBody, clientKey) {
    const board = BOARD_ID_SET.has(requestBody.board) ? requestBody.board : 'free';
    const title = String(requestBody.title || '').trim().slice(0, 60);
    const content = String(requestBody.content || '').trim().slice(0, 5000);
    if (title.length < 2) throw createValidationError('제목을 2자 이상 입력해 주세요.');
    if (content.length < 2) throw createValidationError('내용을 2자 이상 입력해 주세요.');
    const authorFields = readAuthorFields(requestBody);
    assertCooldown(clientKey, 'post', POST_COOLDOWN_MILLISECONDS);

    const newPost = {
        id: ++communityStore.lastPostId,
        board,
        title,
        content,
        ...authorFields,
        createdAt: Date.now(),
        views: 0,
        likedClientKeys: [],
        comments: [],
    };
    communityStore.posts.push(newPost);
    scheduleSave();
    return toPublicPost(newPost, { includeContent: true });
}

function deletePost(postId, password) {
    const post = findPostOrThrow(postId);
    if (!isPasswordCorrect(password, post.passwordHash)) throw createValidationError('비밀번호가 일치하지 않아요.', 403);
    communityStore.posts = communityStore.posts.filter((candidatePost) => candidatePost.id !== post.id);
    scheduleSave();
    return { deleted: true };
}

function togglePostLike(postId, clientKey) {
    const post = findPostOrThrow(postId);
    const hashedClientKey = hashClientKey(clientKey);
    const likedIndex = post.likedClientKeys.indexOf(hashedClientKey);
    if (likedIndex >= 0) post.likedClientKeys.splice(likedIndex, 1);
    else post.likedClientKeys.push(hashedClientKey);
    scheduleSave();
    return { liked: likedIndex < 0, likeCount: post.likedClientKeys.length };
}

function addComment(postId, requestBody, clientKey) {
    const post = findPostOrThrow(postId);
    const content = String(requestBody.content || '').trim().slice(0, 1000);
    if (!content) throw createValidationError('댓글 내용을 입력해 주세요.');
    const authorFields = readAuthorFields(requestBody);
    assertCooldown(clientKey, 'comment', COMMENT_COOLDOWN_MILLISECONDS);
    const newComment = { id: ++communityStore.lastCommentId, content, ...authorFields, createdAt: Date.now() };
    post.comments.push(newComment);
    scheduleSave();
    return toPublicComment(newComment);
}

function deleteComment(postId, commentId, password) {
    const post = findPostOrThrow(postId);
    const comment = post.comments.find((candidateComment) => candidateComment.id === Number(commentId));
    if (!comment) throw createValidationError('댓글을 찾을 수 없어요.', 404);
    if (!isPasswordCorrect(password, comment.passwordHash)) throw createValidationError('비밀번호가 일치하지 않아요.', 403);
    post.comments = post.comments.filter((candidateComment) => candidateComment.id !== comment.id);
    scheduleSave();
    return { deleted: true };
}

function getLatestPosts(limit = 5) {
    return [...communityStore.posts]
        .sort((firstPost, secondPost) => secondPost.id - firstPost.id)
        .slice(0, limit)
        .map((post) => toPublicPost(post));
}

function seedWelcomePost() {
    communityStore.posts.push({
        id: ++communityStore.lastPostId,
        board: 'free',
        title: 'FCOALWAYS 커뮤니티 오픈! 자유롭게 이야기 나눠요 ⚽',
        content:
            '전적검색, 선수 시세, 강화/현질 시뮬레이터를 쓰다가 궁금한 점이나 팁이 있으면 여기에 남겨주세요.\n\n' +
            '· 로그인 없이 닉네임 + 비밀번호로 작성합니다. (비밀번호는 글 삭제할 때 필요해요)\n' +
            '· 좋아요 5개 이상 받은 글은 인기글 탭에 올라갑니다.\n' +
            '· 욕설, 계정 거래, 불법 프로그램 홍보 글은 삭제됩니다.',
        nickname: '운영자',
        passwordHash: hashPassword(crypto.randomBytes(16).toString('hex')),
        createdAt: Date.now(),
        views: 0,
        likedClientKeys: [],
        comments: [],
    });
    scheduleSave();
}

loadCommunityStore();

module.exports = { BOARDS, listPosts, getPost, createPost, deletePost, togglePostLike, addComment, deleteComment, getLatestPosts };
