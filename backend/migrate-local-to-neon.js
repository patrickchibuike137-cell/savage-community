'use strict';

require('dotenv').config();

const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const DB_FILE = path.join(__dirname, 'db.json');

if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is missing.');
    process.exit(1);
}

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});

async function migrate() {
    const client = await pool.connect();

    try {
        if (!fs.existsSync(DB_FILE)) {
            throw new Error('backend/db.json was not found.');
        }

        const db = JSON.parse(
            fs.readFileSync(DB_FILE, 'utf8')
        );

        const users = Array.isArray(db.users) ? db.users : [];
        const goods = Array.isArray(db.goods) ? db.goods : [];

        let importedUsers = 0;
        let skippedUsers = 0;
        let importedGoods = 0;
        let skippedGoods = 0;

        await client.query('BEGIN');

        // MIGRATE USERS FIRST

        for (const user of users) {

            const passwordHash =
                user.passwordHash ||
                user.password_hash ||
                (
                    typeof user.password === 'string' &&
                    /^\$2[aby]\$/.test(user.password)
                        ? user.password
                        : null
                );

            if (!passwordHash || !/^\$2[aby]\$/.test(passwordHash)) {
                console.log(`Skipped account: ${user.email} (no valid password hash).`);
                skippedUsers++;
                continue;
            }

            const result = await client.query(
                `INSERT INTO users (
                    id,
                    full_name,
                    email,
                    password_hash,
                    phone,
                    roles,
                    profession,
                    professional_bio,
                    store_name,
                    location,
                    created_at
                )
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
                ON CONFLICT DO NOTHING`,
                [
                    user.id,
                    user.fullName,
                    user.email,
                    passwordHash,
                    user.phone || '',
                    JSON.stringify(user.roles || ['consumer']),
                    user.profession || '',
                    user.professionalBio || '',
                    user.storeName || '',
                    JSON.stringify(user.location || {}),
                    user.createdAt || new Date().toISOString()
                ]
            );

            if (result.rowCount === 1) {
                importedUsers++;
            } else {
                skippedUsers++;
            }
        }

        // MIGRATE PRODUCTS AFTER USERS

        for (const good of goods) {

            const owner = await client.query(
                'SELECT id FROM users WHERE id = $1',
                [good.userId]
            );

            if (!owner.rows.length) {
                console.log(`Skipped product: ${good.title} (seller not found).`);
                skippedGoods++;
                continue;
            }

            const price = Number(good.price);

            if (!Number.isFinite(price) || price < 0) {
                skippedGoods++;
                continue;
            }

            const imageUrls = Array.isArray(good.imageUrls)
                ? good.imageUrls
                : [];

            const result = await client.query(
                `INSERT INTO goods (
                    id,
                    user_id,
                    title,
                    description,
                    category,
                    price,
                    location,
                    image_urls,
                    image_url,
                    seller_name,
                    seller_phone,
                    created_at
                )
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
                ON CONFLICT DO NOTHING`,
                [
                    good.id,
                    good.userId,
                    good.title,
                    good.description || '',
                    good.category || 'Other',
                    price,
                    JSON.stringify(good.location || {}),
                    JSON.stringify(imageUrls),
                    good.imageUrl || imageUrls[0] || '',
                    good.sellerName || '',
                    good.sellerPhone || '',
                    good.createdAt || new Date().toISOString()
                ]
            );

            if (result.rowCount === 1) {
                importedGoods++;
            } else {
                skippedGoods++;
            }
        }

        await client.query('COMMIT');

        console.log('\n========== MIGRATION REPORT ==========');
        console.log(`Users imported: ${importedUsers}`);
        console.log(`Users skipped: ${skippedUsers}`);
        console.log(`Products imported: ${importedGoods}`);
        console.log(`Products skipped: ${skippedGoods}`);
        console.log('Migration completed successfully.');
        console.log('======================================');

    } catch (error) {

        await client.query('ROLLBACK');

        console.error('\nMigration failed.');
        console.error(error.message);

    } finally {

        client.release();
        await pool.end();

    }
}

migrate();