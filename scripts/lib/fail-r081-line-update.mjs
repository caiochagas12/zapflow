import '../../server/order-lines.mjs';
import { db } from '../../server/db.mjs';

db.exec("CREATE TEMP TRIGGER fail_r081_line_update BEFORE UPDATE OF unit_price_cents ON order_lines WHEN NEW.item_name = 'Rollback trigger' AND (SELECT op_stage FROM orders WHERE id = NEW.order_id) = 'preparo' BEGIN SELECT RAISE(FAIL, 'R08.1B synthetic line update failure after move'); END");
