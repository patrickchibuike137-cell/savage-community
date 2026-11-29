'use strict';

require('dotenv').config();

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const { Pool } = require('pg');
const cloudinary = require('cloudinary').v2;

const app = express();

const PORT = Number(process.env.PORT || 5000);
const JWT_SECRET = process.env.JWT_SECRET;
const DATABASE_URL = process.env.DATABASE_URL;

const CLOUDINARY_CLOUD_NAME = process.env.CLOUDINARY_CLOUD_NAME;
const CLOUDINARY_API_KEY = process.env.CLOUDINARY_API_KEY;
const CLOUDINARY_API_SECRET = process.env.CLOUDINARY_API_SECRET;


// =====================================
// ENVIRONMENT VALIDATION
// =====================================

if (!JWT_SECRET || JWT_SECRET.length < 32) {
    console.error('JWT_SECRET is missing or too short.');
    process.exit(1);
}

if (!DATABASE_URL) {
    console.error('DATABASE_URL is missing.');
    process.exit(1);
}

if (
    !CLOUDINARY_CLOUD_NAME ||
    !CLOUDINARY_API_KEY ||
    !CLOUDINARY_API_SECRET
) {
    console.error('Cloudinary configuration is incomplete.');
    process.exit(1);
}


// =====================================
// CLOUDINARY CONFIGURATION
// =====================================

cloudinary.config({
    cloud_name: CLOUDINARY_CLOUD_NAME,
    api_key: CLOUDINARY_API_KEY,
    api_secret: CLOUDINARY_API_SECRET
});


// =====================================
// DIRECTORIES
// =====================================

const BACKEND_DIR = __dirname;
const FRONTEND_DIR = path.join(BACKEND_DIR, '..', 'frontend');
const UPLOAD_DIR = path.join(BACKEND_DIR, 'uploads');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });


// =====================================
// DATABASE CONNECTION
// =====================================

const pool = new Pool({
    connectionString: DATABASE_URL,
    ssl: {
        rejectUnauthorized: false
    },
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
});


// =====================================
// MIDDLEWARE
// =====================================

app.use(express.json({ limit: '2mb' }));

// Keep access to older locally stored pictures.
app.use('/uploads', express.static(UPLOAD_DIR));

app.use(express.static(FRONTEND_DIR));


// =====================================
// DATABASE INITIALIZATION
// =====================================

