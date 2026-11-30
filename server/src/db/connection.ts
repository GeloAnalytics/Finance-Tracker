import { Pool, types } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

// pg returns NUMERIC/DECIMAL columns as strings by default (to avoid precision
// loss), which is what made every money field a string-or-number toss-up on
// the client and drove most of the historical NaN bugs. This app has no need
// for arbitrary precision, so parse them as JS numbers at the source instead
// of leaving every caller to defensively parseFloat().
types.setTypeParser(1700 /* NUMERIC */, (val: string) => parseFloat(val));


// DATE columns are calendar dates with no time or zone. pg's default turns them
// into Date objects at server-local midnight, which serializes as a timestamp
// and can shift the day. Keep the plain YYYY-MM-DD string.
types.setTypeParser(1082 /* DATE */, (val: string) => val);

const isProduction = !!process.env.DATABASE_URL;

// Hosted databases require TLS. The certificate is verified when a CA is
// supplied (DB_CA_CERT) or DB_SSL_REJECT_UNAUTHORIZED=true.
function sslConfig() {
  if (process.env.DB_SSL === 'false') return false;
  const ca = process.env.DB_CA_CERT?.replace(/\\n/g, '\n');
  if (ca) return { ca, rejectUnauthorized: true };
  const rejectUnauthorized = process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true';
  if (!rejectUnauthorized) {
    console.warn('⚠️  Database TLS certificate is NOT verified. Set DB_CA_CERT or DB_SSL_REJECT_UNAUTHORIZED=true.');
  }
  return { rejectUnauthorized };
}

const poolConfig: any = isProduction
  ? {
      connectionString: process.env.DATABASE_URL,
      ssl: sslConfig(),
      max: 5,                      // Supabase free-tier friendly
      idleTimeoutMillis: 30000,    // Close idle clients after 30s
      connectionTimeoutMillis: 10000, // Fail fast if DB unreachable
    }
  : {
      host: process.env.DB_HOST || 'localhost',
      port: parseInt(process.env.DB_PORT || '5432'),
      user: process.env.DB_USER || 'postgres',
      password: process.env.DB_PASSWORD || '',
      database: process.env.DB_NAME || 'financewise',
      max: 10,
      connectionTimeoutMillis: 5000,
    };

console.log(`🔌 Database mode: ${isProduction ? 'PRODUCTION (DATABASE_URL)' : 'LOCAL'}`);

const pool = new Pool(poolConfig);

pool.on('connect', () => {
  console.log('📦 Connected to PostgreSQL');
});

pool.on('error', (err) => {
  console.error('❌ PostgreSQL pool error:', err.message);
  // Don't crash — let individual requests handle the failure
});

export default pool;

