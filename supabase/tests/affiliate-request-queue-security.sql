BEGIN;
SELECT plan(6);

SELECT ok(
    (
        SELECT count(*) = 4 AND bool_and(c.relrowsecurity)
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname IN (
              'affiliate_mappings',
              'affiliate_requests',
              'affiliate_request_rate_limits',
              'affiliate_request_capabilities'
          )
    ),
    'RLS is enabled on every private affiliate table'
);

SELECT ok(
    NOT EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
            'public.affiliate_mappings',
            'public.affiliate_requests',
            'public.affiliate_request_rate_limits',
            'public.affiliate_request_capabilities'
        ]) AS tables(table_name)
        CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS privileges(privilege)
        WHERE has_table_privilege('anon', table_name, privilege)
    ),
    'anon has no direct privileges on private affiliate tables'
);

SELECT ok(
    NOT EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
            'public.affiliate_mappings',
            'public.affiliate_requests',
            'public.affiliate_request_rate_limits',
            'public.affiliate_request_capabilities'
        ]) AS tables(table_name)
        CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS privileges(privilege)
        WHERE has_table_privilege('authenticated', table_name, privilege)
    ),
    'authenticated has no direct privileges on private affiliate tables'
);

SELECT ok(
    (
        SELECT count(*) = 4
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename IN (
              'affiliate_mappings',
              'affiliate_requests',
              'affiliate_request_rate_limits',
              'affiliate_request_capabilities'
          )
          AND lower(trim(both '()' FROM qual)) = 'false'
          AND lower(trim(both '()' FROM with_check)) = 'false'
          AND cmd = 'ALL'
    ),
    'all private affiliate tables have deny-all policies'
);

SELECT ok(
    NOT EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
            'public.affiliate_request_expire_stale(text)'::regprocedure,
            'public.affiliate_request_release_stale_leases(text)'::regprocedure,
            'public.affiliate_request_submit(text,text,text,text,integer,integer,integer)'::regprocedure,
            'public.affiliate_request_status(text)'::regprocedure,
            'public.affiliate_request_claim(text,text,integer)'::regprocedure,
            'public.affiliate_request_complete(uuid,text,text,text)'::regprocedure,
            'public.affiliate_request_release(uuid,text,text)'::regprocedure,
            'public.affiliate_request_reject(uuid,text,text)'::regprocedure,
            'public.affiliate_request_register(text,text,text,text)'::regprocedure,
            'public.affiliate_request_revoke(text,text,text)'::regprocedure
        ]) AS functions(signature)
        WHERE has_function_privilege('anon', signature, 'EXECUTE')
           OR has_function_privilege('authenticated', signature, 'EXECUTE')
    ),
    'only the service role can execute affiliate queue functions'
);

SELECT ok(
    NOT EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
            'public.affiliate_request_expire_stale(text)'::regprocedure,
            'public.affiliate_request_release_stale_leases(text)'::regprocedure,
            'public.affiliate_request_submit(text,text,text,text,integer,integer,integer)'::regprocedure,
            'public.affiliate_request_status(text)'::regprocedure,
            'public.affiliate_request_claim(text,text,integer)'::regprocedure,
            'public.affiliate_request_complete(uuid,text,text,text)'::regprocedure,
            'public.affiliate_request_release(uuid,text,text)'::regprocedure,
            'public.affiliate_request_reject(uuid,text,text)'::regprocedure,
            'public.affiliate_request_register(text,text,text,text)'::regprocedure,
            'public.affiliate_request_revoke(text,text,text)'::regprocedure
        ]) AS functions(signature)
        WHERE NOT has_function_privilege('service_role', signature, 'EXECUTE')
    ),
    'service role can execute the queue functions'
);

SELECT * FROM finish();
ROLLBACK;
