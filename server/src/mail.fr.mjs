// The emails of mail.mjs in French. Same names and same values; keep the two in step (a test checks it).
export const frenchTemplates = ({ layout: base, plain, money: amount }) => {
  const layout = (o) => base({ ...o, lang: 'fr' });
  const money = (o) => amount(o, 'fr-FR');
  const date = (d) => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).replace(/^1 /, '1er ');
  const people = (n) => `${n} ${n < 2 ? 'personne' : 'personnes'}`;
  const billing = 'Ouvrir Entreprise et facturation';
  const adminNote = 'Vous recevez cet e-mail parce que vous êtes admin de cette entreprise.';
  return {
    signup: ({ code }) => ({
      subject: `${code} est votre code EA Meet`,
      ...layout({
        heading: 'Confirmez votre adresse e-mail',
        lines: ['Saisissez ce code sur la page EA Meet pour continuer.'],
        code,
        footer: 'Le code fonctionne une seule fois, pendant 30 minutes. Si vous ne l’avez pas demandé, ignorez cet e-mail : rien ne se passe sans le code.',
      }),
    }),
    join: ({ link, workspace, inviter }) => ({
      subject: `${plain(workspace)} vous invite sur EA Meet`,
      ...layout({
        heading: 'Vous êtes invité dans un autre espace de travail',
        lines: [`${plain(inviter) || 'Un admin'} vous invite à rejoindre ${plain(workspace)} sur EA Meet.`, 'Vous gardez votre compte et votre mot de passe. Si vous acceptez, les membres verront votre nom, votre adresse e-mail et votre photo de profil.'],
        button: 'Voir l’invitation',
        link,
        footer: 'Ce lien fonctionne pendant 7 jours. Si vous ne l’attendiez pas, vous pouvez ignorer cet e-mail.',
      }),
    }),
    order: ({ order: o, company, instructions, link }) => ({
      subject: `Commande EA Meet ${o.number} : ${money(o)}`,
      ...layout({
        heading: `Commande ${o.number}`,
        lines: [
          `${plain(company)} : formule ${o.plan}, ${people(o.people)}, ${o.months} mois.`,
          `À payer : ${money(o)}. Merci d’indiquer le numéro de commande ${o.number} avec votre paiement.`,
          ...(instructions ? String(instructions).split(/\n+/).filter(Boolean) : ['Nous vous contacterons pour vous expliquer comment payer.']),
        ],
        button: billing,
        link,
        footer: 'Votre formule commence dès que nous avons reçu votre paiement.',
      }),
    }),
    paid: ({ order: o, company, link }) => ({
      subject: `Paiement reçu pour la commande EA Meet ${o.number}`,
      ...layout({
        heading: 'Paiement reçu',
        lines: [`Merci. Nous avons reçu ${money(o)} pour ${plain(company)} (commande ${o.number}).`, `Votre formule ${o.plan} pour ${people(o.people)} est valable jusqu’au ${date(o.paid_until)}.`],
        button: billing,
        link,
        footer: 'Conservez cet e-mail : c’est votre reçu.',
      }),
    }),
    companyReady: ({ company, link }) => ({
      subject: `${plain(company)} est prête sur EA Meet`,
      ...layout({
        heading: `${plain(company)} est prête`,
        lines: ['Votre entreprise a été créée sur EA Meet, et vous en êtes l’admin.', 'Connectez-vous comme d’habitude. Vous la trouverez dans la liste des espaces de travail, en haut à gauche, où vous pouvez aussi inviter vos collègues.'],
        button: 'Ouvrir EA Meet',
        link,
        footer: 'Vous recevez cet e-mail parce qu’EA Meet a créé cette entreprise avec votre adresse. Si c’est une erreur, répondez à la personne qui l’a créée.',
      }),
    }),
    ending: ({ company, endsAt, trial, link }) => ({
      subject: `Votre ${trial ? 'essai gratuit' : 'formule'} EA Meet se termine le ${date(endsAt)}`,
      ...layout({
        heading: `Votre ${trial ? 'essai gratuit' : 'formule'} se termine le ${date(endsAt)}`,
        lines: [`${plain(company)} peut continuer à utiliser EA Meet en ${trial ? 'choisissant une formule' : 'renouvelant sa formule'} avant cette date.`, 'Sans formule payée, le compte est suspendu quelques jours plus tard : chacun peut encore lire, mais pas envoyer de messages, appeler ni partager de fichiers. Rien n’est supprimé.'],
        button: billing,
        link,
        footer: 'Si vous avez déjà payé, vous pouvez ignorer cet e-mail.',
      }),
    }),
    paused: ({ company, unpaid, link }) => ({
      subject: `${plain(company)} est suspendue sur EA Meet`,
      ...layout({
        heading: 'Votre compte est suspendu',
        lines: [unpaid ? `La formule de ${plain(company)} est terminée et n’a pas été renouvelée.` : `EA Meet a suspendu le compte de ${plain(company)}.`,
          'Chacun peut encore lire, mais pas envoyer de messages, appeler ni partager de fichiers. Rien n’est supprimé.',
          unpaid ? 'Le compte reprend dès que nous avons reçu votre paiement.' : 'Contactez EA Meet pour le réactiver.'],
        button: billing,
        link,
        footer: adminNote,
      }),
    }),
    active: ({ company, link }) => ({
      subject: `${plain(company)} est de nouveau active sur EA Meet`,
      ...layout({ heading: 'Votre compte est de nouveau actif', lines: [`Tout le monde chez ${plain(company)} peut utiliser EA Meet comme avant.`], button: 'Ouvrir EA Meet', link, footer: adminNote }),
    }),
    invite: ({ link, workspace, inviter }) => ({
      subject: `Vous êtes invité à rejoindre ${plain(workspace) || 'EA Meet'}`,
      ...layout({
        heading: 'Vous êtes invité 👋',
        lines: [`${plain(inviter) || 'Votre admin'} vous invite à rejoindre ${plain(workspace) || 'l’équipe'} sur EA Meet, où l’équipe discute, s’appelle et partage ses fichiers.`, 'Appuyez sur le bouton pour créer votre compte. Vous choisirez ensuite votre mot de passe.'],
        button: 'Créer mon compte',
        link,
        footer: 'Ce lien fonctionne une seule fois, pendant 7 jours. Si vous ne l’attendiez pas, vous pouvez ignorer cet e-mail.',
      }),
    }),
    recovery: ({ link }) => ({
      subject: 'Réinitialisez votre mot de passe EA Meet',
      ...layout({
        heading: 'Réinitialisez votre mot de passe',
        lines: ['Quelqu’un a demandé à réinitialiser le mot de passe de ce compte EA Meet. Appuyez sur le bouton pour en choisir un nouveau.'],
        button: 'Choisir un nouveau mot de passe',
        link,
        footer: 'Ce lien fonctionne une seule fois, pendant 1 heure. Si ce n’était pas vous, ignorez cet e-mail : votre mot de passe reste le même.',
      }),
    }),
    signin: ({ link, code }) => ({
      subject: 'Votre lien de connexion EA Meet',
      ...layout({
        heading: 'Connectez-vous à EA Meet',
        lines: ['Appuyez sur le bouton pour vous connecter. Pas besoin de mot de passe.'],
        button: 'Se connecter',
        link,
        code,
        footer: 'Le lien et le code fonctionnent une seule fois, pendant 1 heure. Si ce n’était pas vous, ignorez cet e-mail.',
      }),
    }),
  };
};
