import { renderLayout, findElement, requestApi, escapeHtml, formatNumber, localStore, openModal, showToast } from './common.js';

await renderLayout();

const listView = findElement('#community-list-view');
const postView = findElement('#community-post-view');
const boardTabs = findElement('#board-tabs');
const postListElement = findElement('#post-list');
const sortSelect = findElement('#sort-select');
const searchForm = findElement('#search-form');

const ALL_BOARD = { id: 'all', name: '전체' };
const POPULAR_BOARD = { id: 'popular', name: '🔥 인기글' };
let boardList = [];
const listState = { board: 'all', sort: 'latest', query: '', page: 1 };

// 내가 쓴 닉네임은 다음 글쓰기에 미리 채워둔다 (비밀번호는 저장하지 않음)
const getSavedWriterNickname = () => localStore.get('writer', '');

/** 작성 시각을 "n분 전" / 날짜로 */
function formatPostTime(timestamp) {
    const elapsedSeconds = (Date.now() - timestamp) / 1000;
    if (elapsedSeconds < 60) return '방금 전';
    if (elapsedSeconds < 3600) return `${Math.floor(elapsedSeconds / 60)}분 전`;
    if (elapsedSeconds < 86400) return `${Math.floor(elapsedSeconds / 3600)}시간 전`;
    const postDate = new Date(timestamp);
    return `${postDate.getFullYear()}.${String(postDate.getMonth() + 1).padStart(2, '0')}.${String(postDate.getDate()).padStart(2, '0')}`;
}

const getBoardName = (boardId) => boardList.find((board) => board.id === boardId)?.name || '자유';
const toMultilineHtml = (text) => escapeHtml(text).replace(/\n/g, '<br>');

// ---------- 목록 ----------
function renderBoardTabs() {
    boardTabs.innerHTML = [ALL_BOARD, POPULAR_BOARD, ...boardList]
        .map((board) => `<button type="button" class="${board.id === listState.board ? 'on' : ''}" data-board="${board.id}">${escapeHtml(board.name)}</button>`)
        .join('');
}

async function loadPostList() {
    const urlParams = new URLSearchParams({ board: listState.board, sort: listState.sort, q: listState.query, page: listState.page });
    history.replaceState(null, '', `/community?board=${listState.board}${listState.page > 1 ? `&page=${listState.page}` : ''}`);
    postListElement.innerHTML = '<div class="skeleton" style="height:300px"></div>';
    try {
        const postPage = await requestApi(`/api/community/posts?${urlParams}`);
        boardList = postPage.boards;
        renderBoardTabs();
        renderPostList(postPage);
    } catch (error) {
        postListElement.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
    }
}

function renderPostList({ posts, page, totalPages, totalCount }) {
    if (!posts.length) {
        postListElement.innerHTML = `<div class="empty"><div class="big">📝</div>${listState.query ? '검색 결과가 없어요.' : '아직 글이 없어요. 첫 글을 남겨보세요!'}</div>`;
        findElement('#pager').innerHTML = '';
        return;
    }
    postListElement.innerHTML = posts
        .map(
            (post) => `<a class="post-item" href="/community?id=${post.id}" data-post-id="${post.id}">
                <div class="post-main">
                    <div class="post-title"><span class="board-tag">${escapeHtml(getBoardName(post.board))}</span>${escapeHtml(post.title)}
                        ${post.commentCount ? `<span class="cm-count">[${post.commentCount}]</span>` : ''}
                        ${post.likeCount >= 5 ? '<span class="hot-tag">HOT</span>' : ''}</div>
                    <div class="post-preview dim">${escapeHtml(post.preview)}</div>
                </div>
                <div class="post-meta">
                    <span class="writer">${escapeHtml(post.nickname)}</span>
                    <span>${formatPostTime(post.createdAt)}</span>
                    <span>👁 ${formatNumber(post.views)}</span>
                    <span class="${post.likeCount ? 'liked' : ''}">♥ ${post.likeCount}</span>
                </div>
            </a>`,
        )
        .join('');
    renderPager(page, totalPages, totalCount);
}