async function initializeDatabase() {

    await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            full_name TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            phone TEXT DEFAULT '',
            roles JSONB NOT NULL DEFAULT '["consumer"]',
            profession TEXT DEFAULT '',
            professional_bio TEXT DEFAULT '',
            store_name TEXT DEFAULT '',
            location JSONB NOT NULL DEFAULT '{}',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS goods (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id),
            title TEXT NOT NULL,
            description TEXT DEFAULT '',
            category TEXT DEFAULT 'Other',
            price NUMERIC(14,2) NOT NULL,
            location JSONB NOT NULL DEFAULT '{}',
            image_urls JSONB NOT NULL DEFAULT '[]',
            image_url TEXT DEFAULT '',
            seller_name TEXT DEFAULT '',
            seller_phone TEXT DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
    `);

    // Add Cloudinary image IDs without deleting old products.
    await pool.query(`
        ALTER TABLE goods
        ADD COLUMN IF NOT EXISTS image_public_ids JSONB
        NOT NULL DEFAULT '[]';
    `);

    await pool.query(`
        CREATE INDEX IF NOT EXISTS goods_user_id_idx
        ON goods(user_id);
    `);

    await pool.query(`
        CREATE INDEX IF NOT EXISTS users_email_idx
        ON users(email);
    `);

    console.log('Neon database tables are ready.');
}


// =====================================
// DATABASE CONVERSION HELPERS
// =====================================

function publicUser(user) {

    if (!user) return null;

    const {
        password_hash,
        passwordHash,
        full_name,
        professional_bio,
        store_name,
        created_at,
        ...rest
    } = user;

    return {
        ...rest,
        fullName: full_name ?? rest.fullName,
        professionalBio: professional_bio ?? rest.professionalBio,
        storeName: store_name ?? rest.storeName,
        createdAt: created_at ?? rest.createdAt
    };
}


function publicGood(good) {

    return {
        id: good.id,
        userId: good.user_id,
        title: good.title,
        description: good.description,
        category: good.category,
        price: Number(good.price),
        location: good.location || {},
        imageUrls: good.image_urls || [],
        imageUrl: good.image_url || '',
        sellerName: good.seller_name || 'Community seller',
        sellerPhone: good.seller_phone || '',
        createdAt: good.created_at
    };
}


// =====================================
// AUTHENTICATION
// =====================================

function auth(req, res, next) {

    const header = req.headers.authorization || '';

    const token = header.startsWith('Bearer ')
        ? header.slice(7)
        : '';

    if (!token) {
        return res.status(401).json({
            error: 'Please log in to continue.'
        });
    }

    try {

        req.user = jwt.verify(token, JWT_SECRET);

        next();

    } catch {

        return res.status(401).json({
            error: 'Your session has expired. Please log in again.'
        });

    }
}


// =====================================
// IMAGE UPLOAD CONFIGURATION
// =====================================

// Images are temporarily held in memory before Cloudinary upload.
const storage = multer.memoryStorage();

const upload = multer({

    storage,

    limits: {
        fileSize: 3 * 1024 * 1024,
        files: 5
    },

    fileFilter: (_req, file, cb) => {

        if (/^image\/(jpeg|png|webp)$/.test(file.mimetype)) {
            return cb(null, true);
        }

        cb(new Error('Use JPG, PNG or WebP image files.'));

    }

});


// =====================================
// CLOUDINARY UPLOAD HELPER
// =====================================

function uploadToCloudinary(file) {

    return new Promise((resolve, reject) => {

        const stream = cloudinary.uploader.upload_stream(

            {
                folder: 'savage-community/goods',
                resource_type: 'image'
            },

            (error, result) => {

                if (error) {
                    return reject(error);
                }

                resolve(result);

            }

        );

        stream.end(file.buffer);

    });

}


// =====================================
// CLOUDINARY DELETE HELPER
// =====================================

async function deleteCloudinaryAssets(publicIds) {

    for (const publicId of publicIds || []) {

        if (!publicId) continue;

        try {

            await cloudinary.uploader.destroy(publicId, {
                resource_type: 'image',
                invalidate: true
            });

        } catch (error) {

            console.error(
                'Could not delete Cloudinary image:',
                error.message
            );

        }

    }

}


// =====================================
// HEALTH CHECK
// =====================================

app.get('/api/health', async (_req, res) => {

    try {

        await pool.query('SELECT 1');

        res.json({
            ok: true,
            message: 'Savage Community backend is running.',
            storage: 'Neon PostgreSQL + Cloudinary',
            database: 'Connected successfully'
        });

    } catch (error) {

        console.error('Database health check failed:', error.message);

        res.status(503).json({
            ok: false,
            message: 'Backend is running but database connection failed.',
            database: 'Disconnected'
        });

    }

});


// =====================================
// REGISTER
// =====================================

app.post('/api/auth/register', async (req, res) => {

    try {

        const body = req.body || {};

        const fullName = String(body.fullName || '').trim();
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        const phone = String(body.phone || '').trim();

        const roles = Array.isArray(body.roles)
            ? [...new Set(
                body.roles.filter(role =>
                    ['consumer', 'professional', 'seller'].includes(role)
                )
            )]
            : ['consumer'];

        if (!fullName || !email || !password) {
            return res.status(400).json({
                error: 'Full name, email and password are required.'
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                error: 'Password must contain at least 8 characters.'
            });
        }

        if (!roles.length) roles.push('consumer');

        const location = body.location || {};

        const id = crypto.randomUUID();

        const passwordHash = await bcrypt.hash(password, 12);

        const result = await pool.query(

            `INSERT INTO users
            (id, full_name, email, password_hash, phone, roles,
             profession, professional_bio, store_name, location)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
            RETURNING *`,

            [
                id,
                fullName,
                email,
                passwordHash,
                phone,
                JSON.stringify(roles),
                String(body.profession || '').trim(),
                String(body.professionalBio || '').trim(),
                String(body.storeName || '').trim(),
                JSON.stringify({
                    region: String(location.region || '').trim(),
                    city: String(location.city || '').trim(),
                    neighborhood: String(location.neighborhood || '').trim()
                })
            ]

        );

        const user = result.rows[0];

        const token = jwt.sign(
            { id: user.id, email: user.email },
            JWT_SECRET,
            { expiresIn: '7d' }
        );

        res.status(201).json({
            message: 'Account created successfully.',
            token,
            user: publicUser(user)
        });

    } catch (error) {

        console.error(error);

        if (error.code === '23505') {
            return res.status(409).json({
                error: 'An account with this email already exists.'
            });
        }

        res.status(500).json({
            error: 'Could not create account.'
        });

    }

});


// =====================================
// LOGIN
// =====================================

app.post('/api/auth/login', async (req, res) => {

    try {

        const email = String(req.body?.email || '')
            .trim()
            .toLowerCase();

        const result = await pool.query(
            'SELECT * FROM users WHERE email = $1',
            [email]
        );

        const user = result.rows[0];

        if (
            !user ||
            !(await bcrypt.compare(
                String(req.body?.password || ''),
                user.password_hash
            ))
        ) {

            return res.status(401).json({
                error: 'Incorrect email or password.'
            });

        }

        const token = jwt.sign(
            { id: user.id, email: user.email },
            JWT_SECRET,
            { expiresIn: '7d' }
        );

        res.json({
            message: 'Welcome back.',
            token,
            user: publicUser(user)
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: 'Could not log in.'
        });

    }

});


// =====================================
// GET USER PROFILE
// =====================================

app.get('/api/me', auth, async (req, res) => {

    try {

        const result = await pool.query(
            'SELECT * FROM users WHERE id = $1',
            [req.user.id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                error: 'Account not found.'
            });
        }

        res.json({
            user: publicUser(result.rows[0])
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: 'Could not retrieve profile.'
        });

    }

});


// =====================================
// UPDATE USER PROFILE
// =====================================

app.patch('/api/me', auth, async (req, res) => {

    try {

        const result = await pool.query(
            'SELECT * FROM users WHERE id = $1',
            [req.user.id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                error: 'Account not found.'
            });
        }

        const user = result.rows[0];
        const body = req.body || {};

        const roles = Array.isArray(body.roles)
            ? [...new Set(
                body.roles.filter(role =>
                    ['consumer', 'professional', 'seller'].includes(role)
                )
            )]
            : user.roles;

        if (!roles.length) roles.push('consumer');

        const location = body.location
            ? {
                region: String(
                    body.location.region ?? user.location?.region ?? ''
                ).trim(),

                city: String(
                    body.location.city ?? user.location?.city ?? ''
                ).trim(),

                neighborhood: String(
                    body.location.neighborhood ?? user.location?.neighborhood ?? ''
                ).trim()
            }
            : user.location;

        const updated = await pool.query(

            `UPDATE users SET
                full_name = $1,
                phone = $2,
                profession = $3,
                professional_bio = $4,
                store_name = $5,
                roles = $6,
                location = $7
            WHERE id = $8
            RETURNING *`,

            [
                body.fullName !== undefined
                    ? String(body.fullName).trim()
                    : user.full_name,

                body.phone !== undefined
                    ? String(body.phone).trim()
                    : user.phone,

                body.profession !== undefined
                    ? String(body.profession).trim()
                    : user.profession,

                body.professionalBio !== undefined
                    ? String(body.professionalBio).trim()
                    : user.professional_bio,

                body.storeName !== undefined
                    ? String(body.storeName).trim()
                    : user.store_name,

                JSON.stringify(roles),
                JSON.stringify(location),
                req.user.id
            ]

        );

        res.json({
            message: 'Profile updated.',
            user: publicUser(updated.rows[0])
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: 'Could not update profile.'
        });

    }

});


// =====================================
// GET PRODUCTS
// =====================================

app.get('/api/goods', async (req, res) => {

    try {

        const search = String(req.query.search || req.query.q || '').trim();
        const city = String(req.query.city || '').trim();

        let sql = `
            SELECT goods.*,
                   users.full_name AS seller_name,
                   users.phone AS seller_phone
            FROM goods
            LEFT JOIN users ON users.id = goods.user_id
            WHERE 1=1
        `;

        const params = [];

        if (search) {

            params.push(`%${search}%`);

            sql += `
                AND (
                    goods.title ILIKE $${params.length}
                    OR goods.description ILIKE $${params.length}
                    OR goods.category ILIKE $${params.length}
                )
            `;

        }

        if (city) {

            params.push(`%${city}%`);

            sql += `
                AND goods.location->>'city' ILIKE $${params.length}
            `;

        }

        sql += ' ORDER BY goods.created_at DESC';

        const result = await pool.query(sql, params);

        res.json({
            goods: result.rows.map(publicGood)
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: 'Could not retrieve products.'
        });

    }

});


// =====================================
// PUBLISH PRODUCT
// =====================================

app.post('/api/goods', auth, upload.array('images', 5), async (req, res) => {

    // Track uploaded images in case the database insert fails.
    const uploadedAssets = [];

    try {

        const title = String(req.body.title || '').trim();
        const price = Number(req.body.price);

        if (
            !title ||
            req.body.price === undefined ||
            req.body.price === '' ||
            !Number.isFinite(price) ||
            price < 0
        ) {

            return res.status(400).json({
                error: 'A title and valid price are required.'
            });

        }

        let location = {};

        try {

            location = JSON.parse(req.body.location || '{}');

        } catch {

            return res.status(400).json({
                error: 'The location information is invalid.'
            });

        }

        const sellerResult = await pool.query(
            'SELECT * FROM users WHERE id = $1',
            [req.user.id]
        );

        const seller = sellerResult.rows[0];

        if (!seller) {
            return res.status(404).json({
                error: 'Account not found.'
            });
        }

        // Upload selected pictures to Cloudinary.
        for (const file of req.files || []) {

            const asset = await uploadToCloudinary(file);

            uploadedAssets.push(asset);

        }

        const imageUrls = uploadedAssets.map(
            asset => asset.secure_url
        );

        const imagePublicIds = uploadedAssets.map(
            asset => asset.public_id
        );

        const id = crypto.randomUUID();

        const finalLocation = {
            region: String(
                location.region || seller.location?.region || ''
            ).trim(),

            city: String(
                location.city || seller.location?.city || ''
            ).trim(),

            neighborhood: String(
                location.neighborhood || seller.location?.neighborhood || ''
            ).trim()
        };

        const result = await pool.query(

            `INSERT INTO goods
            (id, user_id, title, description, category, price,
             location, image_urls, image_url, image_public_ids,
             seller_name, seller_phone)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
            RETURNING *`,

            [
                id,
                req.user.id,
                title,
                String(req.body.description || '').trim(),
                String(req.body.category || 'Other').trim(),
                price,
                JSON.stringify(finalLocation),
                JSON.stringify(imageUrls),
                imageUrls[0] || '',
                JSON.stringify(imagePublicIds),
                seller.full_name,
                seller.phone
            ]

        );

        res.status(201).json({
            message: 'Your product advert is live.',
            good: publicGood(result.rows[0])
        });

    } catch (error) {

        console.error('Product publishing failed:', error);

        // Remove Cloudinary images if publishing failed.
        await deleteCloudinaryAssets(
            uploadedAssets.map(asset => asset.public_id)
        );

        res.status(500).json({
            error: 'Could not publish your product.'
        });

    }

});


// =====================================
// DELETE PRODUCT
// =====================================

app.delete('/api/goods/:id', auth, async (req, res) => {

    try {

        const result = await pool.query(
            'SELECT * FROM goods WHERE id = $1',
            [req.params.id]
        );

        const good = result.rows[0];

        if (!good) {
            return res.status(404).json({
                error: 'Product not found.'
            });
        }

        if (good.user_id !== req.user.id) {
            return res.status(403).json({
                error: 'You can only remove your own product.'
            });
        }

        // Delete the product record from Neon.
        await pool.query(
            'DELETE FROM goods WHERE id = $1',
            [good.id]
        );

        // Delete its Cloudinary images.
        await deleteCloudinaryAssets(
            good.image_public_ids || []
        );

        // Also remove old pictures stored locally.
        for (const url of good.image_urls || []) {

            if (
                typeof url !== 'string' ||
                !url.startsWith('/uploads/')
            ) {
                continue;
            }

            const filename = path.basename(url);
            const file = path.join(UPLOAD_DIR, filename);

            try {

                await fs.promises.unlink(file);

            } catch (error) {

                if (error.code !== 'ENOENT') {
                    console.error(
                        'Could not remove old local image:',
                        error.message
                    );
                }

            }

        }

        res.json({
            message: 'Product removed.'
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: 'Could not remove product.'
        });

    }

});


// =====================================
// PROFESSIONAL LISTINGS
// =====================================

app.get('/api/professionals', async (req, res) => {

    try {

        const search = String(req.query.search || req.query.q || '').trim();
        const city = String(req.query.city || '').trim();

        let sql = `
            SELECT * FROM users
            WHERE roles @> '["professional"]'::jsonb
        `;

        const params = [];

        if (search) {

            params.push(`%${search}%`);

            sql += `
                AND (
                    full_name ILIKE $${params.length}
                    OR profession ILIKE $${params.length}
                    OR professional_bio ILIKE $${params.length}
                )
            `;

        }

        if (city) {

            params.push(`%${city}%`);

            sql += `
                AND location->>'city' ILIKE $${params.length}
            `;

        }

        sql += ' ORDER BY created_at DESC';

        const result = await pool.query(sql, params);

        res.json({
            professionals: result.rows.map(publicUser)
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: 'Could not retrieve professionals.'
        });

    }

});


// =====================================
// MY PRODUCTS
// =====================================

app.get('/api/my/listings', auth, async (req, res) => {

    try {

        const result = await pool.query(

            `SELECT goods.*,
                    users.full_name AS seller_name,
                    users.phone AS seller_phone
             FROM goods
             LEFT JOIN users ON users.id = goods.user_id
             WHERE goods.user_id = $1
             ORDER BY goods.created_at DESC`,

            [req.user.id]

        );

        res.json({
            goods: result.rows.map(publicGood)
        });

    } catch (error) {

        console.error(error);

        res.status(500).json({
            error: 'Could not retrieve your listings.'
        });

    }

});


// =====================================
// FRONTEND
// =====================================

app.get('*', (_req, res) => {

    res.sendFile(
        path.join(FRONTEND_DIR, 'index.html')
    );

});


// =====================================
// ERROR HANDLING
// =====================================

app.use((err, _req, res, _next) => {

    console.error(err.message);

    if (err instanceof multer.MulterError) {

        return res.status(400).json({

            error: err.code === 'LIMIT_FILE_SIZE'
                ? 'Each photo must be 3 MB or smaller.'
                : 'Too many photos or upload error.'

        });

    }

    res.status(400).json({
        error: err.message || 'Something went wrong.'
    });

});


// =====================================
// START SERVER
// =====================================

async function startServer() {

    try {

        await initializeDatabase();

        await pool.query('SELECT 1');

        app.listen(PORT, () => {

            console.log(
                `Savage Community is running at http://localhost:${PORT}`
            );

            console.log('Database: Neon PostgreSQL connected.');
            console.log('Images: Cloudinary connected.');

        });

    } catch (error) {

        console.error('Could not start Savage backend.');
        console.error(error.message);

        process.exit(1);

    }

}

startServer();