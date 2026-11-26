const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
require('dotenv').config({ path: path.resolve(__dirname, '.env'), override: true });
const mysql = require('mysql2/promise');

const dbHost = process.env.WA_DB_HOST || process.env.DB_HOST || '127.0.0.1';
const dbUser = process.env.WA_DB_USERNAME || process.env.DB_USERNAME || 'root';
const dbPassword = process.env.WA_DB_PASSWORD ?? process.env.DB_PASSWORD ?? '';
const dbName = process.env.WA_DB_DATABASE || process.env.DB_DATABASE || 'railway';

// Prioritaskan port 3307 (Docker MySQL raptika_mysql di host) lalu fallback ke 3306 (MySQL lokal)
const candidatePorts = Array.from(
    new Set([
        Number(process.env.WA_DB_PORT) || null,
        3307,
        Number(process.env.DB_PORT) || 3306,
        3306,
    ].filter(Boolean))
);

const pools = new Map();
let activePort = candidatePorts[0] || 3307;

function getPoolForPort(port) {
    if (!pools.has(port)) {
        pools.set(
            port,
            mysql.createPool({
                host: dbHost === 'db' ? '127.0.0.1' : dbHost,
                port,
                user: dbUser,
                password: dbPassword,
                database: dbName,
                waitForConnections: true,
                connectionLimit: 5,
                connectTimeout: 4000,
            })
        );
    }
    return pools.get(port);
}

async function query(sql, params = []) {
    const portsToTry = [activePort, ...candidatePorts.filter((p) => p !== activePort)];
    let lastError = null;

    for (const port of portsToTry) {
        try {
            const pool = getPoolForPort(port);
            const result = await pool.query(sql, params);
            if (activePort !== port) {
                activePort = port;
                console.log(`✅ [WA-Bot DB] Terhubung ke MySQL pada port ${port} (database: ${dbName})`);
            }
            return result;
        } catch (err) {
            lastError = err;
            const isConnErr =
                err.code === 'ECONNREFUSED' ||
                err.code === 'ETIMEDOUT' ||
                err.code === 'ENOTFOUND' ||
                err.code === 'PROTOCOL_CONNECTION_LOST';
            if (!isConnErr) {
                throw err;
            }
        }
    }

    throw lastError || new Error('Gagal terhubung ke database MySQL Aptika Tools');
}

function getActiveDbInfo() {
    return {
        host: dbHost === 'db' ? '127.0.0.1' : dbHost,
        port: activePort,
        database: dbName,
    };
}

module.exports = {
    query,
    getActiveDbInfo,
};
