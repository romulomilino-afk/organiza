import pg from 'pg';
const c = new pg.Client({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:5499/postgres' }); await c.connect();
const r = await c.query(process.argv[2]); console.log(JSON.stringify(r.rows ?? r.rowCount).slice(0, 3000)); await c.end();
