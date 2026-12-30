BEGIN;
SELECT plan(38);

SELECT is(
    public.affiliate_request_submit(
        'shopee', 'https://shopee.com.br/product/queue-dedupe/1', repeat('a', 64),
        repeat('1', 64), 3600, 5, 20
    )->>'status',
    'pending',
    'first product request enters the queue'
);

SELECT is(
    public.affiliate_request_submit(
        'shopee', 'https://shopee.com.br/product/queue-dedupe/1', repeat('b', 64),
        repeat('2', 64), 3600, 5, 20
    )->>'status',
    'pending',
    'duplicate product request shares its open queue item'
);

SELECT is(
    (SELECT count(DISTINCT id)::INTEGER FROM public.affiliate_requests
     WHERE platform = 'shopee' AND source_url = 'https://shopee.com.br/product/queue-dedupe/1'),
    1,
    'deduplicated submissions retain one queue item'
);

SELECT is(
    public.affiliate_request_claim('shopee', repeat('c', 64), 300)->>'status',
    'claimed',
    'deduplicated queue item can be claimed'
);

SELECT is(
    public.affiliate_request_complete(
        (SELECT id FROM public.affiliate_requests
         WHERE platform = 'shopee' AND source_url = 'https://shopee.com.br/product/queue-dedupe/1'),
        repeat('c', 64), 'https://shopee.com.br/u/queue-dedupe-owner-link', 'shopee'
    )->>'status',
    'ready',
    'valid lease completes the deduplicated request'
);

SELECT is(
    public.affiliate_request_status(repeat('a', 64))->>'affiliateUrl',
    'https://shopee.com.br/u/queue-dedupe-owner-link',
    'original capability resolves to the completed owner link'
);

SELECT is(
    public.affiliate_request_status(repeat('b', 64))->>'affiliateUrl',
    'https://shopee.com.br/u/queue-dedupe-owner-link',
    'deduplicated capability resolves to the completed owner link'
);

SELECT throws_ok(
    $$SELECT public.affiliate_request_complete(
        (SELECT id FROM public.affiliate_requests
         WHERE platform = 'shopee' AND source_url = 'https://shopee.com.br/product/queue-dedupe/1'),
        repeat('c', 64), 'https://shopee.com.br/u/another-link', 'shopee')$$,
    '40001', 'stale or mismatched lease',
    'completed lease cannot be replayed'
);

SELECT is(
    public.affiliate_request_submit(
        'hotmart', 'https://hotmart.com/pt-br/products/queue-lease/1', repeat('d', 64),
        repeat('3', 64), 3600, 5, 20
    )->>'status',
    'pending',
    'lease regression request enters the queue'
);

SELECT is(
    public.affiliate_request_claim('hotmart', repeat('e', 64), 300)->>'status',
    'claimed',
    'lease regression request can be claimed'
);

SELECT is(
    public.affiliate_request_release(
        (SELECT id FROM public.affiliate_requests
         WHERE platform = 'hotmart' AND source_url = 'https://hotmart.com/pt-br/products/queue-lease/1'),
        repeat('e', 64), 'hotmart'
    )->>'status',
    'pending',
    'valid lease releases the request back to pending'
);

SELECT throws_ok(
    $$SELECT public.affiliate_request_complete(
        (SELECT id FROM public.affiliate_requests
         WHERE platform = 'hotmart' AND source_url = 'https://hotmart.com/pt-br/products/queue-lease/1'),
        repeat('e', 64), 'https://go.hotmart.com/LEASE1', 'hotmart')$$,
    '40001', 'stale or mismatched lease',
    'released lease cannot complete the request'
);

SELECT is(
    public.affiliate_request_claim('hotmart', repeat('f', 64), 300)->>'status',
    'claimed',
    'released request can be claimed with a fresh lease'
);

