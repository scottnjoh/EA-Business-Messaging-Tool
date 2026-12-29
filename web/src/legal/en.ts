import type { LegalTexts } from './types';

const texts: LegalTexts = {
  terms: {
    title: 'Terms of service',
    lead: 'The agreement between your company and Elite Advisors when you use EA Meet.',
    sections: [
      { h: 'Who we are', body: [
        'EA Meet is made and run by Elite Advisors, in Douala, Cameroon (“we”).',
        { rows: [['Company', '[[legalName]]'], ['Share capital', '[[capital]]'], ['Head office', '[[address]]'], ['Phone', '[[phone]]'], ['Email', '[[contact]]'], ['Trade register', '[[rccm]]'], ['Taxpayer number', '[[taxId]]']] },
      ] },
      { h: 'Who these terms are for', body: [
        'EA Meet is a service for companies and other organisations: chat, audio and video calls, screen sharing, meetings and files, in a browser, on a phone and in a Windows app.',
        'The agreement is between us and the company that registers (“your company”). The person who registers it confirms that they are allowed to do so on its behalf.',
        'Everyone who uses EA Meet, guests in a call included, follows the rules in section 8. EA Meet is for work and for people aged 18 or over.',
      ] },
      { h: 'Registering and ordering', body: [
        '**To register a company:**',
        { steps: ['Enter your work email and the code we send you.', 'Choose your name and password.', 'Enter your company’s name and size. Check them, correct them if needed, then press **Create company**.'] },
        '**To order a plan,** an admin of your company:',
        { steps: ['Opens **Company and billing** and chooses the number of people and months.', 'Sees the total price, and can still change everything.', 'Presses **Get my invoice**. That is the moment you order.'] },
        'We confirm each order at once, on the screen and by email, with its number and how to pay. The plan starts when your payment has arrived, and we confirm that by email.',
        'You can agree to these terms in French or English. You can print or save them with the button at the top of this page. Your admins find all past orders under **Company and billing**, and we send a written record of an order if you ask for it.',
      ] },
      { h: 'Free trial', body: [
        'A new company starts with a free trial. How long it lasts, and how many people and files it covers, is shown on the price page and when you register. You give no payment details, and the trial never turns into a paid plan by itself.',
      ] },
      { h: 'Prices and paying', body: [
        'The price depends on the number of people your company orders for. The order shows the total before you confirm it. Taxes: [[taxes]].',
        'You pay by bank transfer or mobile money, as written on the order. Give the order number with your payment.',
        'A plan runs for the months you paid for. **It doesn’t renew by itself:** you place a new order when you want to continue. If we change our prices, the new price counts only for later orders.',
      ] },
      { h: 'Changing your mind', body: [
        'You can withdraw from an order within 15 days after you placed it, without giving a reason. Write to [[contact]] with the order number. We pay back what you paid for it within 15 days of your message.',
      ] },
      { h: 'When a trial or plan ends', body: [
        { rows: [
          ['Trial or plan active', 'Everything works, up to the plan’s number of people and room for files.'],
          ['Trial or plan ended', 'People can still chat and call. Nobody can add people or share new files.'],
          ['Paused', 'People can read, but not send, call or share. We may pause a company whose plan has ended and wasn’t renewed. We email its admins before the plan ends and when we pause it.'],
        ] },
        'Nothing is deleted at the moment a plan ends. If your company doesn’t start a new plan, we keep its messages and files for [[keepAfterEnd]] and then delete them. We email the admins at least 30 days before that.',
      ] },
      { h: 'Rules for everyone', body: [
        'Don’t use EA Meet to:',
        { list: [
          'break the law, or harm, threaten, harass or deceive someone;',
          'share content you have no right to share, or that attacks someone’s dignity, honour or private life;',
          'record a call, or pass on what someone said in it, without the agreement of the people concerned;',
          'send advertising to people who didn’t agree to it;',
          'spread viruses, get into other people’s accounts or data, or overload the service;',
          'store information about religion, politics, trade union membership, ethnic or regional origin, sex life, genetics or health, unless the law allows your company to;',
          'sell access to EA Meet to others without our written agreement.',
        ] },
        'EA Meet can’t reach the emergency services. In an emergency, use a phone.',
      ] },
      { h: 'What your company takes care of', body: [
        { list: [
          'Choosing its admins, and adding and removing people. An admin’s actions count as your company’s.',
          'Making sure people keep their passwords to themselves, and telling us at once if an account may have been misused.',
          'Letting only expected guests into a call.',
          'Keeping its own copy of files it can’t do without.',
          'Telling its people how EA Meet uses their information, and having the agreement that the law asks for.',
        ] },
      ] },
      { h: 'Your messages and files stay yours', body: [
        'Messages, files, notes and everything else your company puts into EA Meet belong to your company or to whoever held the rights before. We use them only to run EA Meet for you. We don’t sell them, use them for advertising, or open them out of curiosity.',
        'When someone leaves your company, their messages and files stay in your workspace.',
        'EA Meet itself, with its name, logo and software, stays ours. Your company may use it for as long as this agreement lasts.',
        'If you see content that breaks the law, write to [[contact]] and say where it is and what is wrong. We look at it promptly, and remove it or block it when we have to.',
      ] },
      { h: 'Personal information we handle for you', body: [
        'For what people write, share and say in EA Meet, your company decides why and how it is used, and we act on its behalf. This section is the contract that the law requires for that. For accounts, orders and security, we decide ourselves: see our [[privacy]].',
        { rows: [
          ['Whose', 'Your people, your guests, and others they write about or share files about.'],
          ['What', 'Names and contact details, pictures, messages, reactions, files, notes, meetings, and who took part in which call and when.'],
          ['What for', 'Only to run EA Meet for your company, and to protect and repair it.'],
          ['How long', 'As long as your company uses EA Meet, then as written in sections 7 and 14.'],
        ] },
        '**We:**',
        { list: [
          'follow your company’s written instructions, these terms included, and tell you if we think one breaks the law;',
          'let only people who need it for their work reach the information, and have them keep it secret;',
          'protect it as described in our [[privacy]];',
          'use the companies listed there, make them protect the information too, and tell you before a new one starts, so that you can object;',
          'tell you without delay when we learn that information was lost, changed or seen by someone who shouldn’t have;',
          'help you answer people who use their rights, and show you what you need to check that we keep to this;',
          'give the information back or delete it when the agreement ends.',
        ] },
        '**Your company** makes sure that it may put this information into EA Meet, and that it has the consents and authorisations it needs.',
      ] },
      { h: 'How well EA Meet works', body: [
        'We take care to keep EA Meet working and safe, and we make a backup every night. We don’t promise that it never stops: updates, repairs and faults at a provider can interrupt it. We plan longer work outside office hours where we can and tell you in advance.',
        'Calls depend on the internet connection and the network of each person. Some networks block them.',
        'We improve EA Meet all the time. If we remove something important that you paid for, you can end the plan and we pay back the months you haven’t used.',
      ] },
      { h: 'If something goes wrong', body: [
        'We are responsible for damage that we cause by not keeping to this agreement. We aren’t responsible for what your people or guests write or share, for networks and devices that aren’t ours, or for events that nobody could foresee or prevent.',
        'In total, we pay at most what your company paid us for EA Meet in the 12 months before the damage. This limit doesn’t apply where the law forbids it, such as for damage we caused on purpose or by gross negligence.',
      ] },
      { h: 'Ending the agreement', body: [
        '**Your company** can stop at any time. An admin writes to [[contact]], and we ask for proof that they may decide this. Save the files you want to keep first. We then close the company’s space and delete its messages and files within 30 days. They disappear from our backups 14 days later.',
        '**We** can end the agreement with 60 days’ notice by email, and then pay back the months you haven’t used.',
        'If someone seriously breaks these terms, we can block that person or pause the company at once where that is needed to prevent harm. Otherwise we first ask you to put it right within 10 days. We always say why.',
        'We keep orders and invoices for as long as the law requires.',
      ] },
      { h: 'Changes to these terms', body: [
        'If we change these terms, we email your admins at least 30 days before. If you don’t agree, you can end the agreement before the change starts, and we pay back the months you haven’t used. The date at the top shows the current version, and we send you an older one if you ask.',
      ] },
      { h: 'Law and disagreements', body: [
        'The law of Cameroon applies. Write to us first: we answer and look for a solution with you for 30 days. After that, either of us can go to [[court]].',
        'These terms exist in French and English. If they say something different, the French text counts.',
      ] },
    ],
  },

  privacy: {
    title: 'Privacy notice',
    lead: 'What EA Meet knows about you, why, who sees it, and what you can decide.',
    sections: [
      { h: 'In short', body: [
        { list: [
          'We use your information to run EA Meet, not for advertising. We don’t sell it.',
          'Your calls aren’t recorded. Sound and pictures go between the people in the call, encrypted.',
          'Your messages and files are visible to the people in the chat. They aren’t end-to-end encrypted: whoever runs the server could technically reach them.',
          'EA Meet uses no cookies and no trackers.',
          'You can see, correct, take with you or delete your information. Write to [[contact]].',
        ] },
      ] },
      { h: 'Who is responsible', body: [
        'EA Meet is run by [[legalName]] (Elite Advisors), [[address]], Cameroon. For questions about your information, write to [[contact]] or call [[phone]]. [[privacyPerson]] answers.',
        '**We decide** how information is used for accounts, companies, orders, security and this website.',
        '**Your company decides** about what is written, shared and said in its workspace. We handle that on its behalf, as written in our [[terms]]. You can always write to us as well.',
      ] },
      { h: 'What we use, why, and how long', body: [
        { cards: [
          { h: 'Your account', rows: [['What', 'Email address, name, password (scrambled, so that nobody can read it) and language. If you add them: picture, job title and department. If you turn it on: the secret for two-step sign-in, encrypted.'], ['Why', 'To let you sign in and let colleagues recognise you.'], ['How long', 'As long as you have an account.']] },
          { h: 'Signing in and security', rows: [['What', 'When you signed in and last used EA Meet, the days you were active, and the type of browser. Your network (IP) address, to stop people guessing passwords. Technical logs of errors and of the call relay, which can contain network addresses.'], ['Why', 'To protect accounts, fix faults, and tell how many people use EA Meet.'], ['How long', 'A sign-in ends after 30 days without use. The days of activity are kept as long as your account. Network addresses against password guessing are held only briefly. Technical logs are overwritten as new ones come in.']] },
          { h: 'Messages, files and meetings', rows: [['What', 'What you write, share, plan, save and react to, with the time. Notes you take in a call: only you see them until you share them.'], ['Why', 'That is what EA Meet is for.'], ['How long', 'As long as your company keeps its workspace, or until they are deleted. The text of a deleted message is erased at once, and a deleted file after about a day. Both are gone from our backups 14 days later. If you leave the company, what you wrote and shared stays with it.']] },
          { h: 'Calls', rows: [['What', 'Who called, who took part, and when. How well the connection worked and on what kind of device, without your name. Not what was said or shown, unless someone records the call (next line).'], ['Why', 'To ring, connect people, show the call history, and find out why a call went badly.'], ['How long', 'As long as your company keeps its workspace. How well the connection worked: 90 days.']] },
          { h: 'Call recordings', rows: [['What', 'The sound of a call, only when a member of your company presses “Record”. Everyone in the call, guests included, sees that it is being recorded and by whom. Never the video or a shared screen.'], ['Why', 'So that your company can listen to a call again.'], ['How long', 'Like any file in a chat: as long as your company keeps its workspace, or until it is deleted.']] },
          { h: 'Problems you report', rows: [['What', 'What you write when you press “Report a problem”, your name and email address (a guest: the name typed), and, if you leave the box ticked, technical details of your device and your last call.'], ['Why', 'To find the cause and to answer you.'], ['How long', '90 days.']] },
          { h: 'Guests in a call', rows: [['What', 'The name you type, and when you asked to join, came in and left.'], ['Why', 'So that the people in the call know who wants to join.'], ['How long', 'As long as the company you visited keeps its workspace.']] },
          { h: 'Companies and orders', rows: [['What', 'Company name, country and size, its admins’ names and email addresses, plan, orders and payment references. We never see your card or bank password.'], ['Why', 'To provide the plan, send orders and receipts, and keep our accounts.'], ['How long', 'As long as the company is registered. Orders and invoices: as long as the law requires.']] },
          { h: 'Emails and phone alerts', rows: [['What', 'Your email address and the emails EA Meet sends, such as codes and invitations, and whether each one could be sent. If you turn on phone alerts: the address your browser gives for them.'], ['Why', 'To reach you when it’s needed. We send no advertising without your consent.'], ['How long', 'Codes and links: up to 7 days after they expire. Whether an email could be sent: 90 days. The alert address: until you sign out or turn alerts off.']] },
        ] },
        'You don’t have to give a picture, job title or department, turn on alerts, or allow your camera. Without an email address, name and password, we can’t give you an account.',
      ] },
      { h: 'Your consent', body: [
        'We use your information with your consent. You may refuse, or take it back at any time, by writing to [[contact]]. We then stop and delete what we don’t have to keep, and you can’t use EA Meet any more. What happened before stays lawful.',
        'We don’t need your consent for what the law makes us do, such as keeping invoices.',
        'Your browser or phone asks you separately before EA Meet can use your camera, microphone or screen, or send you alerts.',
      ] },
      { h: 'How calls work', body: [
        'Sound, video and shared screens go straight from one person’s device to the other’s, encrypted. We don’t record them and can’t listen in.',
        'To connect, the devices learn each other’s network address. That means the people you call, guests included, could see yours. To find its own address, your device asks a server of Google and one of Cloudflare.',
        'If a network blocks direct calls, our own relay passes the encrypted call along. It can’t see or hear it. Background blur is made on your own device.',
        'We can’t prevent someone in a call from recording it with another program. Our terms forbid it without the agreement of the people concerned.',
      ] },
      { h: 'Who can see it', body: [
        { rows: [
          ['Your colleagues', 'Your name, email address, picture, job title, department and whether you’re online. Messages, files and calls only in the chats they belong to.'],
          ['Your company’s admins', 'Also the list of people and the company’s orders. They can remove people, and delete messages and files in channels and groups, but not in direct messages.'],
          ['Guests', 'Only the call they were let into: names, pictures, sound and shared screens.'],
          ['Elite Advisors', 'Company names, people’s names and email addresses, the last day they were active, numbers of messages and calls, how well calls connected, whether emails could be sent, and orders. Our tools don’t show messages or files. The few people who look after the server could reach them, and do so only to repair a fault, at your company’s request or when the law requires it.'],
          ['Authorities', 'Only what the law obliges us to give.'],
        ] },
      ] },
      { h: 'Companies that help us', body: [
        { rows: [
          ['Vultr', 'Rents us the server that holds EA Meet’s information.'],
          ['Wasabi', 'Keeps shared files, each company’s in a separate place, and our nightly backups for us. Nothing has a public address there.'],
          ['MailerSend', 'Delivers our emails, so it sees the address and the email.'],
          ['Google and Cloudflare', 'Tell your device its network address when a call starts. Cloudflare also runs the address book (DNS) for our web address.'],
          ['GitHub', 'Holds the Windows app and its updates. It sees your network address when you open the download page, download the app, or when the app looks for updates.'],
          ['Google, Apple, Mozilla or Microsoft', 'Pass on phone alerts, if you turn them on. The alert is encrypted for your device, so they can’t read it.'],
        ] },
      ] },
      { h: 'Where it is kept', body: [
        'EA Meet’s server is in [[serverPlace]]. The companies above can handle information outside Cameroon. The law asks for an authorisation from the data protection authority for using personal information and for sending it abroad: [[authorisation]].',
      ] },
      { h: 'How we protect it', body: [
        { list: [
          'The connection between your device and EA Meet is encrypted.',
          'Passwords are scrambled, and two-step sign-in is available to everyone.',
          'Each company’s space is separate, and every request is checked against what you may see.',
          'Only the few people who look after the server can get into it.',
          'A backup is made every night and kept for 14 days.',
        ] },
        'If information is lost, changed or seen by someone who shouldn’t have, we tell the people concerned and the data protection authority without delay.',
      ] },
      { h: 'What stays on your device', body: [
        'EA Meet uses no cookies. Your browser or app keeps what it needs to work: that you are signed in, the workspace you last opened, and your settings, such as language and sounds. Signing out ends the sign-in. Clearing the browser’s data for this website removes everything.',
      ] },
      { h: 'Your rights', body: [
        'You can ask us to:',
        { list: [
          'tell you whether we have information about you, and give you a copy;',
          'correct or complete it;',
          'delete it, or stop spreading it;',
          'use it only in a limited way while a question about it is open;',
          'give you what you provided in a format a computer can read, or send it to another service where possible;',
          'stop using it, and not pass it on to others;',
          'follow your wishes for your information after your death.',
        ] },
        'EA Meet makes no decisions about you by computer alone and draws up no profiles of you.',
        'Write to [[contact]]. We may ask you to show that it’s you. We answer free of charge, as soon as we can and within 30 days at most. If your request is about your company’s messages or files, we handle it together with your company.',
        'You can change your name, picture, password and settings yourself in EA Meet.',
      ] },
      { h: 'People under 18', body: [
        'EA Meet is made for work and isn’t for people under 18. If we learn that someone under 18 has an account, we close it. A parent or guardian can write to [[contact]].',
      ] },
      { h: 'If you aren’t satisfied', body: [
        'Write to us first, so that we can put it right. You can also complain to the Personal Data Protection Authority of Cameroon (Autorité de protection des données à caractère personnel) or go to court.',
      ] },
      { h: 'Changes', body: [
        'If something important changes, we tell you in EA Meet or by email before it starts, and ask for your consent again where that is needed. The date at the top shows the current version.',
        'This notice follows Law No. 2024/017 of 23 December 2024 relating to personal data protection in Cameroon. It exists in French and English. If they say something different, the French text counts.',
      ] },
    ],
  },
};
export default texts;
