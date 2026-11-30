import { BILL_SOURCE } from './bills';
import { APPT_SOURCE } from './appointments';
// E-mails importants : règles saisies dans l'app (une par ligne), appliquées par l'assistant et par le script Gmail.
//   anna@exemple.fr   → cet expéditeur
//   @mutuelle.fr      → tout ce domaine
//   impôts            → ce mot dans l'expéditeur ou l'objet (sans tenir compte des accents ni des majuscules)
//   -newsletter@x.fr  → jamais (une exclusion l'emporte toujours)

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** « Anna Martin <anna@exemple.fr> » → { name, address } */
export function parseFrom(from: string): { name: string; address: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from || '');
  if (m) return { name: m[1].trim(), address: m[2].trim().toLowerCase() };
  return { name: '', address: (from || '').trim().toLowerCase() };
}

export function cleanRules(text: string): string[] {
  return [...new Set(text.split(/[\n,;]+/).map((r) => r.trim()).filter(Boolean))];
}

function hit(rule: string, address: string, name: string, subject: string) {
  const r = fold(rule);
  if (!r) return false;
  if (r.startsWith('@')) return address.endsWith(r);
  if (/^[^\s@]+@[^\s@]+$/.test(r)) return address === r;
  return fold(`${name} ${address} ${subject}`).includes(r);
}

/** L'expéditeur est-il exclu (« -adresse ») ? */
export function mailExcluded(rules: string[], from: string, subject: string): boolean {
  const { name, address } = parseFrom(from);
  return rules.filter((r) => /^[-!]/.test(r.trim())).some((r) => hit(r.trim().slice(1), address, name, subject || ''));
}

export function mailMatches(rules: string[], from: string, subject: string): boolean {
  const { name, address } = parseFrom(from);
  const neg = rules.filter((r) => /^[-!]/.test(r.trim())).map((r) => r.trim().slice(1));
  const pos = rules.filter((r) => !/^[-!]/.test(r.trim()));
  if (neg.some((r) => hit(r, address, name, subject || ''))) return false;
  return pos.some((r) => hit(r, address, name, subject || ''));
}

/** Le script à coller dans script.google.com : il regarde ta boîte toutes les 5 minutes et n'envoie que les e-mails importants, factures, devis et rendez-vous. */
export function gmailScript(serverUrl: string, key: string) {
  return String.raw`// Life Planner : alertes Telegram pour tes e-mails importants, factures, devis et rendez-vous.
// 1. Colle ce code dans un nouveau projet sur script.google.com
// 2. Choisis la fonction « installer » puis « Exécuter », et autorise l'accès à Gmail.
// Tes règles se modifient dans Life Planner → Paramètres → Assistant Telegram.
const ASSISTANT = ${JSON.stringify(serverUrl)};
const CLE = ${JSON.stringify(key)};

function installer() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('verifierMails').timeBased().everyMinutes(5).create();
  verifierMails();
}

function verifierMails() {
  const regles = JSON.parse(UrlFetchApp.fetch(ASSISTANT + '/mail/rules', { headers: { 'x-mail-key': CLE } }).getContentText());
  if (!regles.active && !regles.bills && !regles.appts) return;
  const factureOuDevis = new RegExp(${JSON.stringify(BILL_SOURCE)}, 'i');
  const rendezVous = new RegExp(${JSON.stringify(APPT_SOURCE)}, 'i');
  // Codes de connexion, mots de passe : jamais envoyés.
  const secret = /(code (de |d')?(v[ée]rification|confirmation|s[ée]curit[ée]|connexion|validation)|mot de passe|password|verification code|security code|one[- ]time|\bOTP\b|2FA|double authentification|r[ée]initialis)/i;
  const props = PropertiesService.getScriptProperties();
  const premiere = props.getProperty('vus') === null;
  const vus = JSON.parse(props.getProperty('vus') || '[]');
  // Pas seulement les non lus : une facture ouverte sur l'iPhone doit quand même finir dans le planner.
  for (const fil of GmailApp.search('in:inbox newer_than:1d', 0, 40)) {
    for (const m of fil.getMessages()) {
      const id = m.getId();
      if (vus.indexOf(id) >= 0) continue;
      vus.push(id);
      // Premier lancement : on ne ressort pas tous les e-mails de la journée, seulement ceux de la dernière heure.
      if (premiere && Date.now() - m.getDate().getTime() > 3600 * 1000) continue;
      const texte = m.getPlainBody().replace(/[ \t\r]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim().slice(0, 1000);
      if (secret.test(m.getSubject() + ' ' + texte.slice(0, 300))) continue;
      const imp = regles.active && m.isUnread() && important(regles.rules, m.getFrom(), m.getSubject());
      const doc = regles.bills && factureOuDevis.test(m.getSubject() + ' ' + texte);
      const rdv = regles.appts && (rendezVous.test(m.getFrom() + ' ' + m.getSubject() + ' ' + texte) || important(regles.apptRules || [], m.getFrom(), m.getSubject()));
      if (!imp && !doc && !rdv) continue;
      // Un e-mail simplement important n'envoie que son début ; facture et rendez-vous ont besoin du texte (montant, date).
      UrlFetchApp.fetch(ASSISTANT + '/mail', {
        method: 'post',
        contentType: 'application/json',
        headers: { 'x-mail-key': CLE },
        payload: JSON.stringify({ id: id, from: m.getFrom(), subject: m.getSubject(), snippet: doc || rdv ? texte : texte.slice(0, 200), link: 'https://mail.google.com/mail/u/0/#inbox/' + fil.getId() }),
        muteHttpExceptions: true,
      });
    }
  }
  props.setProperty('vus', JSON.stringify(vus.slice(-500)));
}

${String.raw`function plier(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim(); }
function important(regles, from, objet) {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from || '');
  const nom = m ? m[1].trim() : '';
  const adresse = (m ? m[2] : from || '').trim().toLowerCase();
  const touche = (r) => {
    r = plier(r);
    if (!r) return false;
    if (r[0] === '@') return adresse.slice(-r.length) === r;
    if (/^[^\s@]+@[^\s@]+$/.test(r)) return adresse === r;
    return plier(nom + ' ' + adresse + ' ' + objet).indexOf(r) >= 0;
  };
  const non = regles.filter((r) => /^[-!]/.test(r.trim())).map((r) => r.trim().slice(1));
  if (non.some(touche)) return false;
  return regles.filter((r) => !/^[-!]/.test(r.trim())).some(touche);
}`}
`;
}
