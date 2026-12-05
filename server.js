require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');

const app = express();
const PORT = Number(process.env.PORT || 5050);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const LEADS_FILE = path.join(DATA_DIR, 'leads.json');
let mongoClient;
let leadsCollection;
let mongoConnectionPromise;

app.use(helmet({ contentSecurityPolicy: { directives: {
  defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'], imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"]
} } }));
app.use(express.json({ limit: '20kb' }));
app.use('/api/', rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false }));
app.use(express.static(PUBLIC_DIR));

function clean(value, max = 200) { return typeof value === 'string' ? value.trim().replace(/[\u0000-\u001F\u007F]/g, '').slice(0, max) : ''; }

async function saveLead(lead) {
  if (process.env.MONGODB_URI) {
    try {
      await connectMongo();
      if (!leadsCollection) throw new Error('MongoDB connection is not available.');
      const result = await leadsCollection.insertOne(lead);
      return result.insertedId.toString();
    } catch (error) {
      if (process.env.VERCEL) throw error;
      console.error('MongoDB unavailable; saving lead locally:', error.message);
    }
  }
  if (process.env.VERCEL) throw new Error('MONGODB_URI must be configured to store leads on Vercel.');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let leads = [];
  if (fs.existsSync(LEADS_FILE)) {
    try { leads = JSON.parse(fs.readFileSync(LEADS_FILE, 'utf8')); } catch { leads = []; }
  }
  leads.push(lead);
  fs.writeFileSync(LEADS_FILE, JSON.stringify(leads, null, 2), { mode: 0o600 });
  return lead.id;
}

app.post('/api/leads', async (req, res) => {
  const name = clean(req.body.agentName || req.body.name, 120);
  const agentId = clean(req.body.agentId, 80);
  const agentEmail = clean(req.body.agentEmail || req.body.email, 254).toLowerCase();
  const agentPhone = clean(req.body.agentPhone || req.body.phone, 40);
  const candidateName = clean(req.body.candidateName, 120);
  const candidateEmail = clean(req.body.candidateEmail, 254).toLowerCase();
  const candidatePhone = clean(req.body.candidatePhone, 40);
  const country = clean(req.body.country, 120);
  const education = clean(req.body.education, 160);
  const experience = clean(req.body.experience, 160);
  const preferredService = clean(req.body.preferredService || req.body.interest, 160);
  const notes = clean(req.body.notes, 2000);
  const email = clean(req.body.email, 254).toLowerCase();
  const phone = clean(req.body.phone, 40);
  const company = clean(req.body.company, 160);
  const interest = clean(req.body.interest, 100);
  const consent = req.body.consent === true || req.body.consent === 'on';
  const finalAgentEmail = agentEmail || email;
  const finalAgentPhone = agentPhone || phone;
  if (!name || !finalAgentEmail || !finalAgentPhone || !candidateName || !candidateEmail || !country || !preferredService || !consent) {
    return res.status(400).json({ error: 'Please complete all required fields and agree to share the referral information.' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(finalAgentEmail) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidateEmail)) {
    return res.status(400).json({ error: 'Please enter valid agent and candidate email addresses.' });
  }
  if (finalAgentPhone.replace(/\D/g, '').length < 7 || (candidatePhone && candidatePhone.replace(/\D/g, '').length < 7)) {
    return res.status(400).json({ error: 'Please enter valid phone numbers.' });
  }
  const lead = {
    id: require('crypto').randomUUID(),
    name, agentId, agentEmail: finalAgentEmail, agentPhone: finalAgentPhone,
    candidateName, candidateEmail, candidatePhone, country, education, experience,
    preferredService, notes, company, interest,
    consent, status: 'new', createdAt: new Date().toISOString()
  };
  try {
    const id = await saveLead(lead);
    res.status(201).json({ ok: true, id });
  } catch (error) {
    console.error('Lead storage error:', error.message);
    res.status(500).json({ error: 'Your request could not be saved right now. Please try again later.' });
  }
});

// Export is intentionally token-protected. Never expose contact submissions publicly.
app.get('/api/admin/leads.csv', async (req, res) => {
  const token = process.env.ADMIN_TOKEN;
  if (!token || req.get('x-admin-token') !== token) return res.status(401).send('Unauthorized');
  try {
    let leads;
    if (process.env.MONGODB_URI) {
      try {
        await connectMongo();
        leads = await leadsCollection.find({}).sort({ createdAt: -1 }).toArray();
      } catch (error) {
        if (process.env.VERCEL) throw error;
        leads = fs.existsSync(LEADS_FILE)
          ? JSON.parse(fs.readFileSync(LEADS_FILE, 'utf8')).reverse()
          : [];
      }
    }
    else if (fs.existsSync(LEADS_FILE)) leads = JSON.parse(fs.readFileSync(LEADS_FILE, 'utf8')).reverse();
    else leads = [];
    const columns = ['createdAt', 'agentId', 'name', 'agentEmail', 'agentPhone', 'candidateName', 'candidateEmail', 'candidatePhone', 'country', 'education', 'experience', 'preferredService', 'notes', 'status'];
    const csvCell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const csv = [columns.join(','), ...leads.map(row => columns.map(col => csvCell(row[col])).join(','))].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="westforce-leads.csv"');
    res.send(csv);
  } catch (error) { console.error(error); res.status(500).send('Could not export leads'); }
});

async function connectMongo() {
  if (leadsCollection) return;
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not configured.');
  if (!mongoConnectionPromise) {
    mongoConnectionPromise = (async () => {
      const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
      try {
        await client.connect();
        const db = client.db(process.env.MONGODB_DB || 'westforce_agent_packet');
        const collection = db.collection('leads');
        await collection.createIndex({ createdAt: -1 });
        mongoClient = client;
        leadsCollection = collection;
      } catch (error) {
        try {
          await client.close();
        } catch (closeError) {
          console.error('Could not close the failed MongoDB client:', closeError.message);
        }
        throw error;
      }
    })().catch(error => {
      mongoConnectionPromise = undefined;
      throw error;
    });
  }
  await mongoConnectionPromise;
}

app.get('*', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

async function start() {
  if (process.env.MONGODB_URI) {
    try {
      await connectMongo();
      console.log('Connected to MongoDB; leads will be saved in the database.');
    } catch (error) {
      console.error('MongoDB setup failed; leads will be saved locally until the database is available:', error.message);
    }
  } else if (!process.env.VERCEL) {
    console.warn('MONGODB_URI not set. Leads will be saved to data/leads.json on this machine.');
  }
  if (!process.env.VERCEL) app.listen(PORT, () => console.log(`WestForce Agent Packet running at http://localhost:${PORT}`));
}

if (!process.env.VERCEL) {
  start().catch(error => { console.error('Startup failed:', error.message); process.exit(1); });
}

module.exports = app;
