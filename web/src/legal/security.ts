import type { LegalText } from './types';

/**
 * The public Security page: what EA Meet does today, and what we commit to. Everything here must be
 * true. Change it in the same commit as the feature, in both languages, with SECURITY_DATE.
 * The certificates belong to the hosting companies; their own pages are linked as the proof.
 */
export const SECURITY_DATE = { en: '27 December 2026', fr: '27 décembre 2026' };

const WASABI = 'https://docs.wasabi.com/docs/iso-27001-compliance';
const VULTR = 'https://docs.vultr.com/support/platform/trust-and-compliance/how-can-i-access-vultrs-compliance-reports';
const MAILERSEND = 'https://www.mailersend.com/legal/security-statement';

export const en: LegalText = {
  title: 'Security at EA Meet',
  lead: 'How we protect your company’s messages, files and calls, where they are kept, and what we commit to.',
  sections: [
    { h: 'Your company’s space is separate', body: [
      { list: [
        'Only people your admins let in can enter your workspace. Admins can remove someone at any moment, and that person’s access ends at once.',
        'The database checks every request against what that person may see. Nobody from another company can open your chats, files or calls.',
        'Your shared files are kept in a storage space of their own, apart from every other company’s.',
        'We test this separation automatically: a program tries every action from another company’s account, and must get nothing.',
      ] },
    ] },
    { h: 'Encryption', body: [
      { rows: [
        ['On the way', 'Everything between your device and EA Meet travels encrypted (HTTPS).'],
        ['Calls', 'Sound, video and shared screens are encrypted between the people in the call. We don’t record calls and can’t listen in.'],
        ['Files and backups at Wasabi', 'Encrypted where they are stored (AES-256).'],
        ['Passwords', 'Scrambled (bcrypt), so that nobody can read them, not even us.'],
      ] },
      'Messages and files aren’t end-to-end encrypted: the few people who look after the server could technically reach them. That is what lets you search your messages and open files on a new device.',
    ] },
    { h: 'Signing in', body: [
      { list: [
        'Two-step sign-in is available to everyone: a code from your phone as well as your password.',
        'Guessing is slowed down and stopped: for each account, and for each network address.',
        'Changing a password asks for the current one, signs out your other devices and sends you an email.',
        'Links and codes sent by email work once, and only for a limited time.',
        'Lost a phone or laptop? You can sign out everywhere from Settings.',
      ] },
    ] },
    { h: 'Guests and files', body: [
      { list: [
        'A guest with a link reaches one call only, and only after someone in the call lets them in.',
        'A file opens through a private link that expires after a few minutes, for people in that chat only.',
        'Programs and other risky kinds of file, such as .exe, can’t be shared.',
      ] },
    ] },
    { h: 'Backups', body: [
      'A backup is made every night and also stored outside the server, with another company and in a private place. On the server, backups are kept for 14 days.',
    ] },
    { h: 'Who hosts EA Meet', body: [
      'We chose hosting companies that are checked by independent auditors. **These certificates belong to those companies and cover their own services.** EA Meet itself doesn’t have a security certificate yet.',
      { rows: [
        ['Wasabi: files and backups', `Certified to ISO/IEC 27001:2022. Your files are in its Amsterdam region, in the European Union, in a data centre certified to ISO 27001 and PCI DSS and audited for SOC 2. [Wasabi’s certificate](${WASABI})`],
        ['Vultr: our server', `Lists ISO/IEC 27001, 27017, 27018 and 20000-1 certificates, and a SOC 2 Type II audit report. [Vultr’s list](${VULTR})`],
        ['MailerSend: emails', `Sends our emails from a data centre in the European Union certified to ISO 27001. [MailerSend’s statement](${MAILERSEND})`],
      ] },
    ] },
    { h: 'Our security policy', body: [
      '**We commit to:**',
      { list: [
        'let only the people who need it for their work reach the server, and have them keep what they see secret;',
        'never sell your information, and never read your messages or files except when your company asks us to, the law requires it, or a fault can’t be repaired otherwise;',
        'test every new version before it goes online, and repair serious weaknesses before anything else;',
        'keep the server and the software we use up to date;',
        'tell your admins without delay if your company’s information was lost, changed or seen by someone who shouldn’t have, with what happened and what to do;',
        'review this page at least once a year, and whenever something important changes.',
      ] },
    ] },
    { h: 'What your company can do', body: [
      { list: [
        'Ask everyone to turn on two-step sign-in, admins first.',
        'Use a long password that you use nowhere else.',
        'Remove people on the day they leave.',
        'Let in only the guests you know.',
      ] },
    ] },
    { h: 'Found a weakness? Tell us', body: [
      'Write to [[contact]] with the steps to see it. Please don’t look at other people’s information, don’t disturb the service, and give us time to repair it before you tell others. We read every report and answer you.',
    ] },
  ],
};

