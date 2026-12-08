// 간단한 TTL 메모리 캐시 + 동일 요청 중복 방지
const cacheStore = new Map();
const pendingRequests = new Map();
const MAX_CACHE_ENTRIES = 5000;

async function getOrFetch(cacheKey, ttlMilliseconds, fetchValue) {
    const cachedEntry = cacheStore.get(cacheKey);
    if (cachedEntry && cachedEntry.expiresAt > Date.now()) return cachedEntry.value;
    if (pendingRequests.has(cacheKey)) return pendingRequests.get(cacheKey);

    const pendingRequest = (async () => {
        try {
            const value = await fetchValue();
            if (cacheStore.size > MAX_CACHE_ENTRIES) {
                const oldestKey = cacheStore.keys().next().value;
                cacheStore.delete(oldestKey);
            }
            cacheStore.set(cacheKey, { value, expiresAt: Date.now() + ttlMilliseconds });
            return value;
        } finally {
            pendingRequests.delete(cacheKey);
        }
    })();

    pendingRequests.set(cacheKey, pendingRequest);
    return pendingRequest;
}

module.exports = { getOrFetch };
