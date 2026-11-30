import pool from './connection';
import { initializeDatabase } from './init';

// `npm run db:init`: the same bootstrap the server runs at startup.
initializeDatabase()
  .catch(err => {
    console.error('❌ Database initialization failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
