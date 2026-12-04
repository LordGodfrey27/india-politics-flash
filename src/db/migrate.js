import { Db, migrate } from './index.js';
import { config } from '../lib/env.js';

const db = new Db(config.databasePath);
const ran = migrate(db);
console.log(ran.length ? `Applied migrations: ${ran.join(', ')}` : 'Database schema is up to date.');
db.close();
