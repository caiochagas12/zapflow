import '../../server/order-lines.mjs';
import { db } from '../../server/db.mjs';

db.exec("CREATE TEMP TRIGGER keep_r09_new_line_legacy BEFORE UPDATE OF production_stage ON order_lines WHEN NEW.item_name = 'Nullable new line' AND OLD.production_stage IS NULL AND NEW.production_stage IS NOT NULL AND NEW.updated_at=OLD.updated_at BEGIN SELECT RAISE(IGNORE); END");
