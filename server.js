const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());

const DB_FILE = path.join(__dirname, 'users.json');

function lireUtilisateurs() {
  if (!fs.existsSync(DB_FILE)) return [];
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function sauvegarderUtilisateurs(users) {
  fs.writeFileSync(DB_FILE, JSON.stringify(users, null, 2));
}

// Vérification de santé
app.get('/', (req, res) => {
  res.json({ ok: true, message: 'API Render active' });
});

// Route d'inscription
app.post('/api/inscription', async (req, res) => {
  const { nom, email, mot_de_passe } = req.body;

  if (!nom || !email || !mot_de_passe) {
    return res.status(400).json({ erreur: 'Tous les champs sont requis.' });
  }

  const emailPropre = email.trim().toLowerCase();
  const users = lireUtilisateurs();

  if (users.some((u) => u.email === emailPropre)) {
    return res.status(409).json({ erreur: 'Cet e-mail existe déjà.' });
  }

  const hash = await bcrypt.hash(mot_de_passe, 10);
  const nouvelUtilisateur = {
    id: Date.now().toString(),
    nom: nom.trim(),
    email: emailPropre,
    mot_de_passe: hash,
    created_at: new Date().toISOString()
  };

  users.push(nouvelUtilisateur);
  sauvegarderUtilisateurs(users);

  return res.status(201).json({
    message: 'Compte créé avec succès !',
    utilisateur: {
      id: nouvelUtilisateur.id,
      nom: nouvelUtilisateur.nom,
      email: nouvelUtilisateur.email
    }
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Serveur lancé sur le port ${PORT}`);
});