export const fr: LegalText = {
  title: 'La sécurité dans EA Meet',
  lead: 'Comment nous protégeons les messages, les fichiers et les appels de votre entreprise, où ils sont conservés, et à quoi nous nous engageons.',
  sections: [
    { h: 'L’espace de votre entreprise est séparé', body: [
      { list: [
        'Seules les personnes acceptées par vos administrateurs entrent dans votre espace. Ils peuvent retirer quelqu’un à tout moment, et son accès s’arrête aussitôt.',
        'La base de données vérifie chaque demande selon ce que la personne a le droit de voir. Personne d’une autre entreprise ne peut ouvrir vos discussions, vos fichiers ou vos appels.',
        'Vos fichiers partagés sont conservés dans un espace de stockage à part, séparé de celui de toute autre entreprise.',
        'Nous testons cette séparation automatiquement : un programme essaie chaque action depuis le compte d’une autre entreprise, et ne doit rien obtenir.',
      ] },
    ] },
    { h: 'Chiffrement', body: [
      { rows: [
        ['En chemin', 'Tout ce qui circule entre votre appareil et EA Meet est chiffré (HTTPS).'],
        ['Appels', 'Le son, la vidéo et les écrans partagés sont chiffrés entre les participants. Nous n’enregistrons pas les appels et ne pouvons pas les écouter.'],
        ['Fichiers et sauvegardes chez Wasabi', 'Chiffrés là où ils sont stockés (AES-256).'],
        ['Mots de passe', 'Brouillés (bcrypt) : personne ne peut les lire, pas même nous.'],
      ] },
      'Les messages et les fichiers ne sont pas chiffrés de bout en bout : les quelques personnes qui s’occupent du serveur pourraient techniquement y accéder. C’est ce qui vous permet de rechercher dans vos messages et d’ouvrir vos fichiers sur un nouvel appareil.',
    ] },
    { h: 'Connexion', body: [
      { list: [
        'La connexion en deux étapes est disponible pour tous : un code de votre téléphone en plus de votre mot de passe.',
        'Les essais au hasard sont ralentis puis bloqués : pour chaque compte, et pour chaque adresse réseau.',
        'Pour changer un mot de passe, il faut l’actuel. Vos autres appareils sont alors déconnectés et vous recevez un e-mail.',
        'Les liens et les codes envoyés par e-mail fonctionnent une seule fois, et pendant un temps limité.',
        'Téléphone ou ordinateur perdu ? Vous pouvez vous déconnecter partout depuis les Paramètres.',
      ] },
    ] },
    { h: 'Invités et fichiers', body: [
      { list: [
        'Un invité muni d’un lien n’accède qu’à un seul appel, et seulement si un participant le laisse entrer.',
        'Un fichier s’ouvre par un lien privé qui expire après quelques minutes, pour les membres de la discussion uniquement.',
        'Les programmes et autres types de fichiers à risque, comme .exe, ne peuvent pas être partagés.',
      ] },
    ] },
    { h: 'Sauvegardes', body: [
      'Une sauvegarde est faite chaque nuit et conservée aussi hors du serveur, chez une autre société et dans un espace privé. Sur le serveur, les sauvegardes sont gardées 14 jours.',
    ] },
    { h: 'Qui héberge EA Meet', body: [
      'Nous avons choisi des hébergeurs contrôlés par des auditeurs indépendants. **Ces certificats appartiennent à ces sociétés et couvrent leurs propres services.** EA Meet lui-même n’a pas encore de certificat de sécurité.',
      { rows: [
        ['Wasabi : fichiers et sauvegardes', `Certifié ISO/IEC 27001:2022. Vos fichiers sont dans sa région d’Amsterdam, dans l’Union européenne, dans un centre de données certifié ISO 27001 et PCI DSS et audité SOC 2. [Le certificat de Wasabi](${WASABI})`],
        ['Vultr : notre serveur', `Annonce des certificats ISO/IEC 27001, 27017, 27018 et 20000-1, et un rapport d’audit SOC 2 Type II. [La liste de Vultr](${VULTR})`],
        ['MailerSend : e-mails', `Envoie nos e-mails depuis un centre de données de l’Union européenne certifié ISO 27001. [La déclaration de MailerSend](${MAILERSEND})`],
      ] },
    ] },
    { h: 'Notre politique de sécurité', body: [
      '**Nous nous engageons à :**',
      { list: [
        'laisser accéder au serveur uniquement les personnes qui en ont besoin pour leur travail, tenues de garder secret ce qu’elles voient ;',
        'ne jamais vendre vos informations, et ne jamais lire vos messages ou vos fichiers, sauf si votre entreprise nous le demande, si la loi l’exige ou si une panne ne peut pas être réparée autrement ;',
        'tester chaque nouvelle version avant sa mise en ligne, et réparer les failles graves avant toute autre chose ;',
        'garder à jour le serveur et les logiciels que nous utilisons ;',
        'prévenir sans délai vos administrateurs si des informations de votre entreprise ont été perdues, modifiées ou vues par quelqu’un qui ne devait pas les voir, en expliquant ce qui s’est passé et ce qu’il faut faire ;',
        'revoir cette page au moins une fois par an, et à chaque changement important.',
      ] },
    ] },
    { h: 'Ce que votre entreprise peut faire', body: [
      { list: [
        'Demander à chacun d’activer la connexion en deux étapes, en commençant par les administrateurs.',
        'Utiliser un mot de passe long, qui ne sert nulle part ailleurs.',
        'Retirer les personnes le jour de leur départ.',
        'Laisser entrer uniquement les invités que vous connaissez.',
      ] },
    ] },
    { h: 'Vous avez trouvé une faille ? Dites-le-nous', body: [
      'Écrivez à [[contact]] avec les étapes pour la voir. Merci de ne pas consulter les informations d’autres personnes, de ne pas perturber le service, et de nous laisser le temps de réparer avant d’en parler. Nous lisons chaque message et nous vous répondons.',
    ] },
  ],
};
