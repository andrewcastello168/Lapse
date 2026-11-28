// Read-only ACL metadata only; never reads queue headers, bodies or Vault values.
import { connect } from '../src/database/connection.mjs';
const db = connect();
try {
  await db.transaction(async (trx) => {
    await trx.raw('SET TRANSACTION READ ONLY');
    await trx.raw("SET LOCAL statement_timeout = '10000ms'");
    const tables = await trx.raw(`
      SELECT c.relname AS object,pg_get_userbyid(c.relowner) AS owner,
        c.relacl::text AS acl
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='net' AND c.relname IN ('http_request_queue','_http_response')`);
    console.log('Queue table ACLs:', tables.rows);
    const columns = await trx.raw(`
      SELECT c.relname AS object,a.attname AS column,a.attacl::text AS acl
      FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='net' AND c.relname IN ('http_request_queue','_http_response')
        AND a.attnum>0 AND NOT a.attisdropped AND a.attacl IS NOT NULL`);
    console.log('Queue column ACLs:', columns.rows);
    const roles = await trx.raw(`
      SELECT r.rolname AS role,r.rolsuper,r.rolinherit,
        parent.rolname AS member_of,m.inherit_option
      FROM pg_roles r LEFT JOIN pg_auth_members m ON m.member=r.oid
      LEFT JOIN pg_roles parent ON parent.oid=m.roleid
      WHERE r.rolname IN ('anon','authenticated','postgres','service_role')
      ORDER BY r.rolname,parent.rolname`);
    console.log('Relevant role membership:', roles.rows);
    const grants = await trx.raw(`
      SELECT c.relname AS object,pg_get_userbyid(a.grantor) AS grantor,
        CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END AS grantee,
        a.privilege_type,a.is_grantable
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl,acldefault('r',c.relowner))) a
      WHERE n.nspname='net' AND c.relname IN ('http_request_queue','_http_response')
      ORDER BY c.relname,grantee,a.privilege_type`);
    console.log('Queue effective table grant sources:', grants.rows);
    const triggers = await trx.raw(`
      SELECT e.evtname AS name,e.evtevent AS event,e.evtenabled AS enabled,e.evttags AS tags,
        n.nspname AS function_schema,p.proname AS function_name
      FROM pg_event_trigger e JOIN pg_proc p ON p.oid=e.evtfoid
      JOIN pg_namespace n ON n.oid=p.pronamespace ORDER BY e.evtname`);
    console.log('DDL event trigger metadata:', triggers.rows);
    const settings = await trx.raw(`
      SELECT COALESCE(array_agg(setting) FILTER (WHERE setting LIKE 'pgrst.db_schemas=%'),ARRAY[]::text[]) AS exposed_schema_settings
      FROM pg_db_role_setting r CROSS JOIN LATERAL unnest(r.setconfig) setting
      WHERE r.setrole=(SELECT oid FROM pg_roles WHERE rolname='authenticator')`);
    console.log('PostgREST schema settings:', settings.rows[0]);
    const loginRoles = await trx.raw(`
      SELECT rolname AS role,rolcanlogin AS can_login FROM pg_roles
      WHERE rolcanlogin OR rolname IN ('anon','authenticated','service_role')
      ORDER BY rolname`);
    console.log(
      'Database login boundary (review any non-platform login role):',
      loginRoles.rows,
    );
    const worker = await trx.raw(`
      SELECT usename AS role,backend_type FROM pg_stat_activity
      WHERE backend_type LIKE 'pg_net%'`);
    console.log('pg_net worker role:', worker.rows);
  });
} catch (error) {
  console.error('Scheduler permission audit failed:', error.code ?? error.name);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