function renderPager(currentPage, totalPages) {
    const pagerElement = findElement('#pager');
    if (totalPages <= 1) {
        pagerElement.innerHTML = '';
        return;
    }
    const firstVisiblePage = Math.max(1, Math.min(currentPage - 2, totalPages - 4));
    const visiblePages = Array.from({ length: Math.min(5, totalPages) }, (_, offset) => firstVisiblePage + offset);
    pagerElement.innerHTML = `
        <button class="btn sm" data-page="${currentPage - 1}" ${currentPage <= 1 ? 'disabled' : ''}>‹</button>
        ${visiblePages.map((pageNumber) => `<button class="btn sm ${pageNumber === currentPage ? 'primary' : ''}" data-page="${pageNumber}">${pageNumber}</button>`).join('')}
        <button class="btn sm" data-page="${currentPage + 1}" ${currentPage >= totalPages ? 'disabled' : ''}>›</button>`;
}

boardTabs.addEventListener('click', (event) => {
    const boardButton = event.target.closest('[data-board]');
    if (!boardButton) return;
    Object.assign(listState, { board: boardButton.dataset.board, page: 1 });
    loadPostList();
});
sortSelect.addEventListener('change', () => {
    Object.assign(listState, { sort: sortSelect.value, page: 1 });
    loadPostList();
});
searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    Object.assign(listState, { query: searchForm.query.value.trim(), page: 1 });
    loadPostList();
});
findElement('#pager').addEventListener('click', (event) => {
    const pageButton = event.target.closest('[data-page]');
    if (!pageButton || pageButton.disabled) return;
    listState.page = Number(pageButton.dataset.page);
    loadPostList();
    window.scrollTo({ top: 0, behavior: 'smooth' });
});
postListElement.addEventListener('click', (event) => {
    const postLink = event.target.closest('[data-post-id]');
    if (!postLink || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    history.pushState(null, '', `/community?id=${postLink.dataset.postId}`);
    showPost(Number(postLink.dataset.postId));
});

// ---------- 게시글 상세 ----------
async function showPost(postId) {
    listView.classList.add('hide');
    postView.classList.remove('hide');
    postView.innerHTML = '<div class="skeleton" style="height:360px"></div>';
    window.scrollTo({ top: 0 });
    let post;
    try {
        post = await requestApi(`/api/community/posts/${postId}`);
    } catch (error) {
        postView.innerHTML = `<div class="card empty">${escapeHtml(error.message)}<br><button class="btn sm" style="margin-top:12px" data-back>목록으로</button></div>`;
        return;
    }
    renderPostDetail(post);
}

function renderPostDetail(post) {
    document.title = `${post.title} — FCOALWAYS 커뮤니티`;
    const hasLiked = localStore.get('liked', []).includes(post.id);
    postView.innerHTML = `
        <button class="back-link" data-back style="background:none;border:0;cursor:pointer;padding:0">‹ 목록으로</button>
        <article class="card post-detail">
            <div class="board-tag">${escapeHtml(getBoardName(post.board))}</div>
            <h2 class="post-detail-title">${escapeHtml(post.title)}</h2>
            <div class="post-meta"><span class="writer">${escapeHtml(post.nickname)}</span><span>${formatPostTime(post.createdAt)}</span><span>👁 ${formatNumber(post.views)}</span></div>
            <div class="post-content">${toMultilineHtml(post.content)}</div>
            <div class="row post-actions">
                <button class="btn like-btn ${hasLiked ? 'on' : ''}" id="like-button">♥ 좋아요 <b class="num" id="like-count">${post.likeCount}</b></button>
                <span class="spacer"></span>
                <button class="btn sm ghost" id="copy-post-link">🔗 공유</button>
                <button class="btn sm ghost" id="delete-post">삭제</button>
            </div>
        </article>
        <section class="card" style="margin-top:14px">
            <div class="card-title">댓글 <small>${post.comments.length}개</small></div>
            <div class="comment-list">${
                post.comments.length
                    ? post.comments
                          .map(
                              (comment) => `<div class="comment">
                                <div class="comment-head"><b>${escapeHtml(comment.nickname)}</b><span class="dim">${formatPostTime(comment.createdAt)}</span>
                                    <button class="link-btn dim" data-delete-comment="${comment.id}">삭제</button></div>
                                <div class="comment-body">${toMultilineHtml(comment.content)}</div>
                            </div>`,
                          )
                          .join('')
                    : '<div class="dim" style="padding:8px 0 14px">첫 댓글을 남겨보세요.</div>'
            }</div>
            <form class="comment-form" id="comment-form">
                <div class="row" style="gap:6px">
                    <input class="input sm" name="nickname" placeholder="닉네임" maxlength="12" value="${escapeHtml(getSavedWriterNickname())}" required>
                    <input class="input sm" name="password" type="password" placeholder="비밀번호 (4자+)" minlength="4" required autocomplete="new-password">
                </div>
                <textarea class="input textarea" name="content" placeholder="댓글을 입력하세요" maxlength="1000" required></textarea>
                <button class="btn primary sm">댓글 등록</button>
            </form>
        </section>`;

    findElement('#like-button', postView).onclick = async (event) => {
        const likeButton = event.currentTarget;
        try {
            const likeResult = await requestApi(`/api/community/posts/${post.id}/like`, { method: 'POST' });
            const likedPostIds = localStore.get('liked', []).filter((likedPostId) => likedPostId !== post.id);
            if (likeResult.liked) likedPostIds.push(post.id);
            localStore.set('liked', likedPostIds.slice(-500));
            likeButton.classList.toggle('on', likeResult.liked);
            findElement('#like-count', postView).textContent = likeResult.likeCount;
        } catch (error) {
            showToast(error.message);
        }
    };
    findElement('#copy-post-link', postView).onclick = async () => {
        try {
            await navigator.clipboard.writeText(location.href);
            showToast('링크를 복사했어요');
        } catch {
            showToast(location.href);
        }
    };
    findElement('#delete-post', postView).onclick = () =>
        askPassword('게시글 삭제', async (password) => {
            await requestApi(`/api/community/posts/${post.id}`, { method: 'DELETE', body: { password } });
            showToast('게시글을 삭제했어요');
            goBackToList();
        });
    postView.querySelector('.comment-list').addEventListener('click', (event) => {
        const deleteButton = event.target.closest('[data-delete-comment]');
        if (!deleteButton) return;
        askPassword('댓글 삭제', async (password) => {
            await requestApi(`/api/community/posts/${post.id}/comments/${deleteButton.dataset.deleteComment}`, { method: 'DELETE', body: { password } });
            showToast('댓글을 삭제했어요');
            reloadPostWithoutView(post.id);
        });
    });
    findElement('#comment-form', postView).addEventListener('submit', async (event) => {
        event.preventDefault();
        const commentForm = event.currentTarget;
        const submitButton = commentForm.querySelector('button');
        submitButton.disabled = true;
        try {
            await requestApi(`/api/community/posts/${post.id}/comments`, {
                method: 'POST',
                body: { nickname: commentForm.nickname.value, password: commentForm.password.value, content: commentForm.content.value },
            });
            localStore.set('writer', commentForm.nickname.value.trim());
            reloadPostWithoutView(post.id);
        } catch (error) {
            showToast(error.message);
            submitButton.disabled = false;
        }
    });
}

async function reloadPostWithoutView(postId) {
    try {
        renderPostDetail(await requestApi(`/api/community/posts/${postId}?view=0`));
    } catch (error) {
        showToast(error.message);
    }
}

function askPassword(title, onConfirm) {
    const { bodyElement, closeModal } = openModal(
        title,
        `<form class="grid" id="password-form" style="gap:10px">
            <input class="input" type="password" name="password" placeholder="작성할 때 입력한 비밀번호" required autocomplete="current-password">
            <button class="btn primary">확인</button>
        </form>`,
    );
    const passwordForm = findElement('#password-form', bodyElement);
    setTimeout(() => passwordForm.password.focus(), 30);
    passwordForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        try {
            await onConfirm(passwordForm.password.value);
            closeModal();
        } catch (error) {
            showToast(error.message);
        }
    });
}

