const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');

const app = express();

// Middlewares
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Configuration des URLs PostgreSQL Render
const INTERNAL_DATABASE_URL =
  'postgresql://bmjservice2027_yljg_user:0t9JP6PJ0F3cuxCa79DMg1Mnj62EpLgD@dpg-dcpt4ggn74is73e2d2jg-a/bmjservice2027_yljg';

const EXTERNAL_DATABASE_URL =
  'postgresql://bmjservice2027_yljg_user:0t9JP6PJ0F3cuxCa79DMg1Mnj62EpLgD@dpg-dcpt4ggn74is73e2d2jg-a.oregon-postgres.render.com/bmjservice2027_yljg';

// Ordre de priorité : ENV Render > Internal URL > External URL
const candidates = [
  { source: 'env:DATABASE_URL', url: process.env.DATABASE_URL },
  { source: 'render:internal', url: INTERNAL_DATABASE_URL },
  { source: 'render:external', url: EXTERNAL_DATABASE_URL }
].filter((c) => typeof c.url === 'string' && c.url.trim().length > 0);

function buildPoolConfig(connectionString) {
  const isInternalRender =
    connectionString.includes('@dpg-') &&
    !connectionString.includes('.render.com');

  const isLocal =
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1');

  return {
    connectionString,
    ssl: isInternalRender || isLocal ? false : { rejectUnauthorized: false },
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
    max: 10
  };
}

let pool = null;
let activeSource = null;

async function connecterEtInitialiserDB(retries = 5, delayMs = 2500) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    for (const candidate of candidates) {
      const testPool = new Pool(buildPoolConfig(candidate.url));
      try {
        const client = await testPool.connect();
        try {
          await client.query('SELECT 1');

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
        } finally {
          client.release();
        }

        pool = testPool;
        activeSource = candidate.source;

        pool.on('error', (err) => {
          console.error('⚠️ Erreur inattendue sur le pool PostgreSQL :', err.message);
        });

        console.log(`✅ PostgreSQL connecté (${activeSource}) et table "utilisateurs" prête.`);
        return;
      } catch (err) {
        await testPool.end().catch(() => {});
        console.warn(
          `⚠️ Tentative ${attempt}/${retries} échouée via ${candidate.source} : ${err.message}`
        );
      }
    }

    if (attempt < retries) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw new Error('Impossible de se connecter à PostgreSQL après plusieurs tentatives.');
}

// Routes de santé
app.get('/', async (req, res) => {
  try {
    if (!pool) {
      return res.status(503).json({ ok: false, erreur: 'Base de données non initialisée' });
    }
    await pool.query('SELECT 1');
    return res.json({
      ok: true,
      message: 'API Render + PostgreSQL active',
      dbSource: activeSource
    });
  } catch (err) {
    console.error('Erreur GET / :', err.message);
    return res.status(500).json({ ok: false, erreur: 'Connexion DB interrompue' });
  }
});

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({ status: 'ok', dbSource: activeSource });
  } catch (err) {
    return res.status(500).json({ status: 'error', message: err.message });
  }
});

// Route d'inscription
app.post('/api/inscription', async (req, res) => {
  try {
    if (!pool) {
      return res.status(503).json({ erreur: 'Service temporairement indisponible (DB).' });
    }

    const { nom, email, mot_de_passe } = req.body || {};

    if (!nom || !email || !mot_de_passe) {
      return res.status(400).json({ erreur: 'Tous les champs sont requis.' });
    }

    const nomPropre = String(nom).trim();
    const emailPropre = String(email).trim().toLowerCase();
    const mdp = String(mot_de_passe);

    if (nomPropre.length < 2) {
      return res.status(400).json({ erreur: 'Le nom doit contenir au moins 2 caractères.' });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailPropre)) {
      return res.status(400).json({ erreur: 'Adresse e-mail invalide.' });
    }

    if (mdp.length < 6) {
      return res.status(400).json({ erreur: 'Le mot de passe doit contenir au moins 6 caractères.' });
    }

    const hash = await bcrypt.hash(mdp, 10);

    const result = await pool.query(
      `INSERT INTO utilisateurs (nom, email, mot_de_passe)
       VALUES ($1, $2, $3)
       RETURNING id, nom, email, created_at`,
      [nomPropre, emailPropre, hash]
    );

    return res.status(201).json({
      message: 'Compte créé avec succès !',
      utilisateur: result.rows[0]
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ erreur: 'Cet e-mail est déjà utilisé.' });
    }
    console.error('Erreur POST /api/inscription :', err);
    return res.status(500).json({ erreur: 'Erreur serveur lors de l’inscription.' });
  }
});

// Gestion JSON mal formé
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ erreur: 'JSON invalide dans la requête.' });
  }
  return next(err);
});

// Démarrage
const PORT = process.env.PORT || 3000;

connecterEtInitialiserDB()
  .then(() => {
    const server = app.listen(PORT, () => {
      console.log(`🚀 Serveur démarré sur le port ${PORT} (${activeSource})`);
    });

    const arretPropre = async (signal) => {
      console.log(`Signal ${signal} reçu, fermeture propre...`);
      server.close(async () => {
        if (pool) {
          await pool.end().catch(() => {});
        }
        process.exit(0);
      });
    };

    process.on('SIGTERM', () => arretPropre('SIGTERM'));
    process.on('SIGINT', () => arretPropre('SIGINT'));
  })
  .catch((err) => {
    console.error('❌ Échec critique de démarrage :', err.message);
    process.exit(1);
  });
