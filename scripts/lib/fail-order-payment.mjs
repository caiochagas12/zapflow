import '../../server/finance-v3.mjs';
import { db } from '../../server/db.mjs';

db.exec("CREATE TEMP TRIGGER fail_r08_payment BEFORE INSERT ON fin_entry_payments BEGIN SELECT RAISE(FAIL, 'R08 synthetic payment failure'); END");