function goBackToList() {
    history.pushState(null, '', '/community');
    postView.classList.add('hide');
    listView.classList.remove('hide');
    document.title = '커뮤니티 — FCOALWAYS';
    loadPostList();
}
postView.addEventListener('click', (event) => {
    if (event.target.closest('[data-back]')) goBackToList();
});

// ---------- 글쓰기 ----------
findElement('#write-button').onclick = () => {
    const writableBoards = boardList.length ? boardList : [{ id: 'free', name: '자유' }];
    const defaultBoard = writableBoards.some((board) => board.id === listState.board) ? listState.board : 'free';
    const { bodyElement, closeModal } = openModal(
        '✏️ 글쓰기',
        `<form class="grid write-form" id="write-form" style="gap:10px">
            <select class="select" name="board">${writableBoards
                .map((board) => `<option value="${board.id}" ${board.id === defaultBoard ? 'selected' : ''}>${escapeHtml(board.name)}${board.description ? ' — ' + escapeHtml(board.description) : ''}</option>`)
                .join('')}</select>
            <input class="input" name="title" placeholder="제목 (2~60자)" maxlength="60" required>
            <textarea class="input textarea tall" name="content" placeholder="내용을 입력하세요. 스쿼드 공유 링크나 전적 링크를 붙여도 좋아요." maxlength="5000" required></textarea>
            <div class="row" style="gap:8px">
                <input class="input" name="nickname" placeholder="닉네임" maxlength="12" value="${escapeHtml(getSavedWriterNickname())}" required style="flex:1">
                <input class="input" name="password" type="password" placeholder="비밀번호 (삭제용)" minlength="4" required autocomplete="new-password" style="flex:1">
            </div>
            <p class="dim tiny" style="margin:0">욕설·계정 거래·불법 프로그램 홍보 글은 삭제될 수 있어요. 비밀번호는 암호화되어 저장됩니다.</p>
            <button class="btn primary">등록하기</button>
        </form>`,
    );
    const writeForm = findElement('#write-form', bodyElement);
    writeForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const submitButton = writeForm.querySelector('button.primary');
        submitButton.disabled = true;
        try {
            const createdPost = await requestApi('/api/community/posts', {
                method: 'POST',
                body: {
                    board: writeForm.board.value,
                    title: writeForm.title.value,
                    content: writeForm.content.value,
                    nickname: writeForm.nickname.value,
                    password: writeForm.password.value,
                },
            });
            localStore.set('writer', writeForm.nickname.value.trim());
            closeModal();
            showToast('글을 등록했어요');
            history.pushState(null, '', `/community?id=${createdPost.id}`);
            renderPostDetail(createdPost);
            listView.classList.add('hide');
            postView.classList.remove('hide');
        } catch (error) {
            showToast(error.message);
            submitButton.disabled = false;
        }
    });
};

// ---------- 시작 / 뒤로가기 ----------
function routeFromUrl() {
    const urlParams = new URLSearchParams(location.search);
    const postId = Number(urlParams.get('id'));
    if (postId) {
        showPost(postId);
        return;
    }
    postView.classList.add('hide');
    listView.classList.remove('hide');
    listState.board = urlParams.get('board') || 'all';
    listState.page = Number(urlParams.get('page')) || 1;
    loadPostList();
}
window.addEventListener('popstate', routeFromUrl);

// 게시판 이름을 먼저 알아야 상세 화면에 표시할 수 있어서 목록 메타를 1회 로딩
try {
    boardList = (await requestApi('/api/community/posts?page=1')).boards;
} catch {}
renderBoardTabs();
routeFromUrl();