SELECT throws_ok(
    $$SELECT public.affiliate_request_complete(
        (SELECT id FROM public.affiliate_requests
         WHERE platform = 'hotmart' AND source_url = 'https://hotmart.com/pt-br/products/queue-lease/1'),
        repeat('e', 64), 'https://go.hotmart.com/LEASE1', 'hotmart')$$,
    '40001', 'stale or mismatched lease',
    'previous lease cannot complete after a fresh claim'
);

SELECT throws_ok(
    $$SELECT public.affiliate_request_complete(
        (SELECT id FROM public.affiliate_requests
         WHERE platform = 'hotmart' AND source_url = 'https://hotmart.com/pt-br/products/queue-lease/1'),
        repeat('f', 64), 'https://go.hotmart.com/LEASE1', 'shopee')$$,
    '40001', 'stale or mismatched lease',
    'operator cannot complete a lease across platforms'
);

UPDATE public.affiliate_requests
SET lease_expires_at = NOW() - INTERVAL '1 second'
WHERE platform = 'hotmart' AND source_url = 'https://hotmart.com/pt-br/products/queue-lease/1';

SELECT throws_ok(
    $$SELECT public.affiliate_request_complete(
        (SELECT id FROM public.affiliate_requests
         WHERE platform = 'hotmart' AND source_url = 'https://hotmart.com/pt-br/products/queue-lease/1'),
        repeat('f', 64), 'https://go.hotmart.com/LEASE1', 'hotmart')$$,
    '40001', 'stale or mismatched lease',
    'expired lease cannot complete the request'
);

SELECT is(
    public.affiliate_request_claim('hotmart', repeat('9', 64), 300)->>'status',
    'claimed',
    'expired lease is returned to the queue and replaced'
);

SELECT throws_ok(
    $$SELECT public.affiliate_request_complete(
        (SELECT id FROM public.affiliate_requests
         WHERE platform = 'hotmart' AND source_url = 'https://hotmart.com/pt-br/products/queue-lease/1'),
        repeat('f', 64), 'https://go.hotmart.com/LEASE1', 'hotmart')$$,
    '40001', 'stale or mismatched lease',
    'expired lease cannot complete after a fresh claim'
);

SELECT is(
    public.affiliate_request_complete(
        (SELECT id FROM public.affiliate_requests
         WHERE platform = 'hotmart' AND source_url = 'https://hotmart.com/pt-br/products/queue-lease/1'),
        repeat('9', 64), 'https://go.hotmart.com/LEASE1', 'hotmart'
    )->>'status',
    'ready',
    'fresh matching lease remains valid after rejected attempts'
);

SELECT is(
    public.affiliate_request_submit(
        'aliexpress', 'https://www.aliexpress.com/item/1005001234567890.html', repeat('1', 64),
        repeat('4', 64), 3600, 5, 20
    )->>'status',
    'pending',
    'platform lease regression request enters the queue'
);

SELECT is(
    public.affiliate_request_claim('aliexpress', repeat('2', 64), 300)->>'status',
    'claimed',
    'platform lease regression request can be claimed'
);

SELECT throws_ok(
    $$SELECT public.affiliate_request_release(
        (SELECT id FROM public.affiliate_requests
         WHERE platform = 'aliexpress' AND source_url = 'https://www.aliexpress.com/item/1005001234567890.html'),
        repeat('2', 64), 'shopee')$$,
    '40001', 'stale or mismatched lease',
    'operator cannot release a lease across platforms'
);

SELECT is(
    public.affiliate_request_submit(
        'mercado-livre', 'https://www.mercadolivre.com.br/p/MLB1234567890', repeat('3', 64),
        repeat('5', 64), 3600, 5, 20
    )->>'status',
    'pending',
    'mapping revoke regression request enters the queue'
);

SELECT is(
    public.affiliate_request_register(
        'mercado-livre', 'https://www.mercadolivre.com.br/p/MLB1234567890',
        'https://www.mercadolivre.com.br/sec/queue-invariants-owner-link', 'mercado-livre'
    )->>'status',
    'active',
    'register resolves existing requests against the exact mapping'
);

