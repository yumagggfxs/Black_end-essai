const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');

const app = express();

app.use(cors());
app.use(express.json({ limit: '1mb' }));

const DATABASE_URL =
  process.env.DATABASE_URL ||
  'postgresql://bmjservice2027_yljg_user:0t9JP6PJ0F3cuxCa79DMg1Mnj62EpLgD@dpg-dcpt4ggn74is73e2d2jg-a.oregon-postgres.render.com/bmjservice2027_yljg';

function createPgPool(connectionString) {
  const isInternalRender =
    connectionString.includes('@dpg-') && !connectionString.includes('.render.com');
  const isLocal =
    connectionString.includes('localhost') || connectionString.includes('127.0.0.1');

  return new Pool({
    connectionString,
    ssl: isInternalRender || isLocal ? false : { rejectUnauthorized: false },
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
    max: 10
  });
}

const pool = createPgPool(DATABASE_URL);

async function initDatabase() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS utilisateurs (
        id SERIAL PRIMARY KEY,
        nom TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        mot_de_passe TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_utilisateurs_email
      ON utilisateurs (email);
    `);

    console.log('Table utilisateurs prete.');
  } finally {
    client.release();
  }
}

app.get('/', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, service: 'bmj-backend-render', db: 'connected' });
  } catch (err) {
    console.error('GET / erreur:', err.message);
    res.status(500).json({ ok: false, error: 'DB indisponible' });
  }
});

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err.message });
  }
});

app.post('/api/inscription', async (req, res) => {
  try {
    const { nom, email, mot_de_passe } = req.body || {};

    if (!nom || !email || !mot_de_passe) {
      return res.status(400).json({ erreur: 'Tous les champs sont requis.' });
    }

    const nomClean = String(nom).trim();
    const emailClean = String(email).trim().toLowerCase();
    const mdp = String(mot_de_passe);

    if (nomClean.length < 2) {
      return res.status(400).json({ erreur: 'Nom trop court (2 caracteres min).' });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailClean)) {
      return res.status(400).json({ erreur: 'Adresse e-mail invalide.' });
    }

    if (mdp.length < 6) {
      return res.status(400).json({ erreur: 'Mot de passe trop court (6 caracteres min).' });
    }

    const hash = await bcrypt.hash(mdp, 10);

    const result = await pool.query(
      `INSERT INTO utilisateurs (nom, email, mot_de_passe)
       VALUES ($1, $2, $3)
       RETURNING id, nom, email, created_at`,
      [nomClean, emailClean, hash]
    );

    return res.status(201).json({
      message: 'Compte cree avec succes.',
      utilisateur: result.rows[0]
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ erreur: 'Cet e-mail est deja utilise.' });
    }
    console.error('POST /api/inscription erreur:', err.message);
    return res.status(500).json({ erreur: 'Erreur serveur.' });
  }
});

app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ erreur: 'JSON invalide.' });
  }
  return next(err);
});

const PORT = process.env.PORT || 3000;

initDatabase()
  .then(() => {
    const server = app.listen(PORT, () => {
      console.log(`Serveur demarre sur le port ${PORT}`);
    });

    const shutdown = (signal) => {
      console.log(`Arret (${signal})...`);
      server.close(async () => {
        await pool.end().catch(() => {});
        process.exit(0);
      });
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  })
  .catch((err) => {
    console.error('Echec init DB:', err.message);
    process.exit(1);
  });
