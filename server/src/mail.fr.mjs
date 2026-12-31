// The emails of mail.mjs in French. Same names and same values; keep the two in step (a test checks it).
const PROBLEMS = { call: 'un appel', sound: 'le son', video: 'la caméra ou l’écran', messages: 'les messages', files: 'les fichiers', alerts: 'les alertes', signin: 'la connexion', other: 'autre chose' };

export const frenchTemplates = ({ layout: base, plain, money: amount, waysToPay }) => {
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
      subject: `${o.seller ? 'Facture pro forma' : 'Commande'} EA Meet ${o.number} : ${money(o)}`,
      ...layout({
        heading: `${o.seller ? 'Facture pro forma' : 'Commande'} ${o.number}`,
        lines: [
          `${plain(company)} : formule ${o.plan}, ${people(o.people)}, ${o.months} mois.`,
          `À payer : ${money(o)}. Merci d’indiquer le numéro de commande ${o.number} avec votre paiement.`,
          ...(o.seller ? waysToPay(o.seller, { name: 'au nom de', bank: 'Virement bancaire' }) : instructions ? String(instructions).split(/\n+/).filter(Boolean) : ['Nous vous contacterons pour vous expliquer comment payer.']),
          ...(o.seller ? ['Une fois le paiement fait, ouvrez la facture et saisissez la référence reçue par message.'] : []),
        ],
        button: o.seller ? 'Ouvrir la facture' : billing,
        link,
        footer: 'Votre formule commence dès que nous avons reçu votre paiement.',
      }),
    }),
    paid: ({ order: o, company, link }) => ({
      subject: o.invoice_number ? `Paiement reçu : facture EA Meet ${o.invoice_number}` : `Paiement reçu pour la commande EA Meet ${o.number}`,
      ...layout({
        heading: 'Paiement reçu',
        lines: [`Merci. Nous avons reçu ${money(o)} pour ${plain(company)} (commande ${o.number}).`, `Votre formule ${o.plan} pour ${people(o.people)} est valable jusqu’au ${date(o.paid_until)}.`,
          ...(o.invoice_number ? [`Votre facture porte le numéro ${o.invoice_number}. Vous pouvez l’imprimer ou l’enregistrer en PDF.`] : [])],
        button: o.invoice_number ? 'Ouvrir la facture' : billing,
        link,
        footer: 'Conservez cet e-mail : c’est votre reçu.',
      }),
    }),
    toCheck: ({ order: o, company, link }) => ({
      subject: `Paiement à vérifier : ${money(o)} de ${plain(company)}`,
      ...layout({
        heading: 'Un client dit avoir payé',
        lines: [`${plain(company)} : ${money(o)} pour la commande ${o.number}.`, `Référence : ${plain(o.client_reference)}${o.client_paid_from ? `, payé depuis ${plain(o.client_paid_from)}` : ''}.`,
          'Cherchez ce paiement dans vos messages mobile money ou sur votre compte bancaire. Appuyez ensuite sur « Payment received » dans la console : le compte est actif aussitôt.'],
        button: 'Ouvrir la console',
        link,
        footer: 'N’importe qui peut saisir une référence : rien n’est activé avant votre confirmation.',
      }),
    }),
    notFound: ({ order: o, reference, company, link }) => ({
      subject: `Nous ne trouvons pas votre paiement pour ${o.number}`,
      ...layout({
        heading: 'Nous ne trouvons pas votre paiement',
        lines: [`Nous avons cherché ${money(o)} de ${plain(company)} pour la commande ${o.number}, avec la référence ${plain(reference)}, sans le trouver.`, 'Vérifiez la référence dans le message reçu au moment du paiement, puis saisissez-la de nouveau.'],
        button: o.seller ? 'Ouvrir la facture' : billing,
        link,
        footer: 'Si l’argent a quitté votre compte, répondez-nous avec une photo du message.',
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
    problem: ({ person, guest, email, company, topic, words, device, details, link, console: toConsole }) => ({
      subject: `Problème signalé : ${PROBLEMS[topic]}${company ? ` (${plain(company)})` : ''}`,
      ...layout({
        heading: `${plain(person) || 'Quelqu’un'} a un problème : ${PROBLEMS[topic]}`,
        lines: [[guest ? 'Un invité dans un appel' : email, company && `chez ${plain(company)}`, `sur : ${device}`].filter(Boolean).join(', ') + '.',
          ...String(words).split('\n').filter(Boolean).map((l) => `> ${l}`),
          guest ? 'Un invité n’a pas d’adresse ici : demandez à la personne qui l’a invité.' : 'Répondez à cet e-mail pour lui répondre.',
          details && `Détails techniques : ${details.slice(0, 1500).replace(/\s*\n\s*/g, ' / ')}`].filter(Boolean),
        button: toConsole ? 'L’ouvrir dans la console' : 'Ouvrir EA Meet',
        link,
        footer: 'Vous recevez cet e-mail parce que votre adresse est l’adresse de contact d’EA Meet.',
      }),
    }),
    arrived: ({ company, person, email, country, size, endsAt, link }) => ({
      subject: `Nouvelle entreprise sur EA Meet : ${plain(company)}`,
      ...layout({
        heading: `${plain(company)} a commencé un essai gratuit`,
        lines: [`${plain(person) || 'Quelqu’un'} l’a inscrite, avec l’adresse ${email}.`, [country && `Pays : ${plain(country)}.`, size && `Personnes : ${plain(size)}.`, endsAt && `L’essai se termine le ${date(endsAt)}.`].filter(Boolean).join(' '),
          'Répondez à cet e-mail pour souhaiter la bienvenue et proposer votre aide. Un appel dans les premiers jours fait la différence.'].filter(Boolean),
        button: 'Ouvrir la console',
        link,
        footer: 'Vous recevez cet e-mail parce que votre adresse est l’adresse de contact d’EA Meet.',
      }),
    }),
    start: ({ company, link, stop }) => ({
      subject: 'Trois gestes pour bien commencer avec EA Meet',
      ...layout({
        heading: 'Trois gestes pour bien commencer',
        lines: [`${plain(company)} est sur EA Meet. Aujourd’hui, faites seulement ceci :`, '1. Invitez vos collègues.', '2. Créez un canal pour un projet en cours.', '3. Déposez-y le fichier que tout le monde demande.', 'Une question ? Répondez à cet e-mail, une personne vous lit.'],
        button: 'Ouvrir EA Meet',
        link,
        footer: `Vous recevez au plus trois de ces e-mails autour de votre essai gratuit. Pour ne plus en recevoir : ${stop}`,
      }),
    }),
    guest: ({ company, link, stop }) => ({
      subject: 'Invitez un client à un appel, sans rien lui faire installer',
      ...layout({
        heading: 'Invitez un client, sans rien lui faire installer',
        lines: [`Pour le prochain appel entre ${plain(company)} et un client, essayez ceci : démarrez l’appel, choisissez « Ajouter des personnes », puis « Copier le lien d’invité ».`, 'Envoyez-lui le lien. Il écrit son nom, et vous le laissez entrer.', 'Répondez à cet e-mail pour nous dire ce qu’il en a pensé.'],
        button: 'Ouvrir EA Meet',
        link,
        footer: `Vous recevez au plus trois de ces e-mails autour de votre essai gratuit. Pour ne plus en recevoir : ${stop}`,
      }),
    }),
    after: ({ company, link, stop }) => ({
      subject: 'Qu’est-ce qui vous a manqué dans EA Meet ?',
      ...layout({
        heading: 'Votre essai gratuit est terminé',
        lines: [`Les messages et les fichiers de ${plain(company)} sont toujours là. Vous pouvez continuer en choisissant une formule.`, 'Si EA Meet ne vous convenait pas, une seule question : qu’est-ce qui vous a manqué ? Répondez en une ligne, cela nous aide vraiment.'],
        button: billing,
        link,
        footer: `C’est le dernier de ces e-mails. Pour ne plus en recevoir : ${stop}`,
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
    administrator: ({ person, email, by, added, link }) => ({
      subject: added ? `${plain(person)} est maintenant administrateur d’EA Meet` : `${plain(person)} n’est plus administrateur d’EA Meet`,
      ...layout({
        heading: added ? 'Un nouvel administrateur' : 'Un administrateur a été retiré',
        lines: [added ? `${plain(by)} a donné à ${plain(person)} (${email}) l’accès à la console d’EA Meet, avec tous les clients, les prix et les paiements.` : `${plain(by)} a retiré à ${plain(person)} (${email}) l’accès à la console d’EA Meet.`,
          added ? 'La console s’ouvre une fois la connexion en deux étapes activée : dans EA Meet, ouvrez Paramètres, puis Confidentialité et sécurité.' : ''].filter(Boolean),
        button: 'Ouvrir la console',
        link,
        footer: 'Si vous ne vous y attendiez pas, prévenez tout de suite les autres administrateurs et changez votre mot de passe.',
      }),
    }),
    administratorWelcome: ({ by, link }) => ({
      subject: 'Vous êtes maintenant administrateur d’EA Meet',
      ...layout({
        heading: 'Configurez votre accès à la console',
        lines: [`${plain(by)} vous a nommé administrateur d’EA Meet. La console montre tous les clients, les prix et les paiements.`,
          'Vous vous connectez avec votre adresse e-mail et votre mot de passe EA Meet. Aucun mot de passe n’est envoyé par e-mail : si vous n’en avez jamais choisi, ou si vous l’avez oublié, la configuration vous permet d’en choisir un nouveau.',
          'La console demande aussi la connexion en deux étapes (un code donné par une application sur votre téléphone). La configuration l’active avec vous. Comptez environ cinq minutes.'],
        button: 'Configurer mon accès',
        link,
        footer: 'Si vous ne vous y attendiez pas, prévenez tout de suite les autres administrateurs.',
      }),
    }),
    changed: ({ link }) => ({
      subject: 'Votre mot de passe EA Meet a été modifié',
      ...layout({
        heading: 'Votre mot de passe a été modifié',
        lines: ['Le mot de passe de votre compte EA Meet vient d’être modifié, et vos autres appareils ont été déconnectés.', 'Si ce n’était pas vous, choisissez tout de suite un nouveau mot de passe et prévenez l’administrateur de votre entreprise.'],
        button: 'Ce n’était pas moi',
        link,
        footer: 'Si c’était vous, vous n’avez rien à faire.',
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