SELECT is(
    public.affiliate_request_status(repeat('3', 64))->>'affiliateUrl',
    'https://www.mercadolivre.com.br/sec/queue-invariants-owner-link',
    'existing request capability resolves after mapping registration'
);

SELECT is(
    public.affiliate_request_submit(
        'mercado-livre', 'https://www.mercadolivre.com.br/p/MLB1234567890', repeat('4', 64),
        repeat('6', 64), 3600, 5, 20
    )->>'status',
    'ready',
    'active mapping returns an immediate hit'
);

SELECT is(
    public.affiliate_request_revoke(
        'mercado-livre', 'https://www.mercadolivre.com.br/p/MLB1234567890', 'mercado-livre'
    )->>'status',
    'revoked',
    'owner can revoke the exact platform mapping'
);

SELECT is(
    public.affiliate_request_status(repeat('3', 64))->>'status',
    'revoked',
    'revoking mapping removes access through older request capabilities'
);

SELECT is(
    public.affiliate_request_status(repeat('3', 64))->>'affiliateUrl',
    NULL,
    'revoked capability no longer exposes the old affiliate URL'
);

SELECT is(
    public.affiliate_request_submit(
        'mercado-livre', 'https://www.mercadolivre.com.br/p/MLB1234567890', repeat('5', 64),
        repeat('7', 64), 3600, 5, 20
    )->>'status',
    'pending',
    'revoked mapping no longer returns an immediate hit'
);

SELECT is(
    public.affiliate_request_submit(
        'shopee', 'https://shopee.com.br/product/queue-expiry/1', repeat('6', 64),
        repeat('8', 64), 3600, 5, 20
    )->>'status',
    'pending',
    'expiry regression request enters the queue'
);

UPDATE public.affiliate_requests
SET expires_at = NOW() - INTERVAL '1 second'
WHERE capability_hash = repeat('6', 64);

UPDATE public.affiliate_request_capabilities
SET expires_at = NOW() - INTERVAL '1 second'
WHERE capability_hash = repeat('6', 64);

SELECT is(
    public.affiliate_request_status(repeat('6', 64))->>'status',
    'expired',
    'expired capability is not accepted as active status access'
);

SELECT is(
    (SELECT pending_count FROM public.affiliate_request_rate_limits
     WHERE platform = 'shopee' AND client_hash = ''),
    0,
    'expiry releases the global queue counter'
);

SELECT is(
    (SELECT pending_count FROM public.affiliate_request_rate_limits
     WHERE platform = 'shopee' AND client_hash = repeat('8', 64)),
    0,
    'expiry releases the per-client queue counter'
);

SELECT is(
    public.affiliate_request_submit(
        'aliexpress', 'https://www.aliexpress.com/item/1005001234567891.html', repeat('7', 64),
        repeat('9', 64), 3600, 1, 20
    )->>'status',
    'pending',
    'first request within per-client cap is accepted'
);

SELECT throws_ok(
    $$SELECT public.affiliate_request_submit(
        'aliexpress', 'https://www.aliexpress.com/item/1005001234567892.html', repeat('8', 64),
        repeat('9', 64), 3600, 1, 20)$$,
    '53400', 'affiliate request rate limit exceeded for platform aliexpress',
    'per-client pending cap rejects an additional product'
);

SELECT is(
    public.affiliate_request_submit(
        'hotmart', 'https://hotmart.com/pt-br/products/queue-global-cap/1', repeat('9', 64),
        repeat('a', 64), 3600, 5, 1
    )->>'status',
    'pending',
    'first request within global queue cap is accepted'
);

SELECT throws_ok(
    $$SELECT public.affiliate_request_submit(
        'hotmart', 'https://hotmart.com/pt-br/products/queue-global-cap/2', repeat('b', 64),
        repeat('b', 64), 3600, 5, 1)$$,
    '53400', 'affiliate request rate limit exceeded for platform hotmart',
    'global platform queue cap rejects an additional product'
);

SELECT * FROM finish();
ROLLBACK;
