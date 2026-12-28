import { db } from '../../server/db.mjs';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Fixture de falha somente em memoria.');
}

db.exec("CREATE TEMP TRIGGER fail_contact_delete BEFORE DELETE ON contacts WHEN OLD.name = 'Lead ficticio falha interna' BEGIN SELECT RAISE(FAIL, 'Falha sintetica de persistencia'); END");
