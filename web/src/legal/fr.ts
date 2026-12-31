import type { LegalTexts } from './types';

const texts: LegalTexts = {
  terms: {
    title: 'Conditions d’utilisation',
    lead: 'Le contrat entre votre entreprise et Elite Advisors lorsque vous utilisez EA Meet.',
    sections: [
      { h: 'Qui nous sommes', body: [
        'EA Meet est conçu et exploité par Elite Advisors, à Douala, au Cameroun (« nous »).',
        { rows: [['Société', '[[legalName]]'], ['Capital social', '[[capital]]'], ['Siège social', '[[address]]'], ['Téléphone', '[[phone]]'], ['E-mail', '[[contact]]'], ['Registre du commerce', '[[rccm]]'], ['Numéro de contribuable', '[[taxId]]']] },
      ] },
      { h: 'À qui s’adressent ces conditions', body: [
        'EA Meet est un service destiné aux entreprises et aux autres organisations : discussions, appels audio et vidéo, partage d’écran, réunions et fichiers, dans un navigateur, sur un téléphone et dans une application Windows.',
        'Le contrat est conclu entre nous et l’entreprise inscrite (« votre entreprise »). La personne qui l’inscrit confirme qu’elle est autorisée à le faire en son nom.',
        'Toute personne qui utilise EA Meet, y compris les invités d’un appel, respecte les règles de la section 8. EA Meet est destiné au travail et aux personnes âgées de 18 ans ou plus.',
      ] },
      { h: 'S’inscrire et commander', body: [
        '**Pour inscrire une entreprise :**',
        { steps: ['Saisissez votre e-mail professionnel, puis le code que nous vous envoyons.', 'Indiquez votre nom et choisissez votre mot de passe.', 'Indiquez le nom et la taille de votre entreprise. Vérifiez-les, corrigez-les si nécessaire, puis appuyez sur **Créer l’entreprise**.'] },
        '**Pour commander une formule,** un administrateur de votre entreprise :',
        { steps: ['Ouvre **Entreprise et facturation** et choisit le nombre de personnes et de mois.', 'Voit le prix total et peut encore tout modifier.', 'Appuie sur **Obtenir ma facture**. C’est à ce moment que la commande est passée.'] },
        'Nous confirmons chaque commande immédiatement, à l’écran et par e-mail, avec son numéro et la façon de payer. La formule commence à l’arrivée de votre paiement, ce que nous confirmons par e-mail.',
        'Vous pouvez accepter ces conditions en français ou en anglais. Vous pouvez les imprimer ou les enregistrer avec le bouton en haut de cette page. Vos administrateurs retrouvent toutes les commandes passées dans **Entreprise et facturation**, et nous envoyons un relevé écrit d’une commande sur demande.',
      ] },
      { h: 'Essai gratuit', body: [
        'Une nouvelle entreprise commence par un essai gratuit. Sa durée, ainsi que le nombre de personnes et de fichiers compris, sont indiqués sur la page des tarifs et lors de l’inscription. Vous ne donnez aucune information de paiement et l’essai ne devient jamais payant de lui-même.',
      ] },
      { h: 'Prix et paiement', body: [
        'Le prix dépend du nombre de personnes pour lequel votre entreprise commande. La commande affiche le total avant que vous ne la confirmiez. Taxes : [[taxes]].',
        'Vous payez par virement bancaire ou mobile money, comme indiqué sur la commande. Donnez le numéro de commande avec votre paiement.',
        'Une formule dure le nombre de mois payés. **Elle ne se renouvelle pas d’elle-même :** vous passez une nouvelle commande si vous souhaitez continuer. Si nous changeons nos prix, le nouveau prix ne vaut que pour les commandes suivantes.',
      ] },
      { h: 'Changer d’avis', body: [
        'Vous pouvez vous rétracter dans les 15 jours suivant votre commande, sans donner de raison. Écrivez à [[contact]] en indiquant le numéro de commande. Nous vous remboursons la somme payée dans les 15 jours suivant votre message.',
      ] },
      { h: 'À la fin d’un essai ou d’une formule', body: [
        { rows: [
          ['Essai ou formule en cours', 'Tout fonctionne, dans la limite du nombre de personnes et de l’espace de fichiers de la formule.'],
          ['Essai ou formule terminé', 'Chacun peut encore discuter et appeler. Personne ne peut ajouter de membres ni partager de nouveaux fichiers.'],
          ['En pause', 'Chacun peut lire, mais pas envoyer, appeler ou partager. Nous pouvons mettre en pause une entreprise dont la formule est terminée et n’a pas été renouvelée. Nous écrivons à ses administrateurs avant la fin de la formule et lors de la mise en pause.'],
        ] },
        'Rien n’est supprimé au moment où une formule se termine. Si votre entreprise ne prend pas de nouvelle formule, nous conservons ses messages et ses fichiers pendant [[keepAfterEnd]], puis nous les supprimons. Nous écrivons aux administrateurs au moins 30 jours avant.',
      ] },
      { h: 'Règles pour tous', body: [
        'N’utilisez pas EA Meet pour :',
        { list: [
          'enfreindre la loi, ou nuire à quelqu’un, le menacer, le harceler ou le tromper ;',
          'partager un contenu que vous n’avez pas le droit de partager, ou qui porte atteinte à la dignité, à l’honneur ou à la vie privée d’une personne ;',
          'enregistrer un appel, ou répéter ce qu’une personne y a dit, sans l’accord des personnes concernées ;',
          'envoyer de la publicité à des personnes qui ne l’ont pas acceptée ;',
          'diffuser des virus, accéder aux comptes ou aux données d’autrui, ou surcharger le service ;',
          'conserver des informations sur la religion, la politique, l’appartenance syndicale, l’origine ethnique ou régionale, la vie sexuelle, la génétique ou la santé, sauf si la loi le permet à votre entreprise ;',
          'vendre l’accès à EA Meet à d’autres sans notre accord écrit.',
        ] },
        'EA Meet ne permet pas de joindre les services d’urgence. En cas d’urgence, utilisez un téléphone.',
      ] },
      { h: 'Ce dont votre entreprise se charge', body: [
        { list: [
          'Choisir ses administrateurs, et ajouter ou retirer des personnes. Les actions d’un administrateur engagent votre entreprise.',
          'Veiller à ce que chacun garde son mot de passe pour soi, et nous prévenir immédiatement si un compte a pu être utilisé par quelqu’un d’autre.',
          'N’admettre dans un appel que les invités attendus.',
          'Garder sa propre copie des fichiers dont elle ne peut pas se passer.',
          'Informer ses membres de la façon dont EA Meet utilise leurs informations, et obtenir l’accord exigé par la loi.',
        ] },
      ] },
      { h: 'Vos messages et fichiers restent à vous', body: [
        'Les messages, les fichiers, les notes et tout ce que votre entreprise met dans EA Meet appartiennent à votre entreprise, ou à la personne qui en détenait déjà les droits. Nous les utilisons uniquement pour faire fonctionner EA Meet pour vous. Nous ne les vendons pas, ne les utilisons pas pour la publicité et ne les ouvrons pas par curiosité.',
        'Lorsqu’une personne quitte votre entreprise, ses messages et ses fichiers restent dans votre espace.',
        'EA Meet lui-même, avec son nom, son logo et son logiciel, reste à nous. Votre entreprise peut l’utiliser pendant toute la durée de ce contrat.',
        'Si vous voyez un contenu contraire à la loi, écrivez à [[contact]] en indiquant où il se trouve et ce qui pose problème. Nous l’examinons rapidement et nous le supprimons ou le bloquons lorsque nous le devons.',
      ] },
      { h: 'Les données personnelles que nous traitons pour vous', body: [
        'Pour ce que chacun écrit, partage et dit dans EA Meet, votre entreprise décide pourquoi et comment ces données sont utilisées (responsable du traitement), et nous agissons pour son compte (sous-traitant). Cette section est le contrat que la loi exige dans ce cas. Pour les comptes, les commandes et la sécurité, nous décidons nous-mêmes : voir notre [[privacy]].',
        { rows: [
          ['De qui', 'Vos membres, vos invités et les autres personnes dont il est question dans les messages ou les fichiers.'],
          ['Quoi', 'Noms et coordonnées, photos, messages, réactions, fichiers, notes, réunions, et qui a participé à quel appel et quand.'],
          ['Pourquoi', 'Uniquement pour faire fonctionner EA Meet pour votre entreprise, le protéger et le réparer.'],
          ['Combien de temps', 'Tant que votre entreprise utilise EA Meet, puis comme indiqué aux sections 7 et 14.'],
        ] },
        '**De notre côté :**',
        { list: [
          'nous suivons les instructions écrites de votre entreprise, dont ces conditions, et nous vous prévenons si l’une d’elles nous semble contraire à la loi ;',
          'nous ne laissons accéder aux données que les personnes qui en ont besoin pour leur travail et qui sont tenues au secret ;',
          'nous protégeons ces données comme décrit dans notre [[privacy]] ;',
          'nous faisons appel aux entreprises qui y sont citées, nous exigeons qu’elles protègent aussi ces données, et nous vous prévenons avant d’en ajouter une, afin que vous puissiez vous y opposer ;',
          'nous vous prévenons sans délai si nous apprenons que des données ont été perdues, modifiées ou vues par quelqu’un qui n’aurait pas dû les voir ;',
          'nous vous aidons à répondre aux personnes qui exercent leurs droits, et nous vous montrons ce qu’il faut pour vérifier que nous respectons ces engagements ;',
          'nous rendons ou supprimons les données à la fin du contrat.',
        ] },
        '**Votre entreprise** s’assure qu’elle a le droit de mettre ces données dans EA Meet et qu’elle dispose des consentements et des autorisations nécessaires.',
      ] },
      { h: 'Le fonctionnement d’EA Meet', body: [
        'Nous veillons à ce qu’EA Meet fonctionne et reste sûr, et nous faisons une sauvegarde chaque nuit. Nous ne promettons pas qu’il ne s’arrête jamais : une mise à jour, une réparation ou la panne d’un prestataire peut l’interrompre. Dans la mesure du possible, nous prévoyons les travaux plus longs en dehors des heures de bureau et vous prévenons à l’avance.',
        'Les appels dépendent de la connexion internet et du réseau de chacun. Certains réseaux les bloquent.',
        'Nous améliorons EA Meet en permanence. Si nous retirons une fonction importante que vous avez payée, vous pouvez mettre fin à la formule et nous remboursons les mois non utilisés.',
      ] },
      { h: 'En cas de problème', body: [
        'Nous sommes responsables des dommages que nous causons en ne respectant pas ce contrat. Nous ne sommes pas responsables de ce que vos membres ou vos invités écrivent ou partagent, des réseaux et appareils qui ne sont pas les nôtres, ni des événements que personne ne pouvait prévoir ou empêcher.',
        'Au total, nous payons au plus ce que votre entreprise nous a versé pour EA Meet au cours des 12 mois précédant le dommage. Cette limite ne s’applique pas lorsque la loi l’interdit, par exemple pour un dommage que nous avons causé volontairement ou par une faute lourde.',
      ] },
      { h: 'Mettre fin au contrat', body: [
        '**Votre entreprise** peut arrêter à tout moment. Un administrateur écrit à [[contact]], et nous demandons la preuve qu’il peut en décider. Enregistrez d’abord les fichiers que vous voulez garder. Nous fermons ensuite l’espace de l’entreprise et supprimons ses messages et ses fichiers dans les 30 jours. Ils disparaissent de nos sauvegardes 14 jours plus tard.',
        '**Nous** pouvons mettre fin au contrat avec un préavis de 60 jours, par e-mail, et nous remboursons alors les mois non utilisés.',
        'Si quelqu’un enfreint gravement ces conditions, nous pouvons bloquer cette personne ou mettre l’entreprise en pause immédiatement lorsque c’est nécessaire pour éviter un dommage. Sinon, nous vous demandons d’abord de corriger la situation dans les 10 jours. Nous disons toujours pourquoi.',
        'Nous conservons les commandes et les factures aussi longtemps que la loi l’exige.',
      ] },
      { h: 'Modification de ces conditions', body: [
        'Si nous modifions ces conditions, nous écrivons à vos administrateurs au moins 30 jours avant. Si vous n’êtes pas d’accord, vous pouvez mettre fin au contrat avant l’entrée en vigueur du changement, et nous remboursons les mois non utilisés. La date en haut de la page indique la version actuelle, et nous vous envoyons une ancienne version sur demande.',
      ] },
      { h: 'Droit applicable et désaccords', body: [
        'Le droit camerounais s’applique. Écrivez-nous d’abord : nous vous répondons et cherchons une solution avec vous pendant 30 jours. Ensuite, chacun de nous peut saisir le [[court]].',
        'Ces conditions existent en français et en anglais. En cas de différence, le texte français fait foi.',
      ] },
    ],
  },

  privacy: {
    title: 'Politique de confidentialité',
    lead: 'Ce qu’EA Meet sait de vous, pourquoi, qui le voit et ce que vous pouvez décider.',
    sections: [
      { h: 'En bref', body: [
        { list: [
          'Nous utilisons vos informations pour faire fonctionner EA Meet, pas pour la publicité. Nous ne les vendons pas.',
          'Vos appels ne sont pas enregistrés. Le son et l’image passent entre les participants, chiffrés.',
          'Vos messages et fichiers sont visibles par les membres de la discussion. Ils ne sont pas chiffrés de bout en bout : les personnes qui gèrent le serveur pourraient techniquement y accéder.',
          'EA Meet n’utilise ni cookies ni traceurs.',
          'Vous pouvez voir, corriger, récupérer ou faire supprimer vos informations. Écrivez à [[contact]].',
        ] },
      ] },
      { h: 'Qui est responsable', body: [
        'EA Meet est exploité par [[legalName]] (Elite Advisors), [[address]], Cameroun. Pour toute question sur vos informations, écrivez à [[contact]] ou appelez le [[phone]]. [[privacyPerson]] vous répond.',
        '**Nous décidons** de l’utilisation des informations pour les comptes, les entreprises, les commandes, la sécurité et ce site web.',
        '**Votre entreprise décide** pour ce qui est écrit, partagé et dit dans son espace. Nous nous en occupons pour son compte, comme indiqué dans nos [[terms]]. Vous pouvez toujours nous écrire aussi.',
      ] },
      { h: 'Ce que nous utilisons, pourquoi et combien de temps', body: [
        { cards: [
          { h: 'Votre compte', rows: [['Quoi', 'Adresse e-mail, nom, mot de passe (brouillé, pour que personne ne puisse le lire) et langue. Si vous les ajoutez : photo, fonction et service. Si vous l’activez : le secret de la connexion en deux étapes, chiffré.'], ['Pourquoi', 'Pour vous connecter et permettre à vos collègues de vous reconnaître.'], ['Durée', 'Tant que vous avez un compte.']] },
          { h: 'Connexion et sécurité', rows: [['Quoi', 'Le moment de vos connexions et de votre dernière utilisation d’EA Meet, les jours où vous avez été actif, et le type de navigateur. Votre adresse réseau (IP), pour empêcher que l’on devine des mots de passe. Des journaux techniques des erreurs et du relais d’appels, qui peuvent contenir des adresses réseau.'], ['Pourquoi', 'Pour protéger les comptes, corriger les pannes et savoir combien de personnes utilisent EA Meet.'], ['Durée', 'Une connexion prend fin après 30 jours sans utilisation. Les jours d’activité sont conservés aussi longtemps que votre compte. Les adresses réseau qui servent à protéger les mots de passe ne sont gardées que brièvement. Les journaux techniques sont remplacés au fur et à mesure.']] },
          { h: 'Messages, fichiers et réunions', rows: [['Quoi', 'Ce que vous écrivez, partagez, prévoyez et enregistrez, vos réactions, et l’heure. Les notes que vous prenez pendant un appel : vous seul les voyez tant que vous ne les partagez pas.'], ['Pourquoi', 'C’est à cela que sert EA Meet.'], ['Durée', 'Tant que votre entreprise garde son espace, ou jusqu’à leur suppression. Le texte d’un message supprimé est effacé immédiatement, un fichier supprimé au bout d’un jour environ. Les deux disparaissent de nos sauvegardes 14 jours plus tard. Si vous quittez l’entreprise, ce que vous avez écrit et partagé lui reste.']] },
          { h: 'Appels', rows: [['Quoi', 'Qui a appelé, qui a participé et quand. La qualité de la connexion et le type d’appareil, sans votre nom. Pas ce qui a été dit ou montré, sauf si quelqu’un enregistre l’appel (ligne suivante).'], ['Pourquoi', 'Pour faire sonner, relier les participants, afficher l’historique des appels et comprendre pourquoi un appel s’est mal passé.'], ['Durée', 'Tant que votre entreprise garde son espace. Qualité de la connexion : 90 jours.']] },
          { h: 'Enregistrements d’appels', rows: [['Quoi', 'Le son d’un appel, uniquement quand un membre de votre entreprise appuie sur « Enregistrer ». Tous les participants, y compris les invités, voient que l’appel est enregistré et par qui. Jamais la vidéo ni un écran partagé.'], ['Pourquoi', 'Pour que votre entreprise puisse réécouter un appel.'], ['Durée', 'Comme tout fichier d’une discussion : tant que votre entreprise garde son espace, ou jusqu’à sa suppression.']] },
          { h: 'Problèmes que vous signalez', rows: [['Quoi', 'Ce que vous écrivez quand vous appuyez sur « Signaler un problème », votre nom et votre adresse e-mail (pour un invité : le nom saisi) et, si vous laissez la case cochée, des détails techniques sur votre appareil et votre dernier appel.'], ['Pourquoi', 'Pour trouver la cause et vous répondre.'], ['Durée', '90 jours.']] },
          { h: 'Invités d’un appel', rows: [['Quoi', 'Le nom que vous saisissez, et l’heure de votre demande, de votre arrivée et de votre départ.'], ['Pourquoi', 'Pour que les participants sachent qui veut les rejoindre.'], ['Durée', 'Tant que l’entreprise qui vous a invité garde son espace.']] },
          { h: 'Entreprises et commandes', rows: [['Quoi', 'Nom, pays et taille de l’entreprise, nom et e-mail de ses administrateurs, formule, commandes et références de paiement. Nous ne voyons jamais votre carte ni votre code bancaire.'], ['Pourquoi', 'Pour fournir la formule, envoyer les commandes et les reçus, et tenir notre comptabilité.'], ['Durée', 'Tant que l’entreprise est inscrite. Commandes et factures : aussi longtemps que la loi l’exige.']] },
          { h: 'E-mails et alertes sur le téléphone', rows: [['Quoi', 'Votre adresse e-mail et les e-mails envoyés par EA Meet, comme les codes et les invitations, et si chacun a pu être envoyé. Si vous activez les alertes sur le téléphone : l’adresse que votre navigateur fournit pour cela.'], ['Pourquoi', 'Pour vous joindre quand c’est nécessaire. Nous n’envoyons pas de publicité sans votre consentement.'], ['Durée', 'Codes et liens : jusqu’à 7 jours après leur expiration. Envoi réussi ou non d’un e-mail : 90 jours. Adresse des alertes : jusqu’à votre déconnexion ou la désactivation des alertes.']] },
        ] },
        'Vous n’êtes pas obligé d’indiquer une photo, une fonction ou un service, d’activer les alertes ni d’autoriser votre caméra. Sans adresse e-mail, nom et mot de passe, nous ne pouvons pas vous créer de compte.',
      ] },
      { h: 'Votre consentement', body: [
        'Nous utilisons vos informations avec votre consentement. Vous pouvez le refuser, ou le retirer à tout moment, en écrivant à [[contact]]. Nous arrêtons alors et supprimons ce que nous ne sommes pas tenus de garder, et vous ne pouvez plus utiliser EA Meet. Ce qui a été fait avant reste licite.',
        'Votre consentement n’est pas nécessaire pour ce que la loi nous impose, comme la conservation des factures.',
        'Votre navigateur ou votre téléphone vous demande séparément l’autorisation avant qu’EA Meet puisse utiliser votre caméra, votre micro ou votre écran, ou vous envoyer des alertes.',
      ] },
      { h: 'Comment fonctionnent les appels', body: [
        'Le son, la vidéo et les écrans partagés passent directement de l’appareil d’une personne à celui de l’autre, chiffrés. Nous ne les enregistrons pas et ne pouvons pas les écouter.',
        'Pour se relier, les appareils apprennent l’adresse réseau l’un de l’autre. Les personnes que vous appelez, y compris les invités, pourraient donc voir la vôtre. Pour trouver sa propre adresse, votre appareil interroge un serveur de Google et un serveur de Cloudflare.',
        'Si un réseau bloque les appels directs, notre propre relais transmet l’appel chiffré. Il ne peut ni le voir ni l’entendre. Le flou d’arrière-plan est réalisé sur votre propre appareil.',
        'Nous ne pouvons pas empêcher un participant d’enregistrer un appel avec un autre programme. Nos conditions l’interdisent sans l’accord des personnes concernées.',
      ] },
      { h: 'Qui peut les voir', body: [
        { rows: [
          ['Vos collègues', 'Votre nom, votre e-mail, votre photo, votre fonction, votre service et si vous êtes en ligne. Les messages, les fichiers et les appels uniquement dans les discussions dont ils font partie.'],
          ['Les administrateurs de votre entreprise', 'En plus, la liste des membres et les commandes de l’entreprise. Ils peuvent retirer des personnes et supprimer des messages et des fichiers dans les canaux et les groupes, mais pas dans les messages directs.'],
          ['Les invités', 'Uniquement l’appel dans lequel ils ont été admis : noms, images, son et écrans partagés.'],
          ['Elite Advisors', 'Le nom des entreprises, le nom et l’e-mail des personnes, leur dernier jour d’activité, le nombre de messages et d’appels, la qualité de connexion des appels, si les e-mails ont pu être envoyés, et les commandes. Nos outils n’affichent ni messages ni fichiers. Les quelques personnes qui s’occupent du serveur pourraient y accéder, et ne le font que pour réparer une panne, à la demande de votre entreprise ou lorsque la loi l’exige.'],
          ['Les autorités', 'Uniquement ce que la loi nous oblige à fournir.'],
        ] },
      ] },
      { h: 'Les entreprises qui nous aident', body: [
        { rows: [
          ['Vultr', 'Nous loue le serveur où se trouvent les informations d’EA Meet.'],
          ['Wasabi', 'Conserve pour nous les fichiers partagés, ceux de chaque entreprise à part, et nos sauvegardes de chaque nuit. Rien n’y a d’adresse publique.'],
          ['MailerSend', 'Achemine nos e-mails, et voit donc l’adresse et le message.'],
          ['Google et Cloudflare', 'Indiquent à votre appareil son adresse réseau au début d’un appel. Cloudflare gère aussi l’annuaire (DNS) de notre adresse web.'],
          ['GitHub', 'Héberge l’application Windows et ses mises à jour. Il voit votre adresse réseau lorsque vous ouvrez la page de téléchargement, téléchargez l’application, ou lorsque celle-ci cherche des mises à jour.'],
          ['Google, Apple, Mozilla ou Microsoft', 'Transmettent les alertes sur le téléphone, si vous les activez. L’alerte est chiffrée pour votre appareil : ils ne peuvent pas la lire.'],
        ] },
      ] },
      { h: 'Où elles sont conservées', body: [
        'Le serveur d’EA Meet se trouve à : [[serverPlace]]. Les entreprises citées ci-dessus peuvent traiter des informations hors du Cameroun. La loi demande une autorisation de l’autorité de protection des données pour utiliser des données personnelles et pour les envoyer à l’étranger : [[authorisation]].',
      ] },
      { h: 'Comment nous les protégeons', body: [
        { list: [
          'La connexion entre votre appareil et EA Meet est chiffrée.',
          'Les mots de passe sont brouillés, et la connexion en deux étapes est proposée à tous.',
          'L’espace de chaque entreprise est séparé, et chaque demande est vérifiée selon ce que vous avez le droit de voir.',
          'Seules les quelques personnes qui s’occupent du serveur peuvent y entrer.',
          'Une sauvegarde est faite chaque nuit et conservée 14 jours.',
        ] },
        'Si des informations sont perdues, modifiées ou vues par quelqu’un qui n’aurait pas dû les voir, nous prévenons sans délai les personnes concernées et l’autorité de protection des données.',
      ] },
      { h: 'Ce qui reste sur votre appareil', body: [
        'EA Meet n’utilise pas de cookies. Votre navigateur ou l’application garde ce qu’il lui faut pour fonctionner : le fait que vous êtes connecté, le dernier espace ouvert et vos réglages, comme la langue et les sons. La déconnexion met fin à votre session. Effacer les données de ce site dans le navigateur supprime tout.',
      ] },
      { h: 'Vos droits', body: [
        'Vous pouvez nous demander :',
        { list: [
          'si nous avons des informations sur vous, et une copie de celles-ci ;',
          'de les corriger ou de les compléter ;',
          'de les supprimer, ou de cesser de les diffuser ;',
          'de n’en faire qu’un usage limité tant qu’une question à leur sujet n’est pas réglée ;',
          'de vous remettre ce que vous avez fourni dans un format lisible par un ordinateur, ou de l’envoyer à un autre service lorsque c’est possible ;',
          'de cesser de les utiliser, et de ne pas les communiquer à d’autres ;',
          'de suivre vos volontés concernant vos informations après votre décès.',
        ] },
        'EA Meet ne prend aucune décision à votre sujet uniquement par ordinateur et n’établit pas de profil de vous.',
        'Écrivez à [[contact]]. Nous pouvons vous demander de prouver votre identité. Nous répondons gratuitement, dès que possible et au plus tard dans les 30 jours. Si votre demande porte sur les messages ou les fichiers de votre entreprise, nous la traitons avec elle.',
        'Vous pouvez modifier vous-même votre nom, votre photo, votre mot de passe et vos réglages dans EA Meet.',
      ] },
      { h: 'Personnes de moins de 18 ans', body: [
        'EA Meet est conçu pour le travail et ne s’adresse pas aux personnes de moins de 18 ans. Si nous apprenons qu’une personne de moins de 18 ans a un compte, nous le fermons. Un parent ou un représentant légal peut écrire à [[contact]].',
      ] },
      { h: 'Si vous n’êtes pas satisfait', body: [
        'Écrivez-nous d’abord, afin que nous puissions corriger la situation. Vous pouvez aussi adresser une réclamation à l’Autorité de protection des données à caractère personnel du Cameroun, ou saisir la justice.',
      ] },
      { h: 'Modifications', body: [
        'En cas de changement important, nous vous prévenons dans EA Meet ou par e-mail avant qu’il ne prenne effet, et nous vous demandons à nouveau votre consentement lorsque c’est nécessaire. La date en haut de la page indique la version actuelle.',
        'Cette politique suit la loi n° 2024/017 du 23 décembre 2024 relative à la protection des données à caractère personnel au Cameroun. Elle existe en français et en anglais. En cas de différence, le texte français fait foi.',
      ] },
    ],
  },
};
export default texts;
